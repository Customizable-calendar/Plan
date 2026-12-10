import type { AiRequest } from '@noteapp/ai-client';
import type { Template } from '@noteapp/shared';

// 줄글로 막 쓴 글을 세션 문서로 만들어요. 세션의 「새 세션」, 미완성 세션의 「양식 고르기」에서 와요.
// 1. 양식 고르기: AI가 양식 목록에서 글에 맞는 것 하나를 골라요. AI를 못 쓰면 단어 규칙으로 골라요.
// 2. 초안 쓰기: 고른 양식의 섹션 제목(##)대로 글을 정리해요. 양식은 사용자가 바꿀 수 있어요.

/** AI에게 양식 하나를 고르게 하는 요청. 답은 { templateId } JSON이에요. */
export function buildPickTemplateRequest(text: string, list: Template[]): AiRequest {
  return {
    system: [
      '당신은 사용자가 막 쓴 글에 가장 맞는 문서 양식을 고르는 도우미예요.',
      '아래 양식 중 하나의 id만 골라 JSON으로 답해요. 애매하면 blog를 골라요.',
      list.map((t) => `- ${t.id}: ${t.name}. ${t.description}`).join('\n'),
    ].join('\n\n'),
    prompt: `막 쓴 글:\n${text.trim()}`,
    json: {
      type: 'object',
      additionalProperties: false,
      required: ['templateId'],
      properties: { templateId: { type: 'string', enum: list.map((t) => t.id) } },
    },
    maxTokens: 100,
  };
}

/** AI 답에서 양식을 찾아요. 못 찾으면 null */
export function parsePickedTemplate(raw: string, list: Template[]): Template | null {
  const id =
    raw.match(/"templateId"\s*:\s*"([^"]+)"/)?.[1] ??
    list.find((t) => raw.trim() === t.id)?.id;
  return list.find((t) => t.id === id) ?? null;
}

// AI를 못 쓸 때 쓰는 단어 규칙. 앞에 있는 규칙이 먼저예요(회의에서 맛집 얘기가 나와도 회의록).
const RULES: { templateId: string; words: RegExp }[] = [
  { templateId: 'meeting-notes', words: /회의|미팅|안건|논의|결정 사항|참석/ },
  { templateId: 'research-paper', words: /논문|연구|실험|가설|선행 연구/ },
  { templateId: 'study-log', words: /공부|복습|시험|강의|문제집|암기/ },
  { templateId: 'it-review', words: /언박싱|스펙|아이폰|갤럭시|맥북|노트북|태블릿|이어폰|키보드/ },
  { templateId: 'travel-log', words: /여행|숙소|호텔|비행기|공항|관광|투어|렌트카/ },
  { templateId: 'food-review', words: /맛집|식당|카페|메뉴|웨이팅|먹었|맛있|파스타|브런치|디저트/ },
  { templateId: 'personal-branding', words: /브랜딩|포트폴리오|커리어|퍼스널|자기소개/ },
  { templateId: 'work-log', words: /업무|보고서|프로젝트|마감|팀장|출근|퇴근/ },
];

/** 단어 규칙으로 고른 양식. 맞는 규칙이 없으면 블로그 글, 그것도 없으면 첫 양식이에요. */
export function pickByWords(text: string, list: Template[]): Template {
  const id = RULES.find((r) => r.words.test(text))?.templateId ?? 'blog';
  return list.find((t) => t.id === id) ?? list.find((t) => t.id === 'blog') ?? list[0];
}

/** 막 쓴 글을 고른 양식의 초안으로 정리해 달라는 요청. 답은 마크다운이에요. */
export function buildFreeWriteRequest(template: Template, text: string): AiRequest {
  return {
    system: [
      `당신은 사용자가 막 쓴 글을 "${template.name}" 양식 문서로 정리하는 도우미예요.`,
      template.aiInstructions,
      '아래 섹션 제목(##)을 그대로 써서 마크다운으로만 답해요. "—" 뒤 안내는 쓰지 않아요.',
      '글에 있는 내용만 쓰고 없는 사실은 지어내지 않아요. 내용이 없는 섹션은 "- 없음"으로 써요.',
      template.sections.map((s) => `## ${s.title} — ${s.hint}`).join('\n'),
    ].join('\n\n'),
    prompt: `막 쓴 글:\n${text.trim()}`,
    maxTokens: 1600,
  };
}
