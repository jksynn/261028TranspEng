import { useState } from 'react'
import { deleteTutorOutput, listTutorOutputs, type TutorOutput } from '../services/tutorOutputs'
import { formatDate } from '../utils/format'

const fileName = (o: TutorOutput) =>
  `${o.createdAt.slice(0, 10)}_${o.title.replace(/[\\/:*?"<>|[\]]/g, '').replace(/\s+/g, '_').slice(0, 60)}.txt`

function download(o: TutorOutput) {
  const text = `${o.title}\n저장: ${o.createdAt}\n모델: ${o.model}\n\n${o.content}\n`
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName(o)
  a.click()
  URL.revokeObjectURL(url)
}

// 관리자 페이지의 Output 목록 (저장된 조교 조언)
export default function TutorOutputs() {
  const [items, setItems] = useState<TutorOutput[]>(() => listTutorOutputs())
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const copy = async (o: TutorOutput) => {
    try {
      await navigator.clipboard.writeText(o.content)
      setCopiedId(o.id)
    } catch {
      window.alert('복사하지 못했습니다. 내용을 직접 선택해 복사해 주세요.')
    }
  }

  const remove = (o: TutorOutput) => {
    if (!window.confirm(`'${o.title}'을(를) 삭제할까요?`)) return
    deleteTutorOutput(o.id)
    setItems(listTutorOutputs())
  }

  return (
    <section aria-labelledby="outputs-title" className="card mb-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="outputs-title" className="text-lg">Output (저장된 조교 조언 {items.length}개)</h2>
        <button type="button" className="btn-outline" onClick={() => setItems(listTutorOutputs())}>새로고침</button>
      </div>
      <p className="text-sm text-slate-600">이 브라우저에만 저장됩니다. 오래 보관하려면 [txt 내려받기]로 파일을 받아 두세요.</p>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">아직 저장된 조언이 없습니다. 강의 자료·연구 자료 화면에서 [조교 조언]을 받은 뒤 [Output에 저장]을 누르세요.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((o) => (
            <li key={o.id} className="rounded-md border border-slate-200">
              <details>
                <summary className="cursor-pointer px-4 py-3 text-sm">
                  <span className="font-medium">{o.title}</span>
                  <span className="ml-2 text-slate-500">{formatDate(o.createdAt)}</span>
                </summary>
                <div className="border-t border-slate-200 px-4 py-3">
                  <div className="whitespace-pre-wrap text-sm leading-relaxed">{o.content}</div>
                  <p className="mt-2 text-xs text-slate-500">모델: {o.model}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-outline" onClick={() => void copy(o)}>{copiedId === o.id ? '복사됨 ✔' : '복사'}</button>
                    <button type="button" className="btn-outline" onClick={() => download(o)}>txt 내려받기</button>
                    <button type="button" className="btn-danger" onClick={() => remove(o)}>삭제</button>
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
