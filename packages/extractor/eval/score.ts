import type { Card } from '@noteapp/shared';

import { extractCards } from '../src';
import { parseEvent } from '../src/rules';
import { toLocalFrame } from '../src/zone';

// 규칙 점수판: 예시 메모(cases/eval.json)마다 규칙이 찾은 일정·할 일을 정답과 맞춰 보고,
// 칸마다 몇 개 맞혔는지 세요. 테스트처럼 실패하지 않고 점수만 내요.
//
// 맞춰 보는 법
// 1. 정답 일정과 규칙이 찾은 일정을 짝지어요. 제목이 가장 비슷한 것끼리(두 글자씩 겹치는 정도),
//    제목이 전혀 안 겹치면 날짜·시각이 같은 것끼리 짝지어요.
// 2. 짝이 없는 정답은 "못 찾음", 짝이 없는 규칙 결과는 "잘못 찾음"이에요.
// 3. 짝지은 것마다 구분(일정·할 일), 날짜, 시각, 제목, 장소, 사람을 따로 채점해요.
//    장소와 사람은 정답에 적힌 것만 채점해요. 빈 값이면 "없어야 맞음"이에요.

export interface ExpectedItem {
  type: 'event' | 'task';
  title: string;
  /** 일정 시작. "2026-12-15 19:00" 또는 하루 종일이면 "2026-12-19" */
  start?: string;
  /** 일정 끝. 적었을 때만 채점해요. */
  end?: string;
  /** 할 일 마감. 없으면 마감 없는 할 일이에요. */
  due?: string;
  location?: string;
  people?: string[];
}

export interface EvalCase {
  id: string;
  tag: string;
  text: string;
  now?: string;
  /** 규칙으로는 무리인 예시(뜻을 읽어야 하는 것). 이유를 적으면 점수에서 빼요. */
  ruleSkip?: string;
  expected: ExpectedItem[];
}

export interface EvalFile {
  now: string;
  timezone: string;
  cases: EvalCase[];
}

/** 규칙이 찾은 일정·할 일 하나를 정답과 같은 모양으로 */
export interface FoundItem {
  type: 'event' | 'task';
  title: string;
  date?: string;
  time?: string;
  endTime?: string;
  location: string;
  people: string[];
}

export const FIELDS = ['구분', '날짜', '시각', '제목', '장소', '사람'] as const;
export type Field = (typeof FIELDS)[number];

export interface Miss {
  id: string;
  tag: string;
  text: string;
  what: string;
}

export interface Score {
  cases: number;
  expected: number;
  found: number;
  matched: number;
  /** 칸마다 [맞음, 채점한 수] */
  fields: Record<Field, [number, number]>;
  /** 종류(tag)마다 [찾음, 정답 수, 잘못 찾음] */
  byTag: Record<string, [number, number, number]>;
  misses: Miss[];
  /** ruleSkip으로 뺀 예시 */
  skipped: { id: string; reason: string }[];
}

/** 순간 → 그 시간대의 "YYYY-MM-DD"와 "HH:mm" */
function wall(iso: string, timezone: string): { date: string; time: string } {
  const d = toLocalFrame(new Date(iso), timezone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/** 카드 → 비교용 모양. 하루 종일 일정과 날짜만 있는 마감(23:59)은 시각이 없어요. */
export function toFound(card: Card, text: string, timezone: string): FoundItem {
  const [s, e] = card.source.span;
  const parsed = parseEvent(text.slice(s, e));
  const base = {
    type: card.type as 'event' | 'task',
    title: card.title,
    location: parsed.location ?? '',
    people: parsed.attendees,
  };
  if (card.type === 'task') {
    if (!card.dueAt) return base;
    const due = wall(card.dueAt, timezone);
    return { ...base, date: due.date, time: due.time === '23:59' ? undefined : due.time };
  }
  if (!card.startAt) return base;
  const start = wall(card.startAt, timezone);
  const end = card.endAt ? wall(card.endAt, timezone) : undefined;
  const allDay =
    start.time === '00:00' &&
    end?.time === '00:00' &&
    (Date.parse(card.endAt!) - Date.parse(card.startAt)) % 86_400_000 === 0;
  return {
    ...base,
    date: start.date,
    time: allDay ? undefined : start.time,
    endTime: allDay ? undefined : end?.time,
  };
}

function split(value?: string): { date?: string; time?: string } {
  if (!value) return {};
  const [date, time] = value.split(' ');
  return { date, time };
}

/** 두 글자씩 겹치는 정도(0~1). 띄어쓰기는 빼고 봐요. */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = s.replace(/\s/g, '');
    const out: string[] = [];
    for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
    return out.length ? out : t ? [t] : [];
  };
  const x = grams(a);
  const y = grams(b);
  if (!x.length || !y.length) return 0;
  const pool = [...y];
  let hit = 0;
  for (const g of x) {
    const i = pool.indexOf(g);
    if (i !== -1) {
      hit++;
      pool.splice(i, 1);
    }
  }
  return (2 * hit) / (x.length + y.length);
}

/** 정답과 규칙 결과를 짝지어요. [정답 번호, 결과 번호] 목록 */
export function pair(expected: ExpectedItem[], found: FoundItem[]): [number, number][] {
  const options: { e: number; f: number; score: number }[] = [];
  expected.forEach((want, e) => {
    const when = split(want.type === 'event' ? want.start : want.due);
    found.forEach((got, f) => {
      const sim = similarity(want.title, got.title);
      const sameWhen = when.date !== undefined && when.date === got.date && when.time === got.time;
      if (sim > 0 || sameWhen) options.push({ e, f, score: sim + (sameWhen ? 0.5 : 0) });
    });
  });
  options.sort((a, b) => b.score - a.score);
  const usedE = new Set<number>();
  const usedF = new Set<number>();
  const pairs: [number, number][] = [];
  for (const o of options) {
    if (usedE.has(o.e) || usedF.has(o.f)) continue;
    usedE.add(o.e);
    usedF.add(o.f);
    pairs.push([o.e, o.f]);
  }
  return pairs;
}

const show = (v?: string) => (v ? `"${v}"` : '없음');

/** 짝지은 정답·결과 하나를 칸마다 채점해요. 채점하지 않는 칸은 빠져요. */
export function grade(want: ExpectedItem, got: FoundItem): Partial<Record<Field, string | true>> {
  const when = split(want.type === 'event' ? want.start : want.due);
  const out: Partial<Record<Field, string | true>> = {};
  out['구분'] = want.type === got.type || `기대 ${want.type}, 받음 ${got.type}`;
  out['날짜'] = when.date === got.date || `기대 ${show(when.date)}, 받음 ${show(got.date)}`;
  if (when.date) {
    const endWant = split(want.end).time;
    const okStart = when.time === got.time;
    const okEnd = endWant === undefined || endWant === got.endTime;
    out['시각'] =
      (okStart && okEnd) ||
      `기대 ${show(when.time)}${endWant ? `~${endWant}` : ''}, 받음 ${show(got.time)}${
        endWant ? `~${got.endTime ?? '없음'}` : ''
      }`;
  }
  out['제목'] = want.title === got.title || `기대 "${want.title}", 받음 "${got.title}"`;
  if (want.location !== undefined) {
    out['장소'] =
      want.location === got.location || `기대 ${show(want.location)}, 받음 ${show(got.location)}`;
  }
  if (want.people !== undefined) {
    const a = [...want.people].sort().join(', ');
    const b = [...got.people].sort().join(', ');
    out['사람'] = a === b || `기대 ${show(a)}, 받음 ${show(b)}`;
  }
  return out;
}

/** 예시 전부를 돌려 점수를 내요. */
export async function scoreAll(file: EvalFile): Promise<Score> {
  const fields = Object.fromEntries(FIELDS.map((f) => [f, [0, 0]])) as Score['fields'];
  const score: Score = {
    cases: 0,
    expected: 0,
    found: 0,
    matched: 0,
    fields,
    byTag: {},
    misses: [],
    skipped: [],
  };
  for (const c of file.cases) {
    if (c.ruleSkip) {
      score.skipped.push({ id: c.id, reason: c.ruleSkip });
      continue;
    }
    const now = new Date(c.now ?? file.now);
    const cards = await extractCards(
      { id: c.id, text: c.text, createdAt: now.toISOString() },
      { now, timezone: file.timezone },
    );
    const found = cards
      .filter((card) => card.type === 'event' || card.type === 'task')
      .map((card) => toFound(card, c.text, file.timezone));
    const pairs = pair(c.expected, found);
    const miss = (what: string) => score.misses.push({ id: c.id, tag: c.tag, text: c.text, what });

    score.cases++;
    score.expected += c.expected.length;
    score.found += found.length;
    score.matched += pairs.length;
    const tag = (score.byTag[c.tag] ??= [0, 0, 0]);
    tag[0] += pairs.length;
    tag[1] += c.expected.length;
    tag[2] += found.length - pairs.length;

    const pairedE = new Set(pairs.map(([e]) => e));
    const pairedF = new Set(pairs.map(([, f]) => f));
    c.expected.forEach((want, e) => {
      if (!pairedE.has(e))
        miss(`못 찾음: ${want.type === 'event' ? '일정' : '할 일'} "${want.title}"`);
    });
    found.forEach((got, f) => {
      if (!pairedF.has(f))
        miss(`잘못 찾음: ${got.type === 'event' ? '일정' : '할 일'} "${got.title}"`);
    });
    for (const [e, f] of pairs) {
      for (const [field, result] of Object.entries(grade(c.expected[e], found[f]))) {
        const slot = score.fields[field as Field];
        slot[1]++;
        if (result === true) slot[0]++;
        else miss(`${field}: ${result}`);
      }
    }
  }
  return score;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');

/** 점수를 읽기 좋은 글로 */
export function formatScore(score: Score, file: EvalFile): string {
  const lines: string[] = [];
  lines.push(`규칙 점수판: 예시 ${score.cases}개, 기준 시각 ${file.now}`);
  if (score.skipped.length) {
    lines.push(`규칙으로 무리라 뺀 예시 ${score.skipped.length}개`);
    for (const s of score.skipped) lines.push(`  ${s.id}: ${s.reason}`);
  }
  lines.push('');
  lines.push(
    `일정 찾기   ${score.matched}/${score.expected}  ${pct(score.matched, score.expected)}`,
  );
  const wrong = score.found - score.matched;
  lines.push(`잘못 찾음   ${wrong}개 (규칙이 찾은 ${score.found}개 중 ${pct(wrong, score.found)})`);
  lines.push('');
  lines.push('찾은 것 중 칸별로 맞힌 비율');
  for (const f of FIELDS) {
    const [ok, all] = score.fields[f];
    lines.push(`  ${f}  ${ok}/${all}  ${pct(ok, all)}`);
  }
  lines.push('');
  lines.push('종류별 일정 찾기 (잘못 찾음)');
  for (const [tag, [ok, all, wrongs]] of Object.entries(score.byTag)) {
    lines.push(`  ${tag}  ${ok}/${all}  ${pct(ok, all)}  (잘못 ${wrongs})`);
  }
  lines.push('');
  lines.push(`틀린 곳 ${score.misses.length}개`);
  let last = '';
  for (const m of score.misses) {
    if (m.id !== last) lines.push(`  ${m.id} [${m.tag}] ${m.text.replace(/\n/g, ' / ')}`);
    lines.push(`    ${m.what}`);
    last = m.id;
  }
  return lines.join('\n');
}
