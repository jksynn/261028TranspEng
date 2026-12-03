import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { GEMINI_IMAGE_MODEL, GEMINI_TUTOR_MODEL, generateImage, generateTutorJson, getGeminiKey } from '../services/gemini'
import {
  CARD_LIMITS, CONTENT_FORMATS, CONTENT_STYLES, cardCopyPrompt, cardImagePrompt,
  type CardCopy, type ContentFormat, type ContentStyleId,
} from '../services/tutor'
import { saveTutorImageOutput, saveTutorOutput } from '../services/tutorOutputs'
import PageHeader from '../components/PageHeader'
import Loading from '../components/Loading'
import MaterialPicker, { useTutorMaterials } from '../components/MaterialPicker'
import TutorOutputs from '../components/TutorOutputs'

// 작성 중인 설정과 문구는 이 브라우저에 보관해 다른 화면에 다녀와도 남아 있습니다.
const DRAFT_STORAGE = 'trafficlab:contents-draft'

interface Draft {
  selected: string[]
  format: ContentFormat
  count: number
  title: string
  style: ContentStyleId
  cards: CardCopy[]
}

interface CardResult {
  status: 'waiting' | 'drawing' | 'done' | 'error'
  dataUrl?: string
  error?: string
  saved?: boolean
}

function loadDraft(): Draft {
  const base: Draft = { selected: [], format: 'cardnews', count: 5, title: '', style: 'clean', cards: [] }
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE)
    if (raw) return { ...base, ...JSON.parse(raw) }
  } catch { /* 무시 */ }
  return base
}

const COUNTS = Array.from({ length: 10 }, (_, i) => i + 1)

export default function AdminContentsPage() {
  const { role, loading: authLoading } = useAuth()
  const isAdmin = role === 'admin'
  const materials = useTutorMaterials(isAdmin)

  const initial = useMemo(loadDraft, [])
  const [selected, setSelected] = useState<Set<string>>(new Set(initial.selected))
  const [format, setFormat] = useState<ContentFormat>(initial.format)
  const [count, setCount] = useState(initial.count)
  const [title, setTitle] = useState(initial.title)
  const [style, setStyle] = useState<ContentStyleId>(initial.style)
  const [cards, setCards] = useState<CardCopy[]>(initial.cards)

  const [writing, setWriting] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [results, setResults] = useState<CardResult[]>([])
  const [running, setRunning] = useState(false)
  const [runInfo, setRunInfo] = useState<string | null>(null)
  const [outputsKey, setOutputsKey] = useState(0)

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_STORAGE, JSON.stringify({ selected: [...selected], format, count, title, style, cards }))
    } catch { /* 무시 */ }
  }, [selected, format, count, title, style, cards])

  if (authLoading) return <Loading />
  if (!isAdmin) return <Navigate to="/" replace />

  const all = materials.data ?? []
  const chosen = all.filter((m) => selected.has(m.key))
  const hasKey = Boolean(getGeminiKey())
  const lim = CARD_LIMITS[format]
  const fmt = CONTENT_FORMATS[format]
  const styleLabel = CONTENT_STYLES.find((s) => s.id === style)?.label ?? ''
  const kindLabel = format === 'cardnews' ? '카드뉴스' : '수업 슬라이드'

  // 1단계: 조교가 문구 쓰기
  const writeCopy = async () => {
    if (chosen.length === 0) return setCopyError('근거 자료를 하나 이상 골라 주세요.')
    if (!title.trim()) return setCopyError('제목을 입력해 주세요.')
    if (cards.length > 0 && !window.confirm('지금 문구를 지우고 조교에게 새로 받을까요? 고친 내용은 사라집니다.')) return
    setCopyError(null)
    setWriting(true)
    setResults([])
    try {
      const p = cardCopyPrompt({ materialsText: chosen.map((m) => m.text), count, format, title: title.trim() })
      const res = await generateTutorJson<{ cards?: Partial<CardCopy>[] }>(p.system, p.user)
      const list = (res.cards ?? []).map((c) => ({ heading: c.heading ?? '', body: c.body ?? '', check: c.check ?? '' }))
      if (list.length === 0) throw new Error('조교가 문구를 보내지 않았습니다. 다시 시도해 주세요.')
      setCards(list)
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : '문구를 받지 못했습니다.')
    } finally {
      setWriting(false)
    }
  }

  const editCard = (i: number, patch: Partial<CardCopy>) =>
    setCards((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)))

  const setResult = (i: number, r: CardResult) =>
    setResults((rs) => { const n = [...rs]; n[i] = r; return n })

  const materialsHeader = `근거 자료:\n${chosen.map((m) => `- [${m.group}] ${m.label}`).join('\n')}`
  const settingsLine = `형식: ${kindLabel} · 스타일: ${styleLabel} · ${cards.length}장`

  // 한 장 그리기 + Output 자동 저장
  const drawOne = async (i: number) => {
    const card = cards[i]
    setResult(i, { status: 'drawing' })
    try {
      const prompt = cardImagePrompt({ format, style, title: title.trim(), index: i + 1, total: cards.length, card })
      const { dataUrl } = await generateImage(prompt, fmt.ratio)
      let saved = false
      try {
        await saveTutorImageOutput(
          {
            title: `[${kindLabel} ${i + 1}/${cards.length}] ${title.trim()}`,
            source: 'Contents Output',
            materials: chosen.map((m) => m.key),
            content: `${settingsLine}\n${materialsHeader}\n\n그림 속 문구:\n${card.heading}\n${card.body}`,
            model: GEMINI_IMAGE_MODEL,
          },
          dataUrl,
        )
        saved = true
        setOutputsKey((k) => k + 1)
      } catch { /* 저장 실패는 아래 표시 */ }
      setResult(i, { status: 'done', dataUrl, saved })
    } catch (err) {
      setResult(i, { status: 'error', error: err instanceof Error ? err.message : '이미지를 만들지 못했습니다.' })
    }
  }

  // 2단계: 확정 문구로 이미지 생성
  const generateAll = async () => {
    const empty = cards.findIndex((c) => !c.heading.trim())
    if (empty >= 0) return setCopyError(`${empty + 1}장의 제목 문구가 비어 있습니다.`)
    if (!window.confirm(`${cards.length}장의 이미지를 만듭니다. 문구는 지금 화면의 내용 그대로 들어갑니다. 진행할까요?`)) return
    setCopyError(null)
    setRunning(true)
    setResults(cards.map(() => ({ status: 'waiting' })))
    // 최종 문구도 Output에 함께 남깁니다.
    try {
      saveTutorOutput({
        title: `[${kindLabel} 문구] ${title.trim()}`,
        source: 'Contents Output',
        materials: chosen.map((m) => m.key),
        content: `${settingsLine}\n${materialsHeader}\n\n${cards.map((c, i) => `${i + 1}장\n${c.heading}\n${c.body}${c.check ? `\n(메모: ${c.check})` : ''}`).join('\n\n')}`,
        model: GEMINI_TUTOR_MODEL,
      })
      setOutputsKey((k) => k + 1)
    } catch { /* 무시 */ }
    for (let i = 0; i < cards.length; i++) {
      setRunInfo(`${i + 1} / ${cards.length}장 그리는 중... (한 장에 30초~1분)`)
      await drawOne(i) // 한 장씩 차례로 (요청 한도 초과 방지)
    }
    setRunInfo(null)
    setRunning(false)
  }

  const doneCount = results.filter((r) => r.status === 'done').length

  return (
    <div>
      <PageHeader title="Contents Output" description="근거 자료로 학생용 콘텐츠를 만들고, 만든 결과물을 모아 봅니다." />

      {!hasKey && (
        <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          Gemini API 키가 없습니다. <Link to="/admin/members" className="underline">멤버 관리 → Gemini API 설정</Link>에서 먼저 저장해 주세요.
        </p>
      )}

      <h2 className="mb-4 text-xl">이미지 만들기</h2>

      <MaterialPicker
        title="근거 자료"
        materials={materials}
        selected={selected}
        onChange={setSelected}
        note="조교는 자료의 등록 정보(제목·설명·요약·태그·링크 이름)만 보고 문구를 씁니다. 자료에 없는 내용은 넣지 않습니다."
      />

      {/* 설정 */}
      <section aria-labelledby="settings-title" className="card mb-6 space-y-4">
        <h3 id="settings-title" className="text-lg">설정</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="label">형식</legend>
            {(Object.keys(CONTENT_FORMATS) as ContentFormat[]).map((f) => (
              <label key={f} className="mr-4 inline-flex items-center gap-2 text-sm">
                <input type="radio" name="format" checked={format === f} onChange={() => setFormat(f)} />
                {CONTENT_FORMATS[f].label}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor="c-count" className="label">장수</label>
            <select id="c-count" className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {COUNTS.map((n) => <option key={n} value={n}>{n}장</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="c-title" className="label">제목 *</label>
            <input id="c-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 교통류의 세 가지 변수" />
          </div>
          <div>
            <label htmlFor="c-style" className="label">스타일</label>
            <select id="c-style" className="input" value={style} onChange={(e) => setStyle(e.target.value as ContentStyleId)}>
              {CONTENT_STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        </div>
        <button type="button" className="btn-primary" onClick={() => void writeCopy()} disabled={writing || running}>
          {writing ? '조교가 문구를 쓰는 중...' : cards.length ? '① 문구 다시 만들기' : '① 문구 만들기'}
        </button>
      </section>

      {/* 문구 확인·수정 */}
      {cards.length > 0 && (
        <section aria-labelledby="copy-title" className="card mb-6 space-y-4">
          <div>
            <h3 id="copy-title" className="text-lg">문구 확인·수정 ({cards.length}장)</h3>
            <p className="mt-1 text-sm text-slate-600">
              여기 적힌 문구가 <strong>그대로</strong> 그림에 들어갑니다. 필요하면 고친 뒤 [② 이미지 생성]을 누르세요.
              노란 메모는 교수님 확인용이며 그림에는 들어가지 않습니다.
            </p>
          </div>
          <ol className="space-y-4">
            {cards.map((c, i) => (
              <li key={i} className="rounded-md border border-slate-200 p-4">
                <p className="mb-2 text-sm font-semibold text-navy-700">{i + 1}장{i === 0 && ' (표지)'}</p>
                <label htmlFor={`h-${i}`} className="label">제목 문구 <span className={c.heading.length > lim.heading ? 'text-red-700' : 'font-normal text-slate-500'}>({c.heading.length}/{lim.heading}자)</span></label>
                <input id={`h-${i}`} className="input mb-2" value={c.heading} onChange={(e) => editCard(i, { heading: e.target.value })} />
                <label htmlFor={`b-${i}`} className="label">본문 문구 <span className={c.body.length > lim.body ? 'text-red-700' : 'font-normal text-slate-500'}>({c.body.length}/{lim.body}자, 줄바꿈 유지)</span></label>
                <textarea id={`b-${i}`} rows={3} className="input" value={c.body} onChange={(e) => editCard(i, { body: e.target.value })} />
                {c.check && <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900">메모: {c.check}</p>}
              </li>
            ))}
          </ol>
          <p className="text-xs text-slate-500">글자가 많을수록 그림 속 한글이 틀리기 쉽습니다. 권장 글자 수를 넘으면 숫자가 빨갛게 바뀝니다.</p>
          <button type="button" className="btn-primary" onClick={() => void generateAll()} disabled={running || writing}>
            {running ? '이미지 생성 중...' : '② 이미지 생성'}
          </button>
        </section>
      )}
      {copyError && <p role="alert" className="mb-6 text-sm text-red-700">{copyError}</p>}

      {/* 결과 */}
      {results.length > 0 && (
        <section aria-labelledby="result-title" className="card mb-8 space-y-4">
          <h3 id="result-title" className="text-lg">결과 ({doneCount}/{results.length}장 완료)</h3>
          {runInfo && <p role="status" className="text-sm text-slate-700">{runInfo}</p>}
          <p className="text-xs text-slate-500">
            완성된 그림은 Output에 자동 저장됩니다. AI가 그린 그림이라 한글이 문구와 다르게 나올 수 있으니 한 장씩 확인하고, 틀린 장은 [다시 그리기]를 눌러 주세요.
          </p>
          <ul className={`grid gap-4 ${format === 'cardnews' ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2'}`}>
            {results.map((r, i) => (
              <li key={i} className="rounded-md border border-slate-200 p-3">
                <p className="mb-2 text-sm font-semibold">{i + 1}장 · {cards[i]?.heading}</p>
                {r.status === 'waiting' && <p className="text-sm text-slate-500">대기 중</p>}
                {r.status === 'drawing' && <p role="status" className="text-sm text-slate-600">그리는 중...</p>}
                {r.status === 'error' && <p role="alert" className="text-sm text-red-700">{r.error}</p>}
                {r.status === 'done' && r.dataUrl && (
                  <>
                    <img src={r.dataUrl} alt={`${i + 1}장: ${cards[i]?.heading}`} className="w-full rounded border border-slate-200" />
                    <p className={`mt-1 text-xs ${r.saved ? 'text-green-700' : 'text-red-700'}`}>
                      {r.saved ? 'Output에 자동 저장됨 ✔' : 'Output 저장 실패 — [내려받기]로 받아 두세요'}
                    </p>
                  </>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.dataUrl && (
                    <a className="btn-outline" href={r.dataUrl} download={`${title.trim() || '콘텐츠'}_${i + 1}.${r.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png'}`}>내려받기</a>
                  )}
                  {(r.status === 'done' || r.status === 'error') && !running && (
                    <button type="button" className="btn-outline" onClick={() => void drawOne(i)}>다시 그리기</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <TutorOutputs key={outputsKey} />
    </div>
  )
}
