import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { lectureService, researchService } from '../services'
import { useAsync } from '../hooks/useAsync'
import { useAuth } from '../context/AuthContext'
import {
  GEMINI_IMAGE_MODEL, GEMINI_TUTOR_MODEL, generateImage, generateTutorChat, generateTutorText, getGeminiKey,
  type ChatTurn,
} from '../services/gemini'
import { chatSystemPrompt, describeLecture, describeResearch, imagePromptRequest } from '../services/tutor'
import { saveTutorImageOutput, saveTutorOutput } from '../services/tutorOutputs'
import PageHeader from '../components/PageHeader'
import Loading from '../components/Loading'
import ErrorMessage from '../components/ErrorMessage'

// 진행 중인 대화는 이 브라우저에 보관해 다른 화면에 다녀와도 이어집니다.
const CHAT_STORAGE = 'trafficlab:tutor-chat'

interface Material { key: string; group: '강의 자료' | '연구 자료'; label: string; text: string }
interface ImageResult { dataUrl: string; prompt: string; note: string }

function loadChat(): { selected: string[]; turns: ChatTurn[] } {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE)
    if (raw) return JSON.parse(raw)
  } catch { /* 무시 */ }
  return { selected: [], turns: [] }
}

const transcriptOf = (turns: ChatTurn[]) =>
  turns.map((t) => `${t.role === 'user' ? '교수' : '조교'}: ${t.text}`).join('\n\n')

export default function AdminTutorPage() {
  const { role, loading: authLoading } = useAuth()
  const isAdmin = role === 'admin'
  const materials = useAsync(async () => {
    if (!isAdmin) return [] as Material[]
    const [lectures, research] = await Promise.all([lectureService.list(), researchService.list()])
    return [
      ...lectures.map((l): Material => ({ key: `L:${l.id}`, group: '강의 자료', label: `${l.subject} · ${l.title}`, text: describeLecture(l) })),
      ...research.map((r): Material => ({ key: `R:${r.id}`, group: '연구 자료', label: `${r.category} · ${r.title}`, text: describeResearch(r) })),
    ]
  }, [isAdmin])

  const initial = useMemo(loadChat, [])
  const [selected, setSelected] = useState<Set<string>>(new Set(initial.selected))
  const [turns, setTurns] = useState<ChatTurn[]>(initial.turns)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedChat, setSavedChat] = useState(false)
  const [image, setImage] = useState<ImageResult | null>(null)
  const [imgBusy, setImgBusy] = useState<string | null>(null)
  const [imgError, setImgError] = useState<string | null>(null)
  const [savedImage, setSavedImage] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE, JSON.stringify({ selected: [...selected], turns }))
    } catch { /* 저장 공간 부족 등은 무시 */ }
  }, [selected, turns])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [turns, sending])

  if (authLoading) return <Loading />
  if (!isAdmin) return <Navigate to="/" replace />

  const all = materials.data ?? []
  const chosen = all.filter((m) => selected.has(m.key))
  const chosenTexts = chosen.map((m) => m.text)
  const hasKey = Boolean(getGeminiKey())

  const toggle = (key: string) =>
    setSelected((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n })

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    const q = input.trim()
    if (!q || sending) return
    if (chosen.length === 0) return setError('위에서 대화 근거 자료를 하나 이상 골라 주세요.')
    const next: ChatTurn[] = [...turns, { role: 'user', text: q }]
    setTurns(next)
    setInput('')
    setError(null)
    setSending(true)
    setSavedChat(false)
    try {
      const answer = await generateTutorChat(chatSystemPrompt(chosenTexts), next)
      setTurns([...next, { role: 'model', text: answer }])
    } catch (err) {
      setTurns(turns) // 실패한 질문은 대화에서 빼고 입력칸에 되돌립니다.
      setInput(q)
      setError(err instanceof Error ? err.message : '답변을 받지 못했습니다.')
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) void send()
  }

  const newChat = () => {
    if (turns.length > 0 && !window.confirm('지금 대화를 지우고 새 대화를 시작할까요? (근거 자료 선택은 유지됩니다)')) return
    setTurns([])
    setInput('')
    setError(null)
    setSavedChat(false)
    setImage(null)
    setImgError(null)
    setSavedImage(false)
  }

  const firstQuestion = turns.find((t) => t.role === 'user')?.text.slice(0, 40) ?? '대화'
  const materialsHeader = `대화 근거 자료:\n${chosen.map((m) => `- [${m.group}] ${m.label}`).join('\n')}`

  const saveChat = () => {
    try {
      saveTutorOutput({
        title: `[조교와 대화] ${firstQuestion}`,
        source: '조교와 대화',
        content: `${materialsHeader}\n\n${transcriptOf(turns)}`,
        model: GEMINI_TUTOR_MODEL,
      })
      setSavedChat(true)
    } catch {
      setError('브라우저 저장소에 저장하지 못했습니다.')
    }
  }

  const makeImage = async () => {
    setImgError(null)
    setImage(null)
    setSavedImage(false)
    try {
      setImgBusy('조교가 그림 지시문을 쓰는 중...')
      const req = imagePromptRequest(chosenTexts, transcriptOf(turns))
      const prompt = await generateTutorText(req.system, req.user)
      setImgBusy('이미지를 그리는 중... (30초~1분)')
      const { dataUrl, note } = await generateImage(prompt)
      setImage({ dataUrl, prompt, note })
    } catch (err) {
      setImgError(err instanceof Error ? err.message : '이미지를 만들지 못했습니다.')
    } finally {
      setImgBusy(null)
    }
  }

  const saveImage = async () => {
    if (!image) return
    try {
      await saveTutorImageOutput(
        {
          title: `[조교 이미지] ${firstQuestion}`,
          source: '조교와 대화',
          content: `${materialsHeader}\n\n이미지 지시문 (조교 작성):\n${image.prompt}`,
          model: GEMINI_IMAGE_MODEL,
        },
        image.dataUrl,
      )
      setSavedImage(true)
    } catch (err) {
      setImgError(err instanceof Error ? err.message : '이미지를 저장하지 못했습니다.')
    }
  }

  const hasAnswer = turns.some((t) => t.role === 'model')

  return (
    <div>
      <PageHeader title="조교와 대화" description="근거 자료를 고르고 질문하면 조교가 그 자료를 바탕으로 답합니다. 앞 대화도 기억합니다." />

      {!hasKey && (
        <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          Gemini API 키가 없습니다. <Link to="/admin/members" className="underline">멤버 관리 → Gemini API 설정</Link>에서 먼저 저장해 주세요.
        </p>
      )}

      {/* 대화 근거 자료 */}
      <section aria-labelledby="materials-title" className="card mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="materials-title" className="text-lg">대화 근거 자료 <span className="text-sm font-normal text-slate-600">({chosen.length}개 선택)</span></h2>
          <div className="flex gap-2">
            <button type="button" className="btn-outline" onClick={() => setSelected(new Set(all.map((m) => m.key)))} disabled={all.length === 0}>전체 선택</button>
            <button type="button" className="btn-outline" onClick={() => setSelected(new Set())} disabled={chosen.length === 0}>선택 해제</button>
          </div>
        </div>
        {materials.loading && !materials.data && <Loading />}
        {materials.error && <ErrorMessage message={materials.error} onRetry={materials.reload} />}
        {materials.data && all.length === 0 && <p className="text-sm text-slate-600">등록된 강의·연구 자료가 없습니다.</p>}
        {all.length > 0 && (
          <div className="grid max-h-64 gap-4 overflow-y-auto sm:grid-cols-2">
            {(['강의 자료', '연구 자료'] as const).map((g) => (
              <fieldset key={g}>
                <legend className="label">{g}</legend>
                <ul className="space-y-1">
                  {all.filter((m) => m.group === g).map((m) => (
                    <li key={m.key}>
                      <label className="flex cursor-pointer items-start gap-2 text-sm">
                        <input type="checkbox" className="mt-1" checked={selected.has(m.key)} onChange={() => toggle(m.key)} />
                        <span>{m.label}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">
          조교는 자료의 등록 정보(제목·설명·요약·태그·링크 이름)만 봅니다. 링크된 파일 내용은 보지 못합니다. 대화 중에 자료를 바꾸면 다음 질문부터 적용됩니다.
        </p>
      </section>

      {/* 버튼 줄 */}
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" className="btn-outline" onClick={newChat} disabled={sending || !!imgBusy}>새 대화</button>
        <button type="button" className="btn-outline" onClick={saveChat} disabled={!hasAnswer || sending || savedChat}>
          {savedChat ? 'Output에 저장됨 ✔' : 'Output에 저장'}
        </button>
        <button type="button" className="btn-outline" onClick={() => void makeImage()} disabled={!hasAnswer || sending || !!imgBusy || chosen.length === 0}>
          {imgBusy ? '이미지 생성 중...' : '이 대화로 이미지 자동 생성'}
        </button>
      </div>
      {savedChat && <p role="status" className="mb-4 text-sm text-green-700">대화를 저장했습니다. <Link to="/admin/members" className="underline">멤버 관리 → Output</Link>에서 볼 수 있습니다.</p>}

      {/* 대화 */}
      <section aria-label="대화 내용" className="card mb-4 space-y-4">
        {turns.length === 0 && !sending && (
          <p className="text-sm text-slate-500">근거 자료를 고른 뒤 아래에 질문을 입력하세요. 예: "이 자료로 2시간 수업을 한다면 어떤 순서가 좋을까요?"</p>
        )}
        {turns.map((t, i) => (
          <div key={i} className={t.role === 'user' ? 'ml-8 rounded-md bg-navy-50 p-3' : 'mr-8 rounded-md border border-amber-200 bg-amber-50 p-3'}>
            <p className="mb-1 text-xs font-semibold text-slate-600">{t.role === 'user' ? '교수님' : '조교'}</p>
            <div className="whitespace-pre-wrap text-sm leading-relaxed">{t.text}</div>
          </div>
        ))}
        {sending && <p role="status" className="text-sm text-slate-600">조교가 답을 쓰고 있습니다...</p>}
        <div ref={bottomRef} />
      </section>

      <form onSubmit={send} className="mb-8 space-y-2">
        <label htmlFor="chat-input" className="label">질문</label>
        <textarea
          id="chat-input"
          rows={3}
          className="input"
          placeholder="질문을 입력하세요 (Ctrl+Enter로 보내기)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={sending}
        />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button type="submit" className="btn-primary" disabled={sending || !input.trim()}>{sending ? '보내는 중...' : '보내기'}</button>
      </form>

      {/* 이미지 결과 */}
      {(imgBusy || imgError || image) && (
        <section aria-labelledby="image-title" className="card space-y-3">
          <h2 id="image-title" className="text-lg">대화로 만든 이미지</h2>
          {imgBusy && <p role="status" className="text-sm text-slate-600">{imgBusy}</p>}
          {imgError && <p role="alert" className="text-sm text-red-700">{imgError}</p>}
          {image && (
            <>
              <img src={image.dataUrl} alt="대화 내용을 바탕으로 만든 수업용 이미지" className="max-h-[560px] rounded-md border border-slate-200" />
              <details className="text-sm">
                <summary className="cursor-pointer text-slate-600">조교가 쓴 그림 지시문 보기</summary>
                <p className="mt-2 whitespace-pre-wrap text-slate-700">{image.prompt}</p>
              </details>
              <p className="text-xs text-slate-500">AI가 그린 그림이라 용어·수치·화살표 방향이 틀릴 수 있습니다. 수업에 쓰기 전에 꼭 확인해 주세요.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary" onClick={() => void saveImage()} disabled={savedImage}>
                  {savedImage ? 'Output에 저장됨 ✔' : 'Output에 저장'}
                </button>
                <a className="btn-outline" href={image.dataUrl} download={`조교이미지_${new Date().toISOString().slice(0, 10)}.${image.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png'}`}>내려받기</a>
                <button type="button" className="btn-outline" onClick={() => void makeImage()} disabled={!!imgBusy}>다시 그리기</button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
