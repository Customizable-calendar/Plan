import type { ExecutionResult } from '@noteapp/shared';
import { useEffect, useSyncExternalStore } from 'react';

import { isDevDummyMode, onDevDummyModeChange } from '@/lib/dev-mode';
import { currentUserId, onAccountChange } from '@/lib/local-first';

import { embedDocumentsWithLocalModel } from './embeddingEngine';
import { isEmbeddingModelDownloaded } from './embeddingStorage';
import { detectActivityArchetype } from './model';
import {
  canonicalizeStepTitle,
  classifyActionIntent,
  diffSubplanFeedback,
  extractTargetEntity,
  hashSubplanText,
  materializeFixtureActiveSubplans,
  materializeFixtureEpisodes,
  MAX_SUBPLAN_EPISODES,
  type PackedVectorEntry,
  pruneSubplanEpisodes,
  recommendSubplan,
  type RecommendSubplanOptions,
  type SubplanEpisode,
  type SubplanFeedbackEvent,
  type SubplanFixtureBundle,
  type SubplanQueryInput,
  type SubplanRecommendation,
  type SubplanStep,
  type TaskSubplan,
} from './subplanEngine';
import subplanFixturesRaw from './subplans.fixture.json';
import {
  readSubplanSnapshot,
  readSubplanVectors,
  writeSubplanSnapshot,
  writeSubplanVectors,
} from './subplanStorage';

/**
 * 캘린더 할 일 세부 계획 및 온디바이스 학습 에피소드 스토어.
 *
 * - Android AsyncStorage(6MB 한도)를 쓰지 않고 `subplanStorage`(FileSystem / IndexedDB)에 저장해요.
 * - 개발자 더미 모드에서는 `subplans.fixture.json`의 풍부한 예시 이력을 메모리에서만 굴려요.
 * - 로컬 Model2Vec 모델이 설치된 기기에서는 백그라운드로 에피소드 벡터 캐시(`vectors.i8.bin`)를 유지해요.
 */

export interface SubplanProgress {
  doneCount: number;
  totalCount: number;
}

export interface SubplanStoreSnapshot {
  loaded: boolean;
  episodes: SubplanEpisode[];
  activeSubplans: Record<string, TaskSubplan>;
  vectorsVersion: number;
}

const subplanFixtures = subplanFixturesRaw as SubplanFixtureBundle;
const GUEST_OWNER = 'guest';

let state: SubplanStoreSnapshot = {
  loaded: false,
  episodes: [],
  activeSubplans: {},
  vectorsVersion: 0,
};
let loadedOwner: string | null = null;
let loadedInDummyMode = false;
let loadPromise: Promise<void> | undefined;
let loadRequestId = 0;

let vectorMap = new Map<string, Float32Array>();
let vectorHashById = new Map<string, number>();
let vectorSyncInFlight = false;

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

function setState(next: SubplanStoreSnapshot) {
  state = next;
  notify();
}

async function resolveOwner(): Promise<string> {
  try {
    return (await currentUserId()) ?? GUEST_OWNER;
  } catch {
    return GUEST_OWNER;
  }
}

function episodeEmbedText(ep: Pick<SubplanEpisode, 'taskTitle' | 'tags'>): string {
  return `${ep.taskTitle} ${ep.tags.join(' ')}`.trim();
}

function buildDemoState(): SubplanStoreSnapshot {
  const nowMs = Date.now();
  return {
    loaded: true,
    episodes: materializeFixtureEpisodes(subplanFixtures.episodes, nowMs),
    activeSubplans: materializeFixtureActiveSubplans(subplanFixtures.activeSubplans, nowMs),
    vectorsVersion: 0,
  };
}

async function syncEpisodeVectorsInBackground(
  owner: string,
  dummyMode: boolean,
  reqId: number,
): Promise<void> {
  if (vectorSyncInFlight) return;
  vectorSyncInFlight = true;
  try {
    const downloaded = await isEmbeddingModelDownloaded().catch(() => false);
    if (!downloaded) return;
    if (reqId !== loadRequestId || loadedOwner !== owner || loadedInDummyMode !== dummyMode) {
      return;
    }

    const currentEpisodes = state.episodes;
    if (currentEpisodes.length === 0) return;

    const missing = currentEpisodes.filter((ep) => {
      const h = hashSubplanText(episodeEmbedText(ep));
      return !vectorMap.has(ep.id) || vectorHashById.get(ep.id) !== h;
    });
    if (missing.length === 0) return;

    const batch = missing.slice(0, 64);
    const embedded = await embedDocumentsWithLocalModel(
      batch.map((ep) => ({
        id: ep.id,
        title: ep.taskTitle,
        body: ep.tags.join(' '),
      })),
    );
    if (!embedded || embedded.size === 0) return;
    if (reqId !== loadRequestId || loadedOwner !== owner || loadedInDummyMode !== dummyMode) {
      return;
    }

    const nextMap = new Map(vectorMap);
    const nextHashes = new Map(vectorHashById);
    for (const ep of batch) {
      const item = embedded.get(ep.id);
      if (item?.vec) {
        nextMap.set(ep.id, item.vec);
        nextHashes.set(ep.id, hashSubplanText(episodeEmbedText(ep)));
      }
    }

    // 삭제/정리된 에피소드의 고아 벡터 제거
    const validIds = new Set(currentEpisodes.map((ep) => ep.id));
    for (const id of nextMap.keys()) {
      if (!validIds.has(id)) {
        nextMap.delete(id);
        nextHashes.delete(id);
      }
    }

    vectorMap = nextMap;
    vectorHashById = nextHashes;
    setState({ ...state, vectorsVersion: state.vectorsVersion + 1 });

    if (!dummyMode && !isDevDummyMode()) {
      const packedEntries: PackedVectorEntry[] = [];
      for (const [id, vector] of nextMap) {
        packedEntries.push({ id, contentHash: nextHashes.get(id) ?? 0, vector });
      }
      await writeSubplanVectors(owner, packedEntries);
    }
  } catch {
    // 모델 미준비·일시 오류 시 Tier-0 BM25/태그 검색으로 매끄럽게 유지해요.
  } finally {
    vectorSyncInFlight = false;
  }
}

export async function loadSubplanStore(options?: { force?: boolean }): Promise<void> {
  const owner = await resolveOwner();
  const dummyMode = isDevDummyMode();
  if (!options?.force && state.loaded && loadedOwner === owner && loadedInDummyMode === dummyMode) {
    return;
  }
  if (loadPromise && !options?.force) return loadPromise;

  const reqId = ++loadRequestId;
  const run = (async () => {
    if (dummyMode) {
      vectorMap = new Map();
      vectorHashById = new Map();
      if (reqId !== loadRequestId) return;
      loadedOwner = owner;
      loadedInDummyMode = true;
      setState(buildDemoState());
      void syncEpisodeVectorsInBackground(owner, true, reqId);
      return;
    }

    const [snapshot, vectors] = await Promise.all([
      readSubplanSnapshot(owner),
      readSubplanVectors(owner),
    ]);
    if (reqId !== loadRequestId) return;

    const prunedEpisodes = pruneSubplanEpisodes(snapshot.episodes, MAX_SUBPLAN_EPISODES);
    const validIds = new Set(prunedEpisodes.map((e) => e.id));
    const nextVecMap = new Map<string, Float32Array>();
    const nextHashMap = new Map<string, number>();
    for (const entry of vectors) {
      if (validIds.has(entry.id)) {
        nextVecMap.set(entry.id, entry.vector);
        nextHashMap.set(entry.id, entry.contentHash);
      }
    }

    vectorMap = nextVecMap;
    vectorHashById = nextHashMap;
    loadedOwner = owner;
    loadedInDummyMode = false;
    setState({
      loaded: true,
      episodes: prunedEpisodes,
      activeSubplans: snapshot.activeSubplans ?? {},
      vectorsVersion: state.vectorsVersion + 1,
    });
    void syncEpisodeVectorsInBackground(owner, false, reqId);
  })();

  loadPromise = run;
  try {
    await run;
  } finally {
    if (loadPromise === run) loadPromise = undefined;
  }
}

function resetAndReload() {
  loadRequestId += 1;
  loadedOwner = null;
  loadPromise = undefined;
  void loadSubplanStore({ force: true });
}

onAccountChange(resetAndReload);
onDevDummyModeChange(resetAndReload);

async function persistCurrentState(): Promise<void> {
  if (isDevDummyMode() || loadedInDummyMode) return;
  const reqId = loadRequestId;
  const snapshotToSave = {
    version: 1 as const,
    episodes: state.episodes,
    activeSubplans: state.activeSubplans,
  };
  const owner = await resolveOwner();
  if (isDevDummyMode() || loadedInDummyMode || reqId !== loadRequestId || loadedOwner !== owner) {
    return;
  }
  await writeSubplanSnapshot(owner, snapshotToSave);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSubplanState(): SubplanStoreSnapshot {
  const snap = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  useEffect(() => {
    if (!state.loaded) void loadSubplanStore();
  }, []);
  return snap;
}

export function useSubplanEpisodes(): SubplanEpisode[] {
  return useSubplanState().episodes;
}

export function useAllTaskSubplans(): Record<string, TaskSubplan> {
  return useSubplanState().activeSubplans;
}

export function useTaskSubplan(taskId: string | undefined): TaskSubplan | undefined {
  const snap = useSubplanState();
  return taskId ? snap.activeSubplans[taskId] : undefined;
}

/**
 * 현재 로드된 학습 에피소드(+ 로컬 임베딩 벡터 캐시)를 바탕으로 세부 계획을 즉시 추천해요.
 */
export function recommendSubplanForTask(
  query: SubplanQueryInput,
  options?: Omit<RecommendSubplanOptions, 'episodes' | 'episodeVectors'>,
): SubplanRecommendation {
  const archetype = query.archetype ?? detectActivityArchetype(query.tags ?? [], query.taskTitle);
  return recommendSubplan(
    { ...query, archetype },
    {
      ...options,
      episodes: state.episodes,
      episodeVectors: vectorMap.size > 0 ? vectorMap : null,
    },
  );
}

export interface SaveTaskSubplanParams {
  taskId: string;
  taskTitle: string;
  tags: readonly string[];
  plannedMinutes: number;
  timeBucket?: SubplanQueryInput['timeBucket'];
  dayType?: SubplanQueryInput['dayType'];
  suggestedSteps: readonly SubplanStep[];
  finalSteps: readonly SubplanStep[];
  recommendation?: SubplanRecommendation | null;
}

/**
 * 할 일 저장 시 세부 계획을 저장하고, 사용자 수정·삭제·추가·순서변경 차분을
 * 온디바이스 학습 에피소드로 즉시 기록해요.
 */
export async function saveTaskSubplanWithLearning(
  params: SaveTaskSubplanParams,
): Promise<TaskSubplan | undefined> {
  await loadSubplanStore();
  const nowIso = new Date().toISOString();
  const target = extractTargetEntity(params.taskTitle);
  const cleanSteps: SubplanStep[] = params.finalSteps
    .map((step, idx) => {
      const title = step.title.trim();
      if (!title) return null;
      const unedited =
        Boolean(step.canonicalTemplate) &&
        Boolean(step.suggestedOriginalTitle) &&
        step.suggestedOriginalTitle!.trim() === title;
      return {
        ...step,
        id: step.id || `${params.taskId}-step-${idx + 1}`,
        title,
        canonicalTemplate: unedited
          ? step.canonicalTemplate
          : canonicalizeStepTitle(title, target) || step.canonicalTemplate,
        estimatedMinutes: Math.max(5, Math.round(step.estimatedMinutes / 5) * 5),
      };
    })
    .filter((s): s is SubplanStep => s !== null);

  const feedbackEvents: SubplanFeedbackEvent[] = diffSubplanFeedback(
    params.taskTitle,
    params.suggestedSteps,
    cleanSteps,
    nowIso,
  );

  if (cleanSteps.length === 0 && feedbackEvents.length === 0) {
    return undefined;
  }

  const archetype = detectActivityArchetype(params.tags, params.taskTitle);
  const intentInfo = classifyActionIntent(params.taskTitle, archetype);
  const totalEstimatedMinutes =
    cleanSteps.reduce((acc, s) => acc + s.estimatedMinutes, 0) ||
    Math.max(15, params.plannedMinutes);

  const episodeId = `ep-task-${params.taskId}`;
  const doneCount = cleanSteps.filter((s) => s.done).length;
  const initialOutcome: ExecutionResult =
    cleanSteps.length > 0 && doneCount === cleanSteps.length
      ? 'done'
      : doneCount > 0
        ? 'partial'
        : 'unknown';

  const newEpisode: SubplanEpisode = {
    id: episodeId,
    taskId: params.taskId,
    taskTitle: params.taskTitle,
    targetEntity: target.fullTarget,
    tags: [...params.tags],
    intent: intentInfo.primary,
    secondaryIntent: intentInfo.secondary,
    archetype,
    plannedMinutes: totalEstimatedMinutes,
    outcome: initialOutcome,
    timeBucket: params.timeBucket,
    dayType: params.dayType,
    steps: cleanSteps.map((s) => ({
      id: s.id,
      title: s.title,
      canonicalTemplate: s.canonicalTemplate,
      estimatedMinutes: s.estimatedMinutes,
      done: s.done,
      source: s.source,
    })),
    feedbackEvents,
    createdAt: nowIso,
    completedAt: nowIso,
  };

  const nextEpisodes = pruneSubplanEpisodes(
    [newEpisode, ...state.episodes.filter((ep) => ep.id !== episodeId)],
    MAX_SUBPLAN_EPISODES,
  );

  const nextActive = { ...state.activeSubplans };
  let savedSubplan: TaskSubplan | undefined;

  if (cleanSteps.length > 0) {
    savedSubplan = {
      taskId: params.taskId,
      taskTitle: params.taskTitle,
      targetEntity: target.fullTarget,
      steps: cleanSteps,
      totalEstimatedMinutes,
      provenanceLabel: params.recommendation?.provenanceLabel ?? '직접 작성',
      sourceKind: params.recommendation?.sourceKind ?? 'template',
      matchedEpisodeIds: params.recommendation?.matchedEpisodes.map((m) => m.episodeId) ?? [],
      templateId: params.recommendation?.templateId,
      initialSuggestedOrder: params.suggestedSteps.map((s) => s.canonicalTemplate),
      feedbackEvents,
      committedEpisodeId: episodeId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    nextActive[params.taskId] = savedSubplan;
  }

  setState({
    ...state,
    episodes: nextEpisodes,
    activeSubplans: nextActive,
  });
  await persistCurrentState();
  const owner = await resolveOwner();
  void syncEpisodeVectorsInBackground(owner, isDevDummyMode(), loadRequestId);
  return savedSubplan;
}

function upsertEpisodeForTask(
  taskId: string,
  updater: (ep: SubplanEpisode) => SubplanEpisode,
  fallbackPlan?: TaskSubplan,
): SubplanEpisode[] {
  const episodeId = `ep-task-${taskId}`;
  const found = state.episodes.some((ep) => ep.id === episodeId || ep.taskId === taskId);
  if (found) {
    return state.episodes.map((ep) =>
      ep.id === episodeId || ep.taskId === taskId ? updater(ep) : ep,
    );
  }
  const sourcePlan = fallbackPlan ?? state.activeSubplans[taskId];
  if (!sourcePlan) return state.episodes;

  const nowIso = new Date().toISOString();
  const target = extractTargetEntity(sourcePlan.taskTitle);
  const archetype = detectActivityArchetype([], sourcePlan.taskTitle);
  const intentInfo = classifyActionIntent(sourcePlan.taskTitle, archetype);
  const created: SubplanEpisode = {
    id: episodeId,
    taskId,
    taskTitle: sourcePlan.taskTitle,
    targetEntity: target.fullTarget,
    tags: [],
    intent: intentInfo.primary,
    secondaryIntent: intentInfo.secondary,
    archetype,
    plannedMinutes: Math.max(15, sourcePlan.totalEstimatedMinutes),
    outcome: 'unknown',
    steps: sourcePlan.steps.map((s) => ({
      id: s.id,
      title: s.title,
      canonicalTemplate: s.canonicalTemplate || canonicalizeStepTitle(s.title, target),
      estimatedMinutes: s.estimatedMinutes,
      done: s.done,
      source: s.source,
    })),
    feedbackEvents: [],
    createdAt: sourcePlan.createdAt || nowIso,
    completedAt: nowIso,
  };
  return pruneSubplanEpisodes([updater(created), ...state.episodes], MAX_SUBPLAN_EPISODES);
}

/** 세부 계획 단계 1개의 완료 체크를 토글하고 학습 에피소드에도 즉시 반영해요. */
export async function toggleSubplanStepDone(
  taskId: string,
  stepId: string,
): Promise<SubplanProgress> {
  await loadSubplanStore();
  const current = state.activeSubplans[taskId];
  if (!current) return { doneCount: 0, totalCount: 0 };

  const nowIso = new Date().toISOString();
  const nextSteps = current.steps.map((step) =>
    step.id === stepId
      ? { ...step, done: !step.done, completedAt: !step.done ? nowIso : undefined }
      : step,
  );
  const doneCount = nextSteps.filter((s) => s.done).length;
  const totalCount = nextSteps.length;

  const toggledStep = nextSteps.find((s) => s.id === stepId);
  const nextPlan: TaskSubplan = {
    ...current,
    steps: nextSteps,
    updatedAt: nowIso,
  };

  const nextOutcome: ExecutionResult =
    totalCount > 0 && doneCount === totalCount ? 'done' : doneCount > 0 ? 'partial' : 'unknown';

  const nextEpisodes = upsertEpisodeForTask(
    taskId,
    (ep) => {
      const updatedSteps = ep.steps.map((s) =>
        s.id === stepId || (toggledStep && s.canonicalTemplate === toggledStep.canonicalTemplate)
          ? { ...s, done: toggledStep?.done ?? s.done }
          : s,
      );
      const extraFeedback: SubplanFeedbackEvent[] =
        toggledStep && toggledStep.done
          ? [
              ...ep.feedbackEvents.filter(
                (fb) =>
                  !(
                    fb.kind === 'accepted_completed' &&
                    fb.stepCanonical === toggledStep.canonicalTemplate
                  ),
              ),
              {
                kind: 'accepted_completed',
                stepCanonical: toggledStep.canonicalTemplate,
                stepSurface: toggledStep.title,
                recordedAt: nowIso,
              },
            ]
          : ep.feedbackEvents;
      return {
        ...ep,
        outcome: nextOutcome,
        steps: updatedSteps,
        feedbackEvents: extraFeedback,
        completedAt: nowIso,
      };
    },
    nextPlan,
  );

  setState({
    ...state,
    episodes: nextEpisodes,
    activeSubplans: { ...state.activeSubplans, [taskId]: nextPlan },
  });
  await persistCurrentState();
  return { doneCount, totalCount };
}

/** 부모 할 일을 완료 처리할 때 세부 계획 단계도 함께 완료 상태로 맞춰요. */
export async function markAllSubplanStepsDone(taskId: string, done: boolean): Promise<void> {
  await loadSubplanStore();
  const current = state.activeSubplans[taskId];
  if (!current || current.steps.length === 0) return;
  if (current.steps.every((s) => s.done === done)) return;

  const nowIso = new Date().toISOString();
  const nextSteps = current.steps.map((s) => ({
    ...s,
    done,
    completedAt: done ? (s.completedAt ?? nowIso) : undefined,
  }));
  const nextPlan: TaskSubplan = {
    ...current,
    steps: nextSteps,
    updatedAt: nowIso,
  };
  const nextEpisodes = upsertEpisodeForTask(
    taskId,
    (ep) => ({
      ...ep,
      outcome: done ? 'done' : 'unknown',
      steps: ep.steps.map((s) => ({ ...s, done })),
      completedAt: nowIso,
    }),
    nextPlan,
  );

  setState({
    ...state,
    episodes: nextEpisodes,
    activeSubplans: { ...state.activeSubplans, [taskId]: nextPlan },
  });
  await persistCurrentState();
}

/** 저녁 수행 확인(`ExecutionScreen`)의 결과와 실제 소요 시간을 학습 에피소드에 역전파해요. */
export async function recordSubplanExecutionFeedback(
  taskId: string,
  feedback: { result: ExecutionResult; actualMinutes?: number },
): Promise<void> {
  await loadSubplanStore();
  const plan = state.activeSubplans[taskId];
  const hasEpisode = state.episodes.some(
    (ep) => ep.id === `ep-task-${taskId}` || ep.taskId === taskId,
  );
  if (!plan && !hasEpisode) return;

  const nowIso = new Date().toISOString();
  const nextEpisodes = upsertEpisodeForTask(
    taskId,
    (ep) => {
      const totalEst = ep.steps.reduce((acc, s) => acc + Math.max(5, s.estimatedMinutes), 0) || 1;
      const imputedSteps =
        feedback.actualMinutes && feedback.actualMinutes > 0
          ? ep.steps.map((s) => ({
              ...s,
              actualMinutes: Math.max(
                5,
                Math.round(((s.estimatedMinutes / totalEst) * feedback.actualMinutes!) / 5) * 5,
              ),
            }))
          : ep.steps;

      return {
        ...ep,
        outcome: feedback.result,
        actualMinutes: feedback.actualMinutes ?? ep.actualMinutes,
        steps: imputedSteps,
        completedAt: nowIso,
      };
    },
    plan,
  );

  setState({ ...state, episodes: nextEpisodes });
  await persistCurrentState();
}

export async function clearTaskSubplan(taskId: string): Promise<void> {
  await loadSubplanStore();
  if (!state.activeSubplans[taskId]) return;
  const nextActive = { ...state.activeSubplans };
  delete nextActive[taskId];
  setState({ ...state, activeSubplans: nextActive });
  await persistCurrentState();
}
