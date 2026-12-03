// 조교 조언 저장소 (Output)
// 이 브라우저의 localStorage 에만 저장합니다. Firestore에는 올라가지 않습니다.

export interface TutorOutput {
  id: string
  title: string // 예: "[조교 조언] 강의 자료 · 교통류 이론 기초"
  source: string // 예: "강의 자료" / "연구 자료"
  content: string
  model: string
  createdAt: string
}

const STORAGE = 'trafficlab:tutor-outputs'

export function listTutorOutputs(): TutorOutput[] {
  try {
    const raw = localStorage.getItem(STORAGE)
    const items = raw ? (JSON.parse(raw) as TutorOutput[]) : []
    return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  } catch {
    return []
  }
}

function write(items: TutorOutput[]) {
  localStorage.setItem(STORAGE, JSON.stringify(items))
}

export function saveTutorOutput(input: Omit<TutorOutput, 'id' | 'createdAt'>): TutorOutput {
  const item: TutorOutput = {
    ...input,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  }
  write([...listTutorOutputs(), item])
  return item
}

export function deleteTutorOutput(id: string) {
  write(listTutorOutputs().filter((o) => o.id !== id))
}
