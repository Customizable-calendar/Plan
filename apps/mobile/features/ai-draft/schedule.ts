import { extractCards } from '@noteapp/extractor';
import type { Card, Note } from '@noteapp/shared';

// AI 초안의 일정 한 줄과 캘린더 카드 사이를 바꿔요. 화면 없이 쓰는 순수 함수예요.
// 일정은 확인한 카드로 저장하면 캘린더가 그대로 보여줘요(캘린더는 확인한 일정·할 일 카드를 읽어요).
// 시간은 한국 시간(+09:00) 글자로 다루고, 카드에 넣을 때 UTC로 바꿔요.

export interface DraftSchedule {
  kind: 'event' | 'task';
  title: string;
  /** YYYY-MM-DD, 모르면 '' */
  date: string;
  /** HH:mm, 모르면 '' */
  time: string;
  /** 일정이 끝나는 HH:mm, 모르면 '' */
  endTime: string;
}

/** 오늘 날짜(한국 시간) YYYY-MM-DD */
export function todayInSeoul(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

function seoulToIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+09:00`).toISOString();
}

/**
 * 일정 하나를 확인한 카드로 바꿔요. 캘린더가 이 카드를 읽어요.
 * - 시각이 있는 일정: 시작과 끝(끝을 모르면 1시간)
 * - 날짜만 있는 일정, 할 일: 그날 마감(시각을 모르면 23:59). 메모 규칙과 같아요.
 * - 날짜를 모르는 할 일: 마감 없이
 * 원문 위치(source)는 일정이 나온 메모를 가리켜요.
 */
export function toCalendarCard(
  s: DraftSchedule,
  source: Card['source'],
  id: string,
  now = new Date(),
): Card {
  const base = {
    id,
    status: 'confirmed' as const,
    title: s.title,
    source,
    createdAt: now.toISOString(),
  };
  if (s.kind === 'event' && s.date && s.time) {
    const startAt = seoulToIso(s.date, s.time);
    let endAt = s.endTime ? seoulToIso(s.date, s.endTime) : '';
    if (!endAt || endAt <= startAt) endAt = new Date(Date.parse(startAt) + 3600_000).toISOString();
    return { ...base, type: 'event', startAt, endAt };
  }
  return {
    ...base,
    type: 'task',
    ...(s.date ? { dueAt: seoulToIso(s.date, s.time || '23:59') } : {}),
  };
}

/** 화면에 보일 때: "12/8 (월) 19:00~20:00", "12/8 (월)까지", "날짜 없음" */
export function scheduleLabel(s: DraftSchedule): string {
  if (!s.date) return s.kind === 'task' ? '마감 없음' : '날짜 없음';
  const d = new Date(`${s.date}T12:00:00+09:00`);
  const day = '일월화수목금토'[d.getUTCDay()];
  const md = `${Number(s.date.slice(5, 7))}/${Number(s.date.slice(8, 10))} (${day})`;
  if (s.kind === 'event' && s.time) return `${md} ${s.time}${s.endTime ? `~${s.endTime}` : ''}`;
  return `${md}${s.time ? ` ${s.time}` : ''}까지`;
}

/** ISO 시각을 한국 시간 날짜와 HH:mm으로 */
function seoulParts(iso: string): { date: string; time: string } {
  const local = new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** 규칙으로 찾은 일정·할 일 카드를 일정 칸 한 줄로 바꿔요. 마감 23:59는 시각 없음으로 봐요. */
export function scheduleFromCard(card: Card): DraftSchedule {
  if (card.type === 'event' && card.startAt) {
    const start = seoulParts(card.startAt);
    const end = card.endAt ? seoulParts(card.endAt) : null;
    return {
      kind: 'event',
      title: card.title,
      date: start.date,
      time: start.time,
      endTime: end && end.date === start.date ? end.time : '',
    };
  }
  const due = card.dueAt ? seoulParts(card.dueAt) : null;
  return {
    kind: 'task',
    title: card.title,
    date: due?.date ?? '',
    time: due && due.time !== '23:59' ? due.time : '',
    endTime: '',
  };
}

/**
 * 메모에 적힌 일정과 할 일을 규칙으로 찾아요. 저장하지 않고 돌려만 줘요.
 * "내일 6시 미팅"처럼 일정만 있는 메모는 글이 아니라 여기서 일정 칸으로 가요.
 */
export async function findSchedulesInMemo(note: Note, now = new Date()): Promise<Card[]> {
  const found = await extractCards(note, { now, timezone: 'Asia/Seoul' });
  return found.filter((c) => c.type === 'event' || c.type === 'task');
}
