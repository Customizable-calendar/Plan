import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// 재배포·재설치 뒤에도 로그인 세션을 유지하기 위한 크로스플랫폼 저장소 어댑터예요.
// - Web: localStorage + 영속 쿠키(365일, 3.2KB 청크 분할) 이중 저장으로 재배포 후에도 세션을 복구해요.
// - iOS: Keychain(expo-secure-store, 1.8KB 청크 분할) + AsyncStorage 이중 저장으로 앱 삭제 후 재설치에도 유지해요.
// - Android: AsyncStorage(Android Auto Backup 대상) + expo-secure-store 이중 저장으로 업데이트·재설치 복원을 지원해요.

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const COOKIE_CHUNK_SIZE = 3200;
const SECURE_CHUNK_SIZE = 1800;

export interface AuthStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** SecureStore·쿠키 이름에 안전한 ASCII 키로 변환해요. */
function safeKey(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.length > 48 ? cleaned.slice(-48) : cleaned;
}

// ── Web: localStorage + 영속 쿠키 ──

function hasDocumentCookie(): boolean {
  return typeof document !== 'undefined' && typeof document.cookie === 'string';
}

function cookieBaseName(key: string): string {
  return `noteapp_auth_${safeKey(key)}`;
}

function cookieFlags(): string {
  const isHttps = typeof location !== 'undefined' && location.protocol === 'https:';
  return `path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${isHttps ? '; Secure' : ''}`;
}

function readCookieMap(): Map<string, string> {
  const map = new Map<string, string>();
  if (!hasDocumentCookie()) return map;
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) map.set(name, val);
  }
  return map;
}

function readWebCookie(key: string): string | null {
  if (!hasDocumentCookie()) return null;
  const map = readCookieMap();
  const base = cookieBaseName(key);
  const countRaw = map.get(`${base}_n`);
  const count = countRaw ? Number(countRaw) : 0;
  if (!Number.isInteger(count) || count <= 0) return null;
  let encoded = '';
  for (let i = 0; i < count; i += 1) {
    const chunk = map.get(`${base}_${i}`);
    if (chunk === undefined) return null;
    encoded += chunk;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function clearWebCookie(key: string): void {
  if (!hasDocumentCookie()) return;
  const map = readCookieMap();
  const base = cookieBaseName(key);
  const countRaw = map.get(`${base}_n`);
  const prevCount = countRaw ? Math.max(0, Number(countRaw) || 0) : 0;
  const expire = 'path=/; max-age=0; SameSite=Lax';
  document.cookie = `${base}_n=; ${expire}`;
  for (let i = 0; i < Math.max(prevCount, 8); i += 1) {
    if (map.has(`${base}_${i}`)) {
      document.cookie = `${base}_${i}=; ${expire}`;
    }
  }
}

function writeWebCookie(key: string, value: string): void {
  if (!hasDocumentCookie()) return;
  clearWebCookie(key);
  const base = cookieBaseName(key);
  const encoded = encodeURIComponent(value);
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += COOKIE_CHUNK_SIZE) {
    chunks.push(encoded.slice(i, i + COOKIE_CHUNK_SIZE));
  }
  const flags = cookieFlags();
  chunks.forEach((chunk, i) => {
    document.cookie = `${base}_${i}=${chunk}; ${flags}`;
  });
  document.cookie = `${base}_n=${chunks.length}; ${flags}`;
}

const webStorage: AuthStorageAdapter = {
  async getItem(key) {
    try {
      const fromLocal = await AsyncStorage.getItem(key);
      if (fromLocal !== null) return fromLocal;
    } catch {
      // localStorage 접근이 막힌 환경이면 쿠키에서 복구해요.
    }
    const fromCookie = readWebCookie(key);
    if (fromCookie !== null) {
      await AsyncStorage.setItem(key, fromCookie).catch(() => {});
    }
    return fromCookie;
  },

  async setItem(key, value) {
    await AsyncStorage.setItem(key, value).catch(() => {});
    writeWebCookie(key, value);
  },

  async removeItem(key) {
    await AsyncStorage.removeItem(key).catch(() => {});
    clearWebCookie(key);
  },
};

// ── Native (iOS Keychain / Android Keystore + AsyncStorage) ──

function secureBaseName(key: string): string {
  return `na_auth_${safeKey(key)}`;
}

async function readSecureChunked(key: string): Promise<string | null> {
  try {
    const base = secureBaseName(key);
    const countRaw = await SecureStore.getItemAsync(`${base}_n`);
    const count = countRaw ? Number(countRaw) : 0;
    if (!Number.isInteger(count) || count <= 0) return null;
    const chunks: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const chunk = await SecureStore.getItemAsync(`${base}_${i}`);
      if (chunk === null) return null;
      chunks.push(chunk);
    }
    return chunks.join('');
  } catch {
    return null;
  }
}

async function clearSecureChunked(key: string): Promise<void> {
  try {
    const base = secureBaseName(key);
    const countRaw = await SecureStore.getItemAsync(`${base}_n`);
    const count = countRaw ? Math.max(0, Number(countRaw) || 0) : 0;
    const removals: Promise<void>[] = [SecureStore.deleteItemAsync(`${base}_n`).catch(() => {})];
    for (let i = 0; i < count; i += 1) {
      removals.push(SecureStore.deleteItemAsync(`${base}_${i}`).catch(() => {}));
    }
    await Promise.all(removals);
  } catch {
    // 보안 저장소를 못 쓰는 테스트 환경에서는 무시해요.
  }
}

async function writeSecureChunked(key: string, value: string): Promise<void> {
  try {
    const base = secureBaseName(key);
    const prevRaw = await SecureStore.getItemAsync(`${base}_n`);
    const prevCount = prevRaw ? Math.max(0, Number(prevRaw) || 0) : 0;
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += SECURE_CHUNK_SIZE) {
      chunks.push(value.slice(i, i + SECURE_CHUNK_SIZE));
    }
    await Promise.all(chunks.map((chunk, i) => SecureStore.setItemAsync(`${base}_${i}`, chunk)));
    await SecureStore.setItemAsync(`${base}_n`, String(chunks.length));
    // 이전보다 청크 수가 줄었으면 남은 꼬리 청크를 정리해요.
    for (let i = chunks.length; i < prevCount; i += 1) {
      await SecureStore.deleteItemAsync(`${base}_${i}`).catch(() => {});
    }
  } catch {
    // 보안 저장소 쓰기에 실패해도 AsyncStorage에 저장되어 있어 로그인은 유지돼요.
  }
}

const nativeStorage: AuthStorageAdapter = {
  async getItem(key) {
    // iOS는 재설치 시 Keychain(SecureStore)만 남으므로 SecureStore를 우선 조회해요.
    const fromSecure = await readSecureChunked(key);
    if (fromSecure !== null) {
      await AsyncStorage.setItem(key, fromSecure).catch(() => {});
      return fromSecure;
    }
    // 기존 AsyncStorage 세션이나 Android Auto Backup으로 복원된 세션을 보안 저장소에도 옮겨 둬요.
    const fromAsync = await AsyncStorage.getItem(key).catch(() => null);
    if (fromAsync !== null) {
      void writeSecureChunked(key, fromAsync);
    }
    return fromAsync;
  },

  async setItem(key, value) {
    await Promise.all([
      AsyncStorage.setItem(key, value).catch(() => {}),
      writeSecureChunked(key, value),
    ]);
  },

  async removeItem(key) {
    await Promise.all([AsyncStorage.removeItem(key).catch(() => {}), clearSecureChunked(key)]);
  },
};

export const authStorage: AuthStorageAdapter = Platform.OS === 'web' ? webStorage : nativeStorage;
