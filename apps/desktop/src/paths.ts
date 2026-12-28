import path from 'node:path';

// Electron 앱에서 Expo 웹 빌드(dist)를 app://noteapp 프로토콜로 안전하게 불러오기 위한 경로·MIME 도우미예요.
// file:// 대신 고정 origin(app://noteapp)을 쓰면 localStorage·로그인 세션·Expo Router 경로가 그대로 유지돼요.

export const APP_SCHEME = 'app';
export const APP_HOST = 'noteapp';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
};

/** 파일 확장자에 맞는 Content-Type 헤더 값을 돌려줘요. */
export function mimeTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

/**
 * 요청 경로를 웹 빌드 폴더 안의 안전한 파일 경로로 바꿔요.
 * - 상위 폴더 접근(../)은 차단해요.
 * - 정적 파일이 없으면, 확장자가 없는 Expo Router 화면 경로에 한해 index.html로 돌려줘요(SPA fallback).
 */
export function resolveStaticAsset(
  webRoot: string,
  urlPath: string,
  isFile: (candidate: string) => boolean,
): string | null {
  const root = path.resolve(webRoot);
  const cleanUrl = urlPath.split(/[?#]/, 1)[0] ?? '/';

  let decoded: string;
  try {
    decoded = decodeURIComponent(cleanUrl);
  } catch {
    return null;
  }

  const trimmed = decoded.replace(/^\/+/, '');
  const relativePath = trimmed === '' ? 'index.html' : trimmed;
  const candidate = path.resolve(root, relativePath);

  // webRoot 바깥으로 벗어나는 경로(../ 등)를 막아요.
  const rel = path.relative(root, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }

  if (isFile(candidate)) {
    return candidate;
  }

  // 확장자가 있는 정적 리소스(js, png 등)가 없으면 404를 돌려줘야 해요.
  if (path.extname(relativePath) !== '') {
    return null;
  }

  const nestedIndex = path.join(candidate, 'index.html');
  if (isFile(nestedIndex)) {
    return nestedIndex;
  }

  const spaIndex = path.join(root, 'index.html');
  return isFile(spaIndex) ? spaIndex : null;
}

/** 외부 브라우저로 열어도 안전한 주소인지(http, https, mailto만 허용) 확인해요. */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

/**
 * Node의 URL.origin은 커스텀 스킴(app://noteapp)에서 "null"을 돌려줘요.
 * 그래서 protocol + host로 앱 자체 출처인지 정확히 비교해요.
 */
export function isSameAppOrigin(rawUrl: string, expectedOrigin: string): boolean {
  if (!rawUrl) return false;
  try {
    const a = new URL(rawUrl);
    const b = new URL(expectedOrigin);
    return a.protocol === b.protocol && a.host.toLowerCase() === b.host.toLowerCase();
  } catch {
    return false;
  }
}
