import type { Card, CardType } from '@noteapp/shared';

import { typeLabel } from './format';

export type SmartView = 'all' | 'inbox' | 'today' | 'upcoming';
export type LayoutView = 'list' | 'board';

export const SMART_VIEWS: { key: SmartView; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'inbox', label: '확인 대기' },
  { key: 'today', label: '오늘' },
  { key: 'upcoming', label: '예정' },
];

const DEFAULT_TIMEZONE = 'Asia/Seoul';

/** 날짜를 지정 시간대 기준 YYYY-MM-DD 키로 바꿔요. */
export function dayKey(value: string | Date, timeZone = DEFAULT_TIMEZONE): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function cardDateIso(card: Card): string | undefined {
  if (card.type === 'event') return card.startAt;
  if (card.type === 'task') return card.dueAt;
  return undefined;
}

/** 스마트 뷰(전체, 확인 대기, 오늘, 예정)에 카드가 속하는지 판별해요. */
export function matchesSmartView(
  card: Card,
  view: SmartView,
  now: Date = new Date(),
  timeZone = DEFAULT_TIMEZONE,
): boolean {
  if (view === 'inbox') return card.status === 'suggested';
  if (card.status === 'dismissed') return false;
  if (view === 'all') return true;
  const iso = cardDateIso(card);
  if (!iso) return false;
  const target = dayKey(iso, timeZone);
  const today = dayKey(now, timeZone);
  if (view === 'today') return target === today;
  return target > today;
}

export function countSmartViews(
  cards: Card[],
  now: Date = new Date(),
  timeZone = DEFAULT_TIMEZONE,
): Record<SmartView, number> {
  return {
    all: cards.filter((c) => matchesSmartView(c, 'all', now, timeZone)).length,
    inbox: cards.filter((c) => matchesSmartView(c, 'inbox', now, timeZone)).length,
    today: cards.filter((c) => matchesSmartView(c, 'today', now, timeZone)).length,
    upcoming: cards.filter((c) => matchesSmartView(c, 'upcoming', now, timeZone)).length,
  };
}

export interface DuplicateGroup {
  id: string;
  primary: Card;
  duplicates: Card[];
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

function isSimilarTitle(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return shorter.length >= 4 && longer.includes(shorter);
}

function cardRank(card: Card): number {
  let score = 0;
  if (card.status === 'confirmed') score += 4;
  if (cardDateIso(card)) score += 2;
  return score;
}

/** 같은 종류의 중복 또는 거의 같은 제목의 카드 묶음을 찾아요. */
export function findDuplicateGroups(cards: Card[]): DuplicateGroup[] {
  const active = cards.filter((c) => c.status !== 'dismissed');
  const visited = new Set<string>();
  const groups: DuplicateGroup[] = [];

  for (let i = 0; i < active.length; i += 1) {
    const seed = active[i];
    if (visited.has(seed.id)) continue;
    const seedKey = normalizeTitle(seed.title);
    if (!seedKey) continue;

    const cluster: Card[] = [seed];
    for (let j = i + 1; j < active.length; j += 1) {
      const candidate = active[j];
      if (visited.has(candidate.id) || candidate.type !== seed.type) continue;
      if (isSimilarTitle(seedKey, normalizeTitle(candidate.title))) {
        cluster.push(candidate);
      }
    }

    if (cluster.length > 1) {
      for (const item of cluster) visited.add(item.id);
      const sorted = [...cluster].sort((a, b) => {
        const rankDiff = cardRank(b) - cardRank(a);
        if (rankDiff !== 0) return rankDiff;
        return b.createdAt.localeCompare(a.createdAt);
      });
      groups.push({
        id: sorted[0].id,
        primary: sorted[0],
        duplicates: sorted.slice(1),
      });
    }
  }

  return groups;
}

export interface BoardColumn {
  key: 'inbox' | CardType;
  label: string;
  dot?: string;
  cards: Card[];
}

const BOARD_TYPES: { key: CardType; dot: string }[] = [
  { key: 'event', dot: 'bg-event' },
  { key: 'task', dot: 'bg-task' },
  { key: 'person', dot: 'bg-person' },
  { key: 'idea', dot: 'bg-idea' },
];

/** 보드 뷰(칸반 칼럼)에 넣을 칼럼 목록을 만들어요. */
export function buildBoardColumns(cards: Card[]): BoardColumn[] {
  const active = cards.filter((c) => c.status !== 'dismissed');
  const columns: BoardColumn[] = [
    {
      key: 'inbox',
      label: '확인 대기',
      cards: active.filter((c) => c.status === 'suggested'),
    },
    ...BOARD_TYPES.map(({ key, dot }) => ({
      key,
      label: typeLabel[key],
      dot,
      cards: active.filter((c) => c.status === 'confirmed' && c.type === key),
    })),
  ];
  return columns;
}

export type QuickDatePreset = 'today' | 'tomorrow' | 'nextWeek';

/** 빠른 일정/마감 프리셋을 서울 시각 기준 ISO 문자열로 만들어요. */
export function buildPresetIso(
  preset: QuickDatePreset,
  type: CardType,
  now: Date = new Date(),
): string {
  const baseKey = dayKey(now, DEFAULT_TIMEZONE);
  const [y, m, d] = baseKey.split('-').map(Number);
  const offsetDays = preset === 'today' ? 0 : preset === 'tomorrow' ? 1 : 7;
  const hour = type === 'event' ? 14 : 18;
  // 서울(UTC+9) 시각을 UTC 타임스탬프로 변환해요.
  const utcMs = Date.UTC(y, m - 1, d + offsetDays, hour - 9, 0, 0);
  return new Date(utcMs).toISOString();
}
