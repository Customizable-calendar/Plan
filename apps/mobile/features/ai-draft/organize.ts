import type { AiRequest } from '@noteapp/ai-client';
import type { Card } from '@noteapp/shared';

import { followsPrevious, keywordsFromRules, topicsByRules } from './five-w';
import { type DraftSchedule, scheduleFromCard, todayInSeoul } from './schedule';

// 막 쓴 메모를 일정으로 정리해요. 메모 기록에서 오른쪽으로 넘기면 여기로 와요.
// AI가 하는 일:
// 1. 메모에 섞여 있는 약속과 할 일을 하나씩 나눠 제목, 날짜, 시각을 정돈해요.
// 2. 일정마다 키워드(언제, 어디서, 누구랑, 무엇을, 어떻게, 왜)를 뽑아요. 일정끼리 묶을 때 써요.
// 3. 같은 일로 이어지는 일정은 같은 주제(topic)로 묶어요. 예: 저녁 약속, 그 전에 후기 확인, 다녀와서 리뷰
// 규칙(@noteapp/extractor)으로 먼저 찾은 것을 힌트로 같이 보내요. AI를 못 쓰면 그 결과를 그대로 보여줘요.

export interface ScheduleKeywords {
  /** 언제 (원문 표현, 예: "내일 저녁 7시") */
  when: string;
  /** 어디서 */
  where: string;
  /** 누구랑 */
  who: string;
  /** 무엇을 */
  what: string;
  /** 어떻게 */
  how: string;
  /** 왜 */
  why: string;
}

export interface OrganizedSchedule extends DraftSchedule {
  /** 같은 일로 이어지는 일정끼리 같은 이름 */
  topic: string;
  keywords: ScheduleKeywords;
}

export const KEYWORD_LABELS: { key: keyof ScheduleKeywords; label: string }[] = [
  { key: 'when', label: '언제' },
  { key: 'where', label: '어디서' },
  { key: 'who', label: '누구랑' },
  { key: 'what', label: '무엇을' },
  { key: 'how', label: '어떻게' },
  { key: 'why', label: '왜' },
];

const keywordSchema = {
  type: 'object',
  additionalProperties: false,
  required: KEYWORD_LABELS.map((k) => k.key),
  properties: Object.fromEntries(
    KEYWORD_LABELS.map((k) => [
      k.key,
      { type: 'string', description: `${k.label}, 없으면 빈 글자` },
    ]),
  ),
};

/** AI에게 주는 답 모양. 선택 칸도 모두 필수로 두고 모르면 빈 글자예요(Claude, Gemini 공통). */
export const ORGANIZE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['schedules'],
  properties: {
    schedules: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'title', 'date', 'time', 'endTime', 'topic', 'keywords'],
        properties: {
          kind: { type: 'string', enum: ['event', 'task'] },
          title: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD, 모르면 빈 글자' },
          time: { type: 'string', description: 'HH:mm, 모르면 빈 글자' },
          endTime: { type: 'string', description: 'HH:mm, 모르면 빈 글자' },
          topic: { type: 'string', description: '같은 일로 이어지는 일정끼리 같은 짧은 이름' },
          keywords: keywordSchema,
        },
      },
    },
  },
};

const RULES = [
  '답은 JSON 하나예요. schedules에 정리한 일정과 할 일을 넣어요.',
  'kind: 시각이 정해진 약속은 event, 해야 할 일은 task예요. 할 일의 date와 time은 마감이에요.',
  'title: 캘린더에 보일 짧은 제목이에요. 날짜와 시각 말은 빼고, 무엇을 하는지 알 수 있게 써요(예: "민수랑 저녁").',
  'date, time, endTime: 메모에 있는 말로만 정해요. 지어내지 말고 모르면 빈 글자예요.',
  '"다녀와서", "그 전에" 같은 말은 이어지는 약속의 날짜를 기준으로 정해요. 정확한 시각을 모르면 time은 빈 글자예요.',
  // 오전·오후 기준은 규칙(@noteapp/extractor rules/parse.ts의 pmHours [1, 6])과 맞춰요.
  'time은 24시간제예요. 오전·오후 정하기: "오전", "아침", "새벽"이 붙으면 오전, "오후", "저녁", "밤"이 붙으면 오후예요. 그런 말 없이 1~6시면 오후(13~18시), 12시는 낮 12시, 7~11시는 오전이에요. 다만 저녁 식사, 술자리처럼 저녁 일이 분명하면 오후예요.',
  'endTime에 오전·오후가 없으면 시작보다 뒤가 되도록 정해요(예: "11시~1시"는 11:00~13:00).',
  'keywords: 일정마다 언제(when), 어디서(where), 누구랑(who), 무엇을(what), 어떻게(how), 왜(why)를 메모 말 그대로 짧게 뽑아요. 없으면 빈 글자예요.',
  'topic: 같은 일로 이어지는 일정은 같은 topic을 써요. 2~8글자 명사로 써요(예: "성수 저녁 약속").',
  '메모에 일정이나 할 일이 없으면 빈 목록이에요.',
];

function hintBlock(found: Card[]): string {
  if (found.length === 0) return '';
  const lines = found.map((c) => JSON.stringify(scheduleFromCard(c)));
  return `\n\n규칙으로 먼저 찾은 것(참고만 해요, 틀릴 수 있어요):\n${lines.join('\n')}`;
}

/** 메모를 일정으로 정리해 달라는 요청 */
export function buildOrganizeRequest(
  memo: string,
  found: Card[],
  /** 회의록 같은 세션 문서에서 왔으면 true. 앞으로 할 일만 뽑게 해요. */
  fromDocument = false,
): AiRequest {
  return {
    system: [
      '당신은 사용자가 막 쓴 메모를 캘린더 일정으로 정리하는 일정 정리 도우미예요.',
      ...RULES,
      ...(fromDocument
        ? [
            '이 글은 회의록 같은 정리된 문서예요. 이미 끝난 일, 논의 내용, 실적은 빼고 앞으로 할 일정과 할 일만 뽑아요.',
            '담당자가 적혀 있으면 누구랑(who)에 넣어요.',
          ]
        : []),
      `오늘은 ${todayInSeoul()}이고 시간대는 Asia/Seoul이에요. "내일", "다음 주 화요일" 같은 말은 이 날짜 기준으로 YYYY-MM-DD로 바꿔요.`,
    ].join('\n'),
    prompt: `메모 원문:\n${memo.trim()}${hintBlock(found)}`,
    json: ORGANIZE_JSON_SCHEMA,
    maxTokens: 1500,
  };
}

/** 정리한 일정을 사용자 말에 맞게 고쳐 달라는 요청 (대화형 다시 쓰기) */
export function buildReviseScheduleRequest(
  memo: string,
  current: OrganizedSchedule[],
  instruction: string,
): AiRequest {
  return {
    system: [
      '당신은 정리한 일정 목록을 사용자 요청에 맞게 고치는 일정 정리 도우미예요.',
      '요청에 없는 일정은 그대로 두고, 메모에 없는 사실은 지어내지 않아요.',
      ...RULES,
      `오늘은 ${todayInSeoul()}이고 시간대는 Asia/Seoul이에요.`,
    ].join('\n'),
    prompt: [
      `수정 요청:\n${instruction.trim()}`,
      `메모 원문:\n${memo.trim()}`,
      `현재 일정:\n${JSON.stringify({ schedules: current })}`,
    ].join('\n\n'),
    json: ORGANIZE_JSON_SCHEMA,
    maxTokens: 1500,
  };
}

/** 대화형 다시 쓰기에서 바로 누르는 요청 */
export const SCHEDULE_REVISE_PRESETS = [
  '제목을 더 짧게 해줘',
  '하나로 합쳐줘',
  '할 일은 약속 전날까지로 잡아줘',
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function clean(raw: unknown): OrganizedSchedule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = text(r.title, 80);
  if (!title || (r.kind !== 'event' && r.kind !== 'task')) return null;
  const pick = (v: unknown, re: RegExp) => (re.test(text(v)) ? text(v) : '');
  const k = (r.keywords ?? {}) as Record<string, unknown>;
  return {
    kind: r.kind,
    title,
    date: pick(r.date, DATE),
    time: pick(r.time, TIME),
    endTime: pick(r.endTime, TIME),
    topic: text(r.topic, 20) || title,
    keywords: Object.fromEntries(
      KEYWORD_LABELS.map(({ key }) => [key, text(k[key])]),
    ) as unknown as ScheduleKeywords,
  };
}

/** AI 답을 일정 목록으로 바꿔요. JSON이 아니면 null (화면은 규칙 결과로 돌아가요). */
export function parseOrganized(raw: string): OrganizedSchedule[] | null {
  const body = raw
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/```$/, '')
    .trim();
  try {
    const parsed = JSON.parse(body) as { schedules?: unknown };
    if (!Array.isArray(parsed?.schedules)) return null;
    return parsed.schedules.map(clean).filter((s): s is OrganizedSchedule => s !== null);
  } catch {
    return null;
  }
}

/**
 * AI를 못 쓸 때(또는 안 불러도 될 때): 규칙으로 찾은 것을 그대로 보여줘요.
 * 육하원칙은 규칙으로 뽑고(./five-w.ts, 못 찾은 칸은 비워요),
 * 주제도 그 칸으로 묶어요(같은 사람, 같은 장소, 제목에 같은 낱말).
 */
export function fromRules(found: Card[], memo: string): OrganizedSchedule[] {
  const items = found.map((c) => ({
    ...scheduleFromCard(c),
    keywords: keywordsFromRules(memo, c),
    follows: followsPrevious(memo, c),
  }));
  const topics = topicsByRules(items);
  return items.map(({ follows: _follows, ...s }, i) => ({ ...s, topic: topics[i] }));
}

/** 주제별로 묶어요. 처음 나온 순서를 지켜요. */
export function groupByTopic(
  list: OrganizedSchedule[],
): { topic: string; items: { s: OrganizedSchedule; index: number }[] }[] {
  const groups = new Map<string, { s: OrganizedSchedule; index: number }[]>();
  list.forEach((s, index) => {
    const items = groups.get(s.topic) ?? [];
    items.push({ s, index });
    groups.set(s.topic, items);
  });
  return [...groups].map(([topic, items]) => ({ topic, items }));
}
