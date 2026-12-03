import { useState, type FormEvent } from 'react'
import {
  GEMINI_IMAGE_MODEL, GEMINI_TUTOR_MODEL, deleteGeminiKey, getGeminiKey, saveGeminiKey, testGeminiConnection,
  type ModelCheck,
} from '../services/gemini'

const mask = (key: string) => (key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`)

// 관리자 페이지 맨 위의 'Gemini API 설정' 칸
export default function GeminiSettings() {
  const [savedKey, setSavedKey] = useState<string | null>(() => getGeminiKey())
  const [input, setInput] = useState('')
  const [show, setShow] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [testing, setTesting] = useState(false)
  const [results, setResults] = useState<ModelCheck[] | null>(null)

  const handleSave = (e: FormEvent) => {
    e.preventDefault()
    const key = input.trim()
    if (!key) return setMessage({ text: 'API 키를 입력해 주세요.', error: true })
    try {
      saveGeminiKey(key)
      setSavedKey(key)
      setInput('')
      setResults(null)
      setMessage({ text: '이 브라우저에 저장했습니다.' })
    } catch {
      setMessage({ text: '브라우저 저장소에 저장하지 못했습니다. (사생활 보호 모드인지 확인해 주세요)', error: true })
    }
  }

  const handleTest = async () => {
    const key = input.trim() || savedKey
    if (!key) return setMessage({ text: '먼저 API 키를 입력하거나 저장해 주세요.', error: true })
    setTesting(true)
    setMessage(null)
    setResults(null)
    const r = await testGeminiConnection(key)
    setResults(r)
    setTesting(false)
  }

  const handleDelete = () => {
    if (!window.confirm('이 브라우저에 저장된 Gemini API 키를 삭제할까요?')) return
    deleteGeminiKey()
    setSavedKey(null)
    setInput('')
    setResults(null)
    setMessage({ text: '키를 삭제했습니다.' })
  }

  return (
    <section aria-labelledby="gemini-title" className="card mb-8 space-y-4">
      <div>
        <h2 id="gemini-title" className="text-lg">Gemini API 설정</h2>
        <p className="mt-1 text-sm text-slate-600">
          키는 <strong>지금 쓰는 이 브라우저에만</strong> 저장되며 사이트 코드나 Firestore에는 올라가지 않습니다.
          다른 컴퓨터·브라우저에서는 다시 입력해야 합니다.
        </p>
      </div>

      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div><dt className="font-semibold text-slate-700">저장 상태</dt><dd>{savedKey ? `저장됨 (${mask(savedKey)})` : '저장된 키 없음'}</dd></div>
        <div><dt className="font-semibold text-slate-700">조교 모델</dt><dd><code>{GEMINI_TUTOR_MODEL}</code></dd></div>
        <div><dt className="font-semibold text-slate-700">이미지 모델</dt><dd><code>{GEMINI_IMAGE_MODEL}</code></dd></div>
      </dl>

      <form onSubmit={handleSave} className="space-y-3">
        <div>
          <label htmlFor="gemini-key" className="label">API 키</label>
          <div className="flex gap-2">
            <input
              id="gemini-key"
              type={show ? 'text' : 'password'}
              className="input"
              autoComplete="off"
              spellCheck={false}
              placeholder={savedKey ? '새 키로 바꾸려면 입력' : 'AIza로 시작하는 키를 붙여 넣으세요'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="button" className="btn-outline shrink-0" onClick={() => setShow((v) => !v)} aria-pressed={show}>
              {show ? '숨기기' : '보기'}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary">저장</button>
          <button type="button" className="btn-outline" onClick={() => void handleTest()} disabled={testing}>
            {testing ? '테스트 중...' : '연결 테스트'}
          </button>
          <button type="button" className="btn-danger" onClick={handleDelete} disabled={!savedKey}>키 삭제</button>
        </div>
      </form>

      {message && (
        <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>
          {message.text}
        </p>
      )}
      {results && (
        <ul role="status" className="space-y-1 text-sm">
          {results.map((r) => (
            <li key={r.model} className={r.ok ? 'text-green-700' : 'text-red-700'}>
              {r.ok ? '✔' : '✖'} <code>{r.model}</code>: {r.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
