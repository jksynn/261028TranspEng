// 조교 결과물 저장소 (Output)
// 모두 이 브라우저에만 저장합니다. Firestore에는 올라가지 않습니다.
// - 글: localStorage
// - 이미지: 크기가 커서 브라우저 IndexedDB (localStorage는 약 5MB 제한)

export interface TutorOutput {
  id: string
  title: string // 예: "[조교 조언] 강의 자료 · 교통류 이론 기초"
  source: string // 예: "강의 자료" / "연구 자료" / "조교와 대화"
  content: string
  model: string
  hasImage?: boolean // true면 이미지가 IndexedDB 에 같은 id 로 저장됨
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

export async function saveTutorImageOutput(
  input: Omit<TutorOutput, 'id' | 'createdAt' | 'hasImage'>,
  dataUrl: string,
): Promise<TutorOutput> {
  const item = saveTutorOutput({ ...input, hasImage: true })
  try {
    await putImage(item.id, dataUrl)
  } catch {
    write(listTutorOutputs().filter((o) => o.id !== item.id))
    throw new Error('브라우저에 이미지를 저장하지 못했습니다. 저장 공간이 부족하면 [내려받기]로 파일을 받아 두세요.')
  }
  return item
}

export function deleteTutorOutput(id: string) {
  write(listTutorOutputs().filter((o) => o.id !== id))
  void deleteImage(id).catch(() => undefined)
}

// ---------- 이미지 (IndexedDB) ----------
const DB_NAME = 'trafficlab-tutor'
const IMG_STORE = 'images'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(IMG_STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(IMG_STORE, mode)
    const req = fn(tx.objectStore(IMG_STORE))
    tx.oncomplete = () => { db.close(); resolve(req.result as T) }
    tx.onerror = () => { db.close(); reject(tx.error) }
  })
}

const putImage = (id: string, dataUrl: string) => withStore<void>('readwrite', (s) => s.put(dataUrl, id))
const deleteImage = (id: string) => withStore<void>('readwrite', (s) => s.delete(id))
export const getTutorImage = (id: string) => withStore<string | undefined>('readonly', (s) => s.get(id))
