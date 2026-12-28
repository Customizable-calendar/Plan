import { Platform } from 'react-native';

import { SttError } from './errors';

// Electron 데스크탑(window.noteappDesktop.stt)용 로컬 받아쓰기 어댑터예요.
// - 소리 캡처: Web Audio API로 PC 마이크와 Windows 시스템 소리(WASAPI loopback)를 16kHz 모노 16비트 PCM으로 섞어요.
// - 음성 인식: Electron 메인 프로세스의 sherpa-onnx-node(SenseVoice int8)에 IPC로 넘겨 오프라인으로 받아써요.

export interface DesktopModelStatus {
  id: string;
  downloaded: boolean;
  partial: number | null;
}

export interface DesktopSttBridge {
  isAvailable: boolean;
  listModels(): Promise<DesktopModelStatus[]>;
  downloadModel(modelId: string): Promise<void>;
  cancelDownload(modelId: string): Promise<void>;
  deleteModel(modelId: string): Promise<void>;
  transcribePcm(input: {
    modelId: string;
    pcm: Uint8Array;
    sampleRate?: number;
    language?: 'ko' | 'auto';
  }): Promise<{
    result: string;
    segments: { text: string; t0: number; t1: number }[];
  }>;
  release(): Promise<void>;
  onDownloadProgress(listener: (event: { modelId: string; ratio: number }) => void): () => void;
}

interface DesktopWindow {
  noteappDesktop?: {
    isDesktop?: boolean;
    platform?: string;
    stt?: DesktopSttBridge;
  };
}

export function desktopSttBridge(): DesktopSttBridge | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const stt = (window as unknown as DesktopWindow).noteappDesktop?.stt;
  return stt?.isAvailable ? stt : null;
}

/** Electron 데스크탑 오프라인 받아쓰기를 쓸 수 있는지 */
export const isDesktopSttAvailable = () => desktopSttBridge() !== null;

const readyModels = new Set<string>();

export function syncDesktopModelCache(list: readonly DesktopModelStatus[]): void {
  readyModels.clear();
  for (const item of list) {
    if (item.downloaded) readyModels.add(item.id);
  }
}

export function isDesktopModelDownloaded(modelId: string): boolean {
  return readyModels.has(modelId);
}

const TARGET_SAMPLE_RATE = 16_000;

/** 임의 샘플레이트(예: 48kHz)의 Float32 모노 오디오를 16kHz Int16LE PCM 바이트로 바꿔요. */
function downsampleToPcm16(input: Float32Array, inputRate: number): Uint8Array {
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const buf = new ArrayBuffer(outLength * 2);
  const view = new DataView(buf);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    const sample = input[lo]! * (1 - frac) + input[hi]! * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(i * 2, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
  }
  return new Uint8Array(buf);
}

/**
 * PC 마이크(및 선택 시 PC 시스템 사운드)를 열어 16kHz 모노 16비트 PCM으로 넘겨요.
 * 돌려준 함수로 마이크·시스템 소리 캡처를 닫아요.
 */
export async function openDesktopMic(
  withSystemAudio: boolean,
  onBytes: (bytes: Uint8Array) => void,
): Promise<() => Promise<void>> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new SttError('이 환경에서는 마이크를 열 수 없어요.');
  }

  let micStream: MediaStream | null = null;
  let micError: unknown = null;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch {
    // 일부 Windows 마이크 드라이버는 세부 제약(channelCount 등)을 거부해 기본 오디오로 한 번 더 시도해요.
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (e) {
      micError = e;
    }
  }

  let systemStream: MediaStream | null = null;
  if (withSystemAudio && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
      });
      // 비디오 트랙은 쓰지 않으므로 바로 꺼서 CPU·메모리를 아껴요.
      for (const track of display.getVideoTracks()) track.stop();
      if (display.getAudioTracks().length > 0) {
        systemStream = display;
      }
    } catch {
      // 시스템 소리를 못 잡으면 마이크만으로 자연스럽게 이어 가요.
      systemStream = null;
    }
  }

  // 마이크도 없고 시스템 소리도 못 잡았을 때만 오류를 알려요(마이크 없는 PC에서도 시스템 소리 단독 녹음 가능).
  if (!micStream && !systemStream) {
    const name = micError instanceof Error ? micError.name : '';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new SttError(
        'PC에 연결된 마이크를 찾지 못했어요. 마이크를 연결하거나 PC 소리도 같이 녹음을 켜 보세요.',
        micError,
      );
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      throw new SttError(
        '다른 앱이 마이크를 사용 중이어서 열지 못했어요. 다른 녹음·회의 앱을 확인해 주세요.',
        micError,
      );
    }
    throw new SttError(
      '마이크 권한을 허용해 주세요. PC에 연결된 마이크도 확인해 주세요.',
      micError,
    );
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    for (const t of micStream?.getTracks() ?? []) t.stop();
    for (const t of systemStream?.getTracks() ?? []) t.stop();
    throw new SttError('오디오 처리기를 열지 못했어요.');
  }

  const ctx = new AudioCtx();
  const mixer = ctx.createGain();
  mixer.gain.value = 1;

  let micSource: MediaStreamAudioSourceNode | null = null;
  if (micStream) {
    micSource = ctx.createMediaStreamSource(micStream);
    micSource.connect(mixer);
  }

  let sysSource: MediaStreamAudioSourceNode | null = null;
  if (systemStream) {
    sysSource = ctx.createMediaStreamSource(systemStream);
    sysSource.connect(mixer);
  }

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  // 스피커로 내 목소리가 되울리지 않게 출력 게인은 0으로 둬요.
  const mute = ctx.createGain();
  mute.gain.value = 0;

  let open = true;
  processor.onaudioprocess = (event) => {
    if (!open) return;
    const mono = event.inputBuffer.getChannelData(0);
    onBytes(downsampleToPcm16(mono, ctx.sampleRate));
  };

  mixer.connect(processor);
  processor.connect(mute);
  mute.connect(ctx.destination);

  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }

  return async () => {
    if (!open) return;
    open = false;
    processor.onaudioprocess = null;
    try {
      micSource?.disconnect();
      sysSource?.disconnect();
      mixer.disconnect();
      processor.disconnect();
      mute.disconnect();
    } catch {
      // 이미 끊겼어요.
    }
    for (const t of micStream?.getTracks() ?? []) t.stop();
    for (const t of systemStream?.getTracks() ?? []) t.stop();
    await ctx.close().catch(() => {});
  };
}

/** Electron 메인 프로세스 STT를 engine.ts의 WhisperContext 모양으로 감싸요. */
export function openDesktopContext(modelId: string, language: 'ko' | 'auto') {
  const bridge = desktopSttBridge();
  if (!bridge) throw new SttError('데스크탑 음성 인식 모듈을 찾지 못했어요.');
  return {
    transcribeData(pcm: ArrayBuffer) {
      let aborted = false;
      const promise = bridge
        .transcribePcm({
          modelId,
          pcm: new Uint8Array(pcm),
          sampleRate: TARGET_SAMPLE_RATE,
          language,
        })
        .then((res) =>
          aborted
            ? { result: '', segments: [], isAborted: true }
            : { result: res.result, segments: res.segments, isAborted: false },
        );
      return {
        stop: async () => {
          aborted = true;
        },
        promise,
      };
    },
    async release() {
      await bridge.release().catch(() => {});
    },
  };
}
