#!/usr/bin/env node
// 사이트 자료와 조교 결과물을 Obsidian 보관함으로 가져옵니다.
//
//   node scripts/obsidian-sync.mjs --vault "C:\Newbie\AI연습보관함" [--outputs "C:\...\trafficlab-outputs.json"]
//
// - 강의·연구 자료: Firestore 에서 읽습니다. 누구나 읽을 수 있는 자료라 키가 필요 없습니다.
// - 결과물(조언·대화·이미지): 사이트 [Output 전체 내보내기]로 받은 JSON 파일에서 읽습니다.
//
// 안전 규칙
// - 2_수업자료, 3_결과물 폴더만 씁니다. 1_나의관점 등 다른 폴더는 열지 않습니다.
// - 노트는 frontmatter 의 id 로 찾습니다. 다시 실행해도 같은 노트를 고칠 뿐 새로 만들지 않습니다.
// - 기존 노트는 '자동 가져오기 시작/끝' 표시 사이만 바꿉니다. 그 밖의 내용(교수님 메모, 속성)은 그대로 둡니다.
// - 표시가 없는 노트는 건드리지 않고 알려만 줍니다.
// - 사이트에서 지워진 자료의 노트도 지우지 않습니다.
// - 이미 있는 이미지 파일은 덮어쓰지 않습니다.

import { promises as fs } from 'node:fs'
import path from 'node:path'

const PROJECT_ID = 'transpeng'
const MATERIAL_DIR = '2_수업자료'
const OUTPUT_DIR = '3_결과물'
const IMAGE_DIR = path.join(OUTPUT_DIR, '이미지')
const START = '<!-- 자동 가져오기 시작: 이 표시 사이는 다시 가져올 때 새로 씁니다. 메모는 표시 밖에 쓰세요. -->'
const END = '<!-- 자동 가져오기 끝 -->'
const START_RE = /<!-- 자동 가져오기 시작[^>]*-->/
const END_RE = /<!-- 자동 가져오기 끝 -->/

// ---------- 인자 ----------
function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--vault') out.vault = argv[++i]
    else if (a === '--outputs') out.outputs = argv[++i]
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--help' || a === '-h') out.help = true
  }
  return out
}

// ---------- Firestore (공개 읽기, REST) ----------
function fromValue(v) {
  if (!v) return null
  if ('stringValue' in v) return v.stringValue
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) return v.doubleValue
  if ('booleanValue' in v) return v.booleanValue
  if ('timestampValue' in v) return v.timestampValue
  if ('nullValue' in v) return null
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(fromValue)
  if ('mapValue' in v) return fromFields(v.mapValue.fields ?? {})
  return null
}
const fromFields = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromValue(v)]))

async function listCollection(name) {
  const docs = []
  let pageToken = ''
  do {
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${name}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Firestore '${name}' 읽기 실패 (${res.status})`)
    const body = await res.json()
    for (const d of body.documents ?? []) docs.push({ id: d.name.split('/').pop(), ...fromFields(d.fields ?? {}) })
    pageToken = body.nextPageToken ?? ''
  } while (pageToken)
  return docs
}

// ---------- 파일 도우미 ----------
const safeName = (s) => s.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '제목 없음'
const day = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : '')
const yaml = (v) => JSON.stringify(v ?? '')
const yamlList = (arr) => `[${(arr ?? []).map(yaml).join(', ')}]`

async function exists(p) {
  try { await fs.access(p); return true } catch { return false }
}

function readFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return {}
  const fm = {}
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w가-힣_]+):\s*(.*)$/)
    if (!kv) continue
    let val = kv[2].trim()
    try { val = JSON.parse(val) } catch { /* 따옴표 없는 값은 그대로 */ }
    fm[kv[1]] = val
  }
  return fm
}

// 폴더의 노트를 id 로 색인합니다 (하위 폴더 포함, .md 만).
async function indexNotes(vault, dir, idKey) {
  const map = new Map()
  const root = path.join(vault, dir)
  async function walk(d) {
    let entries = []
    try { entries = await fs.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name.endsWith('.md')) {
        const fm = readFrontmatter(await fs.readFile(p, 'utf8'))
        if (fm[idKey]) map.set(String(fm[idKey]), { file: p, fm })
      }
    }
  }
  await walk(root)
  return map
}

// 새 노트 파일 이름 정하기 (같은 이름이 있으면 id 일부를 붙임)
const reserved = new Set()
async function newNotePath(dir, base, id) {
  let p = path.join(dir, `${safeName(base)}.md`)
  if (reserved.has(p.toLowerCase()) || (await exists(p))) p = path.join(dir, `${safeName(base)} (${String(id).replace(/[^\w-]/g, '').slice(-6)}).md`)
  reserved.add(p.toLowerCase())
  return p
}

const stats = { created: 0, updated: 0, unchanged: 0, skipped: [], images: 0 }

// 노트 쓰기: 새 노트면 전체를 쓰고, 있으면 표시 사이만 바꿉니다.
async function upsertNote({ existing, newPath, frontmatter, body, dryRun }) {
  const block = `${START}\n${body.trim()}\n${END}`
  if (!existing) {
    const text = `---\n${frontmatter}\n---\n\n${block}\n\n## 메모\n\n`
    if (!dryRun) await fs.writeFile(newPath, text, 'utf8')
    stats.created++
    return newPath
  }
  const text = await fs.readFile(existing.file, 'utf8')
  const s = text.search(START_RE)
  const e = text.search(END_RE)
  if (s < 0 || e < s) {
    stats.skipped.push(`${path.basename(existing.file)} (자동 가져오기 표시가 없어 건드리지 않음)`)
    return existing.file
  }
  const endLen = text.slice(e).match(END_RE)[0].length
  const next = text.slice(0, s) + block + text.slice(e + endLen)
  if (next === text) stats.unchanged++
  else {
    if (!dryRun) await fs.writeFile(existing.file, next, 'utf8')
    stats.updated++
  }
  return existing.file
}

const linkTo = (file) => `[[${path.basename(file, '.md')}]]`
const linksMd = (links) => (links?.length ? links.map((l) => `- [${l.label || l.url}](${l.url})`).join('\n') : '- (링크 없음)')

// ---------- 결과물 ↔ 자료 연결 ----------
// 새 결과물은 materials(자료 번호)를 갖고 있습니다. 예전 결과물은 제목·본문의 자료 이름으로 찾습니다.
function materialKeysOf(o, materials) {
  if (Array.isArray(o.materials) && o.materials.length) return o.materials
  const keys = []
  for (const m of materials) {
    const byTitle = o.title?.includes(m.title)
    const byLabel = o.content?.includes(`] ${m.label}`)
    if (byTitle || byLabel) keys.push(m.key)
  }
  if (keys.length === 0 && /전체 구성 조언/.test(o.title ?? '')) {
    const kind = o.source === '연구 자료' ? 'R:' : o.source === '강의 자료' ? 'L:' : null
    if (kind) return materials.filter((m) => m.key.startsWith(kind)).map((m) => m.key)
  }
  return keys
}

// ---------- 본체 ----------
async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || !args.vault) {
    console.log('사용법: node scripts/obsidian-sync.mjs --vault "<보관함 경로>" [--outputs "<trafficlab-outputs.json 경로>"] [--dry-run]')
    process.exit(args.help ? 0 : 1)
  }
  const vault = path.resolve(args.vault)
  if (!(await exists(path.join(vault, '.obsidian')))) throw new Error(`Obsidian 보관함이 아닙니다: ${vault}`)
  const dryRun = Boolean(args.dryRun)
  for (const d of [MATERIAL_DIR, OUTPUT_DIR, IMAGE_DIR]) if (!dryRun) await fs.mkdir(path.join(vault, d), { recursive: true })

  // 1) 자료 읽기
  const [allLectures, research] = await Promise.all([listCollection('lectures'), listCollection('research')])
  // 보관함에서 올린 자료(sourceNote 있음)는 원본 노트가 이미 보관함에 있으므로 다시 가져오지 않습니다.
  const lectures = allLectures.filter((l) => !l.sourceNote)
  const materials = [
    ...lectures.map((l) => ({ key: `L:${l.id}`, kind: '강의', doc: l, title: l.title ?? '', label: `${l.subject} · ${l.title}` })),
    ...research.map((r) => ({ key: `R:${r.id}`, kind: '연구', doc: r, title: r.title ?? '', label: `${r.category} · ${r.title}` })),
  ]

  // 2) 결과물 읽기 (선택)
  let outputs = []
  if (args.outputs) {
    const raw = JSON.parse(await fs.readFile(path.resolve(args.outputs), 'utf8'))
    if (raw?.kind !== 'trafficlab-outputs' || !Array.isArray(raw.outputs)) throw new Error('trafficlab-outputs.json 형식이 아닙니다.')
    outputs = raw.outputs
  }

  const materialIdx = await indexNotes(vault, MATERIAL_DIR, 'site_id')
  const outputIdx = await indexNotes(vault, OUTPUT_DIR, 'output_id')

  // 자료 노트 경로를 먼저 정합니다 (결과물에서 링크하려고)
  const materialFile = new Map()
  for (const m of materials) {
    const ex = materialIdx.get(m.key)
    materialFile.set(m.key, ex ? ex.file : await newNotePath(path.join(vault, MATERIAL_DIR), `${m.kind} · ${m.title}`, m.doc.id))
  }

  // 3) 결과물 노트 + 이미지
  for (const o of outputs) {
    const ex = outputIdx.get(String(o.id))
    // 노트 속성(materials)에 자료 번호를 직접 적어 두었으면 그것을 따릅니다 (예전 자료 이름을 지금 자료로 이어 줄 때).
    const noteKeys = Array.isArray(ex?.fm.materials) ? ex.fm.materials.filter(Boolean) : []
    const keys = o.materials?.length ? o.materials : noteKeys.length ? noteKeys : materialKeysOf(o, materials)
    let imageLine = ''
    if (o.hasImage) {
      if (o.image) {
        const mt = /^data:image\/(\w+);base64,(.*)$/s.exec(o.image)
        if (mt) {
          const ext = mt[1] === 'jpeg' ? 'jpg' : mt[1]
          const imgName = `${day(o.createdAt)}_${String(o.id).replace(/[^\w-]/g, '')}.${ext}`
          const imgPath = path.join(vault, IMAGE_DIR, imgName)
          if (!(await exists(imgPath))) {
            if (!dryRun) await fs.writeFile(imgPath, Buffer.from(mt[2], 'base64'))
            stats.images++
          }
          imageLine = `![[${imgName}]]\n\n`
        }
      } else imageLine = '(이미지가 내보내기 파일에 없습니다)\n\n'
    }
    const sourceLinks = keys.map((k) => (materialFile.has(k) ? `- ${linkTo(materialFile.get(k))}` : `- ${k} (사이트에서 지워진 자료)`))
    if (sourceLinks.length === 0) {
      // 지금 사이트에 없는 자료: 결과물에 적힌 자료 이름만 글자로 남깁니다.
      const names = (o.content?.match(/근거 자료:\s*\n((?:- .*\n?)+)/)?.[1] ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
      for (const n of names) sourceLinks.push(`${n} (지금 사이트에 없는 자료)`)
    }
    const body = `# ${o.title}

${imageLine}- 종류: ${o.source}
- 저장: ${o.createdAt}
- 모델: ${o.model}

## 근거 자료
${sourceLinks.join('\n') || '- (연결된 자료를 찾지 못함)'}

## 내용
${o.content}`
    const fm = [
      `output_id: ${yaml(String(o.id))}`,
      `type: ${yaml('조교 결과물')}`,
      `source: ${yaml(o.source)}`,
      `materials: ${yamlList(keys)}`,
      `created: ${yaml(o.createdAt)}`,
    ].join('\n')
    const file = await upsertNote({
      existing: ex,
      newPath: await newNotePath(path.join(vault, OUTPUT_DIR), `${day(o.createdAt)} ${o.title}`, o.id),
      frontmatter: fm,
      body,
      dryRun,
    })
    outputIdx.set(String(o.id), { file, fm: { materials: keys, created: o.createdAt } })
  }

  // 4) 자료 노트 (결과물 역링크 포함: 보관함에 있는 결과물 노트 전체 기준)
  const backlinks = new Map()
  for (const { file, fm } of outputIdx.values()) {
    for (const k of Array.isArray(fm.materials) ? fm.materials : []) {
      if (!backlinks.has(k)) backlinks.set(k, [])
      backlinks.get(k).push({ file, created: String(fm.created ?? '') })
    }
  }
  for (const m of materials) {
    const d = m.doc
    const outs = (backlinks.get(m.key) ?? []).sort((a, b) => b.created.localeCompare(a.created))
    const info = m.kind === '강의'
      ? `- 과목: ${d.subject ?? ''}\n- 등록: ${day(d.createdAt)}\n\n## 설명\n${d.description || '(설명 없음)'}`
      : `- 분류: ${d.category ?? ''}\n- 저자: ${(d.authors ?? []).join(', ') || '(없음)'}\n- 태그: ${(d.tags ?? []).join(', ') || '(없음)'}\n- 등록: ${day(d.createdAt)}\n\n## 요약\n${d.summary || '(요약 없음)'}`
    const body = `# ${d.title}

${info}

## 링크
${linksMd(d.links)}

## 이 자료로 만든 결과물
${outs.map((x) => `- ${linkTo(x.file)}`).join('\n') || '- (아직 없음)'}`
    const fm = [
      `site_id: ${yaml(m.key)}`,
      `type: ${yaml(m.kind === '강의' ? '강의 자료' : '연구 자료')}`,
      `${m.kind === '강의' ? 'subject' : 'category'}: ${yaml(m.kind === '강의' ? d.subject : d.category)}`,
    ].join('\n')
    await upsertNote({ existing: materialIdx.get(m.key), newPath: materialFile.get(m.key), frontmatter: fm, body, dryRun })
  }

  console.log(`${dryRun ? '[미리보기] ' : ''}자료 ${materials.length}개, 결과물 ${outputs.length}개를 확인했습니다.`)
  console.log(`- 새 노트 ${stats.created}개, 고친 노트 ${stats.updated}개, 변경 없음 ${stats.unchanged}개, 새 이미지 ${stats.images}개`)
  if (!args.outputs) console.log('- 결과물은 가져오지 않았습니다 (--outputs 로 trafficlab-outputs.json 위치를 주면 함께 가져옵니다).')
  for (const s of stats.skipped) console.log(`- 건너뜀: ${s}`)
}

main().catch((err) => {
  console.error(`오류: ${err.message}`)
  process.exit(1)
})
