import { useState } from 'react'
import { Link } from 'react-router-dom'
import { GEMINI_TUTOR_MODEL, generateTutorText } from '../services/gemini'
import { saveTutorOutput } from '../services/tutorOutputs'
import type { TutorPrompt } from '../services/tutor'

interface Props {
  buttonLabel: string // 예: '조교 조언'
  outputTitle: string // Output에 저장될 제목
  source: string // '강의 자료' / '연구 자료'
  materials?: string[] // 근거 자료 번호 ('L:<id>' / 'R:<id>')
  buildPrompt: () => Promise<TutorPrompt>
  primary?: boolean
}

// [조교 조언] 버튼 + 결과 창 + [Output에 저장]
export default function TutorAdvice({ buttonLabel, outputTitle, source, materials, buildPrompt, primary }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const run = async () => {
    setOpen(true)
    setLoading(true)
    setError(null)
    setText(null)
    setSaved(false)
    try {
      const p = await buildPrompt()
      setText(await generateTutorText(p.system, p.user))
    } catch (err) {
      setError(err instanceof Error ? err.message : '조언을 받지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }

  const save = () => {
    if (!text) return
    try {
      saveTutorOutput({ title: outputTitle, source, materials, content: text, model: GEMINI_TUTOR_MODEL })
      setSaved(true)
    } catch {
      setError('브라우저 저장소에 저장하지 못했습니다.')
    }
  }

  return (
    <div>
      <button
        type="button"
        className={primary ? 'btn-primary' : 'btn-outline'}
        onClick={() => void run()}
        disabled={loading}
      >
        {loading ? '조교가 검토 중...' : buttonLabel}
      </button>

      {open && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-4" role="region" aria-label={`${buttonLabel} 결과`}>
          {loading && <p className="text-sm text-slate-700" role="status">조교가 자료를 검토하고 있습니다. 10~30초쯤 걸릴 수 있습니다.</p>}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}{' '}
              {error.includes('API 키가 없습니다') && <Link to="/admin/members" className="underline">설정하러 가기</Link>}
            </p>
          )}
          {text && (
            <>
              <p className="mb-2 text-xs text-slate-600">
                조교({GEMINI_TUTOR_MODEL})가 등록 정보(제목·설명·요약·링크 이름)만 보고 쓴 조언입니다. 링크된 파일 내용은 보지 못했습니다.
              </p>
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{text}</div>
            </>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {text && (
              <button type="button" className="btn-primary" onClick={save} disabled={saved}>
                {saved ? 'Output에 저장됨 ✔' : 'Output에 저장'}
              </button>
            )}
            {!loading && (text || error) && <button type="button" className="btn-outline" onClick={() => void run()}>다시 요청</button>}
            <button type="button" className="btn-outline" onClick={() => setOpen(false)} disabled={loading}>닫기</button>
          </div>
          {saved && <p role="status" className="mt-2 text-sm text-green-700">저장했습니다. <Link to="/admin/members" className="underline">멤버 관리 → Output</Link>에서 볼 수 있습니다.</p>}
        </div>
      )}
    </div>
  )
}
