import type { TagCategory } from '@noteapp/shared';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { listTagCategories } from '@/lib/tag-categories';

import {
  blendTagAndContextVectors,
  buildUnigramIndex,
  createHybridTagSimilarity,
  lruMapGet,
  lruMapSet,
  MAX_EMBEDDING_CACHE_ENTRIES,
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
const cachedDocumentEmbeddings = new Map<string, LocalDocumentEmbedding>();

export type LocalDocumentEmbedding = {
  vec: Float32Array;
  tokenIds: number[];
};

function publish(next: Partial<LocalEmbeddingState>): void {
  storeState = { ...storeState, ...next };
  listeners.forEach((notify) => notify());
}

function clearVectorCache(): void {
  cachedVocab = null;
  cachedPureTagVectors.clear();
  cachedVectors.clear();
  cachedDocumentEmbeddings.clear();
}

function quickContentFingerprint(text: string): string {
  let h = 2166136261;
  const limit = Math.min(text.length, 2400);
  for (let i = 0; i < limit; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${text.length}:${h >>> 0}`;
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
    const hit = lruMapGet(cachedVectors, cacheKey);
    if (hit) {
      out.set(input.tag, hit);
      continue;
    }

    const pureTagVec = lruMapGet(cachedPureTagVectors, input.tag) ?? null;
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
      if (tagVec) lruMapSet(cachedPureTagVectors, item.tag, tagVec, MAX_EMBEDDING_CACHE_ENTRIES);
    }
    const ctxVec = item.contextTokenIds.length > 0 ? poolIds(item.contextTokenIds) : null;
    const vec = blendTagAndContextVectors(tagVec, ctxVec, 0.72);
    if (vec) {
      lruMapSet(cachedVectors, item.cacheKey, vec, MAX_EMBEDDING_CACHE_ENTRIES);
      out.set(item.tag, vec);
    }
  }

  return out;
}

/**
 * 긴 세션 문서(제목 2배 강조 + 정리된 본문)를 로컬 INT8 임베딩 모델로 벡터화해요.
 * - 저메모리 flat TypedArray Unigram 인덱스를 공유하고, 토큰 ID도 함께 반환해 추가 토크나이징 없이 재사용해요.
 * - Model2Vec 자체가 내장한 Zipf 토큰 스케일(`weights`)을 그대로 쓰며 ABTT Top-2는 적용하지 않아요.
 */
export async function embedDocumentsWithLocalModel(
  docs: readonly { id: string; title: string; body: string }[],
): Promise<Map<string, LocalDocumentEmbedding> | null> {
  if (docs.length === 0) return new Map();
  if (!(await isEmbeddingModelDownloaded())) return null;

  if (!cachedVocab) {
    const tokText = await readEmbeddingTokenizerText();
    if (!tokText) return null;
    cachedVocab = buildUnigramIndex(tokText);
  }

  const out = new Map<string, LocalDocumentEmbedding>();
  const pending: { id: string; cacheKey: string; tokenIds: number[] }[] = [];
  const neededIds = new Set<number>();

  for (const doc of docs) {
    const title = doc.title.trim();
    const body = doc.body.trim().slice(0, 1400);
    const combined = title ? `${title} ${title} ${body}`.trim() : body;
    const cacheKey = `${doc.id}::${quickContentFingerprint(combined)}`;
    const hit = lruMapGet(cachedDocumentEmbeddings, cacheKey);
    if (hit) {
      out.set(doc.id, hit);
      continue;
    }
    const tokenIds = combined ? tokenizeUnigram(combined, cachedVocab) : [];
    for (const tid of tokenIds) neededIds.add(tid);
    pending.push({ id: doc.id, cacheKey, tokenIds });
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

  for (const item of pending) {
    const rows: { scale: number; values: Int8Array }[] = [];
    for (const tid of item.tokenIds) {
      const row = rowMap.get(tid);
      if (row) rows.push(row);
    }
    if (rows.length === 0) continue;
    const vec = poolQuantizedRows(rows, dim);
    const entry: LocalDocumentEmbedding = { vec, tokenIds: item.tokenIds };
    lruMapSet(cachedDocumentEmbeddings, item.cacheKey, entry, MAX_EMBEDDING_CACHE_ENTRIES);
    out.set(item.id, entry);
  }

  return out;
}

/**
 * 로컬 임베딩 모델이 설치된 경우에만 세션 문서 벡터를 비동기 계산·캐싱하고,
 * 미설치 상태에서는 즉시 `null`을 반환해 Tier-0(0 MB BM25)으로 매끄럽게 폴백해요.
 */
export function useLocalDocumentEmbeddings(
  docs: readonly { id: string; title: string; body: string }[],
): {
  embeddings: Map<string, LocalDocumentEmbedding> | null;
  loading: boolean;
  downloaded: boolean;
} {
  const embeddingModel = useLocalEmbeddingModel();
  const [resolved, setResolved] = useState<{
    signature: string;
    embeddings: Map<string, LocalDocumentEmbedding> | null;
  }>({ signature: '', embeddings: null });

  const signature = useMemo(
    () =>
      docs
        .map((d) => `${d.id}:${quickContentFingerprint(`${d.title}\n${d.body.slice(0, 1400)}`)}`)
        .join('|'),
    [docs],
  );

  useEffect(() => {
    if (!embeddingModel.downloaded || docs.length === 0) {
      return;
    }
    let active = true;
    void embedDocumentsWithLocalModel(docs).then(
      (result) => {
        if (!active) return;
        setResolved({ signature, embeddings: result });
      },
      () => {
        if (!active) return;
        setResolved({ signature, embeddings: null });
      },
    );
    return () => {
      active = false;
    };
  }, [docs, embeddingModel.downloaded, signature]);

  const active = embeddingModel.downloaded && docs.length > 0;
  return {
    embeddings: active && resolved.signature === signature ? resolved.embeddings : null,
    loading: active && resolved.signature !== signature,
    downloaded: embeddingModel.downloaded,
  };
}

/**
 * 로컬 INT8 임베딩 모델(Adaptive ABTT Top-2 + 단조 지수 캘리브레이션), 사용자 태그 카테고리,
 * 유의어 사전, 2-hop 문맥을 결합해 캘린더·그래프·골든아워 화면에서 공용으로 쓸 수 있는 태그 유사도 함수를 제공해요.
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
  options?: { includeSimilarityFn?: boolean },
): {
  tagSimilarity: (tagA: string, tagB: string) => number;
  modelVectors: Map<string, Float32Array> | null;
  categories: TagCategory[];
  embeddingActive: boolean;
} {
  const embeddingModel = useLocalEmbeddingModel();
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

  const includeSimilarityFn = options?.includeSimilarityFn ?? true;

  const tagSimilarity = useMemo(
    () =>
      includeSimilarityFn
        ? createHybridTagSimilarity({
            vectors: activeVectors,
            categories,
            items,
          })
        : () => 0,
    [activeVectors, categories, includeSimilarityFn, items],
  );

  return {
    tagSimilarity,
    modelVectors: activeVectors,
    categories,
    embeddingActive: Boolean(activeVectors && activeVectors.size > 0),
  };
}

function subscribeEmbeddingModel(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

function getEmbeddingModelSnapshot(): LocalEmbeddingState {
  return storeState;
}

export function useLocalEmbeddingModel(): LocalEmbeddingState & {
  download: () => Promise<void>;
  stop: () => void;
  remove: () => Promise<void>;
  refresh: () => Promise<void>;
} {
  const snapshot = useSyncExternalStore(
    subscribeEmbeddingModel,
    getEmbeddingModelSnapshot,
    getEmbeddingModelSnapshot,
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
