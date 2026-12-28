import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
} from 'electron';

import {
  deleteDesktopAudio,
  listDesktopAudio,
  readDesktopAudio,
  saveDesktopAudio,
} from './audio.js';
import {
  APP_ORIGIN,
  APP_SCHEME,
  isSafeExternalUrl,
  isSameAppOrigin,
  mimeTypeFor,
  resolveStaticAsset,
} from './paths.js';
import { findDesktopSpeakers } from './speakers.js';
import {
  cancelDesktopDownload,
  deleteDesktopModel,
  downloadDesktopModel,
  listDesktopModels,
  releaseDesktopStt,
  transcribeDesktopPcm,
} from './stt.js';

// noteApp Electron 메인 프로세스.
// - 개발 모드(NOTEAPP_DEV_URL): 로컬 Expo 웹 개발 서버(예: http://localhost:8081)를 바로 띄워요.
// - 배포·로컬 실행: Expo 웹 빌드 결과(dist)를 고정 origin(app://noteapp)으로 서빙해요.

const devUrl = process.env.NOTEAPP_DEV_URL?.trim() || '';

// app:// 프로토콜을 표준·보안 출처로 등록해요(localStorage, fetch, Expo Router 동작에 필요해요).
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function resolveWebRoot(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'web-dist');
  }
  return path.resolve(__dirname, '../../mobile/dist');
}

function resolveIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'web-dist', 'favicon.ico')]
    : [path.resolve(__dirname, '../../mobile/assets/images/icon.png')];
  return candidates.find((p) => fs.existsSync(p));
}

function isRegularFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function registerAppProtocol(webRoot: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const resolved = resolveStaticAsset(webRoot, url.pathname, isRegularFile);
    if (!resolved) {
      return new Response('Not Found', { status: 404 });
    }
    const data = await fs.promises.readFile(resolved);
    return new Response(data, {
      status: 200,
      headers: { 'Content-Type': mimeTypeFor(resolved) },
    });
  });
}

function allowedOrigin(): string {
  if (!devUrl) return APP_ORIGIN;
  try {
    return new URL(devUrl).origin;
  } catch {
    return APP_ORIGIN;
  }
}

function setupMediaAndStt(): void {
  const origin = allowedOrigin();
  const userData = app.getPath('userData');

  // 앱 자체 출처의 마이크·시스템 소리 권한 확인과 요청을 모두 허용해요.
  // (커스텀 스킴 app://noteapp은 URL.origin이 "null"이라 isSameAppOrigin으로 비교해요.)
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const allowed = permission === 'media' || permission === 'display-capture';
    if (!allowed) return false;
    const url = webContents?.getURL() || requestingOrigin;
    return isSameAppOrigin(url, origin) || isSameAppOrigin(requestingOrigin, origin);
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = permission === 'media' || permission === 'display-capture';
    if (!allowed) {
      callback(false);
      return;
    }
    callback(isSameAppOrigin(webContents.getURL(), origin));
  });

  // Windows 시스템 사운드(WASAPI loopback) 캡처를 getDisplayMedia()로 바로 연결해요.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length === 0) {
        callback({});
        return;
      }
      callback({ video: sources[0], audio: 'loopback' });
    } catch {
      callback({});
    }
  });

  ipcMain.handle('stt:listModels', () => listDesktopModels(userData));
  ipcMain.handle('stt:downloadModel', async (event, modelId: string) => {
    await downloadDesktopModel(userData, modelId, (ratio) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('stt:downloadProgress', { modelId, ratio });
      }
    });
  });
  ipcMain.handle('stt:cancelDownload', (_event, modelId: string) => {
    cancelDesktopDownload(modelId);
  });
  ipcMain.handle('stt:deleteModel', (_event, modelId: string) => {
    deleteDesktopModel(userData, modelId);
  });
  ipcMain.handle(
    'stt:transcribePcm',
    (
      _event,
      input: {
        modelId: string;
        pcm: Uint8Array;
        sampleRate?: number;
        language?: 'ko' | 'auto';
        prompt?: string;
      },
    ) =>
      transcribeDesktopPcm(userData, {
        ...input,
        pcm: input.pcm instanceof Uint8Array ? input.pcm : new Uint8Array(input.pcm),
      }),
  );
  ipcMain.handle('stt:findSpeakers', (_event, input: { pcm: Uint8Array; speakers?: number }) =>
    findDesktopSpeakers(userData, {
      ...input,
      pcm: input.pcm instanceof Uint8Array ? input.pcm : new Uint8Array(input.pcm),
    }),
  );
  ipcMain.handle('audio:save', (_event, id: string, pcm: Uint8Array) =>
    saveDesktopAudio(userData, id, pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm)),
  );
  ipcMain.handle('audio:read', (_event, id: string) => readDesktopAudio(userData, id));
  ipcMain.handle('audio:list', () => listDesktopAudio(userData));
  ipcMain.handle('audio:delete', (_event, id?: string) => deleteDesktopAudio(userData, id));
  ipcMain.handle('stt:release', () => {
    releaseDesktopStt();
  });
}

function setupMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '파일',
      submenu: [
        { role: 'reload', label: '새로고침' },
        { role: 'quit', label: '끝내기' },
      ],
    },
    {
      label: '편집',
      submenu: [
        { role: 'undo', label: '실행 취소' },
        { role: 'redo', label: '다시 실행' },
        { type: 'separator' },
        { role: 'cut', label: '잘라내기' },
        { role: 'copy', label: '복사' },
        { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '모두 선택' },
      ],
    },
    {
      label: '보기',
      submenu: [
        { role: 'resetZoom', label: '원래 크기' },
        { role: 'zoomIn', label: '확대' },
        { role: 'zoomOut', label: '축소' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면' },
        ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const, label: '개발자 도구' }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function missingBuildHtml(webRoot: string): string {
  const escaped = webRoot.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>noteApp</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 48px; color: #1f2937; line-height: 1.6; }
      code { background: #f3f4f6; padding: 3px 6px; border-radius: 6px; }
    </style>
  </head>
  <body>
    <h1>웹 빌드가 아직 없어요</h1>
    <p>먼저 아래 명령으로 Expo 웹 빌드를 만든 뒤 다시 열어 주세요.</p>
    <p><code>pnpm --filter desktop build:web</code></p>
    <p style="color:#6b7280;font-size:13px;">찾은 폴더: ${escaped}</p>
  </body>
</html>`;
}

function createWindow(webRoot: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 420,
    minHeight: 640,
    title: 'noteApp',
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const origin = allowedOrigin();

  // 외부 링크(target="_blank" 등)는 앱 창 대신 운영체제 기본 브라우저로 열어요.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (isSameAppOrigin(url, origin)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
  });

  if (devUrl) {
    void win.loadURL(devUrl);
  } else if (isRegularFile(path.join(webRoot, 'index.html'))) {
    void win.loadURL(`${APP_ORIGIN}/`);
  } else {
    void win.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(missingBuildHtml(webRoot))}`,
    );
  }

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    const webRoot = resolveWebRoot();
    registerAppProtocol(webRoot);
    setupMediaAndStt();
    setupMenu();
    mainWindow = createWindow(webRoot);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow(webRoot);
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
