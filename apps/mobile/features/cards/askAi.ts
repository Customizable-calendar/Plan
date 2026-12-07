import { type AiProvider, type AiRequest, createProvider } from '@noteapp/ai-client';
import type { Card } from '@noteapp/shared';

import { getAiKey } from '@/lib/secrets';
import { canUseTeamAi, teamAi } from '@/lib/team-ai';

import { cardDetail, typeLabel } from './format';
import { matchesSmartView } from './views';

export interface AskAnswer {
  answer: string;
  citedCardIds: string[];
  sourceLabel: string;
}

export const ASK_SUGGESTIONS = [
  '오늘 일정 요약해줘',
  '마감 있는 할 일 알려줘',
  '확인 대기 카드 핵심만 정리해줘',
  '아이디어만 모아줘',
] as const;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^0-9a-z가-힣]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

/** 질문과 관련이 높은 카드를 점수순으로 추려요. */
export function selectRelevantCards(
  question: string,
  cards: Card[],
  now: Date = new Date(),
): Card[] {
  const active = cards.filter((c) => c.status !== 'dismissed');
  if (active.length === 0) return [];

  const q = question.toLowerCase();
  const tokens = tokenize(question);

  const scored = active.map((card) => {
    let score = 0;
    if (q.includes('오늘') && matchesSmartView(card, 'today', now)) score += 6;
    if (
      (q.includes('예정') || q.includes('내일') || q.includes('이번 주')) &&
      matchesSmartView(card, 'upcoming', now)
    ) {
      score += 5;
    }
    if (
      (q.includes('확인') || q.includes('대기') || q.includes('인박스')) &&
      card.status === 'suggested'
    ) {
      score += 6;
    }
    if ((q.includes('일정') || q.includes('미팅') || q.includes('회의')) && card.type === 'event') {
      score += 5;
    }
    if (
      (q.includes('할 일') || q.includes('할일') || q.includes('마감') || q.includes('작업')) &&
      card.type === 'task'
    ) {
      score += 5;
    }
    if (
      (q.includes('사람') || q.includes('담당') || q.includes('연락')) &&
      card.type === 'person'
    ) {
      score += 5;
    }
    if ((q.includes('아이디어') || q.includes('제안')) && card.type === 'idea') {
      score += 5;
    }

    const haystack =
      `${card.title} ${card.personName ?? ''} ${cardDetail(card) ?? ''}`.toLowerCase();
    for (const token of tokens) {
      if (haystack.includes(token)) score += 6;
    }

    return { card, score };
  });

  const matched = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.card.createdAt.localeCompare(a.card.createdAt))
    .map((item) => item.card);

  if (matched.length > 0) return matched.slice(0, 12);
  return active.slice(0, 8);
}

function cardContextLine(card: Card): string {
  const detail = cardDetail(card);
  const statusText = card.status === 'suggested' ? '확인 대기' : '확인됨';
  return `[ID:${card.id}] [${typeLabel[card.type]} | ${statusText}] ${card.title}${detail ? ` (${detail})` : ''}`;
}

export function buildAskRequest(
  question: string,
  relevant: Card[],
  now: Date = new Date(),
): AiRequest {
  return {
    system: [
      '당신은 사용자의 메모 카드를 바탕으로 답하는 스마트 어시스턴트예요.',
      '반드시 제공된 카드 내용만 근거로 답하고, 없는 일정이나 사실은 지어내지 마세요.',
      '답변은 읽기 쉽게 3~6줄 이내의 자연스러운 한국어로 정리해요.',
      '마지막 줄에만 참고한 카드 ID를 "SOURCES: id1, id2" 형식으로 적어 주세요.',
    ].join('\n\n'),
    prompt: [
      `기준 시각: ${now.toISOString()}`,
      `질문: ${question.trim()}`,
      `참고 카드 ${relevant.length}장:\n${relevant.map(cardContextLine).join('\n')}`,
    ].join('\n\n'),
    maxTokens: 700,
  };
}

export function parseAskResponse(
  raw: string,
  candidates: Card[],
): { answer: string; citedCardIds: string[] } {
  const validIds = new Set(candidates.map((c) => c.id));
  const lines = raw.trim().split('\n');
  let citedCardIds: string[] = [];

  const lastLine = lines[lines.length - 1]?.trim() ?? '';
  if (/^SOURCES:/i.test(lastLine)) {
    citedCardIds = lastLine
      .replace(/^SOURCES:/i, '')
      .split(',')
      .map((s) => s.trim().replace(/^ID:/i, ''))
      .filter((id) => validIds.has(id));
    lines.pop();
  }

  const answer = lines.join('\n').trim();
  if (citedCardIds.length === 0) {
    citedCardIds = candidates
      .filter((c) => answer.includes(c.title))
      .map((c) => c.id)
      .slice(0, 4);
  }
  if (citedCardIds.length === 0) {
    citedCardIds = candidates.slice(0, 3).map((c) => c.id);
  }

  return { answer: answer || raw.trim(), citedCardIds };
}

function buildOfflineAnswer(
  question: string,
  relevant: Card[],
  now: Date = new Date(),
): { answer: string; citedCardIds: string[] } {
  if (relevant.length === 0) {
    return {
      answer: '아직 저장된 카드가 없어요. 메모를 남겨 카드를 만든 뒤 다시 질문해 주세요.',
      citedCardIds: [],
    };
  }

  const q = question.toLowerCase();
  const top = relevant.slice(0, 5);
  const header = q.includes('오늘')
    ? `오늘 관련 카드 ${top.length}장을 찾았어요.`
    : q.includes('확인') || q.includes('대기')
      ? `확인 대기 중인 카드 위주로 ${top.length}장을 정리했어요.`
      : q.includes('아이디어')
        ? `아이디어 카드 ${top.length}장을 모았어요.`
        : `질문과 관련된 카드 ${top.length}장을 정리했어요.`;

  const lines = top.map((card) => {
    const detail = cardDetail(card);
    const statusSuffix = card.status === 'suggested' ? ' (확인 대기)' : '';
    return `- [${typeLabel[card.type]}] ${card.title}${detail ? `, ${detail}` : ''}${statusSuffix}`;
  });

  const todayCount = relevant.filter((c) => matchesSmartView(c, 'today', now)).length;
  const footer =
    todayCount > 0 && !q.includes('오늘') ? `\n오늘 예정된 항목도 ${todayCount}건 있어요.` : '';

  return {
    answer: `${header}\n${lines.join('\n')}${footer}`,
    citedCardIds: top.map((c) => c.id),
  };
}

async function resolveAskProvider(): Promise<{ provider: AiProvider; sourceLabel: string } | null> {
  try {
    const claudeKey = await getAiKey('claude');
    if (claudeKey?.trim()) {
      return { provider: createProvider('claude', claudeKey.trim()), sourceLabel: 'Claude' };
    }
    const geminiKey = await getAiKey('gemini');
    if (geminiKey?.trim()) {
      return { provider: createProvider('gemini', geminiKey.trim()), sourceLabel: 'Gemini' };
    }
  } catch {
    // 보안 저장소 읽기 실패 시 아래 팀 AI 또는 로컬 요약으로 이어가요.
  }

  if (await canUseTeamAi()) {
    return { provider: teamAi, sourceLabel: '팀 AI' };
  }

  return null;
}

/** 내 카드를 근거로 질문에 답하고 인용 카드 ID를 함께 돌려줘요. */
export async function askCards(question: string, cards: Card[]): Promise<AskAnswer> {
  const now = new Date();
  const relevant = selectRelevantCards(question, cards, now);
  if (relevant.length === 0) {
    return {
      answer: '질문에 참고할 활성 카드가 없어요. 먼저 메모에서 카드를 만들어 주세요.',
      citedCardIds: [],
      sourceLabel: '내 카드 요약',
    };
  }

  const resolved = await resolveAskProvider();
  if (!resolved) {
    const offline = buildOfflineAnswer(question, relevant, now);
    return { ...offline, sourceLabel: '내 카드 요약' };
  }

  try {
    const request = buildAskRequest(question, relevant, now);
    const raw = await resolved.provider.complete(request);
    const parsed = parseAskResponse(raw, relevant);
    return { ...parsed, sourceLabel: resolved.sourceLabel };
  } catch {
    const offline = buildOfflineAnswer(question, relevant, now);
    return { ...offline, sourceLabel: '내 카드 요약' };
  }
}
