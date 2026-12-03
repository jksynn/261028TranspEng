import { useEffect, useState } from 'react'
import { deleteTutorOutput, exportTutorOutputs, getTutorImage, listTutorOutputs, type TutorOutput } from '../services/tutorOutputs'
import { formatDate } from '../utils/format'

// 저장된 이미지 (펼쳤을 때만 IndexedDB 에서 불러옴)
function OutputImage({ o }: { o: TutorOutput }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    getTutorImage(o.id).then((d) => setSrc(d ?? null)).catch(() => setSrc(null))
  }, [o.id])
  if (src === undefined) return <p className="text-sm text-slate-500">이미지를 불러오는 중...</p>
  if (src === null) return <p className="text-sm text-red-700">이 브라우저에서 이미지를 찾을 수 없습니다.</p>
  const ext = src.startsWith('data:image/jpeg') ? 'jpg' : 'png'
  return (
    <div className="mb-3">
      <img src={src} alt={o.title} className="max-h-[480px] rounded-md border border-slate-200" />
      <a href={src} download={`${o.createdAt.slice(0, 10)}_조교이미지.${ext}`} className="btn-outline mt-2">이미지 내려받기</a>
    </div>
  )
}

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

// 관리자 페이지의 Output 목록 (저장된 조교 결과물)
// 다른 화면에서 새로 저장했을 때 목록을 갱신하려면 부모가 key 를 바꿔 주면 됩니다.
export default function TutorOutputs() {
  const [items, setItems] = useState<TutorOutput[]>(() => listTutorOutputs())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [openIds, setOpenIds] = useState<Set<string>>(new Set())

  const copy = async (o: TutorOutput) => {
    try {
      await navigator.clipboard.writeText(o.content)
      setCopiedId(o.id)
    } catch {
      window.alert('복사하지 못했습니다. 내용을 직접 선택해 복사해 주세요.')
    }
  }

  const [exportMsg, setExportMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  // Output 전체(글 + 이미지)를 JSON 파일 하나로 내려받기 → Obsidian 보관함 가져오기에 사용
  const exportAll = async () => {
    setExporting(true)
    setExportMsg(null)
    try {
      const { blob, count, missingImages } = await exportTutorOutputs()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'trafficlab-outputs.json'
      a.click()
      URL.revokeObjectURL(url)
      setExportMsg(`${count}개를 trafficlab-outputs.json 으로 내려받았습니다.${missingImages ? ` (이미지 ${missingImages}개는 이 브라우저에서 찾지 못해 빠졌습니다)` : ''}`)
    } catch {
      setExportMsg('내보내지 못했습니다. 다시 시도해 주세요.')
    } finally {
      setExporting(false)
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
        <h2 id="outputs-title" className="text-lg">Output (저장된 조교 결과물 {items.length}개)</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-outline" onClick={() => void exportAll()} disabled={exporting || items.length === 0}>
            {exporting ? '내보내는 중...' : 'Output 전체 내보내기'}
          </button>
          <button type="button" className="btn-outline" onClick={() => setItems(listTutorOutputs())}>새로고침</button>
        </div>
      </div>
      <p className="text-sm text-slate-600">이 브라우저에만 저장됩니다. 오래 보관하려면 [txt 내려받기]로 파일을 받아 두세요. [Output 전체 내보내기]는 글과 이미지를 파일 하나로 받아 Obsidian 보관함으로 가져올 때 씁니다.</p>
      {exportMsg && <p role="status" className="text-sm text-green-700">{exportMsg}</p>}
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">아직 저장된 결과물이 없습니다. 강의·연구 자료의 [조교 조언]이나 [조교와 대화]에서 [Output에 저장]을 누르세요.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((o) => (
            <li key={o.id} className="rounded-md border border-slate-200">
              <details onToggle={(e) => {
                const isOpen = (e.currentTarget as HTMLDetailsElement).open
                setOpenIds((s) => { const n = new Set(s); if (isOpen) n.add(o.id); else n.delete(o.id); return n })
              }}>
                <summary className="cursor-pointer px-4 py-3 text-sm">
                  <span className="font-medium">{o.hasImage && '🖼 '}{o.title}</span>
                  <span className="ml-2 text-slate-500">{formatDate(o.createdAt)}</span>
                </summary>
                <div className="border-t border-slate-200 px-4 py-3">
                  {o.hasImage && openIds.has(o.id) && <OutputImage o={o} />}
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
