import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

// 개발자 모드 및 개발용 더미 데이터 표시 모드.
// - 배포 환경(stage 웹·APK)에서는 기본값이 모두 꺼짐(false)이며, 개발자 계정으로 로그인했을 때만 설정에서 켤 수 있어요.
// - 로컬 개발 환경(localhost/127.0.0.1 웹 또는 __DEV__)에서는 로그인 없이 바로 화면을 확인할 수 있도록 기본값을 켜짐(true)으로 둬요.
// - 개발용 더미 데이터 표시가 켜지면 예시(fixture) 데이터를 임시(인메모리)로 보여 주고, 계정 DB에는 절대 저장하지 않아요.
// - 설정에서 스위치를 끄면 저장된 선택을 그대로 따르며, 배포 환경에서 로그아웃·일반 사용자 계정으로 바뀌면 더미 데이터도 즉시 꺼져요.

const DEV_MODE_STORAGE_KEY = 'noteapp:dev-mode-enabled:v1';
const DUMMY_STORAGE_KEY = 'noteapp:dev-dummy-mode:v1';

// 로컬 확인 전용: localhost 웹 또는 __DEV__ 환경에서는 기본으로 더미 데이터를 표시해요.
const LOCAL_DUMMY_DEFAULT =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  (typeof window !== 'undefined' &&
    // 배포된 폰 앱에는 window는 있어도 window.location이 없어서 ?.로 읽어요.
    (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1'));

let eligible = LOCAL_DUMMY_DEFAULT;
let devModeRequested = LOCAL_DUMMY_DEFAULT;
let dummyRequested = LOCAL_DUMMY_DEFAULT;
let hydrated = false;
const listeners = new Set<() => void>();
const modeListeners = new Set<(enabled: boolean) => void>();
const dummyListeners = new Set<(enabled: boolean) => void>();

function emit(prevMode: boolean, prevDummy: boolean) {
  const nextMode = isDevModeEnabled();
  const nextDummy = isDevDummyMode();
  listeners.forEach((fn) => fn());
  if (prevMode !== nextMode) {
    modeListeners.forEach((fn) => fn(nextMode));
  }
  if (prevDummy !== nextDummy) {
    dummyListeners.forEach((fn) => fn(nextDummy));
  }
}

async function hydrateRequested(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const [rawMode, rawDummy] = await Promise.all([
      AsyncStorage.getItem(DEV_MODE_STORAGE_KEY),
      AsyncStorage.getItem(DUMMY_STORAGE_KEY),
    ]);
    const prevMode = isDevModeEnabled();
    const prevDummy = isDevDummyMode();
    const nextDummy = rawDummy === null ? LOCAL_DUMMY_DEFAULT : rawDummy === 'true';
    // 예전 버전(#185)에서 더미 스위치를 켜 뒀던 기기는 개발자 모드도 켜짐으로 이어받아요.
    const nextMode = rawMode === null ? nextDummy : rawMode === 'true';
    devModeRequested = nextMode;
    dummyRequested = nextMode && nextDummy;
    emit(prevMode, prevDummy);
  } catch {
    // 저장소를 못 읽으면 안전하게 기본값(false)을 유지해요.
  }
}

void hydrateRequested();

/** 현재 로그인한 계정이 개발자 모드 권한이 있는지 여부. */
export function isDevEligible(): boolean {
  return eligible;
}

/** 지금 앱에서 개발자 모드가 켜져 있는지 여부. 개발자 계정이 설정에서 켰을 때만 true예요. */
export function isDevModeEnabled(): boolean {
  return eligible && devModeRequested;
}

/** 지금 앱에서 개발용 더미 데이터를 보여 줄지 여부. 개발자 모드와 더미 스위치가 모두 켜졌을 때만 true예요. */
export function isDevDummyMode(): boolean {
  return eligible && devModeRequested && dummyRequested;
}

/** lib/auth.ts가 로그인·팀 역할 변화에 맞춰 개발자 권한을 반영해요. */
export function setDeveloperEligibility(next: boolean): void {
  const effectiveNext = LOCAL_DUMMY_DEFAULT ? true : next;
  if (eligible === effectiveNext) return;
  const prevMode = isDevModeEnabled();
  const prevDummy = isDevDummyMode();
  eligible = effectiveNext;
  emit(prevMode, prevDummy);
}

/** 설정의 개발자 모드 스위치를 켜거나 꺼요. 끄면 더미 데이터 표시도 함께 꺼져요. */
export async function setDevModeEnabled(enabled: boolean): Promise<void> {
  const nextMode = eligible ? enabled : false;
  const prevMode = isDevModeEnabled();
  const prevDummy = isDevDummyMode();
  devModeRequested = nextMode;
  if (!nextMode) {
    dummyRequested = false;
  }
  hydrated = true;
  try {
    await Promise.all([
      AsyncStorage.setItem(DEV_MODE_STORAGE_KEY, nextMode ? 'true' : 'false'),
      ...(nextMode ? [] : [AsyncStorage.setItem(DUMMY_STORAGE_KEY, 'false')]),
    ]);
  } catch {
    // 저장 실패 시에도 현재 세션의 토글은 반영해요.
  }
  emit(prevMode, prevDummy);
}

/** 설정의 개발용 더미 데이터 표시 스위치를 켜거나 꺼요. */
export async function setDevDummyMode(enabled: boolean): Promise<void> {
  const nextDummy = isDevModeEnabled() ? enabled : false;
  const prevMode = isDevModeEnabled();
  const prevDummy = isDevDummyMode();
  dummyRequested = nextDummy;
  hydrated = true;
  try {
    await AsyncStorage.setItem(DUMMY_STORAGE_KEY, nextDummy ? 'true' : 'false');
  } catch {
    // 저장 실패 시에도 현재 세션의 토글은 반영해요.
  }
  emit(prevMode, prevDummy);
}

/** 개발자 모드 활성 여부가 바뀔 때 알림을 받아요. */
export function onDevModeChange(listener: (enabled: boolean) => void): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

/** 개발용 더미 데이터 표시 여부가 바뀔 때 알림을 받아요. */
export function onDevDummyModeChange(listener: (enabled: boolean) => void): () => void {
  dummyListeners.add(listener);
  return () => {
    dummyListeners.delete(listener);
  };
}

/** 현재 개발자 모드 활성 여부를 구독해요. */
export function useDevMode(): boolean {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => isDevModeEnabled(),
    () => isDevModeEnabled(),
  );
}

/** 현재 개발용 더미 데이터 표시 여부를 구독해요. */
export function useDevDummyMode(): boolean {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => isDevDummyMode(),
    () => isDevDummyMode(),
  );
}
