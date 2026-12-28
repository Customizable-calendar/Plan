import { contextBridge, ipcRenderer } from 'electron';

// 렌더러(웹 앱)에 데스크탑 환경 정보와 로컬 오프라인 받아쓰기 브릿지를 안전하게 노출해요.
contextBridge.exposeInMainWorld('noteappDesktop', {
  isDesktop: true,
  platform: process.platform,
  audio: {
    save: (id: string, pcm: Uint8Array) => ipcRenderer.invoke('audio:save', id, pcm),
    read: (id: string) => ipcRenderer.invoke('audio:read', id),
    list: () => ipcRenderer.invoke('audio:list'),
    delete: (id?: string) => ipcRenderer.invoke('audio:delete', id),
  },
  stt: {
    isAvailable: true,
    listModels: () => ipcRenderer.invoke('stt:listModels'),
    downloadModel: (modelId: string) => ipcRenderer.invoke('stt:downloadModel', modelId),
    cancelDownload: (modelId: string) => ipcRenderer.invoke('stt:cancelDownload', modelId),
    deleteModel: (modelId: string) => ipcRenderer.invoke('stt:deleteModel', modelId),
    transcribePcm: (input: {
      modelId: string;
      pcm: Uint8Array;
      sampleRate?: number;
      language?: 'ko' | 'auto';
      prompt?: string;
    }) => ipcRenderer.invoke('stt:transcribePcm', input),
    findSpeakers: (input: { pcm: Uint8Array; speakers?: number }) =>
      ipcRenderer.invoke('stt:findSpeakers', input),
    release: () => ipcRenderer.invoke('stt:release'),
    onDownloadProgress: (listener: (event: { modelId: string; ratio: number }) => void) => {
      const handler = (_e: unknown, payload: { modelId: string; ratio: number }) =>
        listener(payload);
      ipcRenderer.on('stt:downloadProgress', handler);
      return () => ipcRenderer.removeListener('stt:downloadProgress', handler);
    },
  },
});
