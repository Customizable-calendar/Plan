import { isWrongLanguage } from '@noteapp/extractor';
import * as DocumentPicker from 'expo-document-picker';
import { Platform } from 'react-native';

import { SttError } from './errors';
import { wavHeader } from './recordings';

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
    prompt?: string;
  }): Promise<{
    result: string;
    segments: { text: string; t0: number; t1: number }[];
  }>;
  /** 화자 구분(초 단위 구간). 이 기능이 없는 옛 데스크톱 앱에는 없어요. */
  findSpeakers?(input: {
    pcm: Uint8Array;
    speakers?: number;
  }): Promise<{ start: number; end: number; speaker: number }[]>;
  release(): Promise<void>;
  onDownloadProgress(listener: (event: { modelId: string; ratio: number }) => void): () => void;
}

interface DesktopWindow {
  noteappDesktop?: {
    isDesktop?: boolean;
    platform?: string;
    stt?: DesktopSttBridge;
    /** 받아쓰기 소리 보관(userData/stt/recordings). 이 기능이 없는 옛 데스크톱 앱에는 없어요. */
    audio?: DesktopAudioBridge;
  };
}

export interface DesktopAudioBridge {
  save(id: string, pcm: Uint8Array): Promise<void>;
  read(id: string): Promise<Uint8Array | null>;
  list(): Promise<{ id: string; bytes: number }[]>;
  delete(id?: string): Promise<void>;
}

export function desktopAudioBridge(): DesktopAudioBridge | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  return (window as unknown as DesktopWindow).noteappDesktop?.audio ?? null;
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

/**
 * 연속 위상 + 저역통과(안티앨리어싱) 리샘플러.
 * Windows PC 마이크(48kHz)를 16kHz로 줄일 때 이웃 샘플을 평균 내 고주파 자음 뭉개짐과 버퍼 경계 잡음을 없애요.
 */
function createPcm16Resampler(inputRate: number) {
  const step = inputRate / TARGET_SAMPLE_RATE;
  const smooth = Math.max(1, Math.min(8, Math.floor(step)));
  const win = new Float32Array(smooth);
  let winIdx = 0;
  let winCount = 0;
  let winSum = 0;
  let phase = 0;
  let lastSample = 0;
  let hasLast = false;

  return (input: Float32Array): Uint8Array => {
    const out: number[] = [];
    for (let i = 0; i < input.length; i += 1) {
      const raw = input[i]!;
      winSum += raw - win[winIdx]!;
      win[winIdx] = raw;
      winIdx = (winIdx + 1) % smooth;
      if (winCount < smooth) winCount += 1;
      const filtered = winSum / winCount;

      while (phase <= 0) {
        const sample = hasLast ? lastSample + (filtered - lastSample) * (1 + phase) : filtered;
        const clamped = Math.max(-1, Math.min(1, sample));
        out.push(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767));
        phase += step;
      }
      phase -= 1;
      lastSample = filtered;
      hasLast = true;
    }
    const buf = new ArrayBuffer(out.length * 2);
    const view = new DataView(buf);
    for (let i = 0; i < out.length; i += 1) {
      view.setInt16(i * 2, out[i]!, true);
    }
    return new Uint8Array(buf);
  };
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

  const resample = createPcm16Resampler(ctx.sampleRate);
  let open = true;
  processor.onaudioprocess = (event) => {
    if (!open) return;
    const mono = event.inputBuffer.getChannelData(0);
    const pcm = resample(mono);
    if (pcm.byteLength > 0) onBytes(pcm);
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
    transcribeData(pcm: ArrayBuffer, options?: { prompt?: string }) {
      let aborted = false;
      const run = (lang: 'ko' | 'auto') =>
        bridge.transcribePcm({
          modelId,
          pcm: new Uint8Array(pcm),
          sampleRate: TARGET_SAMPLE_RATE,
          language: lang,
          ...(options?.prompt ? { prompt: options.prompt } : {}),
        });
      const promise = run(language)
        // 언어 자동(영어 섞어 말하기)에서 한국어를 중국어·일본어 등으로 잘못 알아들으면 한국어로 다시 받아써요.
        .then((res) =>
          language === 'auto' && !aborted && isWrongLanguage(res.result) ? run('ko') : res,
        )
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

// 받아쓴 소리는 마지막 하나만 메모리에 둬서 다시 듣기와 화자 나누기에 써요(3시간이면 340MB쯤).
// "녹음 원본 남기기"를 켜면 이 PC에도 WAV로 남겨서, 앱을 다시 열어도 불러와요(apps/desktop/src/audio.ts).
/** 데스크톱 소리 키 앞머리. 노트의 recordingId 칸에 같이 둬서 휴대폰 녹음 id(숫자)와 구분해요. */
export const DESKTOP_AUDIO_PREFIX = 'desktop-audio-';

let keptAudio: { key: string; pcm: Uint8Array; url?: string } | null = null;
let keptSeq = 0;

/** 소리를 메모리에 두고 persist면 이 PC에도 남겨요. 받아쓰기 결과(audioKey)로 다시 찾아요. */
export function keepDesktopAudio(pcm: Uint8Array, persist = false): string {
  const key = `${DESKTOP_AUDIO_PREFIX}${Date.now()}-${++keptSeq}`;
  setKept(key, pcm);
  if (persist)
    void desktopAudioBridge()
      ?.save(key, pcm)
      .catch(() => {});
  return key;
}

function setKept(key: string, pcm: Uint8Array) {
  if (keptAudio?.url) URL.revokeObjectURL(keptAudio.url);
  keptAudio = { key, pcm };
}

/** 메모리에 없으면 이 PC에 남긴 소리를 불러와요. 없으면 undefined예요. */
export async function loadDesktopAudio(key: string | undefined): Promise<Uint8Array | undefined> {
  const kept = desktopAudio(key);
  if (kept || !key) return kept;
  const pcm = await desktopAudioBridge()
    ?.read(key)
    .catch(() => null);
  if (!pcm) return undefined;
  setKept(key, pcm);
  return pcm;
}

/** 메모리에 둔 소리를 재생할 주소(WAV blob URL). 없으면 null이에요. */
export function desktopAudioUrl(key: string | undefined): string | null {
  if (!key || keptAudio?.key !== key || typeof URL === 'undefined') return null;
  if (!keptAudio.url) {
    const { pcm } = keptAudio;
    const blob = new Blob([new Uint8Array(wavHeader(pcm.length)), pcm as Uint8Array<ArrayBuffer>], {
      type: 'audio/wav',
    });
    keptAudio.url = URL.createObjectURL(blob);
  }
  return keptAudio.url;
}

/** 메모리에 둔 소리. 다른 파일을 가져왔거나 앱을 다시 열었으면 없어요. */
export function desktopAudio(key: string | undefined): Uint8Array | undefined {
  return key && keptAudio?.key === key ? keptAudio.pcm : undefined;
}

/** 데스크톱에서 가져올 수 있는 파일 길이 한도(초). 녹음 한도(engine.ts MAX_SECONDS)와 같아요. */
const MAX_IMPORT_SECONDS = 3 * 60 * 60;

/** 여러 채널 소리를 하나로 섞어 16비트 리틀엔디안 PCM으로 바꿔요. */
export function toMonoPcm16(channels: readonly Float32Array[]): Uint8Array {
  const length = channels[0]?.length ?? 0;
  const out = new Uint8Array(length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[i] ?? 0;
    const v = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return out;
}

/**
 * 데스크톱에서 음성·동영상 파일(m4a, mp3, wav, mp4 등)을 골라 16kHz 모노 16비트 PCM으로 풀어요.
 * 고르지 않으면 null이에요. Chromium 디코더가 16kHz로 바로 풀어서 긴 파일도 메모리를 덜 써요.
 */
export async function pickDesktopAudio(): Promise<{ name: string; pcm: Uint8Array } | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ['audio/*', 'video/*'],
    multiple: false,
  });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (!asset) return null;
  const data = await (await fetch(asset.uri)).arrayBuffer();
  let decoded: AudioBuffer;
  try {
    // OfflineAudioContext의 decodeAudioData는 소리를 이 컨텍스트의 샘플레이트(16kHz)로 바꿔서 풀어요.
    decoded = await new OfflineAudioContext(1, 1, TARGET_SAMPLE_RATE).decodeAudioData(data);
  } catch (e) {
    throw new SttError('이 파일은 소리를 풀지 못했어요. m4a, mp3, wav, mp4 파일을 골라 주세요.', e);
  }
  if (decoded.duration > MAX_IMPORT_SECONDS) {
    throw new SttError('3시간이 넘는 파일은 아직 받아쓰지 못해요.');
  }
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
    decoded.getChannelData(i),
  );
  return { name: asset.name.replace(/\.[^.]+$/, ''), pcm: toMonoPcm16(channels) };
}
