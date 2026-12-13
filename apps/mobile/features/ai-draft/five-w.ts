import { parseEvent, splitPieces } from '@noteapp/extractor';
import type { Card } from '@noteapp/shared';

import type { OrganizedSchedule, ScheduleKeywords } from './organize';

// 규칙으로 육하원칙을 뽑고, AI를 불러야 하는지 정해요. AI 없이 돌아가요.
// 1. 일정 찾기 규칙(@noteapp/extractor)이 찾은 일정마다 그 문장을 다시 파서에 넣어
//    언제(메모에 쓴 말 그대로), 어디서("~에서"), 누구랑("~랑", "@이름"), 무엇을(나머지 제목)을 꺼내요.
// 2. 어떻게, 왜는 정해진 말만 잡아요(HOW_WORDS, WHY_PATTERN).
// 3. 일정·할 일로 바뀌지 않은 문장 중에 할 일처럼 보이는 게 있을 때만 AI를 불러요(needsAi).
// 4. AI를 불렀으면 규칙이 채운 칸은 그대로 두고 빈칸만 AI 값으로 채워요(mergeWithAi).

const EMPTY: ScheduleKeywords = { when: '', where: '', who: '', what: '', how: '', why: '' };

/** 어떻게: 만나는 방식, 가는 방법. 앞에 있는 말이 먼저예요. */
const HOW_WORDS = [
  '온라인',
  '오프라인',
  '대면',
  '비대면',
  '화상',
  '줌',
  '구글밋',
  '전화',
  '메일',
  '카톡',
  '차로',
  '자차',
  '택시',
  '지하철',
  '버스',
  'KTX',
  '기차',
  '비행기',
  '걸어서',
  '배달',
  '포장',
  '예약',
];

/** 왜: "~하려고", "~하기 위해", "~때문에", "~준비" 앞말 */
const WHY_PATTERN =
  /([가-힣A-Za-z0-9]+(?:\s[가-힣A-Za-z0-9]+)?)\s?(?:하려고|하기\s?위해서?|을\s?위해서?|를\s?위해서?|위해서?|때문에|준비로|준비)/;

/** 언제로 보는 파서 필드 */
const WHEN_FIELDS = new Set(['date', 'time', 'duration', 'recurrence']);

/** 일정 하나의 원문 조각. 카드의 원문 위치(span)로 잘라요. */
function pieceOf(memo: string, card: Card): string {
  const [start, end] = card.source.span;
  return memo.slice(start, end);
}

/** 언제: 파서가 날짜·시각으로 본 부분을 메모에 쓴 그대로 이어 붙여요. 예: "내일 저녁 7시" */
function whenOf(piece: string, spans: { field: string; start: number; end: number }[]): string {
  const parts = spans.filter((s) => WHEN_FIELDS.has(s.field)).sort((a, b) => a.start - b.start);
  if (parts.length === 0) return '';
  // 사이가 띄어쓰기 정도로 가까우면 한 덩어리로 잘라요("내일" + "저녁 7시" -> "내일 저녁 7시").
  const chunks: string[] = [];
  let from = parts[0].start;
  let to = parts[0].end;
  for (const s of parts.slice(1)) {
    if (s.start - to <= 2) {
      to = Math.max(to, s.end);
    } else {
      chunks.push(piece.slice(from, to));
      from = s.start;
      to = s.end;
    }
  }
  chunks.push(piece.slice(from, to));
  return chunks.map((c) => c.trim()).join(', ');
}

function howOf(piece: string): string {
  return HOW_WORDS.find((w) => piece.includes(w)) ?? '';
}

function whyOf(piece: string): string {
  return WHY_PATTERN.exec(piece)?.[1]?.trim() ?? '';
}

/** 일정 카드 하나의 육하원칙을 규칙으로 뽑아요. 못 찾은 칸은 빈 글자예요. */
export function keywordsFromRules(memo: string, card: Card): ScheduleKeywords {
  const piece = pieceOf(memo, card);
  const parsed = parseEvent(piece);
  return {
    when: whenOf(piece, parsed.spans),
    where: parsed.location ?? '',
    who: parsed.attendees.join(', '),
    what: card.title,
    how: howOf(piece),
    why: whyOf(piece),
  };
}

/** 할 일이나 약속처럼 보이는 말. "~기"로 끝나는 말, "~해야", "~까지", "예정", "약속" 같은 말이에요. */
const TODO_HINT = /[가-힣]기(?:\s|$)|해야|할\s?것|까지|예정|약속|챙기|준비|예약/;
/** 지난 일: "~었다", "~했다". 일정이 아니에요. */
const PAST_HINT = /(?:었|았|였|했)(?:다|어요|음)(?:\s|$)/;

/** 남은 문장이 할 일이나 약속처럼 보이는지. "회의비 2만원 정도", "맛있었다"는 아니에요. */
export function looksLikeTodo(piece: string): boolean {
  return TODO_HINT.test(piece) && !PAST_HINT.test(piece);
}

/**
 * AI를 불러야 하는지. 일정·할 일로 바뀌지 않고 남은 문장 중에
 * 할 일이나 약속처럼 보이는 게 있을 때만 불러요.
 * 메모나 감상처럼 일정이 아닌 문장만 남았으면 부르지 않아요(규칙이 아무것도 못 찾았어도).
 */
export function needsAi(memo: string, found: Card[]): boolean {
  return leftoverPieces(memo, found).some(looksLikeTodo);
}

/** 일정·할 일 어디에도 들어가지 않은 문장. 두 글자 이상 한글·영문이 있는 것만 봐요. */
export function leftoverPieces(memo: string, found: Card[]): string[] {
  const covered = found.map((c) => c.source.span);
  return splitPieces(memo)
    .filter((p) => {
      const start = p.start;
      const end = p.start + p.text.length;
      return !covered.some(([s, e]) => s < end && start < e);
    })
    .map((p) => p.text.trim())
    .filter((t) => (t.match(/[가-힣A-Za-z]/g)?.length ?? 0) >= 2);
}

/** 규칙 칸을 먼저 두고, 빈칸만 AI 값으로 채워요. */
export function fillBlanks(rule: ScheduleKeywords, ai: ScheduleKeywords): ScheduleKeywords {
  const out = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof ScheduleKeywords)[]) {
    out[key] = rule[key].trim() ? rule[key] : ai[key];
  }
  return out;
}

/**
 * AI가 정리한 일정마다, 같은 일정을 규칙도 찾았으면 규칙 칸을 먼저 써요.
 * 같은 일정: 날짜가 같고(둘 다 없어도 같음), 시각이 같거나 제목이 서로 겹쳐요.
 */
export function mergeWithAi(
  ai: OrganizedSchedule[],
  rules: OrganizedSchedule[],
): OrganizedSchedule[] {
  const used = new Set<number>();
  return ai.map((item) => {
    const i = rules.findIndex(
      (r, idx) =>
        !used.has(idx) &&
        r.date === item.date &&
        ((r.time && r.time === item.time) || overlaps(r.title, item.title)),
    );
    if (i === -1) return item;
    used.add(i);
    return { ...item, keywords: fillBlanks(rules[i].keywords, item.keywords) };
  });
}

/** 제목이 서로 겹치는지: 한쪽이 다른 쪽을 품거나, 두 글자 이상 낱말을 같이 가져요. */
function overlaps(a: string, b: string): boolean {
  const x = a.replace(/\s/g, '');
  const y = b.replace(/\s/g, '');
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const words = (s: string) => new Set(s.split(/\s+/).filter((w) => w.length >= 2));
  const wa = words(a);
  return [...words(b)].some((w) => wa.has(w));
}
