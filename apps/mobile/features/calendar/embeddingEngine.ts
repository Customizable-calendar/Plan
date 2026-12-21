import type { TagCategory } from '@noteapp/shared';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { listTagCategories } from '@/lib/tag-categories';

import {
  blendTagAndContextVectors,
  buildUnigramIndex,
  calibrateEmbeddingCosine,
  centerAndNormalizeVectors,
  computeGuardedSynonymSimilarity,
  cosineSimilarity,
  createHybridTagSimilarity,
  poolQuantizedRows,
  tokenizeUnigram,
  type UnigramVocabIndex,
} from './embeddingMath';
import { EmbeddingStorageError } from './embeddingSpec';
import {
  deleteEmbeddingModel,
  downloadEmbeddingModel,
  getEmbeddingPartialRatio,
  isEmbeddingModelDownloaded,
  readEmbeddingRows,
  readEmbeddingTokenizerText,
} from './embeddingStorage';
import { useHdcTestConfig } from './hdcConfigStore';
import {
  createHdcTagSimilarity,
  type HdcAlgorithmMode,
  type HdcSimilarityTelemetry,
  isHdcFeatureActive,
  type OnlineHdcPrototypeModel,
} from './hdcEngine';

export type LocalEmbeddingState = {
  downloaded: boolean;
  progress?: number;
  partial: number | null;
  error: string | null;
};

let storeState: LocalEmbeddingState = {
  downloaded: false,
  progress: undefined,
  partial: null,
  error: null,
};

let initialized = false;
let activeAbort: AbortController | null = null;
const listeners = new Set<() => void>();

let cachedVocab: UnigramVocabIndex | null = null;
const cachedPureTagVectors = new Map<string, Float32Array>();
const cachedVectors = new Map<string, Float32Array>();

function publish(next: Partial<LocalEmbeddingState>): void {
  storeState = { ...storeState, ...next };
  listeners.forEach((notify) => notify());
}

function clearVectorCache(): void {
  cachedVocab = null;
  cachedPureTagVectors.clear();
  cachedVectors.clear();
}

export async function refreshEmbeddingModelState(): Promise<void> {
  initialized = true;
  try {
    const [downloaded, partial] = await Promise.all([
      isEmbeddingModelDownloaded(),
      getEmbeddingPartialRatio(),
    ]);
    publish({ downloaded, partial });
  } catch {
    publish({ downloaded: false, partial: null });
  }
}

export async function startEmbeddingModelDownload(): Promise<void> {
  if (activeAbort) return;
  const abort = new AbortController();
  activeAbort = abort;
  publish({ error: null, progress: 0 });
  try {
    await downloadEmbeddingModel((ratio) => {
      if (!abort.signal.aborted) {
        publish({ progress: ratio });
      }
    }, abort.signal);
    clearVectorCache();
  } catch (e) {
    if (!abort.signal.aborted) {
      publish({
        error: e instanceof EmbeddingStorageError ? e.message : String(e),
      });
    }
  } finally {
    if (activeAbort === abort) {
      activeAbort = null;
    }
    publish({ progress: undefined });
    await refreshEmbeddingModelState();
  }
}

export function stopEmbeddingModelDownload(): void {
  activeAbort?.abort();
}

export async function removeEmbeddingModel(): Promise<void> {
  activeAbort?.abort();
  await deleteEmbeddingModel();
  clearVectorCache();
  publish({ downloaded: false, progress: undefined, partial: null, error: null });
}

/**
 * 기기에 내려받은 MIT 다국어 정적 임베딩 모델로 각 태그(+일정 제목 문맥) 벡터를 계산해요.
 * 모델이 없으면 `null`을 반환해 내장 유의어/문맥 유사도로 자연스럽게 동작해요.
 */
export async function embedTagsWithLocalModel(
  inputs: readonly { tag: string; contextText: string }[],
): Promise<Map<string, Float32Array> | null> {
  if (!(await isEmbeddingModelDownloaded())) return null;

  if (!cachedVocab) {
    const tokText = await readEmbeddingTokenizerText();
    if (!tokText) return null;
    cachedVocab = buildUnigramIndex(tokText);
  }

  const out = new Map<string, Float32Array>();
  const pending: {
    tag: string;
    cacheKey: string;
    tagTokenIds: number[];
    contextTokenIds: number[];
    pureTagVec: Float32Array | null;
  }[] = [];
  const neededIds = new Set<number>();

  for (const input of inputs) {
    const trimmedCtx = input.contextText.trim().slice(0, 120);
    const cacheKey = `${input.tag}::${trimmedCtx}`;
    const hit = cachedVectors.get(cacheKey);
    if (hit) {
      out.set(input.tag, hit);
      continue;
    }

    const pureTagVec = cachedPureTagVectors.get(input.tag) ?? null;
    let tagTokenIds: number[] = [];
    if (!pureTagVec) {
      const baseWord = input.tag.replace(/^#+/, '').replace(/_/g, ' ');
      tagTokenIds = tokenizeUnigram(baseWord, cachedVocab);
      for (const id of tagTokenIds) neededIds.add(id);
    }

    const contextTokenIds = trimmedCtx ? tokenizeUnigram(trimmedCtx, cachedVocab) : [];
    for (const id of contextTokenIds) neededIds.add(id);

    pending.push({ tag: input.tag, cacheKey, tagTokenIds, contextTokenIds, pureTagVec });
  }

  if (pending.length === 0) return out;

  const rowMap =
    neededIds.size > 0
      ? await readEmbeddingRows([...neededIds])
      : new Map<number, { scale: number; values: Int8Array }>();
  if (!rowMap) return null;

  let dim = 256;
  for (const row of rowMap.values()) {
    dim = row.values.length;
    break;
  }
  if (neededIds.size === 0) {
    for (const item of pending) {
      if (item.pureTagVec) {
        dim = item.pureTagVec.length;
        break;
      }
    }
  }

  const poolIds = (ids: readonly number[]): Float32Array | null => {
    const rows: { scale: number; values: Int8Array }[] = [];
    for (const id of ids) {
      const row = rowMap.get(id);
      if (row) rows.push(row);
    }
    return rows.length > 0 ? poolQuantizedRows(rows, dim) : null;
  };

  for (const item of pending) {
    let tagVec = item.pureTagVec;
    if (!tagVec && item.tagTokenIds.length > 0) {
      tagVec = poolIds(item.tagTokenIds);
      if (tagVec) cachedPureTagVectors.set(item.tag, tagVec);
    }
    const ctxVec = item.contextTokenIds.length > 0 ? poolIds(item.contextTokenIds) : null;
    const vec = blendTagAndContextVectors(tagVec, ctxVec, 0.72);
    if (vec) {
      cachedVectors.set(item.cacheKey, vec);
      out.set(item.tag, vec);
    }
  }

  return out;
}

/**
 * 로컬 INT8 임베딩 모델, 사용자 태그 카테고리, 유의어 사전, 2-hop 문맥, 그리고
 * HDC 테스트 모드 활성화 시 BSC 하이퍼벡터(RRI 4096-bit + 자모 8192-bit + OnlineHD)를 결합해
 * 캘린더·그래프·골든아워 화면에서 공용으로 쓸 수 있는 태그 유사도 함수를 제공해요.
 */
export function useCalendarTagSimilarity(
  items: readonly {
    id: string;
    title: string;
    contextText?: string;
    tags?: readonly string[];
    startAt?: string;
    updatedAt?: string;
    timestamp?: string;
  }[],
  categoryVersion = 0,
  options?: { scope?: 'graph' | 'goldenHour' },
): {
  tagSimilarity: (tagA: string, tagB: string) => number;
  modelVectors: Map<string, Float32Array> | null;
  categories: TagCategory[];
  embeddingActive: boolean;
  hdcActive: boolean;
  hdcMode: HdcAlgorithmMode;
  hdcTelemetry: HdcSimilarityTelemetry | null;
  hdcPrototypeModel: OnlineHdcPrototypeModel | null;
} {
  const embeddingModel = useLocalEmbeddingModel();
  const hdcConfig = useHdcTestConfig();
  const scope = options?.scope ?? 'goldenHour';
  const hdcActive = isHdcFeatureActive(
    hdcConfig,
    scope === 'graph' ? 'similarityGraph' : 'goldenHour',
  );
  const [categories, setCategories] = useState<TagCategory[]>([]);
  const [modelVectors, setModelVectors] = useState<Map<string, Float32Array> | null>(null);

  useEffect(() => {
    let active = true;
    void listTagCategories().then(
      (list) => {
        if (active) setCategories(list);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [categoryVersion]);

  const { tagContextInputs, contextSignature } = useMemo(() => {
    const contextsByTag = new Map<string, string[]>();
    for (const item of items) {
      const ctx = (item.contextText ?? item.title).trim();
      for (const tag of item.tags ?? []) {
        const list = contextsByTag.get(tag) ?? [];
        if (list.length < 3 && ctx) {
          list.push(ctx);
          contextsByTag.set(tag, list);
        }
      }
    }
    const entries = [...contextsByTag.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'ko'))
      .map(([tag, texts]) => ({
        tag,
        contextText: texts.join(' '),
      }));
    const sig = entries.map((e) => `${e.tag}:${e.contextText}`).join('|');
    return { tagContextInputs: entries, contextSignature: sig };
  }, [items]);

  useEffect(() => {
    if (!embeddingModel.downloaded || tagContextInputs.length === 0) {
      return;
    }
    let active = true;
    void embedTagsWithLocalModel(tagContextInputs).then(
      (vecs) => {
        if (active) setModelVectors(vecs);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [contextSignature, embeddingModel.downloaded, tagContextInputs]);

  const activeVectors =
    embeddingModel.downloaded && tagContextInputs.length > 0 ? modelVectors : null;

  const hdcBundle = useMemo(() => {
    if (!hdcActive) return null;
    const calibrated = activeVectors ? centerAndNormalizeVectors(activeVectors) : null;
    const modelVectorSimilarity =
      calibrated && hdcConfig.mode === 'hybrid'
        ? (a: string, b: string) => {
            const vecA = calibrated.get(a);
            const vecB = calibrated.get(b);
            if (!vecA || !vecB) return 0;
            return calibrateEmbeddingCosine(cosineSimilarity(vecA, vecB));
          }
        : undefined;
    const hdcItems = items.map((item) => ({
      id: item.id,
      title: item.title,
      contextText: item.contextText,
      tags: item.tags,
      timestamp: item.timestamp ?? item.startAt ?? item.updatedAt,
    }));
    return createHdcTagSimilarity({
      items: hdcItems,
      categories,
      mode: hdcConfig.mode,
      guardedSynonymSimilarity:
        hdcConfig.mode === 'hybrid' ? computeGuardedSynonymSimilarity : undefined,
      modelVectorSimilarity,
      modelVectors: calibrated,
    });
  }, [activeVectors, categories, hdcActive, hdcConfig.mode, items]);

  const fallbackSimilarity = useMemo(
    () =>
      hdcBundle
        ? hdcBundle.tagSimilarity
        : createHybridTagSimilarity({
            vectors: activeVectors,
            categories,
            items,
          }),
    [activeVectors, categories, hdcBundle, items],
  );

  return {
    tagSimilarity: fallbackSimilarity,
    modelVectors: activeVectors,
    categories,
    embeddingActive: Boolean(activeVectors && activeVectors.size > 0),
    hdcActive,
    hdcMode: hdcConfig.mode,
    hdcTelemetry: hdcBundle?.telemetry ?? null,
    hdcPrototypeModel: hdcBundle?.prototypeModel ?? null,
  };
}

export function useLocalEmbeddingModel(): LocalEmbeddingState & {
  download: () => Promise<void>;
  stop: () => void;
  remove: () => Promise<void>;
  refresh: () => Promise<void>;
} {
  const snapshot = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => storeState,
  );

  useEffect(() => {
    if (!initialized) {
      void refreshEmbeddingModelState();
    }
  }, []);

  return {
    ...snapshot,
    download: startEmbeddingModelDownload,
    stop: stopEmbeddingModelDownload,
    remove: removeEmbeddingModel,
    refresh: refreshEmbeddingModelState,
  };
}
