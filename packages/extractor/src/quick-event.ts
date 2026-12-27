import { parseEvent } from './rules';
import type { ParsedEvent } from './rules';
import { tidySpokenTitle } from './spoken';
import { fromLocalFrame, toLocalFrame } from './zone';

// 한마디 일정: "내일 3시 강남역에서 김 과장이랑 미팅"처럼 짧게 말한 것을 일정 하나로 바꿔요. (담당: B)
// 날짜·시각·장소·사람은 메모 파서(parseEvent, A의 단어 사전)를 그대로 써요.

export interface QuickEvent {
  kind: 'event' | 'task';
  title: string;
  /** 일정: 시작·끝 (ISO, UTC) */
  startAt?: string;
  endAt?: string;
  allDay: boolean;
  /** 할 일: 마감 (ISO, UTC) */
  dueAt?: string;
  location?: string;
  method?: string;
  attendees: string[];
  /** 시작 몇 분 전 알림 */
  alarms: number[];
}

export interface QuickEventOptions {
  now?: Date;
  /** IANA 시간대 (기본 Asia/Seoul). 기기 시간대와 상관없이 이 시간대 벽시계로 읽어요. */
  timezone?: string;
  /** 이보다 긴 말은 한마디로 보지 않아요 (기본 60자) */
  maxChars?: number;
}

/** 말 앞뒤 군말과 비서에게 하는 말("일정 잡아 줘", "캘린더에 넣어 줘") */
const FILLER_LEAD = /^(?:(?:어|음|그|저|아|자|에)\s*[,.]?\s+)+/;
const COMMAND_TAIL =
  /\s*(?:(?:일정|약속|캘린더|달력)(?:에|으로|를|을)?\s*)?(?:좀\s*)?(?:잡아|넣어|추가해|등록해|만들어|저장해|기록해|적어)\s*(?:줘|줄래|주세요|줘요|주라|둬|두세요)?[.!?]*$/;
const COMMAND_ONLY_TAIL = /\s*(?:일정|약속)\s*(?:추가|등록|잡기)?[.!?]*$/;

/** 받아쓴 한마디를 파서에 넣기 좋게 다듬어요 */
export function tidyQuickSpeech(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(FILLER_LEAD, '')
    .replace(/[.!?]+$/, '')
    .trim();
}

function cleanTitle(raw: string): string {
  let t = raw.replace(/[.,!?]+$/, '').trim();
  t = t.replace(COMMAND_TAIL, '').trim();
  t = tidySpokenTitle(t);
  const shorter = t.replace(COMMAND_ONLY_TAIL, '').trim();
  if (shorter.length >= 2) t = shorter;
  return t.replace(/^[,\s]+|[,\s]+$/g, '');
}

function hasWhen(p: ParsedEvent): boolean {
  return p.spans.some((s) => s.field === 'date' || s.field === 'time');
}

/**
 * 짧은 받아쓰기에서 일정 하나를 찾아요. 날짜나 시각이 없거나 말이 길면(회의록) undefined.
 * "까지"로 끝나는 마감은 할 일로 봐요.
 */
export function quickEventFromSpeech(
  text: string,
  options: QuickEventOptions = {},
): QuickEvent | undefined {
  const said = tidyQuickSpeech(text);
  if (!said || said.length > (options.maxChars ?? 60)) return undefined;
  const tz = options.timezone ?? 'Asia/Seoul';
  const at = (d: Date) => fromLocalFrame(d, tz).toISOString();
  const p = parseEvent(said, { now: toLocalFrame(options.now ?? new Date(), tz) });
  if (!hasWhen(p) || !p.start) return undefined;

  const title = cleanTitle(p.title) || (p.attendees[0] ? `${p.attendees[0]} 만남` : '');
  if (!title) return undefined;

  const hasTime = p.spans.some((s) => s.field === 'time');
  const isDeadline = p.type === 'task' || (/까지|마감/.test(said) && (p.allDay || !hasTime));
  const base = {
    title,
    location: p.location,
    method: p.method,
    attendees: p.attendees,
    alarms: p.alarmOff ? [] : p.alarms,
  };
  if (isDeadline) {
    // 종일 마감은 그날 23:59(한국 시간)로 둬요. 메모 규칙과 같아요.
    const due = p.allDay ? new Date(p.start.getTime() + (24 * 60 - 1) * 60_000) : p.start;
    return { ...base, kind: 'task', allDay: p.allDay, dueAt: at(due) };
  }
  return {
    ...base,
    kind: 'event',
    allDay: p.allDay,
    startAt: at(p.start),
    endAt: at(p.end ?? new Date(p.start.getTime() + 3600_000)),
  };
}

/**
 * 일정 제목들에서 받아쓰기 힌트로 쓸 사람, 장소, 다듬은 제목을 따로 뽑아요.
 * "김대리랑 점심 강남역" → 사람 ["김대리"], 장소 ["강남역"], 제목 ["점심"]
 */
export function wordsFromEventTitles(titles: readonly string[]): {
  people: string[];
  places: string[];
  titles: string[];
} {
  const people: string[] = [];
  const places: string[] = [];
  const clean: string[] = [];
  const push = (list: string[], v?: string) => {
    const t = v?.trim();
    if (t && !list.includes(t)) list.push(t);
  };
  for (const raw of titles) {
    const p = parseEvent(raw);
    for (const a of p.attendees) push(people, a);
    push(places, p.location);
    push(clean, p.title || raw);
  }
  return { people, places, titles: clean };
}
