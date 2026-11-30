import { useSyncExternalStore } from 'react';

interface TestModeState {
  enabled: boolean;
  revision: number;
}

let state: TestModeState = {
  enabled: false,
  revision: 0,
};

const listeners = new Set<() => void>();
const changeListeners = new Set<(enabled: boolean) => void>();

function emit(prevEnabled: boolean) {
  listeners.forEach((fn) => fn());
  if (prevEnabled !== state.enabled) {
    changeListeners.forEach((fn) => fn(state.enabled));
  } else if (state.enabled) {
    changeListeners.forEach((fn) => fn(true));
  }
}

export function isCalendarTestMode(): boolean {
  return state.enabled;
}

export function setCalendarTestMode(enabled: boolean): void {
  if (state.enabled === enabled) return;
  const prev = state.enabled;
  state = { enabled, revision: state.revision + 1 };
  emit(prev);
}

export function toggleCalendarTestMode(): void {
  setCalendarTestMode(!state.enabled);
}

/** 테스트 모드 상태를 처음 예시 데이터 그대로 되돌려요. */
export function resetCalendarTestMode(): void {
  if (!state.enabled) {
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
    () => state.enabled,
    () => state.enabled,
  );
}
