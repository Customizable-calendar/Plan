import { useSyncExternalStore } from 'react';

import {
  isDevDummyMode,
  isDevModeEnabled,
  onDevDummyModeChange,
  onDevModeChange,
} from '@/lib/dev-mode';

interface TestModeState {
  enabled: boolean;
  revision: number;
}

let state: TestModeState = {
  enabled: isDevDummyMode(),
  revision: 0,
};

const listeners = new Set<() => void>();
const changeListeners = new Set<(enabled: boolean) => void>();

function effectiveEnabled(): boolean {
  return isDevModeEnabled() && state.enabled;
}

function emit(prevEnabled: boolean) {
  const next = effectiveEnabled();
  listeners.forEach((fn) => fn());
  if (prevEnabled !== next) {
    changeListeners.forEach((fn) => fn(next));
  } else if (next) {
    changeListeners.forEach((fn) => fn(true));
  }
}

onDevModeChange((enabled) => {
  if (enabled) return;
  const prev = effectiveEnabled();
  state = { enabled: false, revision: state.revision + 1 };
  emit(prev);
});

onDevDummyModeChange((enabled) => {
  const prev = effectiveEnabled();
  state = { enabled, revision: state.revision + 1 };
  emit(prev);
});

export function isCalendarTestMode(): boolean {
  return effectiveEnabled();
}

export function setCalendarTestMode(enabled: boolean): void {
  const target = isDevModeEnabled() ? enabled : false;
  const prev = effectiveEnabled();
  if (state.enabled === target && prev === target) return;
  state = { enabled: target, revision: state.revision + 1 };
  emit(prev);
}

export function toggleCalendarTestMode(): void {
  if (!isDevModeEnabled()) return;
  setCalendarTestMode(!effectiveEnabled());
}

/** 테스트 모드 상태를 처음 예시 데이터 그대로 되돌려요. */
export function resetCalendarTestMode(): void {
  if (!isDevModeEnabled()) return;
  if (!effectiveEnabled()) {
    setCalendarTestMode(true);
    return;
  }
  state = { enabled: true, revision: state.revision + 1 };
  emit(true);
}

export function onCalendarTestModeChange(listener: (enabled: boolean) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function useCalendarTestMode(): boolean {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => effectiveEnabled(),
    () => effectiveEnabled(),
  );
}
