import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { currentUserId, onAccountChange } from '@/lib/local-first';
import { scopedKey } from '@/lib/test-mode';

import { getSeoulDayType, type SlotFeedbackEntry } from './executionIntelligence';
import { isCalendarTestMode, onCalendarTestModeChange } from './testMode';

const STORAGE_KEY_PREFIX = 'calendar:slot-feedback:v1';
const GUEST_OWNER = 'guest';
const MAX_ENTRIES = 120;
const storageKeyFor = (owner: string) => scopedKey(`${STORAGE_KEY_PREFIX}:${owner}`);

const SEOUL_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function seoulHourFromIso(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return NaN;
  const parts = SEOUL_DAY_FMT.formatToParts(new Date(ms));
  const day = ['year', 'month', 'day']
    .map((k) => parts.find((p) => p.type === k)?.value ?? '')
    .join('-');
  const midnight = Date.parse(`${day}T00:00:00+09:00`);
  return Math.max(0, Math.min(24, (ms - midnight) / 3600000));
}

let entriesState: SlotFeedbackEntry[] = [];
let loaded = false;
let loadedOwner: string | null = null;
let loadedInTestMode = false;
let loadPromise: Promise<void> | undefined;
const listeners = new Set<() => void>();

function notifyAll() {
  listeners.forEach((fn) => fn());
}

async function resolveOwner(): Promise<string> {
  try {
    return (await currentUserId()) ?? GUEST_OWNER;
  } catch {
    return GUEST_OWNER;
  }
}

async function persistEntries(owner: string, list: readonly SlotFeedbackEntry[]): Promise<void> {
  if (isCalendarTestMode()) return;
  try {
    await AsyncStorage.setItem(storageKeyFor(owner), JSON.stringify(list));
  } catch {
    // 저장소 쓰기 실패 시에도 메모리 상태는 유지해요.
  }
}

/** 사용자가 추천 후보에서 직접 선택한 시간대 피드백 기록을 불러와요. */
export async function loadSlotFeedbackStore(options?: { force?: boolean }): Promise<void> {
  const testMode = isCalendarTestMode();
  const owner = await resolveOwner();
  if (!options?.force && loaded && loadedOwner === owner && loadedInTestMode === testMode) {
    return;
  }
  if (loadPromise && !options?.force) return loadPromise;

  const run = (async () => {
    let next: SlotFeedbackEntry[] = [];
    if (!testMode) {
      try {
        const raw = await AsyncStorage.getItem(storageKeyFor(owner));
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            next = parsed.filter((item): item is SlotFeedbackEntry =>
              Boolean(
                item &&
                typeof item === 'object' &&
                'chosenHourKst' in item &&
                'dayType' in item &&
                'recordedAt' in item,
              ),
            );
          }
        }
      } catch {
        next = [];
      }
    }
    entriesState = next.slice(-MAX_ENTRIES);
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = testMode;
    notifyAll();
  })();

  loadPromise = run;
  try {
    await run;
  } finally {
    if (loadPromise === run) loadPromise = undefined;
  }
}

onAccountChange(() => {
  void loadSlotFeedbackStore({ force: true });
});
onCalendarTestModeChange(() => {
  void loadSlotFeedbackStore({ force: true });
});

/**
 * 사용자가 추천 목록이나 직접 고르기를 통해 최종 확정한 시간대 선택을 기록해요.
 * 1순위 추천과 다른 시간대를 골랐다면 다음 추천 시 사용자 선호 시간대로 보정하는 데 쓰여요.
 */
export async function recordSlotChoiceFeedback(input: {
  tags: readonly string[];
  chosenStartAt: string;
  topRecommendedStartAt?: string;
}): Promise<void> {
  const chosenHourKst = seoulHourFromIso(input.chosenStartAt);
  if (!Number.isFinite(chosenHourKst)) return;

  const topHourKst = input.topRecommendedStartAt
    ? seoulHourFromIso(input.topRecommendedStartAt)
    : undefined;
  const rejectedTopHourKst =
    topHourKst !== undefined &&
    Number.isFinite(topHourKst) &&
    Math.abs(chosenHourKst - topHourKst) >= 2
      ? Math.round(topHourKst * 10) / 10
      : undefined;

  const entry: SlotFeedbackEntry = {
    id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tags: [...new Set(input.tags)],
    chosenHourKst: Math.round(chosenHourKst * 10) / 10,
    dayType: getSeoulDayType(input.chosenStartAt),
    ...(rejectedTopHourKst !== undefined ? { rejectedTopHourKst } : {}),
    recordedAt: new Date().toISOString(),
  };

  await loadSlotFeedbackStore();
  const next = [...entriesState, entry].slice(-MAX_ENTRIES);
  entriesState = next;
  notifyAll();
  const owner = loadedOwner ?? (await resolveOwner());
  await persistEntries(owner, next);
}

/** 시간 후보 추천 화면이 사용자 슬롯 선택 피드백 이력을 구독하도록 제공해요. */
export function useSlotFeedbackEntries(): readonly SlotFeedbackEntry[] {
  const snapshot = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => entriesState,
    () => entriesState,
  );

  useEffect(() => {
    void loadSlotFeedbackStore();
  }, []);

  return snapshot;
}
