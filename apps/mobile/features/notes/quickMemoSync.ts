import type { Note } from '@noteapp/shared';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import {
  drainPendingQuickMemos,
  hasAssistOverlaySupport,
  onQuickMemoSaved,
} from '@/modules/stt-native';

import { saveNote } from './data';

// 여러 화면이 동시에 열려 있어도 네이티브 빠른 메모 대기열을 한 번에 차례대로만 처리해요.
let inFlight: Promise<Note[]> | null = null;
const processedIds = new Set<string>();
const syncedListeners = new Set<(notes: Note[]) => void>();

/**
 * Android 전원 버튼 오버레이에서 저장해 둔 빠른 메모 대기열을 notes_notes에 반영해요.
 * 같은 id는 세션 안에서 두 번 저장하지 않아요.
 */
export async function syncPendingQuickMemos(
  onSaved?: (note: Note) => Promise<unknown> | unknown,
): Promise<Note[]> {
  if (!hasAssistOverlaySupport()) return [];
  if (inFlight) return inFlight;

  const task = (async () => {
    const pending = drainPendingQuickMemos();
    if (pending.length === 0) return [];

    const created: Note[] = [];
    for (const item of pending) {
      if (processedIds.has(item.id)) continue;
      processedIds.add(item.id);
      try {
        const saved = await saveNote({ text: item.text });
        created.push(saved);
        await onSaved?.(saved);
      } catch {
        // 빈 메모나 저장 실패는 다른 대기 항목을 막지 않고 넘어가요.
      }
    }
    if (created.length > 0) {
      syncedListeners.forEach((notify) => notify(created));
    }
    return created;
  })();

  inFlight = task.finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * 앱 진입, 포그라운드 복귀, 네이티브 오버레이 저장 이벤트마다 대기 중인 빠른 메모를 자동 반영해요.
 */
export function useQuickMemoSync(options?: {
  onSaved?: (note: Note) => Promise<unknown> | unknown;
  onSynced?: (notes: Note[]) => void;
}): void {
  const onSavedRef = useRef(options?.onSaved);
  const onSyncedRef = useRef(options?.onSynced);

  useEffect(() => {
    onSavedRef.current = options?.onSaved;
    onSyncedRef.current = options?.onSynced;
  }, [options?.onSaved, options?.onSynced]);

  useEffect(() => {
    const notify = (notes: Note[]) => {
      onSyncedRef.current?.(notes);
    };
    syncedListeners.add(notify);

    if (!hasAssistOverlaySupport()) {
      return () => {
        syncedListeners.delete(notify);
      };
    }

    const flush = () => {
      void syncPendingQuickMemos((note) => onSavedRef.current?.(note));
    };

    flush();
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') flush();
    });
    const nativeSub = onQuickMemoSaved(() => {
      flush();
    });

    return () => {
      syncedListeners.delete(notify);
      appSub.remove();
      nativeSub.remove();
    };
  }, []);
}
