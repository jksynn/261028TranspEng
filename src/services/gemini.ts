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

// 대화 한 턴 (Gemini 형식: user = 교수, model = 조교)
export interface ChatTurn {
  role: 'user' | 'model'
  text: string
}

interface ResponsePart {
  text?: string
  inlineData?: { mimeType: string; data: string }
}

// Gemini generateContent 공통 호출. 키는 이 브라우저에 저장된 것을 씁니다.
async function callGemini(model: string, payload: object): Promise<ResponsePart[]> {
  const key = getGeminiKey()
  if (!key) throw new Error('Gemini API 키가 없습니다. 멤버 관리 화면 맨 위 [Gemini API 설정]에서 먼저 저장해 주세요.')
  let res: Response
  try {
    res = await fetch(`${API_BASE}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new Error('인터넷 연결 또는 브라우저 차단으로 Gemini에 요청하지 못했습니다.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = body?.error?.message ?? ''
    throw new Error(`Gemini 오류 (${res.status}) ${detail}`.trim())
  }
  return body?.candidates?.[0]?.content?.parts ?? []
}

// 조교 모델: 앞 대화 전체(history)를 함께 보내 이어서 답하게 합니다.
export async function generateTutorChat(systemText: string, history: ChatTurn[]): Promise<string> {
  const parts = await callGemini(GEMINI_TUTOR_MODEL, {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: history.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: { temperature: 0.3 },
  })
  const text = parts.map((p) => p.text ?? '').join('').trim()
  if (!text) throw new Error('Gemini가 빈 답변을 보냈습니다. 잠시 후 다시 시도해 주세요.')
  return text
}

// 조교 모델: 한 번 묻고 답 받기
export function generateTutorText(systemText: string, userText: string): Promise<string> {
  return generateTutorChat(systemText, [{ role: 'user', text: userText }])
}

// 조교 모델: JSON 으로 답 받기 (카드 문구 등)
export async function generateTutorJson<T>(systemText: string, userText: string): Promise<T> {
  const parts = await callGemini(GEMINI_TUTOR_MODEL, {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
  })
  const text = parts.map((p) => p.text ?? '').join('').trim()
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) as T
  } catch {
    throw new Error('조교 답변을 읽지 못했습니다. [문구 만들기]를 다시 눌러 주세요.')
  }
}

// 이미지 모델: 그림 한 장을 만들어 data URL 로 돌려줍니다.
// aspectRatio 를 모델이 받지 않으면 비율 지정 없이 한 번 더 시도합니다(비율은 지시문에도 적혀 있음).
export async function generateImage(prompt: string, aspectRatio?: '1:1' | '16:9'): Promise<{ dataUrl: string; note: string }> {
  const request = (withRatio: boolean) => callGemini(GEMINI_IMAGE_MODEL, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      ...(withRatio && aspectRatio ? { imageConfig: { aspectRatio } } : {}),
    },
  })
  let parts: ResponsePart[]
  try {
    parts = await request(true)
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (!aspectRatio || !/imageConfig|aspect/i.test(msg)) throw err
    parts = await request(false)
  }
  const img = parts.find((p) => p.inlineData?.data)
  if (!img?.inlineData) {
    const said = parts.map((p) => p.text ?? '').join(' ').trim()
    throw new Error(`이미지가 만들어지지 않았습니다.${said ? ` 모델 응답: ${said}` : ''}`)
  }
  return {
    dataUrl: `data:${img.inlineData.mimeType};base64,${img.inlineData.data}`,
    note: parts.map((p) => p.text ?? '').join(' ').trim(),
  }
}

export async function testGeminiConnection(key: string): Promise<ModelCheck[]> {
  return Promise.all([checkModel(key, GEMINI_TUTOR_MODEL), checkModel(key, GEMINI_IMAGE_MODEL)])
}
