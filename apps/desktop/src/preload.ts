import { contextBridge } from 'electron';

// 렌더러(웹 앱)에 최소한의 데스크탑 환경 정보만 안전하게 노출해요.
contextBridge.exposeInMainWorld('noteappDesktop', {
  isDesktop: true,
  platform: process.platform,
});
