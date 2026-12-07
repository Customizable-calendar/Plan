import type { AiRequest } from '@noteapp/ai-client';
import type { Card, Template } from '@noteapp/shared';

import { cardDetail, typeLabel } from '@/features/cards';

// 원문 대신 확인한 카드만 짧은 줄로 보내요. 정확하고 토큰도 적게 써요.

export type DraftTone = 'balanced' | 'concise' | 'formal' | 'bullets';
export type DraftLength = 'short' | 'medium' | 'detailed';

export const DRAFT_TONES: { key: DraftTone; label: string; instruction: string }[] = [
  {
    key: 'balanced',
    label: '기본',
    instruction: '자연스럽고 읽기 쉬운 업무 문체로 써요.',
  },
  {
    key: 'concise',
    label: '간결하게',
    instruction: '불필요한 수식어를 빼고 짧고 간결하게 써요.',
  },
  {
    key: 'formal',
    label: '정중하게',
    instruction: '공유용 보고서처럼 정중하고 격식 있는 문체로 써요.',
  },
  {
    key: 'bullets',
    label: '핵심 요약',
    instruction: '긴 문장 대신 핵심만 글머리 기호(-) 중심으로 정리해요.',
  },
];

export const DRAFT_LENGTHS: {
  key: DraftLength;
  label: string;
  instruction: string;
  maxTokens: number;
}[] = [
  {
    key: 'short',
    label: '짧게',
    instruction: '전체 분량을 핵심 위주로 짧게 압축해요.',
    maxTokens: 600,
  },
  {
    key: 'medium',
    label: '보통',
    instruction: '필요한 정보가 빠지지 않게 적당한 분량으로 써요.',
    maxTokens: 1024,
  },
  {
    key: 'detailed',
    label: '자세히',
    instruction: '일시와 마감, 맥락이 잘 드러나게 자세히 써요.',
    maxTokens: 1600,
  },
];

export const REVISE_PRESETS = [
  '더 짧게 줄여줘',
  '할 일 중심으로 정리해줘',
  '공유용으로 정중하게 바꿔줘',
] as const;

export interface DraftOptions {
  tone?: DraftTone;
  length?: DraftLength;
}

/** 카드 한 장을 AI에게 보낼 한 줄로. 예: "- [할 일] 견적서 보내기 (10. 27. (화) 오후 3:00까지)" */
export function cardLine(card: Card): string {
  const detail = cardDetail(card);
  return `- [${typeLabel[card.type]}] ${card.title}${detail ? ` (${detail})` : ''}`;
}

export function buildRequest(
  template: Template,
  cards: Card[],
  options: DraftOptions = {},
): AiRequest {
  const tone = DRAFT_TONES.find((t) => t.key === options.tone) ?? DRAFT_TONES[0];
  const length = DRAFT_LENGTHS.find((l) => l.key === options.length) ?? DRAFT_LENGTHS[1];
  const sections = template.sections.map((s) => `## ${s.title} — ${s.hint}`).join('\n');
  return {
    system: [
      `당신은 사용자의 "${template.name}" 초안을 쓰는 도우미예요.`,
      template.aiInstructions,
      `문체: ${tone.label}. ${tone.instruction}`,
      `분량: ${length.label}. ${length.instruction}`,
      '아래 섹션 제목을 그대로 써서 마크다운으로 답해요. "—" 뒤 안내는 쓰지 않아요.',
      '해당하는 카드가 없는 섹션은 "- 없음"으로 써요.',
      sections,
    ].join('\n\n'),
    prompt: `확인한 카드 ${cards.length}장:\n${cards.map(cardLine).join('\n')}`,
    maxTokens: length.maxTokens,
  };
}

/** 기존 초안을 사용자 요청에 맞게 다시 써요. */
export function buildReviseRequest(
  template: Template,
  currentText: string,
  instruction: string,
  cards: Card[],
): AiRequest {
  return {
    system: [
      `당신은 사용자의 "${template.name}" 초안을 다시 쓰는 도우미예요.`,
      '기존 초안의 마크다운 섹션 제목(##) 구조와 사실 정보는 지키되, 사용자 수정 요청에 맞게 문장을 다듬어요.',
      '카드의 날짜나 마감 정보는 지어내지 말고 그대로 유지해요.',
      '설명이나 인사 없이 수정된 마크다운 본문만 답해요.',
    ].join('\n\n'),
    prompt: [
      `수정 요청:\n${instruction.trim()}`,
      `현재 초안:\n${currentText.trim()}`,
      `참고 카드 ${cards.length}장:\n${cards.map(cardLine).join('\n')}`,
    ].join('\n\n'),
    maxTokens: 1200,
  };
}

/** 초안에 빠진 카드나 불명확한 일정·마감이 없는지 점검해요. */
export function buildReviewRequest(
  template: Template,
  currentText: string,
  cards: Card[],
): AiRequest {
  return {
    system: [
      `당신은 사용자의 "${template.name}" 초안을 검토하는 도우미예요.`,
      '참고 카드와 현재 초안을 비교해 누락된 카드, 빠진 마감일이나 일정 시각, 모호한 실행 항목을 찾아줘요.',
      '결과는 마크다운 "## 검토 결과" 아래에 짧은 글머리 기호(-) 3~5개로만 답해요.',
      '문제가 없으면 잘 반영된 점과 보완 제안 1가지만 간단히 적어요.',
    ].join('\n\n'),
    prompt: [
      `현재 초안:\n${currentText.trim()}`,
      `참고 카드 ${cards.length}장:\n${cards.map(cardLine).join('\n')}`,
    ].join('\n\n'),
    maxTokens: 600,
  };
}
