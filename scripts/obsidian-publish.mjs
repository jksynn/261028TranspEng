#!/usr/bin/env node
// Obsidian 보관함 노트를 사이트 강의 자료로 올리기 위한 파일(obsidian-upload.json)을 만듭니다.
// 이 스크립트는 사이트에 아무것도 올리지 않습니다. 만든 파일은 사이트 [Obsidian 올리기] 화면에서
// 미리 보고, 고른 것만 교수님 로그인으로 올립니다.
//
//   node scripts/obsidian-publish.mjs --vault "C:\Newbie\AI연습보관함" [--out "<파일 경로>"] [--include-my-view]
//
// - 기본으로 4_개념지도 노트만 담습니다.
// - 1_나의관점 노트는 --include-my-view 를 줄 때만 담고, 사이트에서도 따로 허락해야 올라갑니다.
// - 2_수업자료(사이트에서 가져온 자료), 3_결과물(조교 결과물)은 담지 않습니다.
// - API 키처럼 보이는 글자가 있는 노트는 담지 않고 알려 줍니다.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PUBLISH_DIR = '4_개념지도'
const MY_VIEW_DIR = '1_나의관점'
const MATERIAL_DIR = '2_수업자료'
const SECRET_RE = /(AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\s*:)/
const NAV_RE = /^(자료|상위|지도|함께 보기|순서|빈틈)\s*:/

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--vault') out.vault = argv[++i]
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--include-my-view') out.myView = true
    else if (a === '--help' || a === '-h') out.help = true
  }
  return out
}

async function listMd(dir) {
  const out = []
  async function walk(d) {
    let entries = []
    try { entries = await fs.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name.endsWith('.md')) out.push(p)
    }
  }
  await walk(dir)
  return out.sort()
}

function splitFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  const fm = {}
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([\w가-힣_]+):\s*(.*)$/)
      if (!kv) continue
      let v = kv[2].trim()
      try { v = JSON.parse(v) } catch { /* 그대로 */ }
      fm[kv[1]] = v
    }
  }
  return { fm, body: m ? text.slice(m[0].length) : text }
}

const h1Of = (body) => body.match(/^# (.+)$/m)?.[1].trim()
const plainInline = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || !args.vault) {
    console.log('사용법: node scripts/obsidian-publish.mjs --vault "<보관함 경로>" [--out "<파일 경로>"] [--include-my-view]')
    process.exit(args.help ? 0 : 1)
  }
  const vault = path.resolve(args.vault)
  try { await fs.access(path.join(vault, '.obsidian')) } catch { throw new Error(`Obsidian 보관함이 아닙니다: ${vault}`) }
  const outFile = path.resolve(args.out ?? path.join(os.homedir(), 'Downloads', 'obsidian-upload.json'))

  // 링크 이름을 바꾸기 위해 보관함 노트 전체의 제목(H1)과 자료 정보를 모읍니다. (1_나의관점은 허락했을 때만 읽음)
  const notes = new Map() // basename → { title, file, fm, body }
  for (const p of await listMd(vault)) {
    const rel = path.relative(vault, p)
    if (rel.startsWith('.obsidian')) continue
    if (rel.startsWith(MY_VIEW_DIR) && !args.myView) continue
    const { fm, body } = splitFrontmatter(await fs.readFile(p, 'utf8'))
    notes.set(path.basename(p, '.md'), { title: h1Of(body) ?? path.basename(p, '.md'), file: p, rel, fm, body })
  }

  const linkTitle = (target) => {
    const n = notes.get(target.split('#')[0].trim())
    if (!n) return target.replace(/\.(pdf|png|jpe?g)$/i, '')
    return n.title.replace(/^\[(.+?)\]\s*/, '$1 ')
  }

  // 자료 노트(2_수업자료)의 사이트 링크
  const materialLinks = (n) => {
    const m = n.body.match(/## 링크\s*\n([\s\S]*?)(?:\n## |\n<!--|$)/)
    if (!m) return []
    return [...m[1].matchAll(/^- \[(.+?)\]\((https?:\/\/[^)\s]+)\)/gm)].map((x) => ({ label: x[1], url: x[2] }))
  }

  function toPlain(body) {
    const lines = body.replace(/\r\n/g, '\n').split('\n')
    const out = []
    let skipSection = false
    let inCode = false
    for (let line of lines) {
      if (line.startsWith('```')) { inCode = !inCode; continue }
      if (!inCode) {
        if (/^# /.test(line)) continue // 제목은 따로 씀
        if (/^## /.test(line)) {
          skipSection = /확인 필요/.test(line)
          if (skipSection) continue
          out.push('', `■ ${plainInline(line.slice(3).trim())}`)
          continue
        }
        if (skipSection) continue
        if (NAV_RE.test(line)) continue
        if (/^\|[\s:|-]+\|$/.test(line.trim())) continue // 표 구분선
        if (/^\|.*\|$/.test(line.trim())) {
          const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim()).filter(Boolean)
          line = `- ${cells.join(' · ')}`
        }
      }
      line = line
        .replace(/!\[\[[^\]]+\]\]/g, '')
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, (_, t) => linkTitle(t))
        .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
      out.push(plainInline(line))
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }

  const items = []
  const skipped = []
  const dirs = [PUBLISH_DIR, ...(args.myView ? [MY_VIEW_DIR] : [])]
  for (const dir of dirs) {
    for (const p of await listMd(path.join(vault, dir))) {
      const n = notes.get(path.basename(p, '.md'))
      if (!n) continue
      if (SECRET_RE.test(n.body)) { skipped.push(`${n.rel} (키처럼 보이는 글자가 있어 뺌)`); continue }
      // '자료:' 줄에 적힌 자료 노트에서만 과목과 링크를 이어받음 (본문에서 언급만 한 자료는 제외)
      const sourceLine = n.body.split(/\r?\n/).filter((l) => /^자료\s*:/.test(l)).join(' ')
      const refs = [...sourceLine.matchAll(/\[\[([^\]|#]+)/g)].map((m) => notes.get(m[1].trim())).filter((x) => x && x.rel.startsWith(MATERIAL_DIR) && x.fm.site_id)
      const links = []
      for (const r of refs) for (const l of materialLinks(r)) if (!links.some((x) => x.url === l.url)) links.push(l)
      items.push({
        sourceNote: n.rel.split(path.sep).join('/'),
        title: plainInline(n.title),
        subject: refs.find((r) => r.fm.subject)?.fm.subject ?? null,
        description: toPlain(n.body),
        links,
        ...(dir === MY_VIEW_DIR ? { myView: true } : {}),
      })
    }
  }

  // 자료 줄이 없는 노트(수업 순서 등)는 같이 올리는 노트에서 가장 많은 과목을 따릅니다.
  const counts = {}
  for (const it of items) if (it.subject) counts[it.subject] = (counts[it.subject] ?? 0) + 1
  const common = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '기타'
  for (const it of items) if (!it.subject) it.subject = common

  const data = { kind: 'obsidian-upload', version: 1, createdAt: new Date().toISOString(), items }
  await fs.writeFile(outFile, JSON.stringify(data, null, 1), 'utf8')
  console.log(`노트 ${items.length}개를 담았습니다 → ${outFile}`)
  for (const it of items) console.log(`- [${it.subject}] ${it.title}  (${it.sourceNote}, 링크 ${it.links.length}개)`)
  if (!args.myView) console.log(`- '${MY_VIEW_DIR}' 노트는 담지 않았습니다 (허락하실 때 --include-my-view).`)
  for (const s of skipped) console.log(`- 뺌: ${s}`)
}

main().catch((err) => {
  console.error(`오류: ${err.message}`)
  process.exit(1)
})
