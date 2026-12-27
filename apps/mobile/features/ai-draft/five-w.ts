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

// ---------------------------------------------------------------------------
// 규칙으로 주제 묶기. AI 없이 정리할 때 일정끼리 같은 일로 이어지는지 육하원칙 칸으로 봐요.
// 두 일정이 아래 중 하나면 같은 주제예요. 이어진 것끼리는 한 묶음이 돼요(A와 B, B와 C면 A, B, C).
// - 누구랑에 같은 사람이 있고 날짜가 같아요(한쪽이 날짜를 모르면 같다고 봐요). 다른 날 만나면 다른 약속이에요.
// - 어디서가 같거나, 한쪽의 어디서가 다른 쪽 제목에 나와요("파스타집에서 저녁"과 "파스타집 후기 확인").
// - 무엇을(제목)에 같은 낱말이 있어요.
// - "그 전에", "끝나고", "다녀와서"처럼 앞 일정에 잇는 말로 시작하면 바로 앞 일정과 같은 주제예요. "약속", "확인", "내일"처럼 어디에나 붙는 말은 빼요.
// 주제 이름은 묶은 까닭이 된 말 그대로 써요(지어내지 않아요). 혼자인 일정은 제목이 주제예요.

/** 어느 일정에나 붙어서 묶는 까닭이 되지 못하는 말 */
const COMMON_WORDS = new Set([
  '약속',
  '일정',
  '확인',
  '준비',
  '하기',
  '예약',
  '연락',
  '오늘',
  '내일',
  '모레',
  '아침',
  '점심',
  '저녁',
  '오전',
  '오후',
  '이번',
  '다음',
]);

/** 낱말 끝의 조사를 떼요. "파스타집에서"는 "파스타집" */
function stem(word: string): string {
  const cut = word.replace(
    /(에서|까지|부터|이랑|에게|한테|으로|을|를|이|가|은|는|에|랑|와|과|도|의|로)$/,
    '',
  );
  return cut.length >= 2 ? cut : word;
}

/** 제목에서 묶는 데 쓸 낱말. 두 글자 이상, 흔한 말은 빼요. */
function topicWords(title: string): string[] {
  return title
    .split(/[\s,./]+/)
    .map(stem)
    .filter((w) => w.length >= 2 && !COMMON_WORDS.has(w));
}

const people = (who: string) =>
  who
    .split(/,\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

/** 두 일정을 같은 주제로 묶는 까닭. 없으면 null. 이 말이 주제 이름이 돼요. */
interface TopicItem {
  keywords: ScheduleKeywords;
  /** YYYY-MM-DD, 모르면 '' */
  date: string;
  /** 앞 일정에 잇는 말로 시작해요(followsPrevious) */
  follows?: boolean;
}

/** 앞 일정에 잇는 말: 그 전에, 그 다음, 끝나고, 다녀와서, 이후에 */
const FOLLOW_WORDS =
  /^\s*(?:그\s?전에|그\s?다음에?|그러고\s?나서|끝나고|다녀와서|갔다\s?와서|이후에?)/;

/** 일정 카드의 원문 문장이 앞 일정에 잇는 말로 시작하는지. 메모에서 그 문장 앞부분까지 봐요. */
export function followsPrevious(memo: string, card: Card): boolean {
  const [start] = card.source.span;
  const piece = splitPieces(memo).find((p) => p.start <= start && start < p.start + p.text.length);
  return FOLLOW_WORDS.test(piece?.text ?? memo.slice(start));
}

function linkReason(x: TopicItem, y: TopicItem): string | null {
  const [a, b] = [x.keywords, y.keywords];
  // 같은 낱말이 여럿이면 다 써요("엄마 생신"). 두 낱말까지요.
  const shared = topicWords(a.what).filter((w) => topicWords(b.what).includes(w));
  if (shared.length) return [...new Set(shared)].slice(0, 2).join(' ');
  const sameDay = !x.date || !y.date || x.date === y.date;
  const person = sameDay && people(a.who).find((p) => people(b.who).includes(p));
  if (person) return `${person}랑`;
  const [wa, wb] = [stem(a.where.trim()), stem(b.where.trim())];
  if (wa && wa === wb) return wa;
  if (wa && topicWords(b.what).includes(wa)) return wa;
  if (wb && topicWords(a.what).includes(wb)) return wb;
  return null;
}

/**
 * 일정마다 주제 이름을 규칙으로 정해요. 돌려주는 배열은 받은 순서와 같아요.
 * 이어진 일정끼리는 처음 찾은 까닭(낱말, 사람, 장소)을 이름으로 같이 써요.
 */
export function topicsByRules(items: TopicItem[]): string[] {
  // 묶음마다 대표 번호를 따라가는 간단한 합치기(union-find)예요.
  const parent = items.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const reason = new Map<number, string>();
  /** i와 j를 한 묶음으로. 묶음 이름은 이미 있던 이름을 먼저 써요. */
  const join = (i: number, j: number, why: string) => {
    const [ri, rj] = [root(i), root(j)];
    if (ri === rj) return;
    const keep = Math.min(ri, rj);
    const name = reason.get(ri) ?? reason.get(rj) ?? why;
    parent[Math.max(ri, rj)] = keep;
    reason.set(keep, name);
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const why = linkReason(items[i], items[j]);
      if (why) join(i, j, why);
    }
  }
  // 잇는 말로 시작하는 일정은 바로 앞 일정에 붙여요. 이름이 없으면 앞 일정 제목이에요.
  items.forEach((it, i) => {
    if (it.follows && i > 0) join(i - 1, i, items[i - 1].keywords.what);
  });
  return items.map((it, i) => (reason.get(root(i)) ?? it.keywords.what).slice(0, 12));
}
