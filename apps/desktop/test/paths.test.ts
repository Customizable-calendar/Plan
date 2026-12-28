import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  APP_ORIGIN,
  isSafeExternalUrl,
  isSameAppOrigin,
  mimeTypeFor,
  resolveStaticAsset,
} from '../src/paths.js';

describe('resolveStaticAsset', () => {
  const root = path.resolve('virtual-web-dist');
  const existing = new Set([
    path.join(root, 'index.html'),
    path.join(root, '_expo', 'static', 'js', 'web', 'entry.js'),
    path.join(root, 'assets', 'icon.png'),
  ]);
  const isFile = (candidate: string) => existing.has(candidate);

  it('루트 요청과 정적 파일을 정확히 찾아요', () => {
    expect(resolveStaticAsset(root, '/', isFile)).toBe(path.join(root, 'index.html'));
    expect(resolveStaticAsset(root, '/_expo/static/js/web/entry.js?v=1', isFile)).toBe(
      path.join(root, '_expo', 'static', 'js', 'web', 'entry.js'),
    );
    expect(resolveStaticAsset(root, '/assets/icon.png', isFile)).toBe(
      path.join(root, 'assets', 'icon.png'),
    );
  });

  it('Expo Router 화면 경로는 index.html로 돌려줘요 (SPA fallback)', () => {
    expect(resolveStaticAsset(root, '/sessions', isFile)).toBe(path.join(root, 'index.html'));
    expect(resolveStaticAsset(root, '/editor/doc-123', isFile)).toBe(path.join(root, 'index.html'));
  });

  it('없는 정적 파일은 index.html 대신 null(404)을 돌려줘요', () => {
    expect(resolveStaticAsset(root, '/missing.js', isFile)).toBeNull();
    expect(resolveStaticAsset(root, '/assets/unknown.png', isFile)).toBeNull();
  });

  it('상위 폴더 접근(../)과 잘못된 인코딩은 차단해요', () => {
    expect(resolveStaticAsset(root, '/../secret.txt', isFile)).toBeNull();
    expect(resolveStaticAsset(root, '/%2e%2e/secret.txt', isFile)).toBeNull();
    expect(resolveStaticAsset(root, '/%E0%A4%A', isFile)).toBeNull();
  });
});

describe('mimeTypeFor & isSafeExternalUrl', () => {
  it('주요 웹·내보내기 확장자의 MIME 타입을 돌려줘요', () => {
    expect(mimeTypeFor('index.html')).toBe('text/html; charset=utf-8');
    expect(mimeTypeFor('bundle.js')).toBe('text/javascript; charset=utf-8');
    expect(mimeTypeFor('font.woff2')).toBe('font/woff2');
    expect(mimeTypeFor('subtitle.srt')).toBe('application/x-subrip; charset=utf-8');
    expect(mimeTypeFor('unknown.bin')).toBe('application/octet-stream');
  });

  it('외부 브라우저는 http, https, mailto만 허용해요', () => {
    expect(APP_ORIGIN).toBe('app://noteapp');
    expect(isSafeExternalUrl('https://github.com/Customizable-calendar/Plan')).toBe(true);
    expect(isSafeExternalUrl('mailto:test@example.com')).toBe(true);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/cmd.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
  });

  it('커스텀 스킴(app://noteapp)과 개발 서버의 동일 출처를 정확히 판별해요', () => {
    expect(isSameAppOrigin('app://noteapp/stt', APP_ORIGIN)).toBe(true);
    expect(isSameAppOrigin('app://noteapp/', APP_ORIGIN)).toBe(true);
    expect(isSameAppOrigin('https://noteapp.example.com/', APP_ORIGIN)).toBe(false);
    expect(isSameAppOrigin('http://localhost:8081/stt', 'http://localhost:8081')).toBe(true);
    expect(isSameAppOrigin('http://localhost:8082/stt', 'http://localhost:8081')).toBe(false);
  });
});
