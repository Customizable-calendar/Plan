import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

// 개발용 더미 데이터 표시 모드.
// - 기본값은 꺼짐(false)이에요. 로그인한 사용자 본인 DB 데이터만 보이도록 해요.
// - 개발자 계정(noteapp 계정 또는 team_members 팀원)이 설정에서 켰을 때만 예시(fixture) 데이터를
//   임시(인메모리)로 보여 줘요. 계정 DB에는 절대 저장하지 않아요.
// - 로그아웃하거나 일반 사용자 계정으로 바뀌면 즉시 꺼짐으로 동작해요.

const STORAGE_KEY = 'noteapp:dev-dummy-mode:v1';

let eligible = false;
let requested = false;
let hydrated = false;
const listeners = new Set<() => void>();
const changeListeners = new Set<(enabled: boolean) => void>();

function emit(prevEffective: boolean) {
  const nextEffective = isDevDummyMode();
  listeners.forEach((fn) => fn());
  if (prevEffective !== nextEffective) {
    changeListeners.forEach((fn) => fn(nextEffective));
  }
}

async function hydrateRequested(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw === 'true') {
      const prev = isDevDummyMode();
      requested = true;
      emit(prev);
    }
  } catch {
    // 저장소를 못 읽으면 안전하게 기본값(false)을 유지해요.
  }
}

void hydrateRequested();

/** 지금 앱에서 개발용 더미 데이터를 보여 줄지 여부. 개발자 계정이 켰을 때만 true예요. */
export function isDevDummyMode(): boolean {
  return eligible && requested;
}

/** 현재 로그인한 계정이 개발자 모드 권한이 있는지 여부. */
export function isDevEligible(): boolean {
  return eligible;
}

/** lib/auth.ts가 로그인·팀 역할 변화에 맞춰 개발자 권한을 반영해요. */
export function setDeveloperEligibility(next: boolean): void {
  if (eligible === next) return;
  const prev = isDevDummyMode();
  eligible = next;
  emit(prev);
}

/** 설정의 개발자 모드 스위치를 켜거나 꺼요. */
export async function setDevDummyMode(enabled: boolean): Promise<void> {
  const next = eligible ? enabled : false;
  const prev = isDevDummyMode();
  requested = next;
  hydrated = true;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, next ? 'true' : 'false');
  } catch {
    // 저장 실패 시에도 현재 세션의 토글은 반영해요.
  }
  emit(prev);
}

/** 개발용 더미 데이터 표시 여부가 바뀔 때 알림을 받아요. */
export function onDevDummyModeChange(listener: (enabled: boolean) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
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
