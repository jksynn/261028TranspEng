// 조교(Gemini) 프롬프트 만들기
// 조교는 학생이 아니라 교수에게 조언합니다.
import type { Lecture, Research } from '../types'
import { lectureService, researchService } from '.'

export interface TutorPrompt {
  system: string
  user: string
}

const SYSTEM = `당신은 교통공학 교수를 돕는 강의 조교입니다. 조언을 받는 사람은 학생이 아니라 교수입니다. 교수에게 존댓말로, 간결하고 실무적으로 조언하세요.

반드시 지킬 규칙:
1. 자료에 대한 사실(무엇을 다루는지, 어떤 내용이 들어 있는지)은 아래에 주어진 정보(제목·설명·요약·저자·태그·링크 이름)만 근거로 말하세요.
2. 링크된 파일(PDF·슬라이드 등)의 실제 내용은 볼 수 없습니다. 주어진 정보로 알 수 없는 내용은 지어내지 말고 그 자리에 '확인 필요'라고 쓰세요.
3. 보강 예시나 연결 아이디어처럼 교수에게 '제안'하는 내용은 자료에 있는 사실과 섞이지 않게 문장 끝에 '(제안)'을 붙이세요.
4. 다른 자료와의 연결은 아래 '사이트 전체 자료 목록'에 실제로 있는 자료 제목만 인용하세요. 목록에 없는 자료를 만들어내지 마세요.
5. 마크다운 기호(#, *, **, 표)를 쓰지 말고, 번호 제목과 '- ' 글머리만 쓰는 일반 텍스트로 답하세요.`

const linksText = (links: { label: string; url: string }[]) =>
  links.length ? links.map((l) => `  - ${l.label} (${l.url})`).join('\n') : '  - (링크 없음)'

export const describeLecture = (l: Lecture) =>
  `[강의 자료]
과목: ${l.subject}
제목: ${l.title}
설명: ${l.description || '(설명 없음)'}
링크:
${linksText(l.links)}`

export const describeResearch = (r: Research) =>
  `[연구 자료]
분류: ${r.category}
제목: ${r.title}
저자: ${r.authors.join(', ') || '(없음)'}
요약: ${r.summary || '(요약 없음)'}
태그: ${r.tags.join(', ') || '(없음)'}
링크:
${linksText(r.links)}`

const shortLine = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s)

// 다른 자료와의 연결을 찾기 위한 사이트 전체 목록 (강의 + 연구)
async function catalog(): Promise<string> {
  const [lectures, research] = await Promise.all([
    lectureService.list().catch(() => [] as Lecture[]),
    researchService.list().catch(() => [] as Research[]),
  ])
  const lines = [
    ...lectures.map((l) => `- [강의·${l.subject}] ${l.title}${l.description ? ` — ${shortLine(l.description)}` : ''}`),
    ...research.map((r) => `- [연구·${r.category}] ${r.title}${r.summary ? ` — ${shortLine(r.summary)}` : ''}`),
  ]
  return lines.length ? lines.join('\n') : '(등록된 자료 없음)'
}

const ITEM_FORMAT = `아래 형식으로 답하세요.
1. 자료의 핵심
2. 학생들이 막힐 지점
3. 보강할 예시
4. 다른 자료와의 연결
5. 확인 필요 사항 (주어진 정보만으로는 판단할 수 없어 교수님이 직접 확인하실 것)`

export async function itemAdvicePrompt(materialText: string): Promise<TutorPrompt> {
  return {
    system: SYSTEM,
    user: `교수님이 이 자료 하나에 대한 조언을 요청했습니다.

=== 조언 대상 자료 ===
${materialText}

=== 사이트 전체 자료 목록 (연결 찾기용) ===
${await catalog()}

${ITEM_FORMAT}`,
  }
}

// ---------- 조교와 대화 ----------
export function chatSystemPrompt(materialsText: string[]): string {
  return `당신은 교통공학 교수를 돕는 강의 조교입니다. 대화 상대는 학생이 아니라 교수입니다. 교수에게 존댓말로, 간결하고 실무적으로 답하세요.

반드시 지킬 규칙:
1. 아래 '대화 근거 자료'를 바탕으로 답하세요. 자료에 대한 사실은 주어진 정보(제목·설명·요약·저자·태그·링크 이름)에 있는 것만 말하세요.
2. 링크된 파일(PDF·슬라이드 등)의 실제 내용은 볼 수 없습니다. 근거 자료로 알 수 없는 내용은 지어내지 말고 '확인 필요'라고 쓰세요.
3. 근거 자료 밖의 일반적인 교통공학 지식이나 아이디어를 보탤 때는 문장 끝에 '(제안)'을 붙여 자료의 사실과 구분하세요.
4. 근거 자료에 없는 자료·논문·수치·출처를 만들어내지 마세요.
5. 앞 대화를 기억하고 이어서 답하세요.
6. 마크다운 기호(#, *, **, 표)를 쓰지 말고, 번호와 '- ' 글머리만 쓰는 일반 텍스트로 답하세요.

=== 대화 근거 자료 (${materialsText.length}개) ===
${materialsText.join('\n\n')}`
}

// 대화 내용을 바탕으로 이미지 모델에 줄 지시문(영어)을 조교 모델이 작성합니다.
export function imagePromptRequest(materialsText: string[], transcript: string): TutorPrompt {
  return {
    system: `You write prompts for an image-generation model. The image will be used by a transportation engineering professor as a teaching visual (diagram, schematic, or illustration) for university students.
Rules:
- Base the image only on the concepts in the conversation and source materials below. Do not invent data, numbers, formulas, or results that are not there.
- Prefer a clean, flat, educational diagram style with a white background.
- Keep text inside the image to a minimum: at most a few short English labels. No long sentences, no Korean text (it renders poorly).
- Output only the image prompt itself, in English, 80-150 words, with no preface.`,
    user: `=== Source materials ===
${materialsText.join('\n\n')}

=== Conversation (professor and teaching assistant, in Korean) ===
${transcript}

Write one image prompt that visualizes the main concept discussed most recently in this conversation.`,
  }
}

export async function overallAdvicePrompt(sectionName: string, materialsText: string[]): Promise<TutorPrompt> {
  return {
    system: SYSTEM,
    user: `교수님이 '${sectionName}' 목록 전체의 구성에 대한 조언을 요청했습니다.

=== '${sectionName}' 목록의 모든 자료 (${materialsText.length}개) ===
${materialsText.join('\n\n') || '(등록된 자료 없음)'}

=== 사이트 전체 자료 목록 (다른 메뉴와의 연결 찾기용) ===
${await catalog()}

아래 형식으로 답하세요.
1. 전체 구성 요약 (각 자료의 핵심을 한 줄씩)
2. 빠지거나 겹치는 주제
3. 권장 학습 순서
4. 학생들이 막힐 구간
5. 보강할 예시
6. 자료 사이의 연결 (다른 메뉴의 자료 포함)
7. 확인 필요 사항`,
  }
}
