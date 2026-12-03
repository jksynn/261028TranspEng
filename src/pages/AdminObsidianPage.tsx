import { useState, type ChangeEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { lectureService } from '../services'
import type { Lecture, LectureInput, LinkItem } from '../types'
import PageHeader from '../components/PageHeader'
import Loading from '../components/Loading'

// Obsidian 보관함 노트를 사이트 강의 자료로 올립니다 (관리자 전용).
// 1) 컴퓨터에서 scripts/obsidian-publish.mjs 로 obsidian-upload.json 을 만듭니다.
// 2) 이 화면에서 파일을 열어 미리 보고, 고른 것만 교수님 로그인으로 올립니다.
// 같은 노트(sourceNote)로 이미 올린 자료가 있으면 새로 만들지 않고 고칩니다.

interface UploadItem {
  sourceNote: string
  title: string
  subject: string
  description: string
  links: LinkItem[]
  myView?: boolean // 1_나의관점 노트: 교수님이 직접 체크해야만 올라감
}

type Status = 'new' | 'update' | 'same'
interface Row extends UploadItem { status: Status; existing?: Lecture }
type Result = { ok: boolean; message: string }

const sameLinks = (a: LinkItem[], b: LinkItem[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

function toRows(items: UploadItem[], lectures: Lecture[]): Row[] {
  const bySource = new Map(lectures.filter((l) => l.sourceNote).map((l) => [l.sourceNote as string, l]))
  return items.map((it) => {
    const ex = bySource.get(it.sourceNote)
    if (!ex) return { ...it, status: 'new' }
    const same = ex.title === it.title && ex.subject === it.subject && ex.description === it.description && sameLinks(ex.links, it.links)
    return { ...it, status: same ? 'same' : 'update', existing: ex }
  })
}

const STATUS_LABEL: Record<Status, string> = { new: '새로 만들기', update: '고치기 (이미 올린 자료)', same: '변경 없음' }

export default function AdminObsidianPage() {
  const { role, loading: authLoading } = useAuth()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [fileInfo, setFileInfo] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Record<string, Result>>({})

  if (authLoading) return <Loading />
  if (role !== 'admin') return <Navigate to="/" replace />

  const openFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setResults({})
    try {
      const data = JSON.parse(await file.text())
      if (data?.kind !== 'obsidian-upload' || !Array.isArray(data.items)) throw new Error('obsidian-upload.json 형식이 아닙니다.')
      const items = (data.items as UploadItem[]).filter((i) => i && i.sourceNote && i.title)
      const next = toRows(items, await lectureService.list())
      setRows(next)
      setFileInfo(`${file.name} · 노트 ${items.length}개 · 만든 때 ${String(data.createdAt ?? '').slice(0, 16).replace('T', ' ')}`)
      // 기본 선택: 바뀐 것만. '내 관점' 노트는 절대 미리 선택하지 않습니다.
      setSelected(new Set(next.filter((r) => r.status !== 'same' && !r.myView).map((r) => r.sourceNote)))
    } catch (err) {
      setRows(null)
      setError(err instanceof Error ? err.message : '파일을 읽지 못했습니다.')
    }
  }

  const toggle = (r: Row) => {
    const on = !selected.has(r.sourceNote)
    if (on && r.myView && !window.confirm(`'${r.title}'은(는) '내 관점' 노트입니다. 공개 강의 자료로 올리는 것을 허락하시나요?`)) return
    const n = new Set(selected)
    if (on) n.add(r.sourceNote); else n.delete(r.sourceNote)
    setSelected(n)
  }

  const chosen = (rows ?? []).filter((r) => selected.has(r.sourceNote))

  const upload = async () => {
    if (chosen.length === 0) return
    if (!window.confirm(`${chosen.length}개를 강의 자료로 올립니다. 강의 자료는 로그인하지 않은 방문자도 볼 수 있습니다. 진행할까요?`)) return
    setBusy(true)
    const res: Record<string, Result> = {}
    for (const r of chosen) {
      const input: LectureInput = { subject: r.subject, title: r.title, description: r.description, links: r.links, sourceNote: r.sourceNote }
      try {
        if (r.existing) await lectureService.update(r.existing.id, input)
        else await lectureService.create(input)
        res[r.sourceNote] = { ok: true, message: r.existing ? '고침' : '올림' }
      } catch (err) {
        res[r.sourceNote] = { ok: false, message: err instanceof Error ? err.message : '실패' }
      }
      setResults({ ...res })
    }
    // 올린 뒤 상태를 다시 계산 (다시 누르면 중복 없이 '변경 없음'으로 보임)
    try {
      const items: UploadItem[] = (rows ?? []).map(({ sourceNote, title, subject, description, links, myView }) => ({ sourceNote, title, subject, description, links, myView }))
      const fresh = toRows(items, await lectureService.list())
      setRows(fresh)
      setSelected(new Set())
    } catch { /* 목록 새로고침 실패는 무시 */ }
    setBusy(false)
  }

  const okCount = Object.values(results).filter((r) => r.ok).length
  const failCount = Object.values(results).filter((r) => !r.ok).length

  return (
    <div>
      <PageHeader title="Obsidian 올리기" description="Obsidian 보관함 노트를 미리 보고, 고른 것만 강의 자료로 올립니다." />

      <section className="card mb-6 space-y-3">
        <h2 className="text-lg">1. 올리기 파일 열기</h2>
        <p className="text-sm text-slate-600">
          컴퓨터에서 만든 <code>obsidian-upload.json</code> 을 고르세요. 파일을 열기만 해서는 아무것도 올라가지 않습니다.
        </p>
        <input type="file" accept=".json,application/json" onChange={(e) => void openFile(e)} aria-label="올리기 파일 선택" />
        {fileInfo && <p className="text-sm text-slate-700">{fileInfo}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </section>

      {rows && (
        <section className="card space-y-4">
          <h2 className="text-lg">2. 미리 보고 고르기</h2>
          <p role="note" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
            강의 자료는 <strong>누구나 볼 수 있습니다</strong>. 올리기 전에 내용을 펼쳐 확인해 주세요.
            '내 관점' 노트는 직접 체크하고 허락하셔야만 올라갑니다.
          </p>

          <ul className="space-y-2">
            {rows.map((r) => {
              const res = results[r.sourceNote]
              return (
                <li key={r.sourceNote} className="rounded-md border border-slate-200">
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selected.has(r.sourceNote)}
                      onChange={() => toggle(r)}
                      disabled={busy}
                      aria-label={`${r.title} 올리기`}
                    />
                    <span className="font-medium">{r.title}</span>
                    <span className="tag">{r.subject}</span>
                    <span className={`text-xs ${r.status === 'same' ? 'text-slate-500' : 'text-navy-700'}`}>{STATUS_LABEL[r.status]}</span>
                    {r.myView && <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">내 관점 · 허락 필요</span>}
                    {res && <span className={`text-xs ${res.ok ? 'text-green-700' : 'text-red-700'}`}>{res.ok ? `✔ ${res.message}` : `✖ ${res.message}`}</span>}
                  </div>
                  <details className="border-t border-slate-200 px-4 py-2">
                    <summary className="cursor-pointer text-sm text-slate-600">내용 미리 보기 · {r.sourceNote}</summary>
                    <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{r.description}</div>
                    {r.links.length > 0 && (
                      <ul className="mt-2 text-sm">
                        {r.links.map((l) => <li key={l.url}>🔗 {l.label} — <span className="break-all text-slate-500">{l.url}</span></li>)}
                      </ul>
                    )}
                  </details>
                </li>
              )
            })}
          </ul>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={() => void upload()} disabled={busy || chosen.length === 0}>
              {busy ? '올리는 중...' : `선택한 ${chosen.length}개 올리기`}
            </button>
            {(okCount > 0 || failCount > 0) && (
              <p role="status" className="text-sm">{okCount}개 완료{failCount ? `, ${failCount}개 실패` : ''}. 강의 자료 메뉴에서 확인하세요.</p>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
