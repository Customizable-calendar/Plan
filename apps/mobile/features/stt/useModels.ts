import { useCallback, useEffect, useRef, useState } from 'react';

import { desktopSttBridge, isDesktopSttAvailable, syncDesktopModelCache } from './desktop';
import { isSttAvailable, releaseStt } from './engine';
import { SttError } from './errors';
import {
  deleteModel,
  downloadModel,
  isDownloaded,
  MODELS,
  partialRatio,
  removeRetiredModels,
  type SttModel,
  type SttModelId,
} from './models';
import { hasSherpa } from './sherpa';

export interface ModelRow {
  model: SttModel;
  downloaded: boolean;
  /** 받는 중이면 0~1 */
  progress?: number;
  /** 받다 멈춘 비율 0~1. 다시 받으면 여기서부터 이어 받아요. */
  partial: number | null;
}

const DESKTOP_MODEL_ORDER: readonly SttModelId[] = [
  'large-v3-turbo',
  'large-v3',
  'turbo-ko',
  'sensevoice',
];

// Expo Go에서도 파일은 볼 수 있지만, 받아도 못 쓰니 목록만 보여 줘요.
// 데스크탑은 GPU 가속 고성능 Whisper(Large v3 Turbo Q8, Large v3, Turbo 한국어)와 SenseVoice를 모두 지원해요.
const usable = () => {
  if (isDesktopSttAvailable()) {
    return DESKTOP_MODEL_ORDER.map((id) => MODELS.find((m) => m.id === id)).filter(
      (m): m is SttModel => Boolean(m),
    );
  }
  return MODELS.filter((m) => !m.desktopOnly && (m.engine === 'whisper' || hasSherpa()));
};

const scan = (): ModelRow[] =>
  usable().map((model) => ({
    model,
    downloaded: isDownloaded(model),
    partial: isDesktopSttAvailable() ? null : partialRatio(model),
  }));

/** 모델 목록과 받기·지우기. 받는 중에 화면을 나가면 받기를 멈춰요. */
export function useModels() {
  // 예전 모델(whisper small, Qwen3-ASR, BuzzASR) 파일이 남아 있으면 처음 목록을 만들 때 지워서 공간을 돌려줘요.
  const [rows, setRows] = useState<ModelRow[]>(() => {
    removeRetiredModels();
    return scan();
  });
  const [error, setError] = useState<string | null>(null);
  const aborts = useRef(new Map<SttModelId, AbortController>());

  const refresh = useCallback(() => {
    const bridge = desktopSttBridge();
    if (!bridge) {
      setRows(scan());
      return;
    }
    void bridge
      .listModels()
      .then((list) => {
        syncDesktopModelCache(list);
        const byId = new Map(list.map((item) => [item.id, item]));
        setRows(
          usable().map((model) => {
            const st = byId.get(model.id);
            return {
              model,
              downloaded: st?.downloaded ?? false,
              partial: st?.partial ?? null,
            };
          }),
        );
      })
      .catch(() => {});
  }, []);

  // 데스크탑은 첫 마운트 때 메인 프로세스에서 모델 상태를 비동기로 불러오고 진행률을 구독해요.
  useEffect(() => {
    const bridge = desktopSttBridge();
    if (!bridge) return;
    let alive = true;
    void bridge
      .listModels()
      .then((list) => {
        if (!alive) return;
        syncDesktopModelCache(list);
        const byId = new Map(list.map((item) => [item.id, item]));
        setRows(
          usable().map((model) => {
            const st = byId.get(model.id);
            return {
              model,
              downloaded: st?.downloaded ?? false,
              partial: st?.partial ?? null,
            };
          }),
        );
      })
      .catch(() => {});
    const unsub = bridge.onDownloadProgress(({ modelId, ratio }) => {
      if (!alive) return;
      setRows((list) => list.map((r) => (r.model.id === modelId ? { ...r, progress: ratio } : r)));
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  // 받는 중에 화면을 나가면 받기를 멈춰요.
  useEffect(() => {
    const running = aborts.current;
    return () => {
      running.forEach((a) => a.abort());
      const bridge = desktopSttBridge();
      if (bridge) {
        for (const id of running.keys()) void bridge.cancelDownload(id).catch(() => {});
      }
    };
  }, []);

  const setProgress = (id: SttModelId, progress?: number) =>
    setRows((list) => list.map((r) => (r.model.id === id ? { ...r, progress } : r)));

  const download = useCallback(
    async (model: SttModel) => {
      if (aborts.current.has(model.id)) return;
      const abort = new AbortController();
      aborts.current.set(model.id, abort);
      setError(null);
      setProgress(model.id, 0);
      try {
        const bridge = desktopSttBridge();
        if (bridge) {
          await bridge.downloadModel(model.id);
        } else {
          await downloadModel(model, (ratio) => setProgress(model.id, ratio), abort.signal);
        }
      } catch (e) {
        if (!abort.signal.aborted) setError(e instanceof SttError ? e.message : String(e));
      } finally {
        aborts.current.delete(model.id);
        refresh();
      }
    },
    [refresh],
  );

  const stop = useCallback((model: SttModel) => {
    aborts.current.get(model.id)?.abort();
    const bridge = desktopSttBridge();
    if (bridge) void bridge.cancelDownload(model.id).catch(() => {});
  }, []);

  const remove = useCallback(
    async (model: SttModel) => {
      await releaseStt();
      const bridge = desktopSttBridge();
      if (bridge) {
        await bridge.deleteModel(model.id);
      } else {
        deleteModel(model);
      }
      refresh();
    },
    [refresh],
  );

  return { rows, error, download, stop, remove, available: isSttAvailable() };
}
