import { lectureService, researchService } from '../services'
import { useAsync } from '../hooks/useAsync'
import { describeLecture, describeResearch } from '../services/tutor'
import Loading from './Loading'
import ErrorMessage from './ErrorMessage'

// 조교에게 줄 근거 자료 (강의 + 연구)
export interface Material { key: string; group: '강의 자료' | '연구 자료'; label: string; text: string }

export function useTutorMaterials(enabled: boolean) {
  return useAsync(async () => {
    if (!enabled) return [] as Material[]
    const [lectures, research] = await Promise.all([lectureService.list(), researchService.list()])
    return [
      ...lectures.map((l): Material => ({ key: `L:${l.id}`, group: '강의 자료', label: `${l.subject} · ${l.title}`, text: describeLecture(l) })),
      ...research.map((r): Material => ({ key: `R:${r.id}`, group: '연구 자료', label: `${r.category} · ${r.title}`, text: describeResearch(r) })),
    ]
  }, [enabled])
}

interface Props {
  title: string
  materials: ReturnType<typeof useTutorMaterials>
  selected: Set<string>
  onChange: (next: Set<string>) => void
  note?: string
}

// 근거 자료 체크박스 목록
export default function MaterialPicker({ title, materials, selected, onChange, note }: Props) {
  const all = materials.data ?? []
  const count = all.filter((m) => selected.has(m.key)).length
  const toggle = (key: string) => {
    const n = new Set(selected)
    if (n.has(key)) n.delete(key); else n.add(key)
    onChange(n)
  }
  const id = `mp-${title.replace(/\s+/g, '-')}`

  return (
    <section aria-labelledby={id} className="card mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-lg">{title} <span className="text-sm font-normal text-slate-600">({count}개 선택)</span></h2>
        <div className="flex gap-2">
          <button type="button" className="btn-outline" onClick={() => onChange(new Set(all.map((m) => m.key)))} disabled={all.length === 0}>전체 선택</button>
          <button type="button" className="btn-outline" onClick={() => onChange(new Set())} disabled={count === 0}>선택 해제</button>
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
      {note && <p className="mt-3 text-xs text-slate-500">{note}</p>}
    </section>
  )
}
