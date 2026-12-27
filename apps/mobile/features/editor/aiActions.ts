import type { AiRequest } from '@noteapp/ai-client';
import { normalizeHashtagList, type Template, type TemplateAiJob } from '@noteapp/shared';

// 편집기 AI 시트의 양식별 버튼(#158).
// 양식의 aiJob(packages/shared)에 따라 어떤 버튼을 먼저, 어떤 버튼만 보여줄지 정하고,
// 제목 후보, 해시태그, 회고 한 줄처럼 칸 하나만 채우는 짧은 요청을 만들어요.
// 칸 하나만 보내고 받으니 문서 전체를 다시 쓰는 것보다 토큰을 훨씬 덜 써요.

/** 시트에 보이는 버튼 종류 */
export type AiAction = 'fill' | 'titles' | 'hashtags' | 'retro' | 'rewrite' | 'schedule';

// 양식의 AI 할 일마다 보여줄 버튼과 순서. 맨 앞이 추천이에요.
const ACTIONS: Record<TemplateAiJob, AiAction[]> = {
  extract: ['fill', 'schedule', 'rewrite'],
  organize: ['titles', 'hashtags', 'rewrite', 'fill'],
  caption: ['hashtags', 'rewrite', 'fill'],
  // 직접 기록하는 양식이라 회고 한 줄만 도와요.
  minimal: ['retro'],
};

/** 이 양식에서 쓸 수 있는 버튼. 칸이 없는 버튼(제목 칸이 없는 양식의 제목 후보 등)은 빼요. */
export function actionsFor(template?: Template): AiAction[] {
  if (!template) return ['rewrite', 'schedule'];
  return ACTIONS[template.aiJob ?? 'organize'].filter((a) => {
    if (a === 'titles') return Boolean(sectionOf(template, 'titles'));
    if (a === 'hashtags') return Boolean(sectionOf(template, 'hashtags'));
    if (a === 'retro') return Boolean(sectionOf(template, 'retro'));
    return true;
  });
}

/** 버튼이 채우는 칸. AI 칸(fill이 user가 아닌 칸)만 찾아요. */
export function sectionOf(template: Template, action: 'titles' | 'hashtags' | 'retro') {
  const keys = { titles: ['title'], hashtags: ['tags', 'hashtags'], retro: ['retro'] }[action];
  return template.sections.find((s) => keys.includes(s.key) && s.fill !== 'user');
}

// 답은 짧지만, AI가 먼저 생각하는 분량도 한도에서 빠져요(ai-draft/free.ts와 같은 이유).
// 1024로는 빈 답이 나왔어요. 한도는 상한이고 실제로 쓴 만큼만 계산돼요.
const SHORT = 3000;

/**
 * 본문에서 양식 기본 내용에 원래 있던 줄을 빼고, 사용자가 쓴 줄과 칸 제목만 남겨요.
 * AI가 읽을 글이 줄어서 토큰을 덜 쓰고, 안내 문구를 본문으로 착각하지 않아요.
 */
export function writtenOnly(body: string, defaultContent = ''): string {
  const given = new Set(defaultContent.split('\n').map((l) => l.trim()));
  return body
    .split('\n')
    .filter((l) => l.startsWith('## ') || !given.has(l.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 제목 후보 3개. 한 줄에 하나씩 받아요. */
export function buildTitlesRequest(template: Template, body: string): AiRequest {
  return {
    system: [
      `"${template.name}" 문서의 제목 후보를 3개 만들어요.`,
      '본문의 핵심 키워드를 넣고, 30자 안에서 누르고 싶어지게 써요.',
      '본문에 없는 사실은 넣지 않아요. 이모지와 따옴표는 쓰지 않아요.',
      '한 줄에 하나씩, 번호나 기호 없이 제목만 답해요.',
    ].join('\n'),
    prompt: `본문:\n${writtenOnly(body, template.defaultContent)}`,
    maxTokens: SHORT,
  };
}

/** 해시태그 10~15개. 공백으로 나눠 받아요. */
export function buildHashtagsRequest(template: Template, body: string): AiRequest {
  return {
    system: [
      `"${template.name}" 문서에 붙일 해시태그를 10~15개 만들어요.`,
      '본문에 나온 주제, 장소, 물건만 쓰고, 넓은 태그와 좁은 태그를 섞어요.',
      '#으로 시작하고 띄어쓰기 없이, 공백으로 나눠 한 줄로만 답해요.',
    ].join('\n'),
    prompt: `본문:\n${writtenOnly(body, template.defaultContent)}`,
    maxTokens: SHORT,
  };
}

/** 오늘 기록을 보고 회고 한 줄. 사용자가 쓴 숫자와 결과만 써요. */
export function buildRetroRequest(template: Template, body: string): AiRequest {
  return {
    system: [
      `"${template.name}"에 사용자가 직접 쓴 오늘 기록을 보고 회고를 한두 문장으로 써요.`,
      '잘된 점 하나, 내일 바꿀 점 하나를 기록에 있는 숫자와 결과로만 말해요.',
      '기록에 없는 사실은 지어내지 않아요. 칭찬이나 응원 문구는 넣지 않아요.',
    ].join('\n'),
    prompt: `오늘 기록:\n${writtenOnly(body, template.defaultContent)}`,
    maxTokens: SHORT,
  };
}

/** "1. 제목" "- 제목" 같은 줄을 제목만 남겨 최대 3개로 */
export function parseTitles(raw: string): string[] {
  return raw
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(?:[-*]|\d+[.)])\s*/, '')
        .replace(/^["']|["']$/g, '')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 3);
}

export function parseHashtags(raw: string): string[] {
  return normalizeHashtagList(raw.split(/[\s,]+/).filter((w) => w.startsWith('#')));
}

/** "## 2. 본론 1: 소제목"을 칸 제목("본론 1")과 맞춰 보려고 다듬어요. */
function plainTitle(heading: string): string {
  return heading
    .replace(/^\d+\.\s*/, '')
    .split(':')[0]
    .trim();
}

/**
 * 본문에서 "## 칸 제목" 아래 내용을 text로 바꿔요. 사진 자리 줄은 남겨요.
 * 그 칸이 본문에 없으면 맨 끝에 칸을 새로 붙여요.
 */
export function writeSection(body: string, title: string, text: string): string {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## ') && plainTitle(l.slice(3)) === title);
  if (start < 0) return `${body.trimEnd()}\n\n## ${title}\n${text}\n`;
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  const photos = lines.slice(start + 1, end).filter((l) => l.startsWith('!['));
  const next = [lines[start], text, ...(photos.length ? ['', ...photos] : []), ''];
  return [...lines.slice(0, start), ...next, ...lines.slice(end)].join('\n');
}

/**
 * 제목, 사진 자리, 빈 목록("- 장점: ")만 있는 본문은 아직 쓴 게 없다고 봐요.
 * 양식의 기본 내용에 원래 있던 줄(안내 문구, "- 상태: 아이디어" 같은)도 쓴 것으로 치지 않아요.
 * 쓴 게 없는데 제목이나 해시태그를 만들면 AI가 지어낼 수밖에 없어요.
 */
export function hasWriting(body: string, defaultContent = ''): boolean {
  const given = new Set(defaultContent.split('\n').map((l) => l.trim()));
  return body
    .split('\n')
    .map((l) => l.trim())
    .some(
      (l) =>
        l &&
        !given.has(l) &&
        !l.startsWith('#') &&
        !l.startsWith('![') &&
        !/^(?:[-*]\s*)?(?:\[[ x]\]\s*)?(?:[^:]{0,20}:)?$/.test(l),
    );
}
