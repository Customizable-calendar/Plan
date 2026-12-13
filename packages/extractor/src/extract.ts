import type { Card, Note } from '@noteapp/shared';

import { parseEvent } from './rules';
import type { Assumption, ParsedEvent } from './rules';
import { addDays, startOfDay } from './rules/dates';
import { fromLocalFrame, toLocalFrame } from './zone';

// 메모 → 카드 후보. 메모를 문장 조각으로 자르고, 조각마다 파서를 돌려 카드로 바꿔요.
// 카드의 span은 항상 메모 원문 기준이에요.

export interface Piece {
  text: string;
  start: number;
  /** 빈 줄로 나뉜 문단 번호. "할 일" 제목은 같은 문단에만 이어져요. */
  para: number;
  /** 한 문장을 나눈 뒷부분("9시 병원 가고 2시 은행"의 "2시 은행"). 날짜가 없으면 앞부분 날짜를 따라가요. */
  follows?: boolean;
}

/** 줄 앞 목록 기호: "- ", "• ", "1. ", "2) " */
const BULLET = /^\s*(?:[-•*·]|\d+[.)])\s+/;

/** 줄바꿈, 문장 끝(. ! ? 。), 목록 기호(- • * 1.)로 자르고 앞뒤 공백을 뺀 조각 */
export function splitPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  const breaks = [...text.matchAll(/\n[ \t]*\n/g)].map((m) => m.index!);
  // 숫자 사이 마침표(10.27, 2.5)는 문장 끝이 아니에요.
  const re = /[^\n.!?。]+(?:(?<=\d)\.(?=\d)[^\n.!?。]*)*/g;
  for (const line of text.matchAll(/[^\n]+/g)) {
    // "1. 보고서"의 "1."이 문장 끝으로 잘리지 않게 줄 앞 번호를 먼저 떼요.
    const lead = line[0].match(BULLET)?.[0].length ?? 0;
    const lineStart = line.index! + lead;
    for (const m of line[0].slice(lead).matchAll(re)) {
      let start = lineStart + m.index!;
      let raw = m[0];
      const bullet = raw.match(BULLET);
      if (bullet) {
        start += bullet[0].length;
        raw = raw.slice(bullet[0].length);
      }
      const space = raw.length - raw.trimStart().length;
      const body = raw.trim();
      const para = breaks.filter((b) => b < start).length;
      if (body) pieces.push({ text: body, start: start + space, para });
    }
  }
  return pieces;
}

// ---------- 할 일·아이디어 표현 ----------

/** "보내야 함", "제출해야 돼", "할 것", "~하기"처럼 할 일이 분명한 끝맺음 */
const TASK_END =
  /(?:야\s*(?:함|해|돼|됨|한다|된다|하는데|지|겠다)?|해야지|할\s*것|하기|챙기기|잊지\s*말기)\s*[.!]?$/;
/**
 * "우유 사기", "리뷰 쓰기"처럼 움직씨에 "기"를 붙인 끝맺음.
 * 시각이 있으면 일정일 수도 있어서("3시 민수 만나기") 시각이 없을 때만 할 일로 봐요.
 */
const GI_END = /[가-힣]기\s*[.!]?$/;
/** "기"로 끝나지만 움직씨가 아닌 이름씨 ("비행기", "축구 경기", "세탁기") */
const GI_NOUN =
  /(?:비행|경|일|공|전|향|얘|이야|감|학|분|초|후|동|계|반|무|용|인|끈|식|세탁|청소|건조|가습|제습|선풍|계산|정수|복사)기\s*[.!]?$/;
/**
 * 앞 일정에 기대는 말과, 그 일정 날짜에서 며칠 옮기는지.
 * "그 전에 견적서 보내기", "끝나고 약국 들르기", "전날에 짐 싸기", "다음 날 정리하기"
 */
const ANCHORS: [RegExp, number][] = [
  [/^(?:그\s*)?전날(?:에)?\s+/, -1],
  [/^(?:(?:그\s*)?다음\s*날|이튿날)(?:에)?\s+/, 1],
  [
    /^(?:그\s*전에|그\s*전까지|당일(?:에)?|그날(?:에)?|끝나고(?:\s*나서)?|끝난\s*(?:뒤|후)에?|다녀와서|다녀온\s*(?:뒤|후)에?|갔다\s*와서|그\s*다음에?|이후에?)\s+/,
    0,
  ],
];
/** 제목 앞에서 지울 말: 앞 일정에 기대는 말, 연결 말, "발표 준비하려고"처럼 까닭을 말하는 앞부분 */
const LEAD_FILLER = [
  ...ANCHORS.map(([re]) => re),
  /^(?:그리고|꼭|반드시|잊지\s*말고|까먹지\s*말고)\s+/,
  /^\S.*?(?:려고|위해서|위해)\s+/,
];
/** 일정 둘을 이은 앞부분 끝의 움직씨 ("병원 가고", "우체국 갔다가") */
const LINK_TAIL = /\s+(?:가고|오고|들르고|다녀오고|갔다가|왔다가|들렀다가|다녀왔다가)$/;
/** "아이디어:"로 시작하면 다른 규칙보다 먼저 아이디어예요. */
const IDEA_PREFIX = /^(?:아이디어|idea)\s*[:：]\s*/i;
/** "~면 좋겠다", "~해볼까" */
const IDEA =
  /(?:면\s*좋겠다|면\s*좋을\s*(?:듯|것\s*같)|해\s*볼까|해\s*보자|어떨까|어때\??|하고\s*싶다)/;
/** "먹었다", "다녀왔음" 같은 지난 일은 일정으로 만들지 않아요. */
const PAST = /(?:었|았|였|했|왔|갔|봤|났)(?:다|음|어|네|지)\s*[.!]?$/;
/**
 * "오늘 할 일", "할 일:", "투두" 같은 목록 제목. 앞부분은 마감 날짜로 써요.
 * "오늘 할 일: 은행 가기, 우체국 들르기"처럼 쌍점 뒤에 항목이 바로 오면 쉼표로 나눠요.
 */
const TASK_HEADER =
  /^(.*?)\s*(?:할\s*일|해야\s*할\s*(?:일|것)|투두|todo|to-do)\s*(?:목록|리스트)?\s*(?:[:：]\s*(.*))?$/i;
/** "이번 주 안에", "다음 주 할 일"처럼 주만 쓴 날짜. 마감이면 그 주 일요일까지예요. */
const WEEK_ONLY = /주\s*(?:안에|안으로|내에|내로|중에|중으로|까지|에는|에|엔|은|는)?$/;
/** 마감을 뜻하는 날짜 끝 */
const UNTIL = /(?:까지|안에|안으로|내에|내로|중에|중으로)$/;

/** 앞 일정에 기대는 말이면 며칠 옮기는지, 아니면 undefined */
function anchorOffset(text: string): number | undefined {
  return ANCHORS.find(([re]) => re.test(text))?.[1];
}

/**
 * "좋다", "피곤하다"처럼 상태를 말하는 끝맺음이면 true. 일정으로 만들지 않아요.
 * "간다", "한다"(받침 ㄴ), "있다", "시험이다", "할 거다", "있습니다"는 계획일 수 있어서 빼요.
 */
function describesState(text: string): boolean {
  const m = text.match(/([가-힣])다\s*[.!~]*$/);
  if (!m) return false;
  if ('있이겠거니'.includes(m[1])) return false;
  // 한글 글자 코드에서 받침 번호를 구해요. 4가 받침 ㄴ이에요.
  return (m[1].charCodeAt(0) - 0xac00) % 28 !== 4;
}

/** 앞에서 지울 말을 더 없을 때까지 지워요. */
function stripLead(title: string): string {
  let t = title.trim();
  for (let again = true; again;) {
    again = false;
    for (const re of LEAD_FILLER) {
      const next = t.replace(re, '');
      if (next !== t && next.trim()) {
        t = next.trim();
        again = true;
      }
    }
  }
  return t;
}

/** "견적서 보내야 함" → "견적서 보내기", "과제 제출해야 돼" → "과제 제출하기" */
export function taskTitle(title: string): string {
  let t = stripLead(title);
  const m = t.match(/^(.*?)(해|[어아여])?야\s*(?:함|해|돼|됨|한다|된다|하는데|지|겠다)?\s*[.!]?$/);
  if (m && m[1]) {
    const stem = m[1];
    if (m[2] === '해') t = `${stem}하기`;
    else if (m[2]) t = `${stem}기`;
    else t = `${stem}기`;
  }
  t = t.replace(/\s*(?:할\s*것)$/, '하기');
  return t;
}

const clean = (title: string) => stripLead(title).replace(LINK_TAIL, '').trim();

// ---------- 카드 만들기 ----------

export interface ExtractContext {
  noteId: string;
  /** 시간대 기준 지금 (실제 순간) */
  now: Date;
  timezone: string;
}

type Draft = Omit<Card, 'id' | 'createdAt' | 'status'>;

/** "할 일" 목록 제목 아래에 있을 때: 목록 항목은 할 일이고, 제목의 날짜가 기본 마감이에요. */
export interface TaskList {
  para: number;
  dueAt?: string;
  /** "오늘 할 일: 은행 가기, 우체국 들르기"처럼 제목 줄에 바로 붙은 항목 */
  items: Piece[];
}

/** 조각이 "오늘 할 일" 같은 목록 제목이면 목록 정보를 돌려줘요. */
export function taskHeader(piece: Piece, ctx: ExtractContext): TaskList | undefined {
  const m = piece.text.match(TASK_HEADER);
  if (!m) return undefined;
  const list: TaskList = { para: piece.para, items: [] };
  if (m[1]) {
    const e = parseEvent(m[1], { now: toLocalFrame(ctx.now, ctx.timezone) });
    if (e.title) return undefined; // "보고서 할 일"처럼 날짜가 아닌 말이 앞에 있으면 제목이 아니에요.
    Object.assign(
      list,
      due(e, (d) => fromLocalFrame(d, ctx.timezone).toISOString()),
    );
  }
  if (m[2]) {
    const from = piece.text.length - m[2].length;
    for (const item of m[2].matchAll(/[^,，、]+/g)) {
      const body = item[0].trim();
      const space = item[0].length - item[0].trimStart().length;
      if (body)
        list.items.push({
          text: body,
          start: piece.start + from + item.index! + space,
          para: piece.para,
        });
    }
  }
  return list;
}

/** 날짜·시각 구간이 있는가 */
const whenSpans = (e: ParsedEvent) =>
  e.spans.filter((s) => s.field === 'date' || s.field === 'time');

/**
 * 한 조각에 일정이 여럿이면 나눠요. "수요일 2시 디자인 리뷰, 목요일 4시 개발 회의",
 * "9시 병원 가고 오후 2시 은행". 접속사 "그리고"에서는 자르지 않아요. 뒷부분이 날짜·시각으로 시작하고 앞부분에 날짜·시각과 제목이 있을 때만요.
 */
export function splitClauses(piece: Piece, now: Date): Piece[] {
  const parse = (s: string) => parseEvent(s, { now });
  const out: Piece[] = [];
  let from = 0;
  for (const m of piece.text.matchAll(/\s*,\s*|(?<=[가-힣](?:고|다가))(?<!그리고)\s+/g)) {
    const cut = m.index!;
    const next = cut + m[0].length;
    const left = parse(piece.text.slice(from, cut));
    const right = parse(piece.text.slice(next));
    if (!left.title || !whenSpans(left).length) continue;
    if (!whenSpans(right).some((s) => s.start === 0)) continue;
    out.push({
      ...piece,
      text: piece.text.slice(from, cut),
      start: piece.start + from,
      follows: from > 0,
    });
    from = next;
  }
  if (!out.length) return [piece];
  out.push({ ...piece, text: piece.text.slice(from), start: piece.start + from, follows: true });
  return out;
}

/** 날짜 없이 쓴 일정·할 일을 day로 옮겨요. 시각이 있으면 시각은 그대로 둬요. */
function onDay(e: ParsedEvent, day: Date): ParsedEvent {
  const timed = e.start && !e.allDay && e.spans.some((s) => s.field === 'time');
  if (!timed || !e.start) return { ...e, start: day, end: addDays(day, 1), allDay: true };
  const start = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    e.start.getHours(),
    e.start.getMinutes(),
  );
  const end = e.end ? new Date(start.getTime() + (e.end.getTime() - e.start.getTime())) : undefined;
  return { ...e, start, end };
}

/**
 * 조각 하나 → 카드 후보 (일정·할 일·아이디어 하나 + 사람 여러 명)
 * anchorDay: 바로 앞 일정의 날짜(시간대 벽시계). "그 전에", "끝나고" 같은 말이 붙으면 이 날짜를 따라가요.
 */
export function pieceToCards(
  piece: Piece,
  ctx: ExtractContext,
  list?: TaskList,
  anchorDay?: Date,
): Draft[] {
  const local = toLocalFrame(ctx.now, ctx.timezone);
  let e = parseEvent(piece.text, { now: local });
  const at = (d: Date) => fromLocalFrame(d, ctx.timezone).toISOString();
  const source = (s: number, end: number): Draft['source'] => ({
    kind: 'note',
    noteId: ctx.noteId,
    span: [piece.start + s, piece.start + end],
  });
  const whole = source(0, piece.text.length);
  const out: Draft[] = [];

  let hasWhen = whenSpans(e).length > 0;
  const hasDate = e.spans.some((s) => s.field === 'date' || s.field === 'recurrence');
  const offset = anchorOffset(piece.text);
  if (anchorDay && !hasDate && (offset !== undefined || piece.follows)) {
    e = onDay(e, addDays(anchorDay, offset ?? 0));
    hasWhen = true;
  }
  const until = e.spans.some((s) => s.field === 'date' && UNTIL.test(s.text));
  /** 시계 시각("3시", "14:00", "정오"). "30분 뒤", "점심", "밤에"는 아니에요. */
  const clock = e.spans.some(
    (s) =>
      s.field === 'time' && /\d|시|정오|자정/.test(s.text) && !/(?:후|뒤)(?:에)?$/.test(s.text),
  );
  const verbTask = GI_END.test(piece.text) && !GI_NOUN.test(piece.text) && !clock;
  const isTask = !!list || e.type === 'task' || until || TASK_END.test(piece.text) || verbTask;
  const past = e.start !== undefined && e.start < startOfDay(local);

  if (IDEA_PREFIX.test(piece.text)) {
    out.push({ type: 'idea', title: piece.text.replace(IDEA_PREFIX, ''), source: whole });
  } else if (isTask) {
    // 목록 항목의 "저녁 장보기"처럼 날짜·시각 구간이 없으면 목록 제목의 마감을 써요.
    const dueAt = (hasWhen ? due(e, at).dueAt : undefined) ?? list?.dueAt;
    out.push({
      type: 'task',
      title: taskTitle(e.title || piece.text),
      source: whole,
      ...(dueAt ? { dueAt } : {}),
    });
  } else if (hasWhen && e.start && !past && !PAST.test(piece.text) && !describesState(piece.text)) {
    out.push({
      type: 'event',
      title: clean(e.title) || '일정',
      startAt: at(e.start),
      ...(e.end ? { endAt: at(e.end) } : {}),
      source: whole,
    });
  } else if (IDEA.test(piece.text)) {
    out.push({ type: 'idea', title: piece.text, source: whole });
  }

  // "민수, 지영이랑"처럼 한 구간에 여러 명이 있을 수 있어요.
  for (const s of e.spans.filter((x) => x.field === 'attendee')) {
    let from = 0;
    for (const name of e.attendees) {
      const i = s.text.indexOf(name, from);
      if (i < 0) continue;
      from = i + name.length;
      const offset = s.start + i;
      out.push({
        type: 'person',
        title: name,
        personName: name,
        source: source(offset, offset + name.length),
      });
    }
  }
  return out;
}

/**
 * 할 일 마감: 시각이 있으면 그 시각, 날짜만 있으면 그날 23:59.
 * "이번 주 안에"처럼 주만 쓰면 그 주 일요일 23:59예요.
 */
function due(e: ParsedEvent, at: (d: Date) => string): Pick<Card, 'dueAt'> {
  if (!e.start) return {};
  if (!e.allDay) return { dueAt: at(e.start) };
  const d = new Date(e.start);
  const weekOnly = e.spans.some(
    (s) => s.field === 'date' && WEEK_ONLY.test(s.text) && !/주말/.test(s.text),
  );
  if (weekOnly) d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  d.setHours(23, 59, 0, 0);
  return { dueAt: at(d) };
}

export function extractByRules(note: Note, ctx: Omit<ExtractContext, 'noteId'>): Card[] {
  const createdAt = ctx.now.toISOString();
  const seenPeople = new Set<string>();
  const cards: Card[] = [];
  const full = { ...ctx, noteId: note.id };
  const local = toLocalFrame(ctx.now, ctx.timezone);
  let list: TaskList | undefined;
  /** 같은 문단에서 바로 앞 일정의 날짜 ("그 전에", "끝나고"가 따라가요) */
  let anchor: { day: Date; para: number } | undefined;

  const add = (piece: Piece) => {
    const day = anchor?.para === piece.para ? anchor.day : undefined;
    for (const d of pieceToCards(piece, full, list, day)) {
      if (d.type === 'person') {
        if (seenPeople.has(d.personName!)) continue;
        seenPeople.add(d.personName!);
      }
      if (d.type === 'event' && d.startAt) {
        anchor = {
          day: startOfDay(toLocalFrame(new Date(d.startAt), ctx.timezone)),
          para: piece.para,
        };
      }
      cards.push({
        ...d,
        id: `${note.id}:${d.type}:${d.source.span[0]}`,
        status: 'suggested',
        createdAt,
      });
    }
  };

  for (const piece of splitPieces(note.text)) {
    if (list && list.para !== piece.para) list = undefined;
    const header = taskHeader(piece, full);
    if (header) {
      list = header;
      header.items.forEach(add);
      continue;
    }
    splitClauses(piece, local).forEach(add);
  }
  return cards;
}

// ---------- 짐작한 것 보여 주기 ----------

const hintText: Record<Assumption, string> = {
  pm: '오전·오후가 없어서 오후로 봤어요',
  am: '오전·오후가 없어서 오전으로 봤어요',
  nextYear: '지난 날짜라 내년으로 봤어요',
  today: '날짜가 없어서 오늘로 봤어요',
  tomorrow: '날짜가 없어서 내일로 봤어요',
};

/**
 * 일정·할 일 카드에서 파서가 짐작한 부분을 사람이 읽는 문장으로.
 * 카드가 나온 원문 구간을 만든 시각(createdAt) 기준으로 다시 읽어요. 카드 타입은 바꾸지 않아요.
 * 사용자가 날짜를 고친 카드에는 쓰지 마세요.
 */
export function cardHints(card: Card, noteText: string, timezone: string): string[] {
  if (card.type !== 'event' && card.type !== 'task') return [];
  const [s, e] = card.source.span;
  const now = new Date(card.createdAt);
  if (Number.isNaN(now.getTime())) return [];
  const parsed = parseEvent(noteText.slice(s, e), { now: toLocalFrame(now, timezone) });
  return [...new Set(parsed.assumptions)].map((a) => hintText[a]);
}
