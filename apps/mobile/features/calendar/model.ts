import type { CalendarEvent, Card, ExecutionRecord } from '@noteapp/shared';

// M1 예시 화면의 표시 시간대. 저장은 항상 UTC ISO 문자열을 사용해요.
export const TIMEZONE = 'Asia/Seoul';

const DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const TIME_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  timeZone: TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const TAG_EXTRACT_RE = /(?:^|[^\p{L}\p{M}\p{N}_/#.-])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)/gu;
const TAG_STRIP_RE = /(?:^|\s+)#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)/gu;

export function dayKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = DAY_FORMATTER.formatToParts(date);
  return ['year', 'month', 'day'].map((key) => parts.find((p) => p.type === key)?.value).join('-');
}

export function shiftDay(day: string, amount: number): string {
  const date = new Date(`${day}T12:00:00+09:00`);
  date.setUTCDate(date.getUTCDate() + amount);
  return dayKey(date);
}

export function shiftMonth(monthStart: string, amount: number): string {
  const date = new Date(monthStart + 'T12:00:00+09:00');
  date.setUTCMonth(date.getUTCMonth() + amount, 1);
  return dayKey(date);
}

export function weekDays(day: string): string[] {
  const weekday = new Date(`${day}T12:00:00+09:00`).getUTCDay();
  const monday = shiftDay(day, -((weekday + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i));
}

export function timeLabel(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return TIME_FORMATTER.format(date);
}

/** 유효한 시작·종료 ISO 시각을 서울 기준 시간 범위 문자열로 바꿔요. */
export function formatTimeRangeLabel(startAt?: string, endAt?: string): string {
  if (!startAt) return '';
  const start = timeLabel(startAt);
  if (!start) return '';
  const end = endAt ? timeLabel(endAt) : '';
  return end ? `${start} ~ ${end}` : start;
}

export function overlaps(
  start: string,
  end: string,
  otherStart: string,
  otherEnd: string,
): boolean {
  return Date.parse(start) < Date.parse(otherEnd) && Date.parse(end) > Date.parse(otherStart);
}

export function eventsOnDay(events: readonly CalendarEvent[], day: string): CalendarEvent[] {
  const startMs = Date.parse(`${day}T00:00:00+09:00`);
  const endMs = Date.parse(`${shiftDay(day, 1)}T00:00:00+09:00`);
  return events
    .filter((event) => Date.parse(event.startAt) < endMs && Date.parse(event.endAt) > startMs)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/** 달력 칸(월·주) 렌더링에서 반복 Date.parse 스캔을 없애기 위해 날짜별로 한 번에 묶어요. */
export function groupEventsByDay(
  events: readonly CalendarEvent[],
  days: readonly string[],
): Map<string, CalendarEvent[]> {
  const grouped = new Map<string, CalendarEvent[]>();
  if (!days.length) return grouped;

  const uniqueDays: string[] = [];
  for (const d of days) {
    if (!grouped.has(d)) {
      grouped.set(d, []);
      uniqueDays.push(d);
    }
  }

  const bounds = uniqueDays.map((day) => ({
    startMs: Date.parse(`${day}T00:00:00+09:00`),
    endMs: Date.parse(`${shiftDay(day, 1)}T00:00:00+09:00`),
    list: grouped.get(day)!,
  }));

  const sorted = [...events].sort((a, b) => a.startAt.localeCompare(b.startAt));
  for (const event of sorted) {
    const startMs = Date.parse(event.startAt);
    const endMs = Date.parse(event.endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    for (const bucket of bounds) {
      if (startMs < bucket.endMs && endMs > bucket.startMs) bucket.list.push(event);
    }
  }
  return grouped;
}

export interface TimeSlot {
  startAt: string;
  endAt: string;
  reason: string;
  fit?: 'good' | 'ok' | 'tight';
  day?: string;
  score?: number;
  matchedTags?: string[];
  chronotypeRate?: number;
}

export interface HourAvailability {
  hour: number;
  busy: boolean;
  eventCount: number;
  taskCount: number;
}

function collectBusyIntervals(
  events: readonly CalendarEvent[],
  tasks: readonly Card[],
  excludeTaskId?: string,
): { from: number; to: number }[] | undefined {
  const busy = [
    ...events,
    ...tasks.filter(
      (task) =>
        (excludeTaskId === undefined || task.id !== excludeTaskId) && task.status !== 'dismissed',
    ),
  ]
    .filter((item) => item.startAt && item.endAt)
    .map((item) => ({ from: Date.parse(item.startAt!), to: Date.parse(item.endAt!) }));

  if (
    busy.some(
      (item) => !Number.isFinite(item.from) || !Number.isFinite(item.to) || item.to < item.from,
    )
  ) {
    return undefined;
  }
  busy.sort((a, b) => a.from - b.from);
  return busy;
}

function findDayGaps(
  start: number,
  end: number,
  busy: readonly { from: number; to: number }[],
): { from: number; to: number }[] {
  const gaps: { from: number; to: number }[] = [];
  let cursor = start;
  for (const item of busy) {
    if (item.to <= cursor || item.from >= end) continue;
    if (item.from > cursor) gaps.push({ from: cursor, to: item.from });
    cursor = Math.max(cursor, item.to);
  }
  if (cursor < end) gaps.push({ from: cursor, to: end });
  return gaps;
}

export function suggestSlots(
  day: string,
  events: CalendarEvent[],
  tasks: Card[],
  dueAt?: string,
  now = Date.now(),
  durationMinutes = 60,
): TimeSlot[] {
  const minute = 60000;
  const duration = Math.max(15, durationMinutes) * minute;
  const step = 15 * minute;
  const midnight = Date.parse(day + 'T00:00:00+09:00');
  const start = Math.max(midnight + 9 * 60 * minute, now);
  const end = Math.min(midnight + 18 * 60 * minute, dueAt ? Date.parse(dueAt) : Infinity);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return [];

  const busy = collectBusyIntervals(events, tasks);
  if (!busy) return [];
  const gaps = findDayGaps(start, end, busy);

  // Best fit: 작은 빈 구간부터 채워 긴 빈 시간을 남겨요. 길이가 같으면 이른 순서예요.
  const candidates: { from: number; gapLength: number }[] = [];
  for (const gap of gaps) {
    const from = midnight + Math.ceil((gap.from - midnight) / step) * step;
    for (let time = from; time + duration <= gap.to; time += step) {
      candidates.push({ from: time, gapLength: gap.to - gap.from });
    }
  }
  candidates.sort((a, b) => a.gapLength - b.gapLength || a.from - b.from);
  const slots: TimeSlot[] = [];
  for (const candidate of candidates) {
    const startAt = new Date(candidate.from).toISOString();
    const endAt = new Date(candidate.from + duration).toISOString();
    if (slots.some((slot) => overlaps(startAt, endAt, slot.startAt, slot.endAt))) continue;
    const isCompactGap = candidate.gapLength < 2 * duration;
    slots.push({
      startAt,
      endAt,
      day,
      fit: isCompactGap ? 'good' : 'ok',
      reason: isCompactGap
        ? '짧은 빈 구간을 활용해 긴 빈 시간을 남겨요.'
        : `기존 일정과 겹치지 않는 연속 ${durationMinutes}분이에요.`,
    });
    if (slots.length === 3) break;
  }
  return slots;
}

const FALLBACK_PROTECTED_WORDS = new Set([
  '회의',
  '강의',
  '논의',
  '합의',
  '문의',
  '토의',
  '스터디',
  '회고',
  '정리',
  '정기',
  '요가',
  '휴가',
  '동아리',
]);
const FALLBACK_NOISE_WORDS = new Set([
  '오늘',
  '내일',
  '모레',
  '어제',
  '이번',
  '다음',
  '지난',
  '주간',
  '월간',
  '일간',
  '아침',
  '오전',
  '점심',
  '오후',
  '저녁',
  '새벽',
  '야간',
  '밤',
  '시간',
  '분간',
  '일정',
  '예정',
  '관련',
  '대한',
  '위한',
  '및',
  '또는',
  '그리고',
  '작성',
  '점검',
  '확인',
  '준비',
  '진행',
  '완료',
  '수정',
  '추가',
  '삭제',
  '보내기',
  '하기',
  '잡기',
  '제출',
  '검토',
  '최종',
  '마무리',
  '정기',
  '예약',
  '체크',
  '정리',
  '풀기',
  '자료',
  '안건',
  '기록',
]);
const FALLBACK_JOSA_RE = /(?:에서|으로|까지|부터|을|를|이|가|은|는|에|의|로|와|과|도|만)$/;
const FALLBACK_VERBAL_SUFFIX_RE = /(?:해보기|해두기|시키기|하기|되기|받기)$/;

function normalizeTagArray(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = raw.trim().replace(/^#+/, '').toLowerCase();
    if (!clean) continue;
    const tag = `#${clean}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      result.push(tag);
    }
  }
  return result;
}

function fallbackTagsFromTitle(title?: string): string[] {
  if (!title) return [];
  const { cleanTitle, tags } = splitTitleAndTags(title);
  const combined = [...tags];
  const seen = new Set(tags);

  const tokens = cleanTitle
    .toLowerCase()
    .split(/[^0-9a-z\uac00-\ud7a3_]+/i)
    .filter(Boolean);

  for (const raw of tokens) {
    let word = raw;
    if (!FALLBACK_PROTECTED_WORDS.has(word)) {
      const strippedVerbal = word.replace(FALLBACK_VERBAL_SUFFIX_RE, '');
      if (strippedVerbal.length >= 2) word = strippedVerbal;
      if (!FALLBACK_PROTECTED_WORDS.has(word)) {
        const stripped = word.replace(FALLBACK_JOSA_RE, '');
        if (stripped.length >= 2) word = stripped;
      }
    }
    if (word.length < 2 || /^\d+(?:km|m|kg|g|시|분|개|회)?$/i.test(word)) continue;
    if (FALLBACK_NOISE_WORDS.has(word)) continue;
    const tag = `#${word}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      combined.push(tag);
    }
  }
  return combined;
}

interface TitleTimeCue {
  label: string;
  minHour: number;
  maxHour: number;
  centerHour: number;
}

function detectTitleTimeCue(title: string): TitleTimeCue | undefined {
  if (/(새벽|모닝)/.test(title)) {
    return { label: '이른 아침', minHour: 6, maxHour: 9, centerHour: 7.5 };
  }
  if (/아침/.test(title)) {
    return { label: '아침', minHour: 7, maxHour: 10, centerHour: 8.5 };
  }
  if (/오전/.test(title)) {
    return { label: '오전', minHour: 8.5, maxHour: 12, centerHour: 10 };
  }
  if (/(점심|런치)/.test(title)) {
    return { label: '점심', minHour: 11.5, maxHour: 13.5, centerHour: 12.5 };
  }
  if (/오후/.test(title)) {
    return { label: '오후', minHour: 13, maxHour: 18, centerHour: 15 };
  }
  if (/(저녁|퇴근)/.test(title)) {
    return { label: '저녁', minHour: 18, maxHour: 21.5, centerHour: 19.5 };
  }
  if (/(밤|야간)/.test(title)) {
    return { label: '밤', minHour: 20, maxHour: 22, centerHour: 21 };
  }
  return undefined;
}

export type ActivityArchetype = 'workout' | 'deep' | 'collab' | 'study' | 'general';

export function detectActivityArchetype(tags: readonly string[], title: string): ActivityArchetype {
  const joined = `${tags.join(' ')} ${title.toLowerCase()}`;
  const isHealthCheckup = /(건강검진|병원|치과|내과|피부과|한의원|예방접종|약국|처방약)/.test(
    joined,
  );
  const isWorkoutErrand =
    /(?:회원권(?:\s*갱신)?|정기권(?:\s*갱신)?|수강권(?:\s*갱신)?|매트\s*(?:주문|구매)|러닝화\s*(?:교체|주문|구매)|운동화\s*(?:교체|주문|구매)|운동\s*(?:용품|장비|복)\s*(?:주문|구매|교체)|자전거\s*(?:수리|점검|정비))/.test(
      joined,
    );
  if (
    !isHealthCheckup &&
    !isWorkoutErrand &&
    /(#운동|#러닝|#달리기|#조깅|#헬스|#헬스장|#요가|#필라테스|#스트레칭|#건강(?![가-힣])|러닝|달리기|조깅|헬스|근력|운동|요가|필라테스|스트레칭|수영|클라이밍|등산|마라톤|홈트|유산소|웨이트|크로스핏|테니스|배드민턴|풋살|축구|농구|자전거|사이클|복싱|인바디)/.test(
      joined,
    )
  ) {
    return 'workout';
  }
  const isAlgoStudy =
    /(알고리즘|코딩\s*테스트|백준|프로그래머스|동적계획|다익스트라).*(문제|풀이|풀기|공부|복습|스터디|암기)|\b(문제\s*\d+\s*개\s*풀기)\b/.test(
      joined,
    );
  if (
    isAlgoStudy ||
    /(#스터디|#독서|#학습일지|#강의|#논문리뷰|#학업|#과제|#숙제|#레포트|#리포트|#시험|#중간고사|#기말고사|#토익|#복습|과제|숙제|레포트|리포트|시험|중간고사|기말고사|복습|토익|오픽|아이엘츠|토플|수능|모의고사|자격증|오답|영어\s*(?:회화|작문|단어)|독서|책\s*\d*\s*장|서평|발제문|기출|운영체제|네트워크\s*(?:과제|복습|시험)|데이터베이스\s*(?:실험|과제|복습|시험))/.test(
      joined,
    )
  ) {
    return 'study';
  }
  if (
    /(#개발|#백엔드|#프론트엔드|#알고리즘|#성능최적화|#아키텍처|#설계|#코드리뷰|#리팩터링|#리팩토링|#인공지능|#ai|\bapi\b|\bsql\b|\bpr\b|배포|릴리즈|릴리스|마이그레이션|테스트|리팩터링|리팩토링|스키마|버그|오류|디버깅|번들|프론트엔드|백엔드|온디바이스|디자인\s*시스템|다크모드|컴포넌트|소켓|웹훅|인증\s*(?:토큰|미들웨어|서)|k8s|docker|react|typescript|oauth|tls|refactor|debug|implement|deploy|hotfix|interceptor|프로파일링)/.test(
      joined,
    )
  ) {
    return 'deep';
  }
  if (
    /(#회의|#팀회의|#멘토링|#발표|#프레젠테이션|#기획|#자료검토|회의|견적서|보내기|문의|면담|미팅|발표|프레젠테이션|기획안|기획서|슬라이드|리허설|데모|워크숍|스탠드업|면접)/.test(
      joined,
    )
  ) {
    return 'collab';
  }
  if (/(#회고|논문|아티클|문헌)/.test(joined)) {
    return 'study';
  }
  return 'general';
}

interface ReferenceProfile {
  id: string;
  day: string;
  dayType: 'weekday' | 'weekend';
  fromMs: number;
  toMs: number;
  midHour: number;
  recencyWeight: number;
  tags: string[];
  archetype: ActivityArchetype;
}

interface PrecomputedAffinityRef {
  ref: ReferenceProfile;
  similarity: number;
  exactMatches: string[];
  semanticMatches: { refTag: string; weight: number }[];
}

function circularDiffHours(hourA: number, hourB: number): number {
  const raw = Math.abs(hourA - hourB) % 24;
  return raw > 12 ? 24 - raw : raw;
}

/** 여러 날짜에 걸쳐 해시태그 유사도·시간 맥락·요일 리듬·인지 피로도를 반영한 맞춤 빈 시간 후보를 추천해요. */
export function suggestSlotsAcrossDays(
  days: readonly string[],
  events: CalendarEvent[],
  tasks: Card[],
  options?: {
    dueAt?: string;
    now?: number;
    durationMinutes?: number;
    limit?: number;
    startHour?: number;
    endHour?: number;
    excludeTaskId?: string;
    targetTitle?: string;
    targetTags?: readonly string[];
    itemTagsById?: ReadonlyMap<string, readonly string[]>;
    tagSimilarity?: (tagA: string, tagB: string) => number;
    chronotypeBonus?: (
      hourKst: number,
      dayType?: 'weekday' | 'weekend',
    ) =>
      | {
          delta: number;
          label: string;
          ratePercent: number;
          sampleCount: number;
          tagSpecific: boolean;
          dayType?: 'weekday' | 'weekend';
          dayTypeSpecific?: boolean;
        }
      | undefined;
    preferenceBonus?: (hourKst: number, dayType?: 'weekday' | 'weekend') => number;
  },
): TimeSlot[] {
  const minute = 60000;
  const hourMs = 60 * minute;
  const durationMinutes = Math.max(15, options?.durationMinutes ?? 60);
  const duration = durationMinutes * minute;
  const step = 30 * minute;
  const now = options?.now ?? Date.now();
  const limit = Math.max(1, options?.limit ?? 6);
  const dueMs = options?.dueAt ? Date.parse(options.dueAt) : Infinity;

  const busy = collectBusyIntervals(events, tasks, options?.excludeTaskId);
  if (!busy) return [];

  const targetTitle = options?.targetTitle ?? '';
  const targetTags = normalizeTagArray(
    options?.targetTags && options.targetTags.length > 0
      ? options.targetTags
      : fallbackTagsFromTitle(targetTitle),
  );
  const targetTagSet = new Set(targetTags);
  const titleCue = targetTitle ? detectTitleTimeCue(targetTitle) : undefined;
  const archetype = detectActivityArchetype(targetTags, targetTitle);

  // 제목이나 태그가 이른 아침/늦은 저녁 맥락을 가지면 탐색 창을 자동으로 넓혀요.
  const startHour =
    options?.startHour ??
    (titleCue && titleCue.minHour < 8
      ? Math.floor(titleCue.minHour)
      : archetype === 'workout'
        ? 7
        : 8);
  const endHour =
    options?.endHour ??
    (titleCue && titleCue.maxHour > 21
      ? Math.ceil(titleCue.maxHour)
      : archetype === 'workout' || archetype === 'study'
        ? 22
        : 21);

  const references: ReferenceProfile[] = [];
  const dayRefsByDay = new Map<string, ReferenceProfile[]>();
  const pushRef = (id?: string, title?: string, startAt?: string, endAt?: string) => {
    if (!startAt || !endAt) return;
    const fromMs = Date.parse(startAt);
    const toMs = Date.parse(endAt);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return;
    const refDay = dayKey(startAt);
    const refDow = new Date(`${refDay}T12:00:00+09:00`).getUTCDay();
    const refDayType: 'weekday' | 'weekend' = refDow === 0 || refDow === 6 ? 'weekend' : 'weekday';
    const refMidnight = Date.parse(`${refDay}T00:00:00+09:00`);
    const midMs = (fromMs + toMs) / 2;
    const midHour = Math.max(0, Math.min(24, (midMs - refMidnight) / hourMs));
    const ageDays = Math.max(0, Math.abs(now - fromMs) / (24 * hourMs));
    // 60일 반감기 최근성 감쇠(하한 0.15)로 오래된 과거 일정이 최신 습관을 덮지 않게 해요.
    const recencyWeight = Math.max(0.15, Math.min(1, Math.pow(0.5, ageDays / 60)));
    const provided = id ? options?.itemTagsById?.get(id) : undefined;
    const refTags = normalizeTagArray(
      provided && provided.length > 0 ? provided : fallbackTagsFromTitle(title),
    );
    const profile: ReferenceProfile = {
      id: id ?? `${startAt}:${endAt}`,
      day: refDay,
      dayType: refDayType,
      fromMs,
      toMs,
      midHour,
      recencyWeight,
      tags: refTags,
      archetype: detectActivityArchetype(refTags, title ?? ''),
    };
    references.push(profile);
    let list = dayRefsByDay.get(refDay);
    if (!list) {
      list = [];
      dayRefsByDay.set(refDay, list);
    }
    list.push(profile);
  };

  for (const event of events) {
    if (!event.allDay) pushRef(event.id, event.title, event.startAt, event.endAt);
  }
  for (const task of tasks) {
    if (
      (options?.excludeTaskId === undefined || task.id !== options.excludeTaskId) &&
      task.status !== 'dismissed'
    ) {
      pushRef(task.id, task.title, task.startAt, task.endAt);
    }
  }

  // 날짜·슬롯 이중 루프 진입 전 tagSimilarity를 메모이제이션하고 연관 참조 일정만 사전 필터링해요 (28x+ 가속).
  const simCache = new Map<string, number>();
  const getCachedPairSim = (tTag: string, rTag: string): number => {
    if (tTag === rTag) return 1;
    if (!options?.tagSimilarity) return 0;
    const key = tTag < rTag ? `${tTag}\0${rTag}` : `${rTag}\0${tTag}`;
    const hit = simCache.get(key);
    if (hit !== undefined) return hit;
    const s = options.tagSimilarity(tTag, rTag);
    simCache.set(key, s);
    return s;
  };

  const affinityRefs: PrecomputedAffinityRef[] = [];
  if (targetTagSet.size > 0) {
    for (const ref of references) {
      if (ref.tags.length === 0) continue;
      const exactMatches: string[] = [];
      const semanticMatches: { refTag: string; weight: number }[] = [];

      for (const rTag of ref.tags) {
        if (targetTagSet.has(rTag)) {
          exactMatches.push(rTag);
          continue;
        }
        let bestPairSim = 0;
        if (options?.tagSimilarity) {
          for (const tTag of targetTags) {
            const sim = getCachedPairSim(tTag, rTag);
            if (sim > bestPairSim) bestPairSim = sim;
          }
        }
        if (bestPairSim >= 0.72) {
          semanticMatches.push({ refTag: rTag, weight: bestPairSim * 0.75 });
        }
      }

      const totalOverlap =
        exactMatches.length + semanticMatches.reduce((sum, item) => sum + item.weight, 0);
      if (totalOverlap <= 0) continue;

      const similarity = Math.min(1, totalOverlap / Math.sqrt(targetTagSet.size * ref.tags.length));
      affinityRefs.push({ ref, similarity, exactMatches, semanticMatches });
    }
  }

  const hasAnyTagAffinityRef = affinityRefs.length > 0;

  const dayTypesInScope: ('weekday' | 'weekend')[] = [];
  for (const d of days) {
    const dow = new Date(`${d}T12:00:00+09:00`).getUTCDay();
    const dt: 'weekday' | 'weekend' = dow === 0 || dow === 6 ? 'weekend' : 'weekday';
    if (!dayTypesInScope.includes(dt)) dayTypesInScope.push(dt);
  }
  const hasChronotypeSignal = Boolean(
    options?.chronotypeBonus &&
    dayTypesInScope.some((dt) =>
      [8, 10, 14, 19, 21].some((hr) => {
        const b = options.chronotypeBonus!(hr, dt);
        return Boolean(b && Math.abs(b.delta) >= 2);
      }),
    ),
  );

  type RankedCandidate = TimeSlot & { rawScore: number };
  const perDayBest = new Map<string, RankedCandidate[]>();

  for (let dayIdx = 0; dayIdx < days.length; dayIdx += 1) {
    const day = days[dayIdx];
    const dow = new Date(`${day}T12:00:00+09:00`).getUTCDay();
    const dayType: 'weekday' | 'weekend' = dow === 0 || dow === 6 ? 'weekend' : 'weekday';
    const midnight = Date.parse(`${day}T00:00:00+09:00`);
    const dayEndMs = midnight + 24 * hourMs;
    const windowStart = Math.max(midnight + startHour * hourMs, now);
    const windowEnd = midnight + endHour * hourMs;
    if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowStart >= windowEnd) {
      continue;
    }

    // 하루 전체 점유 시간을 집계해 지나치게 붐비는 날을 피하고 여유 있는 날로 분산해요.
    let dayBusyMs = 0;
    for (const item of busy) {
      const overlapStart = Math.max(midnight, item.from);
      const overlapEnd = Math.min(dayEndMs, item.to);
      if (overlapEnd > overlapStart) dayBusyMs += overlapEnd - overlapStart;
    }
    const dayBusyHours = dayBusyMs / hourMs;
    const dayRefs = dayRefsByDay.get(day) ?? [];
    const deepRefs = dayRefs
      .filter((ref) => ref.archetype === 'deep' || ref.archetype === 'study')
      .sort((a, b) => a.fromMs - b.fromMs);
    let dayDeepMinutes = 0;
    for (const ref of deepRefs) {
      dayDeepMinutes += (ref.toMs - ref.fromMs) / minute;
    }

    const gaps = findDayGaps(windowStart, windowEnd, busy);
    const dayCandidates: RankedCandidate[] = [];

    for (const gap of gaps) {
      const from = midnight + Math.ceil((gap.from - midnight) / step) * step;
      for (let time = from; time + duration <= gap.to; time += step) {
        const endTime = time + duration;
        const hourKst = Math.floor((time - midnight) / hourMs);
        const candMidHour = (time - midnight + duration / 2) / hourMs;
        const pastDue = Number.isFinite(dueMs) && endTime > dueMs;
        const inCoreHours = hourKst >= 9 && hourKst < 18;
        const isCompactGap = gap.to - gap.from < 2 * duration;
        const gapLength = gap.to - gap.from;

        // 1) 최근성(60일)·요일분리(평일/주말)·24시간 원형 정규화 KDE 기반 태그 친화도 점수 (최대 55점)
        let affinityScore = 0;
        let bestMatchWeight = 0;
        let bestMatchHour = candMidHour;
        let hasExactMatch = false;
        const exactTagWeights = new Map<string, number>();
        const semanticTagWeights = new Map<string, number>();

        if (affinityRefs.length > 0) {
          let weightedProxSum = 0;
          let totalWeight = 0;
          for (const item of affinityRefs) {
            const { ref, similarity, exactMatches, semanticMatches } = item;
            const dtMult = ref.dayType === dayType ? 1 : 0.25;
            const baseW = ref.recencyWeight * dtMult * similarity;
            const hourDiff = circularDiffHours(candMidHour, ref.midHour);
            const timeProximity = Math.exp(-(hourDiff * hourDiff) / 8);
            const contrib = baseW * timeProximity;
            weightedProxSum += contrib;
            totalWeight += baseW;

            if (exactMatches.length > 0) hasExactMatch = true;
            if (contrib > bestMatchWeight) {
              bestMatchWeight = contrib;
              bestMatchHour = ref.midHour;
            }
            for (const tag of exactMatches) {
              exactTagWeights.set(tag, (exactTagWeights.get(tag) ?? 0) + contrib);
            }
            for (const sm of semanticMatches) {
              semanticTagWeights.set(
                sm.refTag,
                (semanticTagWeights.get(sm.refTag) ?? 0) + contrib * sm.weight,
              );
            }
          }
          // 정규화 KDE: 다수 참조 일정의 평탄 포화를 막고 실제 선호 시간대 봉우리를 선명하게 유지해요.
          affinityScore = Math.min(55, (55 * weightedProxSum) / (totalWeight + 0.5));
        }

        const matchedExactTags = [...exactTagWeights.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([tag]) => tag);
        const matchedSemanticTags = [...semanticTagWeights.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([tag]) => tag);
        const matchedTags = (
          matchedExactTags.length > 0 ? matchedExactTags : matchedSemanticTags
        ).slice(0, 3);

        // 2) 같은 날 연관 클러스터 및 Maker's Schedule 가장자리 정렬(단편화 최소화) 점수
        let sameDayClusterTag: string | undefined;
        let clusterBonus = 0;
        let adjacentUnrelatedLeft = false;
        let adjacentUnrelatedRight = false;

        for (const ref of dayRefs) {
          const distance =
            endTime <= ref.fromMs ? ref.fromMs - endTime : time >= ref.toMs ? time - ref.toMs : 0;
          const sharesTag = ref.tags.some((tag) => targetTagSet.has(tag));
          if (sharesTag && distance <= 2 * hourMs && !sameDayClusterTag) {
            sameDayClusterTag = ref.tags.find((tag) => targetTagSet.has(tag));
            clusterBonus = 18;
          }
          if (!sharesTag) {
            if (ref.toMs === time) adjacentUnrelatedLeft = true;
            if (ref.fromMs === endTime) adjacentUnrelatedRight = true;
          }
        }

        // 3) 제목 시간 단서 + 활동 유형별 선호 시간대 점수
        let cueDelta = 0;
        let cueMatched = false;
        if (titleCue) {
          if (candMidHour >= titleCue.minHour && candMidHour <= titleCue.maxHour) {
            cueMatched = true;
            cueDelta = 35 + 5 * Math.exp(-Math.pow(candMidHour - titleCue.centerHour, 2) / 4);
          } else {
            cueDelta = -12;
          }
        }

        let archetypeDelta = 0;
        let archetypeMatched = false;
        if (archetype === 'workout') {
          if ((hourKst >= 7 && hourKst < 9) || (hourKst >= 18 && hourKst <= 21)) {
            archetypeDelta = 16;
            archetypeMatched = true;
          } else if (hourKst >= 10 && hourKst < 17) {
            archetypeDelta = -8;
          }
        } else if (archetype === 'deep') {
          const morningFocus = candMidHour >= 9.5 && candMidHour < 12;
          const afternoonFocus = candMidHour >= 13.5 && candMidHour < 17.5;
          if ((morningFocus || afternoonFocus) && gapLength >= duration + 30 * minute) {
            archetypeDelta = 14;
            archetypeMatched = true;
          } else if (hourKst >= 20) {
            archetypeDelta = -6;
          }
        } else if (archetype === 'collab') {
          if (
            (candMidHour >= 9.5 && candMidHour < 12) ||
            (candMidHour >= 13.5 && candMidHour < 17.5)
          ) {
            archetypeDelta = 12;
            archetypeMatched = true;
          } else if (hourKst === 12 || hourKst >= 19) {
            archetypeDelta = -8;
          }
        } else if (archetype === 'study') {
          if (hourKst >= 18 && hourKst <= 21) {
            archetypeDelta = 12;
            archetypeMatched = true;
          } else if (inCoreHours) {
            archetypeDelta = 4;
          }
        }

        // 4) 마감 준수·긴급도·하루 밀집도·날짜 오프셋 반영
        let dueDelta = 45;
        if (pastDue) {
          dueDelta = -35;
        } else if (Number.isFinite(dueMs) && dueMs - now <= 36 * hourMs) {
          dueDelta += 14;
        }

        const loadDelta = dayBusyHours >= 5 ? -12 : dayBusyHours < 2 ? 8 : 0;
        const basePosture =
          !hasAnyTagAffinityRef && !titleCue && !hasChronotypeSignal
            ? inCoreHours
              ? 24
              : hourKst >= 18 && hourKst < 20
                ? 10
                : 0
            : hasChronotypeSignal
              ? 0
              : inCoreHours
                ? 8
                : 0;
        const dayDecay = -dayIdx * 3.5;
        const hourTie = -((time - midnight) / hourMs) * 0.12;
        const chronoAnchorHour = (hourKst + candMidHour) / 2;
        const chronotypeInfo = options?.chronotypeBonus?.(chronoAnchorHour, dayType);
        const chronotypeDelta = chronotypeInfo
          ? Math.max(-12, Math.min(22, chronotypeInfo.delta))
          : 0;
        const prefDelta = options?.preferenceBonus
          ? Math.max(-5, Math.min(8, options.preferenceBonus(chronoAnchorHour, dayType)))
          : 0;
        const adjustedArchetypeDelta =
          hasChronotypeSignal && archetypeDelta > 0
            ? Math.round(archetypeDelta * 0.4)
            : archetypeDelta;

        // 고집중(개발/학습) 연속 3시간 초과 몰입을 피하고, 운동은 긴 몰입 뒤 회복 시간대에 가산해요.
        let fatigueDelta = 0;
        if (archetype === 'deep' || archetype === 'study') {
          let streakMin = durationMinutes;
          let chainStart = time;
          for (let idx = deepRefs.length - 1; idx >= 0; idx -= 1) {
            const ref = deepRefs[idx];
            if (ref.toMs <= chainStart && chainStart - ref.toMs <= 15 * minute) {
              streakMin += (ref.toMs - ref.fromMs) / minute;
              chainStart = ref.fromMs;
            }
          }
          let chainEnd = endTime;
          for (let idx = 0; idx < deepRefs.length; idx += 1) {
            const ref = deepRefs[idx];
            if (ref.fromMs >= chainEnd && ref.fromMs - chainEnd <= 15 * minute) {
              streakMin += (ref.toMs - ref.fromMs) / minute;
              chainEnd = ref.toMs;
            }
          }
          if (streakMin > 180) fatigueDelta -= 7;
          if (days.length > 1 && dayDeepMinutes >= 240) fatigueDelta -= 6;
        } else if (archetype === 'workout') {
          const followsHeavyDeep = deepRefs.some(
            (ref) =>
              ref.toMs - ref.fromMs >= 90 * minute &&
              time - ref.toMs >= 15 * minute &&
              time - ref.toMs <= 45 * minute,
          );
          if (followsHeavyDeep) fatigueDelta += 4;
        }

        // Maker's Schedule 단편화 최소화: 긴 몰입 구간(>=150분) 한가운데를 쪼개지 않고 가장자리에 붙여 배치해요.
        const leftRemMin = (time - gap.from) / minute;
        const rightRemMin = (gap.to - endTime) / minute;
        const gapMin = gapLength / minute;
        let bufferDelta = 0;
        let compactBonus = 0;
        if (adjacentUnrelatedLeft && adjacentUnrelatedRight) {
          bufferDelta = -6;
        }
        if (gapMin <= durationMinutes + 15) {
          compactBonus = 8;
        } else if (gapMin <= durationMinutes + 30) {
          compactBonus = 6;
        } else if (gapMin >= 150) {
          const isEdgeAligned = leftRemMin <= 15 || rightRemMin <= 15;
          if (isEdgeAligned && fatigueDelta >= 0) {
            compactBonus = 6;
          } else if (leftRemMin > 15 && rightRemMin > 15 && leftRemMin < 90 && rightRemMin < 90) {
            // 양쪽 모두 90분 미만의 자투리 조각으로 쪼개지는 중앙 배치를 감점해요.
            compactBonus = -10;
          }
        } else if (isCompactGap && archetype !== 'deep') {
          compactBonus = 4;
        }

        const rawScore =
          affinityScore +
          clusterBonus +
          bufferDelta +
          cueDelta +
          adjustedArchetypeDelta +
          chronotypeDelta +
          prefDelta +
          fatigueDelta +
          dueDelta +
          loadDelta +
          basePosture +
          compactBonus +
          dayDecay +
          hourTie;

        const displayScore = Math.max(52, Math.min(98, Math.round(54 + (rawScore - 15) * 0.36)));

        let fit: 'good' | 'ok' | 'tight' = 'ok';
        if (pastDue) {
          fit = 'tight';
        } else if (displayScore >= 82 || (affinityScore < 6 && !titleCue && inCoreHours)) {
          fit = 'good';
        } else if (displayScore < 68) {
          fit = 'tight';
        }

        const dayTypePrefix = chronotypeInfo?.dayTypeSpecific
          ? chronotypeInfo.dayType === 'weekend'
            ? '주말 '
            : '평일 '
          : '';
        let reason = '오후에 여유 있게 배치할 수 있는 시간대예요.';
        if (pastDue) {
          reason = '마감 이후 시간대이지만 비어 있어요.';
        } else if (affinityScore >= 12 && matchedTags.length > 0) {
          const displayHour = Math.min(23, Math.max(0, Math.round(bestMatchHour)));
          const chronoNote =
            chronotypeInfo && chronotypeInfo.delta >= 4
              ? ` (${dayTypePrefix}${chronotypeInfo.label} 완료율 ${chronotypeInfo.ratePercent}%)`
              : '';
          reason = hasExactMatch
            ? `기존 ${matchedTags.slice(0, 2).join(', ')} 일정과 비슷한 ${displayHour}시 무렵 시간대예요${chronoNote}.`
            : `비슷한 ${matchedTags.slice(0, 2).join(', ')} 일정과 가까운 ${displayHour}시 무렵 시간대예요${chronoNote}.`;
        } else if (chronotypeInfo && chronotypeInfo.delta >= 4) {
          reason = chronotypeInfo.tagSpecific
            ? `비슷한 작업의 ${dayTypePrefix}${chronotypeInfo.label} 완료율이 ${chronotypeInfo.ratePercent}%로 가장 높아요 (표본 ${chronotypeInfo.sampleCount}건).`
            : `${dayTypePrefix || '개인 '}${chronotypeInfo.label} 완료율이 ${chronotypeInfo.ratePercent}%로 높은 골든아워예요.`;
        } else if (sameDayClusterTag) {
          reason = `같은 날 ${sameDayClusterTag} 일정 전후라 흐름을 이어가기 좋아요.`;
        } else if (titleCue && cueMatched) {
          reason = `제목의 ${titleCue.label} 시간 흐름에 맞춘 빈 시간이에요.`;
        } else if (archetype === 'workout' && archetypeMatched) {
          reason = '운동 루틴을 소화하기 좋은 아침 또는 저녁 빈 시간이에요.';
        } else if (archetype === 'deep' && archetypeMatched) {
          reason = '방해 없이 몰입하기 좋은 연속 빈 시간이에요.';
        } else if (archetype === 'collab' && archetypeMatched) {
          reason = '소통이나 협업을 진행하기 좋은 업무 시간대예요.';
        } else if (archetype === 'study' && archetypeMatched) {
          reason = '차분히 학습하거나 회고하기 좋은 시간대예요.';
        } else if (hourKst < 9) {
          reason = '이른 아침 조용한 빈 시간이에요.';
        } else if (hourKst < 12) {
          reason = '오전 집중하기 좋은 빈 시간이에요.';
        } else if (hourKst < 18) {
          reason = isCompactGap
            ? '일정 사이 빈틈을 알차게 쓰기 좋은 시간이에요.'
            : '오후에 여유 있게 배치할 수 있는 시간대예요.';
        } else {
          reason = '일과 후 차분히 진행하기 좋은 저녁 빈 시간이에요.';
        }

        dayCandidates.push({
          startAt: new Date(time).toISOString(),
          endAt: new Date(endTime).toISOString(),
          day,
          fit,
          score: displayScore,
          reason,
          ...(matchedTags.length > 0 ? { matchedTags } : {}),
          ...(chronotypeInfo ? { chronotypeRate: chronotypeInfo.ratePercent } : {}),
          rawScore,
        });
      }
    }

    dayCandidates.sort((a, b) => b.rawScore - a.rawScore || a.startAt.localeCompare(b.startAt));
    const chosenForDay: RankedCandidate[] = [];
    const maxPerDay = days.length > 1 ? 2 : limit;
    for (const candidate of dayCandidates) {
      if (
        chosenForDay.some((s) => overlaps(candidate.startAt, candidate.endAt, s.startAt, s.endAt))
      ) {
        continue;
      }
      chosenForDay.push(candidate);
      if (chosenForDay.length >= maxPerDay) break;
    }
    if (chosenForDay.length > 0) {
      perDayBest.set(day, chosenForDay);
    }
  }

  const allSlots = [...perDayBest.values()].flat();
  allSlots.sort((a, b) => b.rawScore - a.rawScore || a.startAt.localeCompare(b.startAt));
  return allSlots.slice(0, limit).map(({ rawScore: _rawScore, ...slot }) => slot);
}

/** 특정 날짜의 08시 ~ 21시 시간대별 일정/할 일 점유 현황을 계산해요. */
export function busyHoursOnDay(
  day: string,
  events: CalendarEvent[],
  tasks: Card[],
  options?: {
    startHour?: number;
    endHour?: number;
    excludeTaskId?: string;
  },
): HourAvailability[] {
  const startHour = options?.startHour ?? 8;
  const endHour = options?.endHour ?? 21;
  const minute = 60000;
  const midnight = Date.parse(`${day}T00:00:00+09:00`);
  if (!Number.isFinite(midnight)) return [];

  const activeTasks = tasks.filter(
    (task) =>
      (options?.excludeTaskId === undefined || task.id !== options.excludeTaskId) &&
      task.status !== 'dismissed' &&
      task.startAt &&
      task.endAt,
  );

  const result: HourAvailability[] = [];
  for (let hour = startHour; hour <= endHour; hour += 1) {
    const fromIso = new Date(midnight + hour * 60 * minute).toISOString();
    const toIso = new Date(midnight + (hour + 1) * 60 * minute).toISOString();
    const eventCount = events.filter((event) =>
      overlaps(fromIso, toIso, event.startAt, event.endAt),
    ).length;
    const taskCount = activeTasks.filter(
      (task) => task.startAt && task.endAt && overlaps(fromIso, toIso, task.startAt, task.endAt),
    ).length;
    result.push({
      hour,
      busy: eventCount + taskCount > 0,
      eventCount,
      taskCount,
    });
  }
  return result;
}

export const MAX_EVENT_TITLE_LENGTH = 200;

/** Supabase calendar_events 테이블 제약(제목 1~200자, 종료 >= 시작)에 맞게 새 일정 입력을 검증해요. */
export function validateCalendarEventInput(input: {
  title: string;
  startAt: string;
  endAt: string;
}): string {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) {
    throw new Error('일정 제목을 입력해 주세요.');
  }
  if (trimmed.length > MAX_EVENT_TITLE_LENGTH) {
    throw new Error(`일정 제목은 ${MAX_EVENT_TITLE_LENGTH}자 이하로 입력해 주세요.`);
  }
  const startMs = Date.parse(input.startAt);
  const endMs = Date.parse(input.endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    throw new Error('일정 시간 범위를 확인해 주세요.');
  }
  return trimmed;
}

export interface EventFormDefaults {
  day: string;
  title: string;
  allDay: boolean;
  allDaySpanDays: number;
  startHour: number;
  startMinute: number;
  durationMinutes: number;
}

const DAY_MINUTES = 24 * 60;
const OVERNIGHT_WRAP_MAX_MINUTES = 12 * 60;

/** 기존 일정을 서울 시간대(+09:00) 기준 일정 수정 폼의 초기값으로 변환해요. */
export function parseEventFormDefaults(event: CalendarEvent): EventFormDefaults {
  const eventDay = dayKey(event.startAt) || dayKey(new Date());
  if (event.allDay) {
    const endDay = dayKey(event.endAt);
    const startMidnight = Date.parse(`${eventDay}T00:00:00+09:00`);
    const endMidnight = endDay ? Date.parse(`${endDay}T00:00:00+09:00`) : NaN;
    const rawSpan =
      Number.isFinite(startMidnight) && Number.isFinite(endMidnight)
        ? Math.round((endMidnight - startMidnight) / 86400000)
        : 1;
    return {
      day: eventDay,
      title: event.title,
      allDay: true,
      allDaySpanDays: Math.max(1, rawSpan),
      startHour: 9,
      startMinute: 0,
      durationMinutes: 60,
    };
  }
  const hhmm = timeLabel(event.startAt);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(hhmm);
  const startHour = timeMatch ? Number(timeMatch[1]) : 9;
  const startMinute = timeMatch ? Number(timeMatch[2]) : 0;
  const diffMinutes = Math.round((Date.parse(event.endAt) - Date.parse(event.startAt)) / 60000);
  const durationMinutes =
    Number.isFinite(diffMinutes) && diffMinutes >= 5 ? Math.min(diffMinutes, DAY_MINUTES) : 60;
  return {
    day: eventDay,
    title: event.title,
    allDay: false,
    allDaySpanDays: 1,
    startHour,
    startMinute,
    durationMinutes,
  };
}

/** 시작 시각과 종료 휠 시각(0~1435분)으로 일정 길이(분)를 계산해요. 자정을 넘는 야간 일정은 다음 날로 자연스럽게 이어줘요. */
export function resolveEndDurationMinutes(startMinutes: number, endClockMinutes: number): number {
  const normStart = ((Math.round(startMinutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const normEnd = ((Math.round(endClockMinutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  if (normEnd > normStart) return normEnd - normStart;
  if (normEnd === normStart) return 5;
  const wrapped = normEnd + DAY_MINUTES - normStart;
  return wrapped <= OVERNIGHT_WRAP_MAX_MINUTES ? wrapped : 5;
}

/** 수정 중인 일정(excludeId)을 빼고 다른 일정이나 시간 잡은 할 일과 겹치는지 확인해요. */
export function hasEventOverlap(
  startAt: string,
  endAt: string,
  busyItems: readonly (CalendarEvent | Card)[],
  excludeId?: string,
): boolean {
  return busyItems.some(
    (item) =>
      item.id !== excludeId &&
      !('allDay' in item && item.allDay) &&
      Boolean(item.startAt && item.endAt) &&
      overlaps(startAt, endAt, item.startAt!, item.endAt!),
  );
}

export interface QuickMenuAnchor {
  x: number;
  y: number;
}

export interface QuickMenuRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface QuickMenuLayout {
  badgeCenterX: number;
  badgeCenterY: number;
  actionsLeft: number;
  actionsTop: number;
  placement: 'above' | 'below';
}

const QUICK_MENU_COMPACT_ROW_H = 45;
const QUICK_MENU_EXPANDED_ROW_H = 69;
const QUICK_MENU_DEFAULT_HEADER_H = 24;
const QUICK_MENU_DATE_CIRCLE_OFFSET_Y = 16;

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

/** 월 달력 영역(gridRect)과 (주, 요일) 칸 인덱스로 길게 누른 날짜 원의 화면 중심 좌표를 구해요. */
export function computeMonthCellAnchor(
  gridRect: QuickMenuRect,
  weekCount: number,
  weekIndex: number,
  dayIndex: number,
  compact: boolean,
): QuickMenuAnchor {
  const safeWeeks = Math.max(1, weekCount);
  const clampedWeek = clampNumber(weekIndex, 0, safeWeeks - 1);
  const clampedDay = clampNumber(dayIndex, 0, 6);
  const expectedRowH = compact ? QUICK_MENU_COMPACT_ROW_H : QUICK_MENU_EXPANDED_ROW_H;
  const inferredHeader = gridRect.height - safeWeeks * expectedRowH;
  const headerH =
    inferredHeader >= 12 && inferredHeader <= 44 ? inferredHeader : QUICK_MENU_DEFAULT_HEADER_H;
  const rowH = Math.max(1, (gridRect.height - headerH) / safeWeeks);
  const colW = gridRect.width / 7;
  const cellTop = gridRect.y + headerH + clampedWeek * rowH;

  return {
    x: gridRect.x + (clampedDay + 0.5) * colW,
    y: cellTop + Math.min(rowH / 2, QUICK_MENU_DATE_CIRCLE_OFFSET_Y),
  };
}

/** 누른 날짜 좌표를 기준으로 빠른 메뉴가 화면 밖으로 잘리지 않게 좌상단 좌표와 펼침 방향을 계산해요. */
export function computeQuickMenuLayout({
  anchor,
  overlayWidth,
  overlayHeight,
  actionsWidth,
  actionsHeight,
  badgeSize = 36,
  gap = 8,
  edgeMargin = 12,
  topInset = 8,
  bottomInset = 8,
}: {
  anchor: QuickMenuAnchor;
  overlayWidth: number;
  overlayHeight: number;
  actionsWidth: number;
  actionsHeight: number;
  badgeSize?: number;
  gap?: number;
  edgeMargin?: number;
  topInset?: number;
  bottomInset?: number;
}): QuickMenuLayout {
  const halfBadge = badgeSize / 2;
  const badgeCenterX = clampNumber(
    anchor.x,
    edgeMargin + halfBadge,
    overlayWidth - edgeMargin - halfBadge,
  );
  const badgeCenterY = clampNumber(
    anchor.y,
    topInset + halfBadge,
    overlayHeight - bottomInset - halfBadge,
  );

  const spaceAbove = badgeCenterY - halfBadge - topInset;
  const spaceBelow = overlayHeight - bottomInset - (badgeCenterY + halfBadge);
  const needed = actionsHeight + gap;
  const placement: 'above' | 'below' =
    spaceAbove >= needed || spaceAbove >= spaceBelow ? 'above' : 'below';

  const actionsLeft = clampNumber(
    badgeCenterX - actionsWidth / 2,
    edgeMargin,
    overlayWidth - edgeMargin - actionsWidth,
  );
  const rawTop =
    placement === 'above'
      ? badgeCenterY - halfBadge - gap - actionsHeight
      : badgeCenterY + halfBadge + gap;
  const actionsTop = clampNumber(rawTop, topInset, overlayHeight - bottomInset - actionsHeight);

  return {
    badgeCenterX,
    badgeCenterY,
    actionsLeft,
    actionsTop,
    placement,
  };
}

/** 분할 슬라이드 애니메이션(Easing.out(Easing.cubic)) 도중 다시 잡을 때 현재 Y 좌표를 동기 계산해요. */
export function interpolateSplitSlideY(
  fromY: number,
  toY: number,
  elapsedMs: number,
  durationMs: number,
): number {
  if (durationMs <= 0 || elapsedMs >= durationMs) return toY;
  if (elapsedMs <= 0) return fromY;
  const t = elapsedMs / durationMs;
  const eased = 1 - Math.pow(1 - t, 3);
  return fromY + (toY - fromY) * eased;
}

/**
 * 확인된 일정 카드(B)를 캘린더 일정으로 안전하게 변환해요.
 * 비정상 날짜 문자열이나 역전된 종료 시각(endAt < startAt)으로 캘린더·에디터·받아쓰기가 깨지는 것을 막아요.
 */
export function toCalendarEventFromCard(card: Card): CalendarEvent | null {
  if (card.type !== 'event' || card.status !== 'confirmed' || !card.startAt) return null;
  const startMs = Date.parse(card.startAt);
  if (!Number.isFinite(startMs)) return null;
  const parsedEndMs = card.endAt ? Date.parse(card.endAt) : NaN;
  const endMs =
    Number.isFinite(parsedEndMs) && parsedEndMs >= startMs ? parsedEndMs : startMs + 3600000;
  return {
    id: `card-event:${card.id}`,
    calendarId: '노트 일정',
    title: card.title,
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(endMs).toISOString(),
    allDay: false,
    timezone: TIMEZONE,
    source: 'google',
    ...(card.tags && card.tags.length > 0 ? { tags: card.tags } : {}),
  };
}

/**
 * 특정 날짜의 수행 확인 대상 할 일을 골라요.
 * 예정 시각이 비정상이더라도 예외를 던지지 않고, 오늘 수행 기록을 남긴 할 일은 예정일과 달라도 포함해요.
 */
export function filterExecutionTasksForDay(
  tasks: readonly Card[],
  recordDayByCard: ReadonlyMap<string, string>,
  day: string,
): Card[] {
  return tasks.filter((task) => {
    const recordedDay = recordDayByCard.get(task.id);
    if (recordedDay === day) return true;
    const planned = task.startAt ?? task.dueAt;
    if (!planned || !Number.isFinite(Date.parse(planned))) return false;
    return dayKey(planned) === day && (task.status === 'confirmed' || recordedDay !== undefined);
  });
}

/** 화면 표시를 위해 제목에서 #해시태그를 분리하고 깔끔한 본문만 돌려줘요. 원문은 고치지 않아요. */
export function splitTitleAndTags(title: string): { cleanTitle: string; tags: string[] } {
  const tags = new Set<string>();
  for (const match of title.normalize('NFKC').matchAll(TAG_EXTRACT_RE))
    tags.add(`#${match[1].toLowerCase()}`);
  const cleanTitle = title.replace(TAG_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  return { cleanTitle: cleanTitle || title.trim(), tags: [...tags] };
}

export interface DaySheetTargetState {
  day: string;
  initialHour?: number;
  initialTab?: 'agenda' | 'add';
  initialAddKind?: 'event' | 'task';
  editEvent?: CalendarEvent;
  notice?: string;
}

/**
 * `CalendarDaySheet`에서 `TimeCandidates`로 전환하기 전에 이전 편집 대상(`editEvent`),
 * 시작 시각(`initialHour`), 안내 문구(`notice`)를 정리해 복귀 시 삭제·수정 전 일정이 다시 열리지 않게 해요.
 */
export function resetSheetTargetForTaskSelection(
  target: DaySheetTargetState | undefined,
): DaySheetTargetState | undefined {
  if (!target) return undefined;
  return { day: target.day, initialTab: 'agenda' };
}

const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** `YYYY-MM-DD` 날짜 문자열을 한국어 헤더 표기(`12월 29일 화요일`)로 바꿔요. */
export function formatKoreanDayHeader(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const date = new Date(`${day}T12:00:00+09:00`);
  if (!Number.isFinite(date.getTime())) return day;
  const month = Number(match[2]);
  const dayOfMonth = Number(match[3]);
  const weekday = KOREAN_WEEKDAYS[date.getUTCDay()];
  return `${month}월 ${dayOfMonth}일 ${weekday}요일`;
}

export interface ExecutionDraftDiff {
  toUpsert: ExecutionRecord[];
  toRemoveRecordIds: string[];
  toRemoveCardIds: string[];
  hasChanges: boolean;
}

/**
 * 수행 확인 화면의 초기 스냅샷과 현재 초안을 비교해 추가·수정할 기록과 선택 해제된 기록을 분리해요.
 * 마지막 완료 항목을 체크 해제했을 때도 삭제 대상이 정확히 감지돼 저장 버튼이 활성화돼요.
 */
export function diffExecutionRecordDrafts(
  initialByCard: Readonly<Record<string, ExecutionRecord>>,
  draftsByCard: Readonly<Record<string, ExecutionRecord>>,
): ExecutionDraftDiff {
  const toUpsert: ExecutionRecord[] = [];
  const toRemoveRecordIds: string[] = [];
  const toRemoveCardIds: string[] = [];

  for (const [cardId, draft] of Object.entries(draftsByCard)) {
    const prev = initialByCard[cardId];
    if (
      !prev ||
      prev.result !== draft.result ||
      (prev.actualMinutes ?? undefined) !== (draft.actualMinutes ?? undefined) ||
      (prev.memo ?? '') !== (draft.memo ?? '')
    ) {
      toUpsert.push(draft);
    }
  }

  for (const [cardId, prev] of Object.entries(initialByCard)) {
    if (!draftsByCard[cardId]) {
      toRemoveCardIds.push(cardId);
      toRemoveRecordIds.push(prev.id);
    }
  }

  return {
    toUpsert,
    toRemoveRecordIds,
    toRemoveCardIds,
    hasChanges: toUpsert.length > 0 || toRemoveCardIds.length > 0,
  };
}

/** 특정 카드 ID 목록에 해당하는 수행 기록을 제외한 새 배열을 돌려줘요. */
export function removeExecutionRecordsByCardIds(
  records: readonly ExecutionRecord[],
  cardIds: readonly string[],
): ExecutionRecord[] {
  if (cardIds.length === 0) return [...records];
  const removeSet = new Set(cardIds);
  return records.filter((record) => !removeSet.has(record.cardId));
}
