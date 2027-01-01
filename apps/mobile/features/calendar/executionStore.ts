import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  type ExecutionRecord,
  type ExecutionRecordRow,
  fixtures,
  toExecutionRecord,
  toExecutionRecordInsert,
} from '@noteapp/shared';
import { useEffect, useSyncExternalStore } from 'react';

import { fromFixture, sourceFor } from '@/lib/data-source';
import { isDevDummyMode, onDevDummyModeChange } from '@/lib/dev-mode';
import { currentUserId, localFirstTable, onAccountChange } from '@/lib/local-first';

import { removeExecutionRecordsByCardIds } from './model';

export const isExecutionRemote = sourceFor('execution') === 'supabase';

const recordTable = localFirstTable<ExecutionRecord>({
  feature: 'execution',
  table: 'exec_records',
  toRow: toExecutionRecordInsert,
  fromRow: (row) => toExecutionRecord(row as ExecutionRecordRow),
});

const LOCAL_STORAGE_KEY = 'calendar:exec-records-local:v1';
const GUEST_OWNER = 'guest';
const storageKeyFor = (owner: string) => `${LOCAL_STORAGE_KEY}:${owner}`;

// 로컬 데모에서도 골든아워(저녁 학습/아침 운동 완료율)와 현실 소요 시간(+30분) AI가 즉시 동작하도록 이력을 구성해요.
const DEMO_HISTORY_PROFILE: Record<
  string,
  { result: ExecutionRecord['result']; actualMinutes: number; memo?: string; daysAgo: number }
> = {
  'calendar-demo-2': { result: 'done', actualMinutes: 60, daysAgo: 1 },
  'calendar-demo-3': { result: 'not_done', actualMinutes: 0, memo: '급한 일', daysAgo: 0 },
  'calendar-demo-5': { result: 'partial', actualMinutes: 90, memo: '1시간 더 필요', daysAgo: 4 },
  'calendar-demo-6': { result: 'done', actualMinutes: 90, daysAgo: 3 },
  'calendar-demo-7': { result: 'not_done', actualMinutes: 0, memo: '회의가 길어짐', daysAgo: 2 },
  'calendar-demo-8': { result: 'done', actualMinutes: 90, daysAgo: 1 },
  'calendar-demo-9': { result: 'done', actualMinutes: 60, daysAgo: 0 },
  'calendar-demo-10': { result: 'done', actualMinutes: 85, daysAgo: 2 },
  'calendar-demo-11': { result: 'done', actualMinutes: 95, daysAgo: 3 },
  'calendar-demo-14': { result: 'done', actualMinutes: 60, daysAgo: 2 },
  'calendar-demo-15': { result: 'done', actualMinutes: 90, daysAgo: 1 },
  'calendar-demo-17': { result: 'done', actualMinutes: 90, daysAgo: 4 },
  'calendar-demo-18': { result: 'done', actualMinutes: 90, daysAgo: 5 },
  'calendar-demo-19': { result: 'done', actualMinutes: 80, daysAgo: 6 },
  'calendar-demo-21': { result: 'done', actualMinutes: 75, daysAgo: 5 },
  'calendar-demo-23': { result: 'done', actualMinutes: 55, daysAgo: 2 },
  'calendar-demo-27': { result: 'done', actualMinutes: 60, daysAgo: 3 },
  'calendar-demo-32': { result: 'done', actualMinutes: 110, daysAgo: 7 },
  'calendar-demo-33': { result: 'done', actualMinutes: 75, daysAgo: 4 },
  'calendar-demo-35': { result: 'done', actualMinutes: 95, daysAgo: 3 },
};

let recordsState: ExecutionRecord[] = [];
let loaded = false;
let loadedOwner: string | null = null;
let loadedInTestMode = false;
let loadRequestId = 0;
let loadPromise: Promise<ExecutionRecord[]> | undefined;
const storeListeners = new Set<() => void>();
const accountListeners = new Set<() => void>();

function notifyAll() {
  storeListeners.forEach((fn) => fn());
}

async function resolveOwner(): Promise<string> {
  try {
    return (await currentUserId()) ?? GUEST_OWNER;
  } catch {
    return GUEST_OWNER;
  }
}

async function persistLocalRecords(owner: string, list: readonly ExecutionRecord[]): Promise<void> {
  if (isDevDummyMode()) return;
  try {
    await AsyncStorage.setItem(storageKeyFor(owner), JSON.stringify(list));
  } catch {
    // 저장소 실패 시에도 현재 세션의 상태는 유지해요.
  }
}

function buildDemoSeedRecords(): ExecutionRecord[] {
  const now = Date.now();
  const { actualMinutes: _a, memo: _m, ...baseTemplate } = fixtures.executions[0];
  return Object.entries(DEMO_HISTORY_PROFILE).map(([cardId, profile]) => ({
    ...baseTemplate,
    id: `exec-${cardId}`,
    cardId,
    result: profile.result,
    ...(profile.actualMinutes > 0 ? { actualMinutes: profile.actualMinutes } : {}),
    ...(profile.memo ? { memo: profile.memo } : {}),
    recordedAt: new Date(now - profile.daysAgo * 86400000).toISOString(),
  }));
}

async function loadLocalRecords(owner: string): Promise<ExecutionRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKeyFor(owner));
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((r): r is ExecutionRecord =>
          Boolean(r && typeof r === 'object' && 'cardId' in r && 'result' in r),
        );
      }
    }
  } catch {
    // 손상된 캐시는 무시하고 빈 목록으로 시작해요.
  }
  return [];
}

function resetAndReloadRecords() {
  loaded = false;
  loadedOwner = null;
  loadPromise = undefined;
  void listExecutionRecords({ force: true }).finally(() => {
    accountListeners.forEach((fn) => fn());
  });
}

onAccountChange(resetAndReloadRecords);
onDevDummyModeChange(resetAndReloadRecords);

/** 로그인·로그아웃으로 계정이 바뀔 때 수행 확인 화면이 다시 불러올 수 있게 알려요. */
export function onExecutionAccountChange(listener: () => void): () => void {
  accountListeners.add(listener);
  return () => {
    accountListeners.delete(listener);
  };
}

/** 캘린더와 수행 확인이 공유하는 `exec_records` 목록을 불러와 동기화해요. */
export async function listExecutionRecords(options?: {
  force?: boolean;
}): Promise<ExecutionRecord[]> {
  const owner = await resolveOwner();
  const testMode = isDevDummyMode();
  if (!options?.force && loaded && loadedOwner === owner && loadedInTestMode === testMode) {
    return recordsState;
  }
  if (loadPromise && !options?.force) return loadPromise;

  const reqId = ++loadRequestId;
  const run = (async () => {
    let next: ExecutionRecord[];
    if (testMode) {
      next = await fromFixture(buildDemoSeedRecords());
    } else if (isExecutionRemote) {
      const rows = await recordTable.list();
      next = [...rows].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    } else {
      next = await loadLocalRecords(owner);
    }
    if (reqId !== loadRequestId) return recordsState;
    recordsState = next;
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = testMode;
    notifyAll();
    return next;
  })();
  loadPromise = run;
  try {
    return await run;
  } finally {
    if (loadPromise === run) loadPromise = undefined;
  }
}

/** 수행 확인 기록을 저장하고 캘린더/수행 확인 구독자 전체에 즉시 반영해요. */
export async function saveExecutionRecords(records: ExecutionRecord[]): Promise<void> {
  if (
    records.some((record) => !['done', 'partial', 'not_done', 'unknown'].includes(record.result))
  ) {
    throw new Error('수행 상태를 확인해 주세요.');
  }
  if (records.length === 0) return;

  const owner = await resolveOwner();
  const testMode = isDevDummyMode();

  if (testMode) {
    const previous = await listExecutionRecords();
    const byCard = new Map(previous.map((record) => [record.cardId, record]));
    const normalized = records.map((record) => ({
      ...record,
      id: byCard.get(record.cardId)?.id ?? record.id,
    }));
    const updatedIds = new Set(normalized.map((r) => r.cardId));
    recordsState = await fromFixture(
      [...previous.filter((old) => !updatedIds.has(old.cardId)), ...normalized].sort((a, b) =>
        b.recordedAt.localeCompare(a.recordedAt),
      ),
    );
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = true;
    notifyAll();
    return;
  }

  if (isExecutionRemote) {
    const existing = await recordTable.list();
    const byCard = new Map(existing.map((record) => [record.cardId, record]));
    const normalized = records.map((record) => ({
      ...record,
      id: byCard.get(record.cardId)?.id ?? record.id,
    }));
    await recordTable.put(normalized);
    const updatedIds = new Set(normalized.map((r) => r.cardId));
    recordsState = [
      ...recordsState.filter((old) => !updatedIds.has(old.cardId)),
      ...normalized,
    ].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = false;
    notifyAll();
    return;
  }

  const previous = await listExecutionRecords();
  const byCard = new Map(previous.map((record) => [record.cardId, record]));
  const normalized = records.map((record) => ({
    ...record,
    id: byCard.get(record.cardId)?.id ?? record.id,
  }));
  const updatedIds = new Set(normalized.map((record) => record.cardId));
  const merged = [...previous.filter((old) => !updatedIds.has(old.cardId)), ...normalized].sort(
    (a, b) => b.recordedAt.localeCompare(a.recordedAt),
  );
  recordsState = await fromFixture(merged);
  loaded = true;
  loadedOwner = owner;
  loadedInTestMode = false;
  await persistLocalRecords(owner, recordsState);
  notifyAll();
}

/** 선택 해제된 카드의 수행 기록을 로컬·원격 저장소에서 삭제하고 구독자 전체에 즉시 반영해요. */
export async function removeExecutionRecords(cardIds: readonly string[]): Promise<void> {
  const uniqueIds = [...new Set(cardIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;

  const owner = await resolveOwner();
  const testMode = isDevDummyMode();

  if (testMode) {
    const previous = await listExecutionRecords();
    recordsState = await fromFixture(removeExecutionRecordsByCardIds(previous, uniqueIds));
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = true;
    notifyAll();
    return;
  }

  if (isExecutionRemote) {
    const existing = await recordTable.list();
    const removeSet = new Set(uniqueIds);
    const idsToRemove = existing.filter((r) => removeSet.has(r.cardId)).map((r) => r.id);
    if (idsToRemove.length > 0) {
      await recordTable.remove(idsToRemove);
    }
    recordsState = removeExecutionRecordsByCardIds(recordsState, uniqueIds);
    loaded = true;
    loadedOwner = owner;
    loadedInTestMode = false;
    notifyAll();
    return;
  }

  const previous = await listExecutionRecords();
  recordsState = await fromFixture(removeExecutionRecordsByCardIds(previous, uniqueIds));
  loaded = true;
  loadedOwner = owner;
  loadedInTestMode = false;
  await persistLocalRecords(owner, recordsState);
  notifyAll();
}

/** 캘린더 목록의 원형 체크 토글을 `exec_records`와 양방향 동기화해요. */
export async function recordQuickTaskDone(cardId: string, done: boolean): Promise<void> {
  const existing = recordsState.find((r) => r.cardId === cardId);
  await saveExecutionRecords([
    {
      id: existing?.id ?? `exec-${cardId}`,
      cardId,
      result: done ? 'done' : 'not_done',
      ...(existing?.actualMinutes ? { actualMinutes: existing.actualMinutes } : {}),
      ...(existing?.memo ? { memo: existing.memo } : {}),
      recordedAt: new Date().toISOString(),
    },
  ]);
}

const subplanSyncQueues = new Map<string, Promise<void>>();

/** 세부 계획 체크 진행률에 맞춰 수행 기록(done / partial / 미확인)을 카드별 직렬 큐로 동기화해요. */
export function syncSubplanProgressToExecution(
  cardId: string,
  progress: { doneCount: number; totalCount: number },
): Promise<void> {
  const prev = subplanSyncQueues.get(cardId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      if (progress.totalCount <= 0) return;
      const existing = recordsState.find((r) => r.cardId === cardId);

      if (progress.doneCount === progress.totalCount) {
        await saveExecutionRecords([
          {
            id: existing?.id ?? `exec-${cardId}`,
            cardId,
            result: 'done',
            ...(existing?.actualMinutes ? { actualMinutes: existing.actualMinutes } : {}),
            ...(existing?.memo ? { memo: existing.memo } : {}),
            recordedAt: new Date().toISOString(),
          },
        ]);
        return;
      }

      if (progress.doneCount > 0) {
        await saveExecutionRecords([
          {
            id: existing?.id ?? `exec-${cardId}`,
            cardId,
            result: 'partial',
            ...(existing?.actualMinutes ? { actualMinutes: existing.actualMinutes } : {}),
            ...(existing?.memo ? { memo: existing.memo } : {}),
            recordedAt: new Date().toISOString(),
          },
        ]);
        return;
      }

      // 모든 단계가 해제되었고 별도 메모·실제 소요 시간이 없으면 미확인 상태로 되돌려요.
      if (existing && !existing.memo && !existing.actualMinutes) {
        await removeExecutionRecords([cardId]);
      }
    });
  subplanSyncQueues.set(cardId, next);
  return next;
}

function subscribeExecutionRecords(notify: () => void): () => void {
  storeListeners.add(notify);
  return () => {
    storeListeners.delete(notify);
  };
}

function getExecutionRecordsSnapshot(): readonly ExecutionRecord[] {
  return recordsState;
}

/** 캘린더와 시간 잡기 시트가 수행 기록 변화를 실시간 구독하도록 제공해요. */
export function useExecutionRecords(): readonly ExecutionRecord[] {
  const snapshot = useSyncExternalStore(
    subscribeExecutionRecords,
    getExecutionRecordsSnapshot,
    getExecutionRecordsSnapshot,
  );

  useEffect(() => {
    void listExecutionRecords();
  }, []);

  return snapshot;
}
