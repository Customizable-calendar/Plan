import { AiError } from '@noteapp/ai-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clockOf,
  DOMAIN_GLOSSARIES,
  type DomainGlossaryId,
  type MeetingSummary,
  MEETING_SUMMARY_SCHEMA,
  MEETING_SUMMARY_SYSTEM,
  meetingTranscript,
  parseMeetingSummary,
  promptTermsForDomains,
  type SpeakerNames,
  type TimedText,
} from '@noteapp/extractor';
import type { Card, SttMark, SttTransform } from '@noteapp/shared';

import { addAiCardsFromTranscript, type TranscriptItem } from '@/features/cards';
import { canUseTeamAi, teamAi } from '@/lib/team-ai';

import type { SttSegment } from './engine';

// 받아쓴 글을 팀 AI(서버에 둔 팀 Claude 키, lib/team-ai, docs/decisions/0005)로 정리해요.
// - polishSegments: 캘린더 일정·참석자·내 단어·녹음 중 메모를 참고해 줄별 시각을 유지하며 정밀 교정
// - organizeTranscript: 요약 + 일정·할 일 카드
// - runTransform: 내 지시문(회의록 정리, 할 일만 뽑기 등)을 적용한 새 글
// 소리는 기기 밖으로 절대 안 보내고 받아쓴 글만 보내요. 로그인한 팀원만, 하루 한도 안에서 써요.

/** 지금 계정으로 팀 AI를 쓸 수 있는지(로그인한 팀원인지) */
export const canUseAi = canUseTeamAi;

const TIMEZONE = 'Asia/Seoul';

/** AI 정밀 교정·요약·양식 정리에 함께 넣어 줄 회의 문맥(모두 텍스트 정보만) */
export interface TranscriptContext {
  /** 녹음 시각 전후 캘린더 일정 제목 */
  events?: string[];
  /** 내 단어(사람 이름, 태그, 최근 문서 키워드) */
  words?: string[];
  /** 사용자가 고른 전문 분야 용어팩 */
  domains?: DomainGlossaryId[];
  /** 녹음 중 남긴 북마크, 메모, 하이라이트 */
  marks?: SttMark[];
  /** 화자 이름 목록 */
  speakers?: string[];
}

/** 참고 문맥을 짧은 안내 블록으로 만들어요. 비어 있으면 빈 문자열이에요. */
export function formatContextHint(context?: TranscriptContext): string {
  if (!context) return '';
  const blocks: string[] = [];

  const events = (context.events ?? [])
    .map((e) => e.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (events.length > 0) blocks.push(`관련 캘린더 일정: ${events.join(', ')}`);

  const speakers = [...new Set((context.speakers ?? []).map((s) => s.trim()).filter(Boolean))];
  if (speakers.length > 0) blocks.push(`참석자(화자): ${speakers.join(', ')}`);

  const domainIds = context.domains ?? [];
  if (domainIds.length > 0) {
    const labels = DOMAIN_GLOSSARIES.filter((g) => domainIds.includes(g.id)).map((g) => g.label);
    if (labels.length > 0) blocks.push(`전문 분야: ${labels.join(' / ')}`);
  }

  const words = [
    ...new Set([
      ...(context.words ?? []).map((w) => w.trim()).filter(Boolean),
      ...promptTermsForDomains(domainIds),
    ]),
  ].slice(0, 60);
  if (words.length > 0) blocks.push(`자주 쓰는 단어(고유명사·전문용어 사전): ${words.join(', ')}`);

  const memos = (context.marks ?? [])
    .filter((m) => m.text && m.text.trim())
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 15)
    .map((m) => `[${clockOf(m.ms)}] ${m.text!.trim()}`);
  if (memos.length > 0) {
    blocks.push(`사용자가 녹음 중 직접 남긴 메모(핵심 기준):\n${memos.join('\n')}`);
  }

  return blocks.length > 0 ? `참고 문맥:\n${blocks.join('\n')}` : '';
}

const POLISH_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer', description: '원본 줄 번호 그대로' },
          text: { type: 'string', description: '오인식, 고유명사, 띄어쓰기, 문장부호만 고친 문장' },
        },
        required: ['index', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['lines'],
  additionalProperties: false,
};

const POLISH_BATCH_SIZE = 35;

/**
 * 받아쓴 덩어리(segments)의 시각(startMs, endMs)과 화자를 100% 유지하면서
 * 캘린더 일정, 참석자, 내 단어, 녹음 중 메모를 참고해 오인식과 한영 혼용, 띄어쓰기만 정밀 교정해요.
 * 소리는 보내지 않고 텍스트만 보내요.
 */
export async function polishSegments(
  segments: SttSegment[],
  context?: TranscriptContext,
): Promise<SttSegment[]> {
  if (segments.length === 0) return segments;
  const hint = formatContextHint(context);
  const system = [
    '너는 한국어 음성 인식 결과의 오인식만 정밀 교정하는 편집기야.',
    '규칙:',
    '1. 입력된 각 줄의 index를 빠짐없이 그대로 유지해서 돌려줘. 줄을 합치거나 나누거나 삭제하지 마.',
    '2. 참고 문맥(일정 제목, 참석자, 전문 분야, 고유명사·전문용어 사전, 사용자 메모)을 바탕으로 잘못 받아쓴 사람 이름, 프로젝트명, 전문용어, 영어 약어(예: 피알 -> PR, 에이피아이 -> API, 케이피아이 -> KPI), 동음이의어, 조사, 띄어쓰기, 문장 부호만 고쳐.',
    '3. 숫자와 단위는 읽기 쉬운 아라비아 숫자와 표준 단위로 통일해(예: 삼십 퍼센트 -> 30%, 오백 밀리그램 -> 500mg, 이 점 오 기가 -> 2.5GB, 삼백오십만 원 -> 350만 원). 단, 없는 숫자를 지어내거나 바꾸지 마.',
    '4. 원래 말한 내용을 요약하거나 생략하거나 없는 사실을 덧붙이지 마.',
    '5. "(잘 안 들린 말)"이나 불확실한 부분은 추측해서 지어내지 말고 그대로 둬.',
    '6. 구어체 말투는 자연스럽게 살리되 읽기 좋게 다듬어.',
  ].join('\n');

  const out = segments.map((s) => ({ ...s }));

  for (let start = 0; start < segments.length; start += POLISH_BATCH_SIZE) {
    const slice = segments.slice(start, start + POLISH_BATCH_SIZE);
    const prevLines =
      start > 0
        ? out
            .slice(Math.max(0, start - 2), start)
            .map((s) => s.text)
            .join('\n')
        : '';
    const numbered = slice.map((s, offset) => `[${start + offset}] ${s.text}`).join('\n');
    const prompt = [
      hint,
      prevLines ? `직전 문맥(참고만 하고 출력하지 마):\n${prevLines}` : '',
      `교정할 받아쓰기 줄:\n${numbered}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const answer = await teamAi.complete({
      system,
      prompt,
      json: POLISH_SCHEMA,
      maxTokens: 6000,
    });

    let parsed: { lines?: { index?: number; text?: string }[] };
    try {
      parsed = JSON.parse(answer) as typeof parsed;
    } catch {
      throw new AiError('AI 교정 결과를 읽지 못했어요. 다시 해 주세요.');
    }

    for (const item of parsed.lines ?? []) {
      const idx = item.index;
      if (
        typeof idx === 'number' &&
        Number.isInteger(idx) &&
        idx >= start &&
        idx < start + slice.length &&
        typeof item.text === 'string' &&
        item.text.trim()
      ) {
        out[idx] = { ...out[idx]!, text: item.text.trim() };
      }
    }
  }

  return out;
}

const SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: '회의 요약. 핵심만 3~6줄, 줄마다 "- "로 시작',
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['event', 'task'] },
          title: { type: 'string', description: '카드 제목. 짧은 명사구 (예: "디자인 리뷰")' },
          startAt: { type: 'string', description: '일정 시작. ISO 8601, +09:00. 모르면 빈 문자열' },
          endAt: { type: 'string', description: '일정 끝. 모르면 빈 문자열' },
          dueAt: { type: 'string', description: '할 일 마감. 모르면 빈 문자열' },
          quote: { type: 'string', description: '근거가 된 원문 문장을 글자 그대로 복사' },
        },
        required: ['type', 'title', 'startAt', 'endAt', 'dueAt', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['summary', 'items'],
  additionalProperties: false,
};

function systemPrompt(now: Date): string {
  const today = new Intl.DateTimeFormat('ko-KR', {
    timeZone: TIMEZONE,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(now);
  return [
    '너는 한국어 회의 받아쓰기를 정리해. 받아쓰기라서 틀린 글자나 끊긴 문장이 있을 수 있어.',
    `지금은 ${today} (${TIMEZONE})야. "다음 주 화요일" 같은 말은 이 날짜로 계산해.`,
    '참고 문맥에 일정 제목, 고유명사 사전, 사용자가 녹음 중 남긴 메모가 있으면 고유명사 표기와 요약 우선순위 기준으로 삼아.',
    'items에는 캘린더나 할 일 목록에 등록할 만한 것만 넣어:',
    '- event: 날짜나 시간이 정해진 약속·회의·일정',
    '- task: 누가 하기로 한 일, 마감이 있으면 dueAt',
    '지난 일, 잡담, 이미 끝난 일은 넣지 마. 같은 일은 한 번만. 없으면 빈 배열.',
    '원문에 없는 내용을 지어내지 마.',
  ].join('\n');
}

export interface Organized {
  summary: string;
  cards: Card[];
}

/**
 * 받아쓴 글을 팀 AI로 요약하고 일정·할 일 카드를 다시 찾아요.
 * replaced: 규칙으로 먼저 찾은 카드 id. AI가 찾은 카드로 바꿔요(확인 안 한 것만).
 */
export async function organizeTranscript(
  text: string,
  replaced: string[],
  context?: TranscriptContext,
): Promise<Organized> {
  const hint = formatContextHint(context);
  const prompt = [hint, `받아쓴 회의록:\n\n${text}`].filter(Boolean).join('\n\n');
  const answer = await teamAi.complete({
    system: systemPrompt(new Date()),
    prompt,
    json: SCHEMA,
    maxTokens: 8000,
  });
  let parsed: { summary?: string; items?: TranscriptItem[] };
  try {
    parsed = JSON.parse(answer) as typeof parsed;
  } catch {
    throw new AiError('AI 답을 읽지 못했어요. 다시 해 주세요.');
  }
  const items = (parsed.items ?? []).map((i) => ({
    ...i,
    startAt: i.startAt || undefined,
    endAt: i.endAt || undefined,
    dueAt: i.dueAt || undefined,
  }));
  const cards = await addAiCardsFromTranscript(text, items, replaced);
  return { summary: (parsed.summary ?? '').trim(), cards };
}

/**
 * 받아쓴 글에 지시문을 적용해서 새 글을 받아요. 받아쓴 글은 바꾸지 않아요.
 * 지시문이 system, 받아쓴 글이 prompt예요(Whispering과 같은 모양).
 */
export async function runTransform(
  transform: SttTransform,
  text: string,
  context?: TranscriptContext,
): Promise<string> {
  const hint = formatContextHint(context);
  const prompt = [hint, `받아쓴 글:\n\n${text}`].filter(Boolean).join('\n\n');
  const answer = await teamAi.complete({
    system: [
      transform.instructions,
      '',
      '받아쓴 글은 음성 인식 결과라서 틀린 글자나 끊긴 문장이 있을 수 있어. 참고 문맥(일정, 고유명사 사전, 사용자 메모)을 활용해 뜻이 맞게 고쳐 읽어.',
      '사용자가 녹음 중 직접 남긴 메모가 있다면 그 내용을 우선 핵심 포인트로 반영해.',
      '원문에 없는 내용은 지어내지 마. 한국어로 답해. 앞뒤 인사말 없이 결과만 써.',
    ].join('\n'),
    prompt,
    maxTokens: 4000,
  });
  return answer.trim();
}

/**
 * 회의 정리: 요약, 결정 사항, 할 일·담당자를 뽑아요(팀 AI). 글만 보내고 소리는 안 보내요.
 * 프롬프트와 답 읽기는 @noteapp/extractor(meeting-summary.ts)에 있어요.
 */
export async function summarizeMeeting(
  lines: readonly TimedText[],
  names?: SpeakerNames,
  context?: TranscriptContext,
): Promise<MeetingSummary> {
  if (lines.length === 0) throw new AiError('정리할 대화가 없어요.');
  const prompt = [
    formatContextHint(context),
    `받아쓴 회의 대화:\n${meetingTranscript(lines, names)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const answer = await teamAi.complete({
    system: MEETING_SUMMARY_SYSTEM,
    prompt,
    json: MEETING_SUMMARY_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 4000,
  });
  const summary = parseMeetingSummary(answer);
  if (!summary) throw new AiError('회의 정리 결과를 읽지 못했어요. 다시 해 주세요.');
  return summary;
}

const summaryKey = (noteId: string) => `stt.meetingSummary.${noteId}`;

/** 이 기기에 남긴 회의 정리. 없으면 null이에요. */
export async function loadMeetingSummary(noteId: string): Promise<MeetingSummary | null> {
  try {
    return parseMeetingSummary(await AsyncStorage.getItem(summaryKey(noteId)));
  } catch {
    return null;
  }
}

export async function saveMeetingSummary(noteId: string, summary: MeetingSummary): Promise<void> {
  await AsyncStorage.setItem(summaryKey(noteId), JSON.stringify(summary)).catch(() => {});
}
