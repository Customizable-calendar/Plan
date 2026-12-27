// 학습일지 md를 "한눈에 보기" 화면용으로 읽어요. 화면 없이 쓰는 순수 함수예요.
// 계산은 이미 있는 함수(할 일 표 tasks.ts, 시간과 컨디션과 복습 widgets.ts)를 그대로 써요.

import { parseTaskLine, summarize, type TaskRow, type TaskSummary } from './tasks';
import {
  FENCE_CLOSE,
  fieldValue,
  parseCondition,
  parseReview,
  parseTime,
  SLOTS_PER_HOUR,
  WIDGET_OPEN,
  type WidgetType,
} from './widgets';

export interface StudyLog {
  goal: string;
  tasks: TaskRow[];
  summary: TaskSummary;
  /** 시간마다 공부한 분(0~60). 24칸이에요. */
  hours: number[];
  studyMinutes: number;
  condition: string;
  review: Record<number, boolean>;
  /** 회고 칸의 줄들. "잘된 것: ..." 같은 이름표가 있으면 나눠요. */
  retro: { label: string; text: string }[];
}

/** ```할일 같은 위젯 칸마다 안쪽 줄과 그 줄 번호를 모아요. */
function widgetLines(body: string): Record<WidgetType, { text: string; line: number }[]> {
  const out: Record<WidgetType, { text: string; line: number }[]> = {
    tasks: [],
    time: [],
    summary: [],
    review: [],
  };
  let open: WidgetType | null = null;
  body.split('\n').forEach((raw, line) => {
    const trimmed = raw.trim();
    if (open) {
      if (trimmed === FENCE_CLOSE) open = null;
      else out[open].push({ text: raw, line });
      return;
    }
    open = WIDGET_OPEN[trimmed] ?? null;
  });
  return out;
}

/** "## 회고" 아래 "- " 줄들 */
function retroLines(body: string): StudyLog['retro'] {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => /^#{1,6}\s+.*회고/.test(l));
  if (start < 0) return [];
  const out: StudyLog['retro'] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(l)) break;
    const text = l.replace(/^\s*[-*]\s*/, '').trim();
    if (!text) continue;
    const m = text.match(/^([^:]{1,20}):\s*(.*)$/);
    // "잘된 것:"처럼 이름표만 있고 값이 비었으면 빼요.
    if (m) {
      if (m[2]?.trim()) out.push({ label: m[1]?.trim() ?? '', text: m[2].trim() });
    } else out.push({ label: '', text });
  }
  return out;
}

export function parseStudyLog(body: string): StudyLog {
  const w = widgetLines(body);
  const tasks = w.tasks
    .map(({ text, line }) => parseTaskLine(text, line))
    // 양식의 빈 줄( |  |  |  | )은 빼요.
    .filter((r) => r.subject || r.task);
  const slots = parseTime(w.time.map((l) => l.text).join(', '));
  const hours = new Array<number>(24).fill(0);
  for (const s of slots) hours[Math.floor(s / SLOTS_PER_HOUR)] += 10;
  return {
    goal: fieldValue(body, '오늘 목표'),
    tasks,
    summary: summarize(tasks),
    hours,
    studyMinutes: slots.size * 10,
    condition: parseCondition(w.summary.map((l) => l.text)),
    review: parseReview(w.review.map((l) => l.text)),
    retro: retroLines(body),
  };
}

/** 아무것도 안 쓴 학습일지인지. 빈 양식이면 보기 대신 쓰기부터 보여줘요. */
export function isEmptyStudyLog(log: StudyLog): boolean {
  return (
    !log.goal &&
    !log.tasks.length &&
    !log.studyMinutes &&
    !log.condition &&
    !Object.values(log.review).some(Boolean) &&
    !log.retro.length
  );
}

// ---- 이번 주 보기: 같은 주(월요일부터 일요일)의 학습일지를 모아요. ----

export interface StudyWeekDay {
  /** 월, 화, ... */
  label: string;
  date: Date;
  minutes: number;
  /** 그날 쓴 일지 id. 없으면 null */
  docId: string | null;
  isBase: boolean;
}

export interface StudyWeek {
  days: StudyWeekDay[];
  totalMinutes: number;
  /** 쓴 날 수 */
  writtenDays: number;
  /** 이번 주 할 일 결과로 센 달성률. 결과를 하나도 안 적었으면 null */
  rate: number | null;
  /** 기준 날부터 거꾸로 이어서 쓴 날 수 (이번 주 안에서) */
  streak: number;
  /** 과목별 실제 공부 분. 많은 순서예요. */
  subjects: { name: string; minutes: number }[];
}

export const DAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'];

/** 그 날이 들어 있는 주의 월요일 0시 */
export function weekStart(day: Date): Date {
  const offset = (day.getDay() + 6) % 7; // 월요일이 0
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - offset);
}

/**
 * docs: 학습일지들 ({ id, day: 일지의 날, body, updatedAt }).
 * base: 기준 날(보고 있는 일지의 날). 그 주를 모으고, 연속 기록은 이 날부터 거꾸로 세요.
 */
export function studyWeek(
  docs: { id: string; day: Date; body: string; updatedAt: string }[],
  base: Date,
): StudyWeek {
  const start = weekStart(base);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const subjects = new Map<string, number>();
  let done = 0;
  let judged = 0;

  const days = DAY_LABELS.map((label, i) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    // 그날 일지가 여러 개면 가장 최근에 고친 것
    const doc = docs
      .filter((d) => same(d.day, date))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    let minutes = 0;
    if (doc) {
      const log = parseStudyLog(doc.body);
      minutes = log.studyMinutes;
      done += log.summary.done;
      judged += log.summary.done + log.summary.partly + log.summary.missed;
      for (const t of log.tasks) {
        const actual = Number.parseInt(t.actual, 10) || 0;
        if (t.subject && actual) subjects.set(t.subject, (subjects.get(t.subject) ?? 0) + actual);
      }
    }
    return { label, date, minutes, docId: doc?.id ?? null, isBase: same(date, base) };
  });

  // 연속 기록: 기준 날부터 거꾸로, 일지가 있는 날이 이어지는 만큼
  let streak = 0;
  for (let i = days.findIndex((d) => d.isBase); i >= 0 && days[i]?.docId; i--) streak++;

  return {
    days,
    totalMinutes: days.reduce((sum, d) => sum + d.minutes, 0),
    writtenDays: days.filter((d) => d.docId).length,
    rate: judged ? Math.round((done / judged) * 100) : null,
    streak,
    subjects: [...subjects.entries()]
      .map(([name, minutes]) => ({ name, minutes }))
      .sort((a, b) => b.minutes - a.minutes),
  };
}
