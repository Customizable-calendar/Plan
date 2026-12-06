import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Updates from 'expo-updates';
import { DevSettings, Platform } from 'react-native';

// 테스트 모드: 내가 시험해 보는 것과 실제로 쓰는 것을 나눠요.
// - 켜면 계정(진짜 DB, Supabase)에서 읽지도 쓰지도 않아요. 로그인, 사진함, 계정 동기화가 꺼져요.
// - 이 기기 안에서도 따로 저장해요(저장 이름 앞에 'test:'). 끄면 원래 데이터가 그대로 보여요.
// - 처음 켜면 예시 데이터(packages/shared fixtures)가 깔려요.
// - 로컬 개발(__DEV__)은 처음부터 켜져 있어요. 설치한 앱과 웹 버전은 꺼져 있고, 설정에서 켜요.
// 바꾸면 앱을 다시 켜요. 데이터 출처(lib/env.ts)가 앱을 켤 때 한 번 정해지기 때문이에요.

const KEY = 'app.testMode';
const PREFIX = 'test:';

/** 저장해 둔 값. 앱을 켤 때 바로(동기로) 읽어야 해서 웹은 localStorage, 폰은 SecureStore를 써요. */
function readStored(): boolean | null {
  try {
    const raw =
      Platform.OS === 'web'
        ? typeof localStorage === 'undefined'
          ? null
          : localStorage.getItem(KEY)
        : SecureStore.getItem(KEY);
    return raw === null ? null : raw === '1';
  } catch {
    return null;
  }
}

function writeStored(on: boolean): void {
  if (Platform.OS === 'web') localStorage.setItem(KEY, on ? '1' : '0');
  else SecureStore.setItem(KEY, on ? '1' : '0');
}

/** 이번에 켠 앱이 테스트 모드인지. 앱이 켜져 있는 동안 바뀌지 않아요. */
export const testMode: boolean = readStored() ?? __DEV__;

/** 기기 저장 이름. 테스트 모드면 앞에 'test:'를 붙여 진짜 데이터와 섞이지 않게 해요. */
export function scopedKey(key: string): string {
  return testMode ? `${PREFIX}${key}` : key;
}

async function reloadApp(): Promise<void> {
  if (Platform.OS === 'web') {
    window.location.reload();
    return;
  }
  try {
    await Updates.reloadAsync();
  } catch {
    // 개발 빌드처럼 업데이트 기능이 없으면 개발 메뉴의 다시 불러오기를 써요.
    DevSettings.reload();
  }
}

/** 테스트 모드를 켜거나 끄고 앱을 다시 켜요. */
export async function setTestMode(on: boolean): Promise<void> {
  writeStored(on);
  await reloadApp();
}

/** 테스트 모드에서 쓴 것을 모두 지우고 다시 켜요. 진짜 데이터는 건드리지 않아요. */
export async function resetTestData(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(PREFIX)));
  await reloadApp();
}
