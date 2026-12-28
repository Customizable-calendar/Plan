import type { MeetingSummary } from './minutes';
import { clockOf, type SpeakerNames, speakerLabel, type TimedText } from './transcript';

// 회의 정리(요약, 결정 사항, 할 일·담당자)를 AI에 물을 글을 만들고, 받은 답을 안전하게 읽어요.
// AI를 부르는 건 앱(apps/mobile/features/stt/ai.ts)이 하고, 여기는 화면 없이 쓰는 순수 함수예요. (담당: B)

/** AI에 보낼 대화 길이 한도(글자). 넘으면 앞뒤를 남기고 가운데를 줄여요. 3시간 회의도 들어가요. */
export const MEETING_PROMPT_MAX_CHARS = 120_000;

/** "[0:05] 김지수: …" 줄들. 너무 길면 앞 절반·뒤 절반만 남기고 가운데에 줄였다고 적어요. */
export function meetingTranscript(
  lines: readonly TimedText[],
  names?: SpeakerNames,
  maxChars = MEETING_PROMPT_MAX_CHARS,
): string {
  const rows = lines.map(
    (l) =>
      `[${clockOf(l.startMs)}] ${l.speaker === undefined ? '' : `${speakerLabel(l.speaker, names)}: `}${l.text}`,
  );
  const full = rows.join('\n');
  if (full.length <= maxChars) return full;
  const half = Math.floor(maxChars / 2);
  let head = '';
  let i = 0;
  while (i < rows.length && head.length + rows[i]!.length + 1 <= half) head += `${rows[i++]}\n`;
  let tail = '';
  let j = rows.length - 1;
  while (j >= i && tail.length + rows[j]!.length + 1 <= half) tail = `${rows[j--]}\n${tail}`;
  return `${head}(… 가운데 ${j - i + 1}줄 줄임 …)\n${tail}`.trimEnd();
}

export const MEETING_SUMMARY_SYSTEM = [
  '너는 한국어 회의록을 정리하는 비서야. 받아쓴 대화만 보고 정리해.',
  '규칙:',
  '1. overview: 회의 내용을 2~4문장으로 요약해.',
  '2. decisions: 회의에서 정해진 것만 짧은 문장으로. 논의만 하고 안 정한 건 넣지 마.',
  '3. actions: 누군가 하기로 한 일. task는 동사로 끝나게 짧게. owner는 대화에 나온 이름이나 "화자 1"처럼 적힌 그대로, 모르면 비워. due는 말한 기한 그대로(예: "금요일까지"), 없으면 비워.',
  '4. 대화에 없는 사실, 이름, 날짜를 지어내지 마. 없으면 빈 목록으로 둬.',
  '5. 받아쓰기 오인식으로 보이는 말은 문맥에 맞게 읽되, 확실하지 않으면 빼.',
].join('\n');

export const MEETING_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    overview: { type: 'string' },
    decisions: { type: 'array', items: { type: 'string' } },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          owner: { type: 'string' },
          due: { type: 'string' },
        },
        required: ['task'],
        additionalProperties: false,
      },
    },
  },
  required: ['overview', 'decisions', 'actions'],
  additionalProperties: false,
} as const;

const clean = (v: unknown, max = 300): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : undefined;
};

/** AI 답(JSON 글 또는 객체)을 MeetingSummary로. 모양이 틀린 칸은 버려요. 못 읽으면 null이에요. */
export function parseMeetingSummary(raw: unknown): MeetingSummary | null {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const o = data as { overview?: unknown; decisions?: unknown; actions?: unknown };
  const decisions = (Array.isArray(o.decisions) ? o.decisions : [])
    .map((d) => clean(d))
    .filter((d): d is string => Boolean(d))
    .slice(0, 30);
  const actions = (Array.isArray(o.actions) ? o.actions : [])
    .flatMap((a) => {
      if (!a || typeof a !== 'object') return [];
      const x = a as { task?: unknown; owner?: unknown; due?: unknown };
      const task = clean(x.task);
      if (!task) return [];
      const owner = clean(x.owner, 40);
      const due = clean(x.due, 40);
      return [{ task, ...(owner ? { owner } : {}), ...(due ? { due } : {}) }];
    })
    .slice(0, 30);
  const overview = clean(o.overview, 2000);
  if (!overview && decisions.length === 0 && actions.length === 0) return null;
  return { ...(overview ? { overview } : {}), decisions, actions };
}
