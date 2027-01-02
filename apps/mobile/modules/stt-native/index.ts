import { requireOptionalNativeModule } from 'expo';

import {
  ASSIST_ACTION_OPTIONS,
  type AssistAction,
  type AssistActionOption,
  normalizeAssistAction,
  parsePendingQuickMemos,
  type PendingQuickMemo,
  resolveAssistDeepLink,
} from './quickAssist';

export {
  ASSIST_ACTION_OPTIONS,
  normalizeAssistAction,
  parsePendingQuickMemos,
  resolveAssistDeepLink,
  type AssistAction,
  type AssistActionOption,
  type PendingQuickMemo,
};

// 받아쓰기(B) 네이티브 도우미. Android만 있어요(android/…/SttNativeModule.kt).
// 예전 APK·iOS·웹·Expo Go에는 없어서, 없으면 아무것도 안 하고 has*()가 false예요.

type Subscription = { remove(): void };

/** 녹음 알림의 상태. recording·paused일 때만 알림에 버튼이 보여요. */
export type KeepAliveMode = 'recording' | 'paused' | 'busy';
/** 녹음 알림 버튼 */
export type KeepAliveAction = 'pause' | 'resume' | 'finish' | 'cancel';

interface SttNativeModule {
  startKeepAlive(title: string, text: string): void;
  updateKeepAlive(title: string, text: string): void;
  stopKeepAlive(): void;
  decodeToWav(input: string, output: string): Promise<number>;
  // 아래는 알림 버튼·폰 소리 녹음을 넣은 APK부터 있어요.
  setKeepAliveMode?(title: string, text: string, mode: KeepAliveMode): void;
  hasSystemAudio?(): boolean;
  takeEarlyAudio?(): string | null;
  requestSystemAudio?(): Promise<boolean>;
  startSystemAudio?(withMic: boolean): void;
  stopSystemAudio?(): void;
  // 아래는 플로팅 녹음 아이콘·측면 버튼 빠른 실행을 넣은 APK부터 있어요.
  canDrawOverlay?(): boolean;
  requestOverlayPermission?(): void;
  setKeepAliveOverlay?(enabled: boolean): void;
  isQuickLauncherEnabled?(target: QuickLaunchTarget): boolean;
  setQuickLauncherEnabled?(target: QuickLaunchTarget, enabled: boolean): boolean;
  openSideButtonSettings?(): void;
  // 아래는 전원 버튼 길게 누르기(디지털 어시스턴트 오버레이)를 넣은 APK부터 있어요.
  isDefaultAssistant?(): boolean;
  requestDefaultAssistant?(): Promise<boolean>;
  openAssistantSettings?(): void;
  getAssistAction?(): string;
  setAssistAction?(action: string): boolean;
  openAssistOverlayPreview?(): void;
  drainPendingQuickMemos?(): string;
  addListener?(
    event: 'onKeepAliveAction' | 'onSystemAudio' | 'onSystemAudioError' | 'onQuickMemoSaved',
    listener: (e: {
      action?: KeepAliveAction;
      data?: string;
      message?: string;
      id?: string;
      text?: string;
      createdAt?: string;
    }) => void,
  ): Subscription;
}

export type QuickLaunchTarget = 'memo' | 'record';

const native = requireOptionalNativeModule<SttNativeModule>('SttNative');

/** 화면이 꺼져도 녹음을 이어 갈 수 있는지(Android 포그라운드 서비스) */
export const hasKeepAlive = () => native != null;

/** 음성·동영상 파일을 받아쓸 수 있게 바꿀 수 있는지 */
export const hasDecoder = () => native != null;

/** 녹음하는 동안 알림을 띄워서 화면이 꺼지거나 앱을 나가도 녹음을 이어 가요. */
export function startKeepAlive(title: string, text: string): void {
  try {
    native?.startKeepAlive(title, text);
  } catch {
    // 못 띄우면 예전처럼 화면을 켜 두고 녹음해요.
  }
}

export function updateKeepAlive(title: string, text: string): void {
  try {
    native?.updateKeepAlive(title, text);
  } catch {
    // 알림 글만 못 바꿔요.
  }
}

/** 알림 글과 상태를 같이 바꿔요. 예전 APK면 글만 바꿔요. */
export function setKeepAliveMode(title: string, text: string, mode: KeepAliveMode): void {
  try {
    if (native?.setKeepAliveMode) native.setKeepAliveMode(title, text, mode);
    else native?.updateKeepAlive(title, text);
  } catch {
    // 알림만 못 바꿔요.
  }
}

/** 녹음 알림 버튼을 누르면 불러요. 돌려준 걸 remove()로 그만 들어요. */
export function onKeepAliveAction(listener: (action: KeepAliveAction) => void): Subscription {
  const sub = native?.addListener?.('onKeepAliveAction', (e) => {
    if (e.action) listener(e.action);
  });
  return sub ?? { remove() {} };
}

/** 폰에서 나는 소리를 녹음할 수 있는지(Android 10 이상, 새 APK) */
export function hasSystemAudio(): boolean {
  try {
    return native?.hasSystemAudio?.() === true;
  } catch {
    return false;
  }
}

/**
 * "바로 녹음"으로 앱이 켜지는 동안 네이티브가 먼저 녹음해 둔 소리(16kHz 모노 PCM, base64).
 * 가져가면 그 녹음은 멈춰요. 없거나 옛 APK면 null.
 */
export function takeEarlyAudio(): string | null {
  try {
    return native?.takeEarlyAudio?.() ?? null;
  } catch {
    return null;
  }
}

/** 화면 공유 허락 창을 띄워요. 허락하면 true. 녹음 한 번마다 다시 물어요(Android 규칙). */
export async function requestSystemAudio(): Promise<boolean> {
  if (!native?.requestSystemAudio) return false;
  return native.requestSystemAudio();
}

/**
 * 폰 소리를 녹음해요(withMic이면 마이크 소리도 섞어요). 녹음 알림(startKeepAlive)을 먼저 띄운 뒤,
 * requestSystemAudio로 허락받고 불러요. 소리는 16kHz 모노 16비트 PCM(base64)으로 onBase64에 와요.
 * 돌려준 함수로 멈춰요.
 */
export function startSystemAudio(
  withMic: boolean,
  onBase64: (base64: string) => void,
  onError: (message: string) => void,
): () => void {
  const n = native;
  if (!n?.startSystemAudio || !n.addListener)
    throw new Error('이 앱 버전에서는 폰 소리를 녹음할 수 없어요.');
  const data = n.addListener('onSystemAudio', (e) => {
    if (e.data) onBase64(e.data);
  });
  const error = n.addListener('onSystemAudioError', (e) =>
    onError(e.message ?? '폰 소리 녹음이 멈췄어요.'),
  );
  n.startSystemAudio(withMic);
  return () => {
    data.remove();
    error.remove();
    try {
      n.stopSystemAudio?.();
    } catch {
      // 이미 멈췄어요.
    }
  };
}

export function stopKeepAlive(): void {
  try {
    native?.stopKeepAlive();
  } catch {
    // 이미 꺼졌어요.
  }
}

/** 녹음 중 다른 앱 위 플로팅 아이콘 기능을 지원하는 APK인지(Android) */
export const hasOverlaySupport = () => typeof native?.canDrawOverlay === 'function';

/** "다른 앱 위에 표시" 권한이 허용되어 있는지 */
export function canDrawOverlay(): boolean {
  try {
    return native?.canDrawOverlay?.() === true;
  } catch {
    return false;
  }
}

/** Android "다른 앱 위에 표시" 권한 설정 화면을 열어요. */
export function requestOverlayPermission(): void {
  try {
    native?.requestOverlayPermission?.();
  } catch {
    // 열 수 없는 환경이면 무시해요.
  }
}

/** 녹음 중 플로팅 아이콘 표시 여부를 네이티브 서비스에 전달해요. */
export function setKeepAliveOverlay(enabled: boolean): void {
  try {
    native?.setKeepAliveOverlay?.(enabled);
  } catch {
    // 예전 APK면 무시해요.
  }
}

/** 갤럭시 측면 버튼 두 번 누르기용 전용 아이콘 기능을 지원하는 APK인지(Android) */
export const hasQuickLaunchSupport = () => typeof native?.isQuickLauncherEnabled === 'function';

/** 막쓰기 / 바로 녹음 전용 런처 아이콘이 켜져 있는지 */
export function isQuickLauncherEnabled(target: QuickLaunchTarget): boolean {
  try {
    return native?.isQuickLauncherEnabled?.(target) === true;
  } catch {
    return false;
  }
}

/** 막쓰기 / 바로 녹음 전용 런처 아이콘을 켜거나 꺼요. */
export function setQuickLauncherEnabled(target: QuickLaunchTarget, enabled: boolean): boolean {
  try {
    return native?.setQuickLauncherEnabled?.(target, enabled) === true;
  } catch {
    return false;
  }
}

/** 기기 측면 버튼 또는 어시스턴트 설정 화면을 열어요. */
export function openSideButtonSettings(): void {
  try {
    native?.openSideButtonSettings?.();
  } catch {
    // 열 수 없는 환경이면 무시해요.
  }
}

/** 전원 버튼 길게 누르기(디지털 어시스턴트 오버레이)를 지원하는 APK인지(Android) */
export const hasAssistOverlaySupport = () => typeof native?.getAssistAction === 'function';

/** 현재 noteApp이 기기의 기본 디지털 어시스턴트 앱으로 설정되어 있는지 */
export function isDefaultAssistant(): boolean {
  try {
    return native?.isDefaultAssistant?.() === true;
  } catch {
    return false;
  }
}

/** 시스템 기본 디지털 어시스턴트 선택 창(또는 어시스턴트 설정)을 열어요. */
export async function requestDefaultAssistant(): Promise<boolean> {
  try {
    if (native?.requestDefaultAssistant) return await native.requestDefaultAssistant();
    native?.openAssistantSettings?.();
    return false;
  } catch {
    return false;
  }
}

/** Android 기본 디지털 어시스턴트 설정 화면을 열어요. */
export function openAssistantSettings(): void {
  try {
    native?.openAssistantSettings?.();
  } catch {
    // 열 수 없는 환경이면 무시해요.
  }
}

/** 전원 버튼 길게 누르기 시 실행할 동작('overlay' | 'record' | 'memo')을 가져와요. */
export function getAssistAction(): AssistAction {
  try {
    return normalizeAssistAction(native?.getAssistAction?.());
  } catch {
    return 'overlay';
  }
}

/** 전원 버튼 길게 누르기 시 실행할 동작을 저장해요. */
export function setAssistAction(action: AssistAction): boolean {
  try {
    return native?.setAssistAction?.(normalizeAssistAction(action)) === true;
  } catch {
    return false;
  }
}

/** Android 네이티브 빠른 기록 오버레이 시트를 즉시 미리보기로 띄워요. */
export function openAssistOverlayPreview(): void {
  try {
    native?.openAssistOverlayPreview?.();
  } catch {
    // 열 수 없는 환경이면 무시해요.
  }
}

/** 오버레이에서 미리 저장해 둔 빠른 메모 대기열을 꺼내고 비워요. */
export function drainPendingQuickMemos(): PendingQuickMemo[] {
  try {
    return parsePendingQuickMemos(native?.drainPendingQuickMemos?.());
  } catch {
    return [];
  }
}

/** 앱이 켜져 있을 때 오버레이에서 새 빠른 메모가 저장되면 즉시 알려 줘요. */
export function onQuickMemoSaved(listener: (memo: PendingQuickMemo) => void): Subscription {
  const sub = native?.addListener?.('onQuickMemoSaved', (e) => {
    const id = e.id?.trim();
    const text = e.text?.trim();
    if (!id || !text) return;
    listener({ id, text, createdAt: e.createdAt ?? new Date().toISOString() });
  });
  return sub ?? { remove() {} };
}

/**
 * 음성·동영상 파일(m4a, mp3, aac, ogg, mp4 등)을 16kHz 모노 16비트 WAV로 바꿔요(OS 디코더).
 * input: content:// 또는 file:// 주소, output: file:// 주소. 소리 길이(ms)를 돌려줘요.
 */
export async function decodeToWav(input: string, output: string): Promise<number> {
  if (!native) throw new Error('이 앱 버전에서는 파일을 가져올 수 없어요. 새 APK를 깔아 주세요.');
  return native.decodeToWav(input, output);
}
