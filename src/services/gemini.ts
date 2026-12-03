// Gemini API 설정 (관리자 전용)
// API 키는 이 브라우저의 localStorage 에만 저장합니다.
// 사이트 코드·Firestore·Netlify 환경변수 어디에도 들어가지 않습니다.

export const GEMINI_TUTOR_MODEL = 'gemini-3.5-flash-lite' // 조교 모델
export const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image' // 이미지 모델

const KEY_STORAGE = 'trafficlab:gemini-api-key'
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

export function getGeminiKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE)
  } catch {
    return null
  }
}

export function saveGeminiKey(key: string): void {
  localStorage.setItem(KEY_STORAGE, key.trim())
}

export function deleteGeminiKey(): void {
  localStorage.removeItem(KEY_STORAGE)
}

export interface ModelCheck {
  model: string
  ok: boolean
  message: string
}

// 모델 정보만 조회합니다(글 생성 없음 → 사용량이 거의 들지 않음).
async function checkModel(key: string, model: string): Promise<ModelCheck> {
  try {
    const res = await fetch(`${API_BASE}/models/${model}`, {
      headers: { 'x-goog-api-key': key },
    })
    if (res.ok) return { model, ok: true, message: '연결됨' }
    let detail = ''
    try {
      const body = await res.json()
      detail = body?.error?.message ?? ''
    } catch {
      // 본문이 JSON이 아니면 무시
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return { model, ok: false, message: `API 키가 올바르지 않거나 권한이 없습니다. (${res.status}) ${detail}`.trim() }
    }
    if (res.status === 404) {
      return { model, ok: false, message: `모델 이름을 찾을 수 없습니다. (404) ${detail}`.trim() }
    }
    return { model, ok: false, message: `오류 ${res.status} ${detail}`.trim() }
  } catch {
    return { model, ok: false, message: '인터넷 연결 또는 브라우저 차단으로 요청하지 못했습니다.' }
  }
}

// 조교 모델로 글을 생성합니다. 키는 이 브라우저에 저장된 것을 씁니다.
export async function generateTutorText(systemText: string, userText: string): Promise<string> {
  const key = getGeminiKey()
  if (!key) throw new Error('Gemini API 키가 없습니다. 멤버 관리 화면 맨 위 [Gemini API 설정]에서 먼저 저장해 주세요.')
  let res: Response
  try {
    res = await fetch(`${API_BASE}/models/${GEMINI_TUTOR_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.3 },
      }),
    })
  } catch {
    throw new Error('인터넷 연결 또는 브라우저 차단으로 Gemini에 요청하지 못했습니다.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = body?.error?.message ?? ''
    throw new Error(`Gemini 오류 (${res.status}) ${detail}`.trim())
  }
  const parts: { text?: string }[] = body?.candidates?.[0]?.content?.parts ?? []
  const text = parts.map((p) => p.text ?? '').join('').trim()
  if (!text) throw new Error('Gemini가 빈 답변을 보냈습니다. 잠시 후 다시 시도해 주세요.')
  return text
}

export async function testGeminiConnection(key: string): Promise<ModelCheck[]> {
  return Promise.all([checkModel(key, GEMINI_TUTOR_MODEL), checkModel(key, GEMINI_IMAGE_MODEL)])
}
