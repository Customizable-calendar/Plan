import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { registerHdcAutoTagRuntime } from './autoTags';
import { registerHdcGoldenHourRuntime } from './executionIntelligence';
import {
  canonicalizeTagWithHdc,
  computeHdcGoldenHourTransfer,
  DEFAULT_HDC_TEST_CONFIG,
  enhanceTagsWithHdcExtraction,
  type HdcAlgorithmMode,
  type HdcFeatureKey,
  type HdcTestConfig,
  registerActiveHdcConfigGetter,
  splitWordsWithPureHdc,
} from './hdcEngine';

const STORAGE_KEY = 'calendar:hdc-test-config:v1';

let state: HdcTestConfig = { ...DEFAULT_HDC_TEST_CONFIG };
let hydrated = false;
let hydratePromise: Promise<void> | undefined;
const listeners = new Set<() => void>();

function emit(next: HdcTestConfig): void {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 현재 HDC 테스트 모드 설정 스냅샷을 동기적으로 반환해요. */
export function getHdcTestConfig(): HdcTestConfig {
  return state;
}

// 순수 알고리즘 모듈(`autoTags`, `executionIntelligence`)이 앱의 최신 토글 상태와 HDC 연산을 쓰도록 연결해요.
registerActiveHdcConfigGetter(getHdcTestConfig);
registerHdcAutoTagRuntime({
  getActiveConfig: getHdcTestConfig,
  canonicalizeTagWithHdc,
  splitWordsWithPureHdc,
  enhanceTagsWithHdcExtraction,
});
registerHdcGoldenHourRuntime({
  getActiveConfig: getHdcTestConfig,
  computeHdcGoldenHourTransfer,
});

function sanitizeConfig(raw: unknown): HdcTestConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_HDC_TEST_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_HDC_TEST_CONFIG.enabled,
    mode: obj.mode === 'pure-hdc' ? 'pure-hdc' : 'hybrid',
    wordSplit:
      typeof obj.wordSplit === 'boolean' ? obj.wordSplit : DEFAULT_HDC_TEST_CONFIG.wordSplit,
    hashtagExtract:
      typeof obj.hashtagExtract === 'boolean'
        ? obj.hashtagExtract
        : DEFAULT_HDC_TEST_CONFIG.hashtagExtract,
    similarityGraph:
      typeof obj.similarityGraph === 'boolean'
        ? obj.similarityGraph
        : DEFAULT_HDC_TEST_CONFIG.similarityGraph,
    goldenHour:
      typeof obj.goldenHour === 'boolean' ? obj.goldenHour : DEFAULT_HDC_TEST_CONFIG.goldenHour,
  };
}

async function persistConfig(next: HdcTestConfig): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 저장소 쓰기 실패 시에도 메모리 상태를 유지해 UI 조작이 끊기지 않게 해요.
  }
}

/** 기기 저장소에서 HDC 테스트 모드 설정을 불러와 스토어를 초기화해요. */
export async function loadHdcTestConfig(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        emit(sanitizeConfig(JSON.parse(raw) as unknown));
      }
    } catch {
      // 손상된 로컬 JSON이나 테스트 환경에서도 기본값으로 안전하게 시작해요.
    } finally {
      hydrated = true;
      hydratePromise = undefined;
    }
  })();
  return hydratePromise;
}

/** HDC 테스트 설정의 일부 필드를 갱신하고 영속 저장해요. */
export function setHdcTestConfig(patch: Partial<HdcTestConfig>): void {
  const next: HdcTestConfig = {
    ...state,
    ...patch,
  };
  emit(next);
  void persistConfig(next);
}

/** HDC 테스트 모드 마스터 스위치를 켜거나 꺼요. */
export function setHdcMasterEnabled(enabled: boolean): void {
  setHdcTestConfig({ enabled });
}

/** HDC 알고리즘 방식(`hybrid` | `pure-hdc`)을 전환해요. */
export function setHdcAlgorithmMode(mode: HdcAlgorithmMode): void {
  setHdcTestConfig({ mode });
}

/** 개별 HDC 항목(단어 분리, 해시태그 추출, 연결망 유사도, 골든 시간 추천)을 켜거나 꺼요. */
export function setHdcFeatureEnabled(feature: HdcFeatureKey, enabled: boolean): void {
  setHdcTestConfig({ [feature]: enabled });
}

/** HDC 테스트 모드 설정을 기본값(전체 OFF)으로 되돌려요. */
export function resetHdcTestConfig(): void {
  const next = { ...DEFAULT_HDC_TEST_CONFIG };
  emit(next);
  void persistConfig(next);
}

/** HDC 테스트 모드 설정을 구독하고 즉시 반응하는 React 훅이에요. */
export function useHdcTestConfig(): HdcTestConfig {
  const snapshot = useSyncExternalStore(subscribe, getHdcTestConfig, getHdcTestConfig);

  useEffect(() => {
    void loadHdcTestConfig();
  }, []);

  return snapshot;
}
