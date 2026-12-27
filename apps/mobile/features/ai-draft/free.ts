import type { AiRequest } from '@noteapp/ai-client';
import type { Template, TemplateAiJob, TemplateSection } from '@noteapp/shared';

// 줄글로 막 쓴 글을 세션 문서로 만들어요. 세션의 「새 세션」, 미완성 세션의 「양식 고르기」에서 와요.
// 1. 양식 고르기: 단어 규칙으로 먼저 골라요. 규칙에 안 걸리는 애매한 글만 AI가 골라요.
// 2. 초안 쓰기: AI가 채우는 칸(fill: 'ai')만 AI에게 보내요. 사용자가 채우는 칸(사진, 발행 관리,
//    체크리스트 같은)은 보내지 않고, mergeIntoTemplate으로 양식의 기본 내용을 그대로 붙여요.
//    보내는 칸과 받는 글이 줄어서 토큰을 덜 써요.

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
    // 답은 몇 글자지만, AI가 먼저 생각하는 분량도 이 한도에서 빠져요. 100이면 생각만 하다 빈 답이 나와요.
    // 편집기 AI 시트에서 짧은 답도 1024로는 빈 답이 나와서 3000으로 둬요.
    // 한도는 상한일 뿐이고, 실제로 쓴 만큼만 계산돼요.
    maxTokens: 3000,
  };
}

/** AI 답에서 양식을 찾아요. 못 찾으면 null */
export function parsePickedTemplate(raw: string, list: Template[]): Template | null {
  const id =
    raw.match(/"templateId"\s*:\s*"([^"]+)"/)?.[1] ?? list.find((t) => raw.trim() === t.id)?.id;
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

/** 단어 규칙에 걸린 양식. 안 걸리면(애매한 글) null이라, 그때만 AI에게 물어요. */
export function pickByRules(text: string, list: Template[]): Template | null {
  const id = RULES.find((r) => r.words.test(text))?.templateId;
  return list.find((t) => t.id === id) ?? null;
}

/** 단어 규칙으로 고른 양식. 맞는 규칙이 없으면 블로그 글, 그것도 없으면 첫 양식이에요. */
export function pickByWords(text: string, list: Template[]): Template {
  return pickByRules(text, list) ?? list.find((t) => t.id === 'blog') ?? list[0];
}

/** AI가 채우는 칸. fill이 없으면 AI 칸으로 봐요. */
export function aiSections(template: Template): TemplateSection[] {
  return template.sections.filter((s) => s.fill !== 'user');
}

// 양식의 AI 할 일마다 한 줄 더 알려 줘요(packages/shared의 TemplateAiJob).
const JOB_LINE: Record<TemplateAiJob, string> = {
  extract: '글에서 사실을 찾아 칸에 나누는 일이에요. 문장을 꾸미지 말고 짧게 써요.',
  organize: '막 쓴 글을 읽기 좋은 구조로 나누고, 사용자의 말투는 살려서 다듬어요.',
  caption: '사진에 붙일 글이라 짧게 써요.',
  minimal: '사용자가 직접 기록하는 양식이라, 적힌 내용을 짧게 요약만 해요.',
};

/** 막 쓴 글을 고른 양식의 초안으로 정리해 달라는 요청. 답은 마크다운이에요. */
export function buildFreeWriteRequest(template: Template, text: string): AiRequest {
  return {
    system: [
      `당신은 사용자가 막 쓴 글을 "${template.name}" 양식 문서로 정리하는 도우미예요.`,
      template.aiInstructions,
      '아래 섹션 제목(##)을 그대로 써서 마크다운으로만 답해요. "—" 뒤 안내는 쓰지 않아요.',
      '글에 있는 내용만 쓰고 없는 사실은 지어내지 않아요. 내용이 없는 섹션은 "- 없음"으로 써요.',
      JOB_LINE[template.aiJob ?? 'organize'],
      aiSections(template)
        .map((s) => `## ${s.title} — ${s.hint}`)
        .join('\n'),
    ].join('\n\n'),
    prompt: `막 쓴 글:\n${text.trim()}`,
    // 생각하는 분량까지 들어가는 상한이에요. 1600이면 긴 글은 중간에 끊겼어요.
    maxTokens: 4000,
  };
}

interface Block {
  heading: string;
  body: string;
}

/** 마크다운을 "## 제목" 단위로 나눠요. 첫 ## 앞의 글은 heading이 빈 블록이에요. */
function splitBlocks(markdown: string): Block[] {
  const blocks: Block[] = [{ heading: '', body: '' }];
  for (const line of markdown.split('\n')) {
    if (line.startsWith('## ')) blocks.push({ heading: line.slice(3).trim(), body: '' });
    else blocks[blocks.length - 1].body += `${line}\n`;
  }
  return blocks.map((b) => ({ ...b, body: b.body.trim() }));
}

/** "2. 본론 1: 소제목" 같은 기본 내용 제목을 칸 제목("본론 1")과 맞춰 보려고 다듬어요. */
function plainTitle(heading: string): string {
  return heading
    .replace(/^\d+\.\s*/, '')
    .split(':')[0]
    .trim();
}

const isEmpty = (body: string) => !body || /^-?\s*없음\.?$/.test(body.trim());

/**
 * AI가 쓴 칸을 양식의 기본 내용(defaultContent)에 끼워 넣어요.
 * - 사용자 칸, 칸과 이어지지 않는 안내 칸(참고한 자료 같은)은 기본 내용 그대로 둬요.
 * - AI 칸은 AI 글로 바꾸되, 사진 자리 줄(![이름](사진 자리))은 남겨요.
 * - 제목 칸(key: title)은 본문에 넣지 않고 문서 제목으로 돌려줘요.
 * - 기본 내용의 제목과 칸 제목이 안 맞는 양식은 AI 글 뒤에 사용자 칸만 붙여요.
 */
export function mergeIntoTemplate(
  template: Template,
  aiMarkdown: string,
): { title?: string; body: string } {
  const answer = new Map(
    splitBlocks(aiMarkdown)
      .filter((b) => b.heading)
      .map((b) => [plainTitle(b.heading), b.body]),
  );
  const titleSection = template.sections.find((s) => s.key === 'title' && s.fill !== 'user');
  const titleBody = titleSection ? answer.get(titleSection.title) : undefined;
  const title = titleBody && !isEmpty(titleBody) ? titleBody.split('\n')[0].trim() : undefined;
  const ai = aiSections(template).filter((s) => s !== titleSection);
  const defaults = splitBlocks(template.defaultContent ?? '');
  const defaultTitles = new Set(defaults.map((b) => plainTitle(b.heading)));
  const fits = ai.every((s) => defaultTitles.has(s.title));

  const render = (b: Block) => (b.heading ? `## ${b.heading}\n${b.body}` : b.body).trim();
  let blocks: string[];
  if (template.defaultContent && fits) {
    blocks = defaults.map((b) => {
      const section = template.sections.find((s) => s.title === plainTitle(b.heading));
      const written = section && section.fill !== 'user' ? answer.get(section.title) : undefined;
      // 맨 앞 안내(> 제목에는 ...)는 AI가 칸을 채우면 필요 없어요.
      if (!b.heading) return '';
      if (!written || isEmpty(written)) return render(b);
      const photos = b.body.split('\n').filter((l) => l.startsWith('!['));
      return render({ heading: b.heading, body: [written, ...photos].join('\n\n') });
    });
  } else {
    const users = template.sections.filter((s) => s.fill === 'user').map((s) => s.title);
    const userBlocks = defaults.filter((b) => users.includes(plainTitle(b.heading)));
    blocks = [
      ...ai.map((s) => render({ heading: s.title, body: answer.get(s.title) ?? '- 없음' })),
      ...userBlocks.map(render),
    ];
  }
  return { title, body: `${blocks.filter(Boolean).join('\n\n')}\n` };
}
