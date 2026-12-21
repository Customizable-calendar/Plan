import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { isDevDummyMode, onDevDummyModeChange } from '@/lib/dev-mode';
import { currentUserId, onAccountChange } from '@/lib/local-first';
import { listTagCategories } from '@/lib/tag-categories';

import {
  buildCorpusFrequency,
  DEFAULT_TAG_EXTRACTION_LEVEL,
  extractAutoHashtags,
  normalizeHashtag,
  stripInlineHashtags,
  type TagExtractionLevel,
} from './autoTags';
import { useHdcTestConfig } from './hdcConfigStore';
import type { HdcTestConfig } from './hdcEngine';

const LEGACY_STORAGE_KEY = 'calendar:hidden-tags:v1';
const GUEST_OWNER = 'guest';
const overridesKeyFor = (owner: string) => `${LEGACY_STORAGE_KEY}:${owner}`;

type TagOverrides = Record<string, string[]>;

interface StoreSnapshot {
  loaded: boolean;
  overrides: TagOverrides;
  preferredTags: string[];
  corpusFreq: Map<string, number>;
}

let snapshot: StoreSnapshot = {
  loaded: false,
  overrides: {},
  preferredTags: [],
  corpusFreq: new Map(),
};

let loadedOwner: string | null = null;
let loadedInTestMode = false;
let loadPromise: Promise<void> | undefined;
const listeners = new Set<() => void>();
let itemTagPersister: ((itemId: string, tags: string[] | undefined) => Promise<void>) | null = null;

/** 캘린더 일정·할 일 DB(calendar_events.tags / cards_cards.tags)와 수동 태그 변경을 동기화할 핸들러를 등록해요. */
export function registerCalendarTagPersister(
  persister: ((itemId: string, tags: string[] | undefined) => Promise<void>) | null,
): void {
  itemTagPersister = persister;
}

async function resolveOwner(): Promise<string> {
  try {
    return (await currentUserId()) ?? GUEST_OWNER;
  } catch {
    return GUEST_OWNER;
  }
}

function emit(next: StoreSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): StoreSnapshot {
  return snapshot;
}

function normalizeTagList(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const normalized = normalizeHashtag(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

async function persistOverrides(overrides: TagOverrides, owner?: string): Promise<void> {
  if (isDevDummyMode()) return;
  try {
    const targetOwner = owner ?? loadedOwner ?? (await resolveOwner());
    await AsyncStorage.setItem(overridesKeyFor(targetOwner), JSON.stringify(overrides));
  } catch {
    // 저장소 쓰기가 실패하더라도 메모리 상태는 유지해 UI가 멈추지 않게 해요.
  }
}

/** 기기 저장소의 수동 태그, 사용자 태그 카테고리 목록을 불러와 내부 태그 스토어를 초기화해요. */
export async function loadHiddenTagStore(options?: { force?: boolean }): Promise<void> {
  const testMode = isDevDummyMode();
  if (!options?.force && snapshot.loaded && !loadPromise && loadedInTestMode === testMode) {
    const currentOwner = await resolveOwner();
    if (snapshot.loaded && loadedOwner === currentOwner) return;
  }
  if (loadPromise) {
    await loadPromise;
    const currentOwner = await resolveOwner();
    if (
      !options?.force &&
      snapshot.loaded &&
      loadedOwner === currentOwner &&
      loadedInTestMode === testMode
    ) {
      return;
    }
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const owner = await resolveOwner();
    const activeTestMode = isDevDummyMode();
    const ownerChanged = loadedOwner !== null && loadedOwner !== owner;
    const modeChanged = loadedInTestMode !== activeTestMode;

    let overrides: TagOverrides =
      activeTestMode || ownerChanged || modeChanged ? {} : { ...snapshot.overrides };
    let preferredTags: string[] = ownerChanged ? [] : [...snapshot.preferredTags];

    if (!activeTestMode) {
      try {
        let rawOverrides = await AsyncStorage.getItem(overridesKeyFor(owner));
        if (owner === GUEST_OWNER && rawOverrides === null) {
          const legacyOverrides = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacyOverrides !== null) {
            rawOverrides = legacyOverrides;
            void AsyncStorage.setItem(overridesKeyFor(GUEST_OWNER), legacyOverrides).catch(
              () => {},
            );
          }
        }
        if (rawOverrides) {
          const parsed = JSON.parse(rawOverrides) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const nextOverrides: TagOverrides = {};
            for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
              if (Array.isArray(list)) {
                nextOverrides[id] = normalizeTagList(
                  list.filter((v): v is string => typeof v === 'string'),
                );
              }
            }
            // 같은 계정 로드 중 먼저 기록된 인메모리 변경분은 보존하고, 계정/모드 전환 시에는 교체해요.
            overrides =
              ownerChanged || modeChanged
                ? nextOverrides
                : { ...nextOverrides, ...snapshot.overrides };
          }
        }
      } catch {
        // 손상된 로컬 JSON이나 테스트 환경에서도 기본값으로 안전하게 진행해요.
      }
    }

    try {
      const categories = await listTagCategories();
      preferredTags = normalizeTagList(categories.flatMap((category) => category.tags));
    } catch {
      preferredTags = [];
    }

    loadedOwner = owner;
    loadedInTestMode = activeTestMode;
    emit({
      loaded: true,
      overrides,
      preferredTags,
      corpusFreq: snapshot.corpusFreq,
    });
  })().finally(() => {
    loadPromise = undefined;
  });

  return loadPromise;
}

onAccountChange(() => {
  void loadHiddenTagStore({ force: true });
});
onDevDummyModeChange(() => {
  void loadHiddenTagStore({ force: true });
});

function sameFreqMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a.entries()) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

/** 캘린더 전체 항목을 기준으로 코퍼스 빈도 통계를 갱신해 단건 뷰에서도 일관된 추천을 제공해요. */
export function updateCalendarTagCorpus(
  items: readonly (string | { id?: string; title: string; tags?: readonly string[] })[],
): void {
  const enriched = items.map((item) => {
    if (typeof item === 'string') return item;
    const manualTags =
      item.id && Object.prototype.hasOwnProperty.call(snapshot.overrides, item.id)
        ? snapshot.overrides[item.id]
        : item.tags;
    return { title: item.title, tags: manualTags };
  });

  const nextFreq = buildCorpusFrequency(enriched);
  if (sameFreqMap(snapshot.corpusFreq, nextFreq)) return;
  emit({
    ...snapshot,
    corpusFreq: nextFreq,
  });
}

/** DB(calendar_events.tags, cards_cards.tags)에 저장된 명시적 태그를 내부 스토어에 반영해요. */
export async function hydrateDbTagsBatch(
  items: readonly { id: string; tags?: readonly string[] }[],
): Promise<void> {
  if (isDevDummyMode()) return;
  let nextOverrides: TagOverrides | null = null;
  for (const item of items) {
    if (!item.id || !item.tags || item.tags.length === 0) continue;
    const normalized = normalizeTagList(item.tags);
    if (normalized.length === 0) continue;
    const existing = nextOverrides ? nextOverrides[item.id] : snapshot.overrides[item.id];
    if (
      existing &&
      existing.length === normalized.length &&
      existing.every((tag, idx) => tag === normalized[idx])
    ) {
      continue;
    }
    nextOverrides ??= { ...snapshot.overrides };
    nextOverrides[item.id] = normalized;
  }
  if (!nextOverrides) return;
  emit({ ...snapshot, overrides: nextOverrides });
  await persistOverrides(nextOverrides);
}

/** 여러 일정·할 일 제목의 명시적 `#태그`를 한 번의 상태 발행과 저장으로 일괄 이관해요. */
export async function seedExplicitTagsBatch(
  items: readonly { id: string; title: string }[],
): Promise<void> {
  let nextOverrides: TagOverrides | null = null;
  for (const item of items) {
    if (!item.id) continue;
    if (Object.prototype.hasOwnProperty.call(snapshot.overrides, item.id)) continue;
    if (nextOverrides && Object.prototype.hasOwnProperty.call(nextOverrides, item.id)) continue;
    const { tags } = stripInlineHashtags(item.title);
    if (tags.length === 0) continue;
    nextOverrides ??= { ...snapshot.overrides };
    nextOverrides[item.id] = tags;
  }
  if (!nextOverrides) return;
  emit({ ...snapshot, overrides: nextOverrides });
  await persistOverrides(nextOverrides);
}

/**
 * 레거시 제목이나 사용자 직접 입력에 `#태그`가 포함된 경우 내부 태그 저장소로 이관해요.
 * 이미 수동 편집된 항목은 덮어쓰지 않아요.
 */
export async function seedExplicitTagsFromTitle(itemId: string, title: string): Promise<void> {
  if (!itemId) return;
  const { tags } = stripInlineHashtags(title);
  if (tags.length === 0) return;
  if (Object.prototype.hasOwnProperty.call(snapshot.overrides, itemId)) return;

  const overrides: TagOverrides = {
    ...snapshot.overrides,
    [itemId]: tags,
  };
  emit({ ...snapshot, overrides });
  await persistOverrides(overrides);
}

/** 특정 일정/할 일의 내부 태그 목록을 사용자가 직접 지정한 값으로 저장해요. */
export async function setItemManualTags(
  itemId: string,
  tags: readonly string[],
  options?: { syncDb?: boolean },
): Promise<void> {
  if (!itemId) return;
  const normalized = normalizeTagList(tags);
  const overrides: TagOverrides = {
    ...snapshot.overrides,
    [itemId]: normalized,
  };
  emit({ ...snapshot, overrides });
  await persistOverrides(overrides);
  if (options?.syncDb !== false && !isDevDummyMode() && itemTagPersister) {
    await itemTagPersister(itemId, normalized).catch(() => {});
  }
}

/** 수동 태그 지정을 해제하고 제목 기반 자동 추출 알고리즘으로 되돌려요. */
export async function clearItemManualTags(
  itemId: string,
  options?: { syncDb?: boolean },
): Promise<void> {
  if (!itemId) return;
  if (Object.prototype.hasOwnProperty.call(snapshot.overrides, itemId)) {
    const nextOverrides: TagOverrides = { ...snapshot.overrides };
    delete nextOverrides[itemId];
    emit({ ...snapshot, overrides: nextOverrides });
    await persistOverrides(nextOverrides);
  }
  if (options?.syncDb !== false && !isDevDummyMode() && itemTagPersister) {
    await itemTagPersister(itemId, undefined).catch(() => {});
  }
}

/** 고정된 해시태그 자동 추출 강도(`2`, 적음)를 반환해요. */
export function getTagExtractionLevel(): TagExtractionLevel {
  return DEFAULT_TAG_EXTRACTION_LEVEL;
}

/** 사용자 카테고리 변경 후 선호 태그 목록만 백그라운드에서 다시 동기화해요. */
export async function reloadCalendarPreferredTags(): Promise<void> {
  try {
    const categories = await listTagCategories();
    const preferredTags = normalizeTagList(categories.flatMap((category) => category.tags));
    emit({ ...snapshot, preferredTags });
  } catch {
    // 저장소 조회 실패 시 기존 선호 태그를 유지해요.
  }
}

/** 캘린더 시트 등에서 일관된 자동 추출 미리보기를 위해 고정 강도·선호 태그·코퍼스 빈도를 제공해요. */
export function useCalendarTagContext(): {
  tagLevel: TagExtractionLevel;
  preferredTags: readonly string[];
  corpusFreq: ReadonlyMap<string, number>;
} {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void loadHiddenTagStore();
  }, []);

  return {
    tagLevel: DEFAULT_TAG_EXTRACTION_LEVEL,
    preferredTags: state.preferredTags,
    corpusFreq: state.corpusFreq,
  };
}

/** 일정/할 일 하나에 대해 최종 표시 제목(태그 제거)과 내부 해시태그 목록을 계산해요. */
export function resolveItemTags(
  itemId: string,
  title: string,
  options?: {
    corpusFreq?: ReadonlyMap<string, number>;
    level?: TagExtractionLevel;
    maxTags?: number;
    overrides?: TagOverrides;
    preferredTags?: readonly string[];
    hdcConfig?: HdcTestConfig;
  },
): { cleanTitle: string; tags: string[]; isManual: boolean } {
  const { cleanTitle } = stripInlineHashtags(title);
  const overrides = options?.overrides ?? snapshot.overrides;
  const preferredTags = options?.preferredTags ?? snapshot.preferredTags;
  const corpusFreq = options?.corpusFreq ?? snapshot.corpusFreq;
  const level = options?.level ?? DEFAULT_TAG_EXTRACTION_LEVEL;

  if (itemId && Object.prototype.hasOwnProperty.call(overrides, itemId)) {
    return {
      cleanTitle,
      tags: overrides[itemId],
      isManual: true,
    };
  }

  const tags = extractAutoHashtags(title, {
    level,
    maxTags: options?.maxTags,
    corpusFreq,
    preferredTags,
    hdcConfig: options?.hdcConfig,
  });

  return {
    cleanTitle,
    tags,
    isManual: false,
  };
}

/** 단일 일정/할 일 카드에서 내부 태그를 조회하고 수정/자동 복원할 수 있는 React 훅이에요. */
export function useItemTags(
  itemId: string,
  title: string,
  corpusFreq?: ReadonlyMap<string, number>,
): {
  cleanTitle: string;
  tags: string[];
  isManual: boolean;
  setTags: (nextTags: readonly string[]) => Promise<void>;
  resetToAuto: () => Promise<void>;
} {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const hdcConfig = useHdcTestConfig();

  useEffect(() => {
    void loadHiddenTagStore();
  }, []);

  const itemOverride =
    itemId && Object.prototype.hasOwnProperty.call(state.overrides, itemId)
      ? state.overrides[itemId]
      : undefined;
  const effectiveCorpus = corpusFreq ?? state.corpusFreq;

  const resolved = useMemo(() => {
    const overridesForItem = itemOverride !== undefined ? { [itemId]: itemOverride } : {};
    return resolveItemTags(itemId, title, {
      corpusFreq: effectiveCorpus,
      level: DEFAULT_TAG_EXTRACTION_LEVEL,
      overrides: overridesForItem,
      preferredTags: state.preferredTags,
      hdcConfig,
    });
  }, [effectiveCorpus, hdcConfig, itemId, itemOverride, state.preferredTags, title]);

  const setTags = useCallback(
    async (nextTags: readonly string[]) => {
      await setItemManualTags(itemId, nextTags);
    },
    [itemId],
  );

  const resetToAuto = useCallback(async () => {
    await clearItemManualTags(itemId);
  }, [itemId]);

  return {
    cleanTitle: resolved.cleanTitle,
    tags: resolved.tags,
    isManual: resolved.isManual,
    setTags,
    resetToAuto,
  };
}

/** 캘린더/그래프 화면에서 여러 항목의 코퍼스 빈도를 한 번에 집계해 내부 해시태그를 해석하는 훅이에요. */
export function useResolvedCalendarTags<T extends { id: string; title: string }>(
  items: readonly T[],
): {
  corpusFreq: ReadonlyMap<string, number>;
  byId: ReadonlyMap<string, { cleanTitle: string; tags: string[]; isManual: boolean }>;
  itemsWithTags: (T & { cleanTitle: string; tags: string[]; isManualTags: boolean })[];
} {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const hdcConfig = useHdcTestConfig();

  useEffect(() => {
    void loadHiddenTagStore();
  }, []);

  return useMemo(() => {
    const corpusInput = items.map((item) => ({
      title: item.title,
      tags: Object.prototype.hasOwnProperty.call(state.overrides, item.id)
        ? state.overrides[item.id]
        : undefined,
    }));
    const corpusFreq = buildCorpusFrequency(corpusInput);
    const byId = new Map<string, { cleanTitle: string; tags: string[]; isManual: boolean }>();

    const itemsWithTags = items.map((item) => {
      const resolved = resolveItemTags(item.id, item.title, {
        corpusFreq,
        level: DEFAULT_TAG_EXTRACTION_LEVEL,
        overrides: state.overrides,
        preferredTags: state.preferredTags,
        hdcConfig,
      });
      byId.set(item.id, resolved);
      return {
        ...item,
        cleanTitle: resolved.cleanTitle,
        tags: resolved.tags,
        isManualTags: resolved.isManual,
      };
    });

    return { corpusFreq, byId, itemsWithTags };
  }, [hdcConfig, items, state]);
}
