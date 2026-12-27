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
