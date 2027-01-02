import { type DomainGlossaryId, enhanceSpeechPcm, punctuateSpoken } from '@noteapp/extractor';
import { NativeModules, PermissionsAndroid, Platform, TurboModuleRegistry } from 'react-native';

import { FileMode } from 'expo-file-system';

import {
  BYTES_PER_SECOND,
  type Chunk,
  type ChunkerOptions,
  createChunker,
  levelOf,
  rmsOf,
  SAMPLE_RATE,
  SILENT_RMS,
} from './chunker';
import { SttError } from './errors';
import { isDownloaded, modelFile, PREVIEW_MODEL, type SttModel } from './models';
import {
  listRecordings,
  type Recording,
  type RecordingWriter,
  removeRecording,
  startRecordingFile,
  WAV_HEADER_BYTES,
} from './recordings';
import { clearSession, leftover, type SavedChunk, saveChunk, saveSegments } from './session';
import { cutAtGap, keepSpeech } from './speech';
import { cleanSegment, type PreviewSegment, promptFor, settledCount, UNCLEAR } from './text';
import { spellEnglish, spellingsFor } from './english';
import { denoiseRecordingToTempFile, type DenoisedTemp } from './denoiser';
import { cloudTranscribeJob } from './cloud';
import {
  isDesktopSttAvailable,
  keepDesktopAudio,
  openDesktopContext,
  openDesktopMic,
} from './desktop';
import { openSenseVoice } from './sensevoice';
import { prepareVad, releaseVad, speechIn } from './vad';
import {
  requestSystemAudio,
  setKeepAliveMode,
  startKeepAlive,
  startSystemAudio,
  stopKeepAlive,
} from '@/modules/stt-native';

// 기기 안에서 받아써요(whisper.rn = whisper.cpp). 소리는 기기 밖으로 나가지 않아요.
// 네이티브 모듈이라 Expo Go에는 없어요. 개발 빌드(EAS)에서만 돌아요.
// 그래서 라이브러리는 쓸 때 불러오고(require), 없으면 isSttAvailable()이 false예요.

/** 밀린 조각이 이만큼 이하면 후보 여러 개를 비교해서(beam search) 더 정확하게 받아써요. */
const BEAM_BACKLOG = 1;
/** 실시간 녹음 중 iOS에서 쓰는 후보 수예요. */
const BEAM_SIZE = 2;
/** 2단계 정밀 보정이나 파일 다시 받아쓰기에서 쓰는 후보 수예요. Android도 후보 탐색을 켜 정확도를 높여요. */
const OFFLINE_BEAM_SIZE = Platform.OS === 'ios' ? 4 : 3;
/** 미리 받아쓰기(회색 글) 사이에 쉬는 시간. 폰이 쉴 틈을 줘요. */
const PREVIEW_EVERY_MS = 2000;
/** SenseVoice는 들어온 길이만큼만 빠르게 계산해서 회색 글을 더 자주 갱신해도 부담이 적어요. */
const FAST_PREVIEW_EVERY_MS = 800;

/** SenseVoice는 30초 패딩 없이 들어온 만큼만 계산해서 더 짧은 조각으로 바로 확정해요. */
const chunkerOptionsFor = (model: SttModel): ChunkerOptions | undefined => {
  if (model.engine === 'sensevoice') {
    return { minSeconds: 8, earlyMinSeconds: 3, longPauseSeconds: 0.8 };
  }
  // 데스크탑 Whisper(GPU 가속)는 문맥을 충분히 주면서도 5~10초 단위로 빠르게 결과를 보여 줘요.
  if (isDesktopSttAvailable()) {
    return { minSeconds: 10, earlyMinSeconds: 5, longPauseSeconds: 0.9 };
  }
  return undefined;
};

/**
 * 저장된 녹음을 오프라인으로 다시 받아쓸 때의 조각 설정이에요.
 * Whisper는 짧은 조각도 항상 30초 인코더 전체를 돌리므로, 30초 창에 가깝게 묶어 인코더 호출 수를 줄여요.
 */
const offlineChunkerOptionsFor = (model: SttModel): ChunkerOptions | undefined =>
  model.engine === 'whisper'
    ? { minSeconds: 24, earlyMinSeconds: 20, longPauseSeconds: 1.0 }
    : chunkerOptionsFor(model);

/** 이 길이(초) 이하 녹음은 Whisper 30초 창 하나에 그대로 들어가므로 별도 분할·VAD 없이 한 번에 처리해요. */
const SHORT_WHISPER_SECONDS = 28;

/**
 * 한 번에 녹음할 수 있는 최대 길이. 녹음 형식은 whisper가 받는 16kHz 모노 16비트 PCM이에요.
 * 20~30초 조각마다 받아써서 메모리는 조각 하나(약 1MB)만큼만 써요.
 */
export const MAX_SECONDS = 3 * 60 * 60;

interface LiveAudioStream {
  init(options: {
    sampleRate: number;
    channels: number;
    bitsPerSample: number;
    audioSource?: number;
    bufferSize?: number;
    wavFile: string;
  }): void;
  start(): void;
  stop(): Promise<void> | void;
  on(event: 'data', callback: (base64: string) => void): { remove(): void } | void;
}

// whisper.rn에서 쓰는 것만 적었어요(0.7.4). 라이브러리 타입을 그대로 불러오면
// 'react-native' 조건 때문에 라이브러리 src까지 타입 검사해서 오류가 나요.
interface WhisperResult {
  result: string;
  segments: { text: string; t0: number; t1: number }[];
  isAborted: boolean;
}
interface WhisperContext {
  transcribeData(
    pcm: ArrayBuffer,
    options: {
      language: string;
      prompt?: string;
      beamSize?: number;
      bestOf?: number;
      temperatureInc?: number;
      maxThreads?: number;
      onProgress?: (percent: number) => void;
    },
  ): { stop(): Promise<void>; promise: Promise<WhisperResult> };
  release(): Promise<void>;
}
interface WhisperModule {
  initWhisper(options: {
    filePath: string;
    useGpu?: boolean;
    useFlashAttn?: boolean;
  }): Promise<WhisperContext>;
}

export interface SttSegment {
  text: string;
  /** 녹음 시작부터 ms */
  startMs: number;
  endMs: number;
  /** 화자 구분을 했으면 말한 사람(0부터, speakers.ts) */
  speaker?: number;
}

export interface SttResult {
  text: string;
  segments: SttSegment[];
  durationMs: number;
  /** 녹음 원본을 남겼으면 그 녹음 id(recordings.ts) */
  recordingId?: string;
  /** 데스크톱에서 가져온 파일 소리를 메모리에 뒀으면 그 키(desktop.ts desktopAudio). 화자 나누기에 써요. */
  audioKey?: string;
  /** 실제로 최종 결과를 만든 모델 id (2단계 정밀 보정 시 정밀 모델 id, 클라우드면 'cloud') */
  modelId?: SttModel['id'] | 'cloud';
}

export interface DictationOptions {
  /** 사용자가 자주 쓰는 말(진행 중 일정·사람 카드·해시태그·문서 제목 등). 예시로 줘서 더 맞게 받아써요. */
  words?: string[];
  /** 사용자가 고른 전문 분야 용어팩(개발, 비즈니스, 의료, 공학). 프롬프트와 철자 치환에 같이 써요. */
  domains?: DomainGlossaryId[];
  /** 녹음 원본을 WAV로 이 기기에 남길지(recordings.ts) */
  keepAudio?: boolean;
  /**
   * 2단계 온디바이스 정밀 보정 모델(예: SenseVoice로 실시간 녹음 → 끝나면 turbo-ko로 자동 재전사).
   * keepAudio가 꺼져 있으면 정밀 보정용 임시 WAV는 끝나자마자 자동으로 지워요.
   */
  refineModel?: SttModel;
  /** 정밀 보정·파일 재전사 전에 GTCRN 신경망 잡음 제거를 돌릴지 */
  denoise?: boolean;
  /** 오프라인 정밀 보정 시 Android에서도 beam search를 켤지 */
  highAccuracy?: boolean;
  /** 폰에서 나는 소리도 같이 녹음할지(마이크와 섞어요, Android 10+, 화면 공유 허락 필요) */
  systemAudio?: boolean;
  /**
   * 끝나면 녹음을 팀 서버(Gemini)로 보내 다시 받아쓸지(cloud.ts). refineModel 대신 써요.
   * 이때만 소리가 기기 밖으로 나가요.
   */
  cloud?: boolean;
}

export interface TranscribeJob {
  /** 받아쓰기가 끝나면 결과, 중간에 취소하면 null이에요. */
  promise: Promise<SttResult | null>;
  /** 진행 중인 받아쓰기를 바로 멈춰요. */
  cancel(): Promise<void>;
}

export interface Dictation {
  /** 녹음한 길이(초) */
  seconds(): number;
  /** 지금까지 받아쓴 글. 말하는 동안 조각(20~30초)마다 늘어나요. */
  partial(): string;
  /** 아직 조각이 안 된 말을 미리 받아쓴 글. 조각을 받아쓰면 partial로 넘어가요. */
  preview(): string;
  /** 녹음은 됐지만 아직 못 받아쓴 조각 수 */
  backlog(): number;
  /** 지금 들어오는 소리 크기 0~1 (막대로 보여 줘요) */
  level(): number;
  /** 잠시 멈춤. 멈춘 동안 들어온 소리는 버리고 녹음 시간에도 안 세요. */
  pause(): void;
  resume(): void;
  paused(): boolean;
  /** 녹음을 끝내고 남은 조각을 빠르게 받아써요. onProgress는 0~1 */
  finish(onProgress?: (ratio: number) => void): Promise<SttResult>;
  /** 녹음이 끝난 뒤 뒤에서 정밀 보정(2단계)을 돌릴 수 있는지 */
  canRefine(): boolean;
  /** 녹음 결과 화면을 먼저 보여 준 상태에서 뒤에서 정밀 모델로 다시 받아써요. */
  refine(onProgress?: (ratio: number) => void): TranscribeJob | null;
  /** 정밀 보정을 하지 않을 때 임시로 남긴 녹음 파일을 지워요. */
  discardRefine(): void;
  /** 녹음을 버려요 */
  cancel(): Promise<void>;
}

export function isSttAvailable(): boolean {
  if (Platform.OS === 'web') return isDesktopSttAvailable();
  return TurboModuleRegistry.get('RNWhisper') != null && NativeModules.RNLiveAudioStream != null;
}

function ensureAvailable() {
  if (!isSttAvailable())
    throw new SttError('받아쓰기는 개발 빌드에서만 돼요. Expo Go에는 음성 인식 모듈이 없어요.');
}

// 모델은 한 번 열면 계속 띄워 둬요(여는 데 몇 초 걸려요). 받아쓰기 화면을 열 때 미리 열고
// (prewarmStt), 아무도 안 쓴 채로 IDLE_RELEASE_MS가 지나면 닫아서 메모리를 돌려줘요.
const IDLE_RELEASE_MS = 3 * 60_000;

let loaded: { id: string; context: Promise<WhisperContext> } | null = null;

// "영어 섞어 말해요"(recordings.ts). 켜면 whisper는 영어 낱말을 영어로 적은 예시를 받고,
// 받아쓴 글의 한글 소리 영어를 더 넓은 용어팩으로 철자로 바꿔요(english.ts).
// 알아듣는 언어는 켜도 끄도 한국어로 둬요. 언어 자동(auto)은 한국어를 중국어·일본어로
// 잘못 알아들을 때가 있어서, 받아쓴 글은 한글·영어·숫자만 나오게 해요.
let mixedEnglish = false;

/** 받아쓰기 화면이 설정을 읽으면 불러요. 다음에 여는 모델과 다음 녹음부터 적용돼요. */
export function setMixedEnglish(on: boolean): void {
  mixedEnglish = on;
}
let users = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function cancelIdleRelease() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

function scheduleIdleRelease() {
  cancelIdleRelease();
  if (users > 0 || !loaded) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (users === 0) void releaseStt();
  }, IDLE_RELEASE_MS);
}

/** 받아쓰는 동안 모델을 잡아 둬요. 돌려준 함수를 부르면 놓아요(여러 번 불러도 한 번만). */
function hold(): () => void {
  users++;
  cancelIdleRelease();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    users--;
    scheduleIdleRelease();
  };
}

async function openContext(model: SttModel): Promise<WhisperContext> {
  if (isDesktopSttAvailable()) {
    return openDesktopContext(model.id, 'ko');
  }
  // sherpa-onnx 모델(SenseVoice)은 whisper.rn 컨텍스트와 같은 모양으로 감싸서 나머지는 똑같이 써요(sensevoice.ts).
  if (model.engine === 'sensevoice') {
    try {
      return await openSenseVoice(model, 'ko');
    } catch (e) {
      if (e instanceof SttError) throw e;
      throw new SttError(`${model.label} 모델을 열지 못했어요. 모델을 지우고 다시 받아 주세요.`, e);
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { initWhisper } = require('whisper.rn/index') as WhisperModule;
  const filePath = modelFile(model).uri;
  // iOS는 GPU(Metal)로 돌아서 flash attention을 켜면 더 빨라요. Android는 whisper.rn이 CPU로만
  // 돌리고, 라이브러리도 GPU가 있을 때만 권해서 꺼 둬요.
  const fast = Platform.OS === 'ios';
  try {
    return await initWhisper({ filePath, useGpu: true, useFlashAttn: fast });
  } catch (e) {
    if (!fast)
      throw new SttError('음성 인식 모델을 열지 못했어요. 모델을 지우고 다시 받아 주세요.', e);
  }
  // 빠른 설정으로 못 여는 기기면 기본 설정으로 다시 열어요.
  try {
    return await initWhisper({ filePath });
  } catch (e) {
    throw new SttError('음성 인식 모델을 열지 못했어요. 모델을 지우고 다시 받아 주세요.', e);
  }
}

/** 모델을 열어요. 이미 열었거나 여는 중이면 그걸 같이 써요(두 번 열지 않아요). */
function contextFor(model: SttModel): Promise<WhisperContext> {
  const key = model.id;
  if (loaded?.id === key) return loaded.context;
  const previous = loaded?.context;
  const context = (async () => {
    await previous?.then((c) => c.release()).catch(() => {});
    return openContext(model);
  })();
  const entry = { id: key, context };
  loaded = entry;
  context.catch(() => {
    if (loaded === entry) loaded = null; // 다음에 다시 열어 보게 해요
  });
  return context;
}

// ── 미리 받아쓰기(회색 글)만 하는 모델 ──
// 무거운 모델(turbo-ko)로 2초마다 회색 글까지 돌리면 매번 30초 인코더가 돌아 CPU가 밀려요.
// 그래서 회색 글은 가벼운 whisper base(60MB)가 따로 맡고, base가 없으면 회색 글을 생략해요.
let previewLoaded: { id: string; context: Promise<WhisperContext> } | null = null;

/** turbo-ko처럼 무거운 모델은 미리 받아쓰기에 직접 쓰지 않고 가벼운 모델로 분리해요. */
const isHeavyModel = (model: SttModel) =>
  model.id !== PREVIEW_MODEL.id && model.engine !== 'sensevoice';

function previewModelFor(main: SttModel): SttModel | null {
  if (!isHeavyModel(main)) return null;
  return isDownloaded(PREVIEW_MODEL) ? PREVIEW_MODEL : null;
}

/** main으로 받아쓸 때 회색 글을 맡을 컨텍스트. undefined: main이 같이 해요, null: 회색 글 없어요 */
function previewContextFor(main: SttModel): Promise<WhisperContext> | null | undefined {
  if (!isHeavyModel(main)) return undefined;
  const model = previewModelFor(main);
  if (!model) return null;
  if (previewLoaded?.id === model.id) return previewLoaded.context;
  const previous = previewLoaded?.context;
  const context = (async () => {
    await previous?.then((c) => c.release()).catch(() => {});
    return openContext(model);
  })();
  const entry = { id: model.id, context };
  previewLoaded = entry;
  context.catch(() => {
    if (previewLoaded === entry) previewLoaded = null;
  });
  return context;
}

/**
 * 받아쓰기 화면을 열 때 모델과 말소리 감지를 미리 띄워 둬요. 녹음 버튼을 누르면 바로 받아써요.
 * 안 쓰면 몇 분 뒤 알아서 닫아요. 못 열면 조용히 넘어가고, 녹음할 때 다시 열면서 알려 줘요.
 */
export function prewarmStt(model: SttModel): void {
  if (!isSttAvailable() || !isDownloaded(model)) return;
  contextFor(model).catch(() => {});
  previewContextFor(model)?.catch(() => {});
  prepareVad();
  scheduleIdleRelease();
}

async function askMicrophone() {
  if (Platform.OS !== 'android') return; // iOS는 녹음을 시작할 때 시스템이 물어봐요(app.json 문구).
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (result !== PermissionsAndroid.RESULTS.GRANTED)
    throw new SttError('마이크 권한이 없어요. 설정에서 마이크를 허용해 주세요.');
}

/** 녹음 중 알림(화면이 꺼져도 녹음을 이어 가요). Android 13부터는 알림 권한을 물어봐요. 안 줘도 녹음은 돼요. */
async function askNotifications() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  try {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // 알림 없이도 녹음은 돼요.
  }
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const toArrayBuffer = (bytes: Uint8Array) =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** 새로 들어온 구간에 말소리 수준의 음량이 한 프레임(약 0.13초)이라도 있는지 확인해요. */
function hasAudibleSpeech(bytes: Uint8Array): boolean {
  const step = 4096;
  for (let at = 0; at < bytes.length; at += step) {
    if (rmsOf(bytes.subarray(at, Math.min(bytes.length, at + step))) >= SILENT_RMS) return true;
  }
  return false;
}

/** whisper 조각들을 다듬어요. 앞 글(previous)과 같은 문장은 빼요. 끝 시각은 받은 소리 안으로 맞춰요. */
function previewSegments(
  result: WhisperResult,
  windowMs: number,
  previous?: string,
): PreviewSegment[] {
  const out: PreviewSegment[] = [];
  for (const s of result.segments) {
    const text = cleanSegment(s.text, out[out.length - 1]?.text ?? previous);
    // whisper.cpp 시간 단위는 10ms예요.
    if (text) out.push({ text, endMs: Math.min(s.t1 * 10, windowMs) });
  }
  return out;
}

/**
 * 조각을 말소리만 남게 다듬어요(VAD). 받아쓸 게 없으면 null이에요.
 * - VAD가 말소리를 찾으면 그 부분만 남겨요(sure: 말이 있었다고 확실해요).
 * - VAD를 못 쓰거나 말소리를 못 찾았어도, 소리 크기로 조용하지 않은 조각이면 통째로 받아써요.
 *   작게 말하거나 VAD가 놓친 말을 버리지 않게요. 조용한 조각만 건너뛰어요(없는 말을 지어내지 않게).
 */
async function speechOnly(
  chunk: Chunk,
): Promise<{ pcm: Uint8Array; offsetMs: number; sure: boolean } | null> {
  // 하이패스 필터 + 말소리 음량 정규화를 먼저 적용해 작은 목소리도 VAD·STT가 잘 잡아요.
  const enhanced = enhanceSpeechPcm(chunk.pcm);
  const spans = await speechIn(enhanced);
  if (spans !== null && spans.length > 0) {
    const kept = keepSpeech(enhanced, chunk.offsetMs, spans);
    if (kept) return { ...kept, sure: true };
  }
  return chunk.silent ? null : { pcm: enhanced, offsetMs: chunk.offsetMs, sure: false };
}

/** 30초가 되도록 쉬는 곳이 없을 때 말소리 감지로 말이 끊기지 않는 곳을 찾아요. */
async function findGap(pcm: Uint8Array, minBytes: number): Promise<number | null> {
  const spans = await speechIn(enhanceSpeechPcm(pcm));
  return spans === null ? null : cutAtGap(spans, pcm.length, minBytes);
}

function resultOf(segments: SttSegment[], durationMs: number): SttResult {
  return {
    // 부호가 빠진 곳에 마침표·물음표를 찍고 문장마다 줄을 나눠요. 카드도 이 글에서 찾아요.
    text: punctuateSpoken(segments.map((s) => s.text).join(' ')),
    segments,
    durationMs,
  };
}

/** 조각을 넣을 때 같이 주는 것. 문장으로 못 알아들었을 때 써요. */
interface ChunkExtra {
  /** 녹음하는 동안 이 조각을 미리 받아써서 보여 준 글 */
  hint?: string;
  /** VAD가 말소리를 찾았는지. false면(소리 크기로만 넣은 조각) 못 알아들어도 자리를 안 남겨요. */
  sure?: boolean;
}

/**
 * 조각을 하나씩 차례로 받아써요. 녹음하는 동안에도 뒤에서 계속 돌아요.
 * 받아쓴 조각은 글을 기기에 적고 소리 파일을 지워요.
 */
function createTranscriber(
  context: Promise<WhisperContext>,
  segments: SttSegment[],
  words: string[] = [],
  /** 회색 글만 맡는 컨텍스트. undefined면 context가 같이 하고, null이면 회색 글을 안 만들어요. */
  previewContext?: Promise<WhisperContext> | null,
  /** 회색 글이 다른 네이티브 엔진(sherpa vs whisper)인지. 같은 CPU 엔진이면 조각 처리 중엔 쉬어요. */
  concurrentPreview = false,
  /** 오프라인 정밀 보정/재전사 모드. Android에서도 beam search를 켜 정확도를 높여요. */
  highAccuracy = false,
  /** 선택한 전문 분야 용어팩 */
  domains: readonly DomainGlossaryId[] = [],
) {
  // 녹음을 시작할 때의 설정으로 정해요(중간에 바꿔도 이 녹음은 그대로).
  const mixed = mixedEnglish;
  const spellings = spellingsFor(words, mixed, domains);
  const spell = (text: string) => spellEnglish(text, spellings);
  const separatePreview = concurrentPreview && previewContext != null;
  let chain: Promise<void> = Promise.resolve();
  // 미리 받아쓰기는 조각이 없을 때만 돌고, 조각이 오면 멈춰요(CPU 경합을 막아요).
  let previewJob: { stop(): Promise<void> } | null = null;
  let previewDone: Promise<unknown> = Promise.resolve();
  let queued = 0;
  let done = 0;
  let inChunk = 0; // 지금 조각 진행 0~1
  let failure: unknown = null;
  let cancelled = false;
  let running: { stop(): Promise<void> } | null = null;

  /** 조각 하나를 받아써서 다듬은 덩어리. 그만두면(취소) null */
  const transcribeOnce = async (
    chunk: SavedChunk,
    bytes: Uint8Array,
    withPrompt: boolean,
  ): Promise<SttSegment[] | null> => {
    // 실시간 녹음 중 Android(CPU)는 greedy(후보 1개)로 지연을 줄이고,
    // 백그라운드 정밀 보정(highAccuracy)에서는 Android도 beam search를 켜 문장·고유명사 정확도를 높여요.
    const beamSize = highAccuracy
      ? OFFLINE_BEAM_SIZE
      : Platform.OS === 'ios' && queued - done <= BEAM_BACKLOG
        ? BEAM_SIZE
        : undefined;
    const job = (await context).transcribeData(toArrayBuffer(bytes), {
      language: 'ko',
      // 앞에서 받아쓴 글 끝을 같이 줘서 조각이 바뀌어도 말이 이어지게 해요.
      ...(withPrompt
        ? {
            prompt: promptFor(
              segments.map((s) => s.text),
              words,
              mixed,
              domains,
            ),
          }
        : {}),
      bestOf: 1,
      temperatureInc: 0,
      ...(Platform.OS === 'android' ? { maxThreads: 4 } : {}),
      ...(beamSize ? { beamSize } : {}),
      onProgress: (p) => (inChunk = p / 100),
    });
    running = job;
    const result = await job.promise;
    running = null;
    if (result.isAborted || cancelled) return null;
    const chunkEndMs = chunk.offsetMs + Math.round((bytes.length / BYTES_PER_SECOND) * 1000);
    const prevStartMs = segments[segments.length - 1]?.startMs ?? 0;
    const maxMs = Math.max(chunkEndMs, prevStartMs);
    let floorMs = Math.max(chunk.offsetMs, prevStartMs);
    const out: SttSegment[] = [];
    let previous = segments[segments.length - 1]?.text;
    for (const s of result.segments) {
      const text = spell(cleanSegment(s.text, previous));
      if (!text) continue;
      previous = text;
      // whisper.cpp 시간 단위는 10ms예요. 30초 패딩으로 조각 길이를 넘거나 앞 문장보다 뒤로 가는 시각을 보정해요.
      const startMs = Math.min(maxMs, Math.max(floorMs, chunk.offsetMs + Math.max(0, s.t0) * 10));
      const endMs = Math.min(maxMs, Math.max(startMs, chunk.offsetMs + Math.max(0, s.t1) * 10));
      floorMs = startMs;
      out.push({ text, startMs, endMs });
    }
    return out;
  };

  const run = async (saved: Promise<SavedChunk | null>, extra: ChunkExtra = {}) => {
    const chunk = await saved;
    if (!chunk) return; // 말소리가 없는 조각
    const bytes = await chunk.file.bytes();
    if (!separatePreview) {
      await previewJob?.stop().catch(() => {});
      await previewDone;
    }
    let found = await transcribeOnce(chunk, bytes, true);
    if (found === null) return;
    // 문장으로 못 알아들었으면 들은 걸 버리지 않아요.
    // 1) 예시 문장 없이 한 번 더(예시 때문에 빈 답이 나올 때가 있어요)
    if (found.length === 0) {
      found = await transcribeOnce(chunk, bytes, false);
      if (found === null) return;
    }
    const chunkEndMs = chunk.offsetMs + Math.round((bytes.length / BYTES_PER_SECOND) * 1000);
    const fallbackStartMs = Math.max(chunk.offsetMs, segments[segments.length - 1]?.startMs ?? 0);
    const fallbackEndMs = Math.max(fallbackStartMs, chunkEndMs);
    // 2) 녹음하는 동안 이 조각을 미리 받아써서 보여 준 글(회색 글)이 있으면 그걸 써요.
    if (found.length === 0 && extra.hint) {
      const text = spell(cleanSegment(extra.hint, segments[segments.length - 1]?.text));
      if (text) found = [{ text, startMs: fallbackStartMs, endMs: fallbackEndMs }];
    }
    // 3) 말소리는 확실히 있었는데 글이 안 나오면 자리를 남겨요. 시각이 남아서 원본을 다시 들어 볼 수 있어요.
    if (found.length === 0 && extra.sure !== false) {
      found = [{ text: UNCLEAR, startMs: fallbackStartMs, endMs: fallbackEndMs }];
    }
    segments.push(...found);
    await saveSegments(segments);
    chunk.file.delete();
  };

  const progress = () => (queued === 0 ? 1 : Math.min(1, (done + inChunk) / queued));

  return {
    /**
     * onDone: 이 조각을 다 받아쓰면(건너뛰어도) 불러요.
     * extra: 녹음 중 미리 받아쓴 글(hint), 말소리가 확실한지(sure). 못 알아들었을 때 써요.
     */
    add(saved: Promise<SavedChunk | null>, onDone?: () => void, extra?: ChunkExtra) {
      queued++;
      saved.catch(() => {});
      chain = chain.then(async () => {
        if (failure || cancelled) return;
        inChunk = 0;
        try {
          await run(saved, extra);
        } catch (e) {
          failure = e;
        } finally {
          done++;
          onDone?.();
        }
      });
    },
    backlog: () => queued - done,
    /**
     * 아직 조각이 안 된 소리를 빠르게(후보 하나로) 받아써 봐요. 기기에 적지 않아요.
     * before: 이 소리 바로 앞에서 미리 받아써서 고정한 글. 받아쓴 글 끝과 같이 예시로 줘요.
     * 받아쓸 조각이 있거나 이미 돌고 있으면 null이에요.
     */
    async preview(pcm: Uint8Array, before: string[]): Promise<PreviewSegment[] | null> {
      if (previewContext === null) return null;
      const busy = () => cancelled || previewJob !== null || (!separatePreview && queued > done);
      if (busy()) return null;
      const ctx = await (previewContext ?? context);
      if (busy()) return null;
      try {
        const previous = [...segments.map((s) => s.text), ...before];
        const enhanced = enhanceSpeechPcm(pcm);
        const job = ctx.transcribeData(toArrayBuffer(enhanced), {
          language: 'ko',
          prompt: promptFor(previous, words, mixed, domains),
          // 미리보기는 후보 1개(greedy), 온도 재시도 없음으로 가장 빠르게 돌려요.
          bestOf: 1,
          temperatureInc: 0,
          ...(Platform.OS === 'android' ? { maxThreads: 4 } : {}),
        });
        previewJob = job;
        previewDone = job.promise.catch(() => {});
        const result = await job.promise;
        if (result.isAborted || cancelled) return null;
        const windowMs = (pcm.length / BYTES_PER_SECOND) * 1000;
        return previewSegments(result, windowMs, previous[previous.length - 1]).map((p) => ({
          ...p,
          text: spell(p.text),
        }));
      } catch {
        return null;
      } finally {
        previewJob = null;
      }
    },
    /** 넣은 조각을 다 받아쓸 때까지 기다려요. 실패했으면 던져요. */
    async idle(onProgress?: (ratio: number) => void) {
      const timer = onProgress ? setInterval(() => onProgress(progress()), 300) : null;
      try {
        await chain;
      } finally {
        if (timer) clearInterval(timer);
      }
      if (failure) {
        if (failure instanceof SttError) throw failure;
        throw new SttError(
          '받아쓰지 못했어요. 남은 녹음은 다음에 이어서 받아쓸 수 있어요.',
          failure,
        );
      }
    },
    async cancel() {
      cancelled = true;
      await previewJob?.stop().catch(() => {});
      await running?.stop().catch(() => {});
      await chain;
      await previewDone;
    },
  };
}

/** 마이크를 열어서 들어오는 소리(16kHz 모노 16비트 PCM)를 넘겨요. 돌려준 함수로 닫아요. */
function openMic(onBytes: (bytes: Uint8Array) => void): () => Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const audio = require('@fugood/react-native-audio-pcm-stream').default as LiveAudioStream;
  audio.init({
    sampleRate: SAMPLE_RATE,
    channels: 1,
    bitsPerSample: 16,
    audioSource: 6, // Android VOICE_RECOGNITION
    bufferSize: 4096,
    wavFile: '',
  });
  let open = true;
  const subscription = audio.on('data', (base64) => {
    if (open) onBytes(decodeBase64(base64));
  });
  audio.start();
  return async () => {
    if (!open) return;
    open = false;
    await audio.stop();
    subscription?.remove();
  };
}

/**
 * 폰 소리와 마이크를 섞어서 넘겨요(modules/stt-native). 중간에 멈추면 마이크만으로 이어 가요.
 * 녹음 알림이 떠 있고 화면 공유 허락을 받은 뒤에 불러요.
 */
function openSystemAudio(onBytes: (bytes: Uint8Array) => void): () => Promise<void> {
  let closeFallback: (() => Promise<void>) | null = null;
  let open = true;
  const stopSystem = startSystemAudio(
    true,
    (base64) => {
      if (open && !closeFallback) onBytes(decodeBase64(base64));
    },
    () => {
      if (!open || closeFallback) return;
      stopSystem();
      closeFallback = openMic(onBytes);
    },
  );
  return async () => {
    if (!open) return;
    open = false;
    stopSystem();
    await closeFallback?.();
  };
}

/**
 * 마이크 확인: 녹음하지 않고 소리 크기만 onLevel(0~1)로 계속 알려 줘요. 돌려준 함수로 멈춰요.
 * 받아쓰는 중에는 쓰지 마세요(마이크를 같이 써요).
 */
export async function testMicrophone(
  onLevel: (level: number) => void,
): Promise<() => Promise<void>> {
  ensureAvailable();
  if (isDesktopSttAvailable()) {
    return openDesktopMic(false, (bytes) => onLevel(levelOf(rmsOf(bytes))));
  }
  await askMicrophone();
  return openMic((bytes) => onLevel(levelOf(rmsOf(bytes))));
}

/** 녹음을 시작해요. 말하는 동안 조각마다 받아쓰고, 끝낼 때 finish()로 남은 걸 받아써요. */
export async function startDictation(
  model: SttModel,
  options: DictationOptions = {},
): Promise<Dictation> {
  ensureAvailable();
  if (!isDownloaded(model)) throw new SttError('먼저 음성 인식 모델을 받아 주세요.');
  const desktop = isDesktopSttAvailable();
  const release = hold();
  try {
    if (!desktop) {
      await askMicrophone();
      await askNotifications();
      // 폰 소리는 녹음마다 화면 공유 허락을 받아요(Android 규칙).
      if (options.systemAudio && !(await requestSystemAudio()))
        throw new SttError('화면 공유를 허락해야 폰 소리를 같이 녹음할 수 있어요.');
    }
  } catch (e) {
    release();
    throw e;
  }
  clearSession(); // 이어서 받아쓸 녹음이 있으면 화면에서 먼저 물어봐요.
  // 화면에서 미리 열어 뒀으면 그걸 써요. 아니면 녹음하는 동안 열어요.
  const contextReady = contextFor(model);
  contextReady.catch(() => {});
  const previewReady = previewContextFor(model);
  previewReady?.catch(() => {});
  prepareVad();

  const segments: SttSegment[] = [];
  const transcriber = createTranscriber(
    contextReady,
    segments,
    options.words,
    previewReady,
    model.engine !== PREVIEW_MODEL.engine,
    false,
    options.domains,
  );
  /** 여기(바이트)까지는 조각으로 받아써서 partial에 들어갔어요. */
  let confirmed = 0;
  const chunker = createChunker(
    (chunk) => {
      const start = Math.round((chunk.offsetMs / 1000) * BYTES_PER_SECOND);
      const end = start + chunk.pcm.length;
      // 이 조각을 녹음하는 동안 미리 받아써서 보여 준 글(회색 글). 못 알아들으면 이걸 남겨요.
      const hint = preview.base === start ? previewText(preview) : '';
      let sure = true;
      // 조용한 조각은 받아쓰지 않아요(없는 말을 지어내지 않게).
      const saved = speechOnly(chunk).then((kept) => {
        if (!kept) return null;
        sure = kept.sure;
        return saveChunk(kept.offsetMs, kept.pcm);
      });
      transcriber.add(saved, () => (confirmed = Math.max(confirmed, end)), {
        hint,
        get sure() {
          return sure;
        },
      });
    },
    findGap,
    chunkerOptionsFor(model),
  );

  let total = 0;
  let stopped = false;
  let paused = false;
  let level = 0;
  const refineModel =
    options.refineModel && options.refineModel.id !== model.id && isDownloaded(options.refineModel)
      ? options.refineModel
      : undefined;
  // 클라우드가 켜져 있으면 2단계를 폰 정밀 모델 대신 클라우드로 해요(데스크톱은 아직 안 해요).
  const cloud = Boolean(options.cloud && !desktop);
  const refines = Boolean(refineModel || cloud);
  const tempAudioForRefine = refines && !options.keepAudio;
  // 원본을 남기거나 2단계 보정이 켜져 있으면 들어오는 소리를 그대로 WAV에 이어 써요.
  let original: RecordingWriter | null = null;
  if (!desktop && (options.keepAudio || refines)) {
    try {
      original = startRecordingFile(Date.now());
    } catch {
      original = null;
    }
  }
  // 데스크톱은 녹음 파일을 안 남기는 대신 이번 소리를 메모리에 모아 둬요. 끝나면 화자 나누기에 써요(desktop.ts).
  const desktopPieces: Uint8Array[] | null = desktop ? [] : null;

  // 화면이 꺼지거나 앱을 나가도 녹음을 이어 가게 알림을 띄워요(Android 포그라운드 서비스, 새 APK부터).
  const recordingText = options.systemAudio
    ? '폰 소리와 내 목소리를 같이 녹음하고 있어요.'
    : '화면이 꺼져도 녹음을 이어 가요. 눌러서 앱으로 돌아가요.';
  if (!desktop) startKeepAlive('받아쓰는 중', recordingText);
  const onBytes = (bytes: Uint8Array) => {
    if (stopped || paused || total >= MAX_SECONDS * BYTES_PER_SECOND) return;
    total += bytes.length;
    level = levelOf(rmsOf(bytes));
    try {
      original?.write(bytes);
    } catch {
      original?.discard(); // 저장 공간이 모자라면 원본은 그만 남기고 받아쓰기는 계속해요.
      original = null;
    }
    desktopPieces?.push(bytes.slice());
    chunker.push(bytes);
  };
  let closeMic: () => Promise<void>;
  try {
    closeMic = desktop
      ? await openDesktopMic(Boolean(options.systemAudio), onBytes)
      : options.systemAudio
        ? openSystemAudio(onBytes)
        : openMic(onBytes);
  } catch (e) {
    if (!desktop) stopKeepAlive();
    release();
    throw e;
  }

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    level = 0;
    // 녹음은 끝났지만 남은 부분을 받아쓰는 동안에도 앱이 멈추지 않게 알림은 남겨 둬요.
    setKeepAliveMode('받아쓰는 중', '녹음을 끝냈어요. 남은 부분을 받아쓰고 있어요.', 'busy');
    await closeMic();
  };

  // 말하는 동안 아직 조각이 안 된 말을 계속 미리 받아써요(회색 글).
  // 조각을 받아쓰는 동안에는 쉬고, 새로 들어온 소리가 조용하면 건너뛰어요(VAC 방식).
  // 두 번 연속 똑같이 나온 앞 문장은 고정하고(settledCount), 다음부터는 그 뒤 소리만 받아써요.
  let preview = emptyPreview(0);
  let lastPreviewLen = 0;
  const previewEveryMs = model.engine === 'sensevoice' ? FAST_PREVIEW_EVERY_MS : PREVIEW_EVERY_MS;
  if (previewReady !== null) {
    void (async () => {
      while (!stopped) {
        await new Promise((r) => setTimeout(r, previewEveryMs));
        if (stopped || paused) continue;
        const base = chunker.emittedBytes();
        // 새 조각이 나갔으면 그 조각이 받아써서 partial에 들어가요. 미리 받아쓰기는 처음부터 다시예요.
        if (base !== preview.base) {
          preview = emptyPreview(base);
          lastPreviewLen = 0;
        }
        const window = chunker.pendingPcm().subarray(preview.frozenBytes);
        if (window.length < BYTES_PER_SECOND || window.length <= lastPreviewLen) continue;
        const added = window.subarray(lastPreviewLen);
        if (!hasAudibleSpeech(added)) {
          lastPreviewLen = window.length;
          continue;
        }
        const at = preview;
        const found = await transcriber.preview(window, at.frozen);
        if (found === null || stopped) continue;
        lastPreviewLen = window.length;
        preview = advancePreview(at, found, (window.length / BYTES_PER_SECOND) * 1000);
        if (preview.frozenBytes !== at.frozenBytes) {
          lastPreviewLen = Math.max(0, lastPreviewLen - (preview.frozenBytes - at.frozenBytes));
        }
      }
    })();
  }

  return {
    seconds: () => Math.floor(total / BYTES_PER_SECOND),
    partial: () => resultOf(segments, 0).text,
    // 이 말이 든 조각을 받아쓰고 나면 partial에 들어가서 여기서는 빼요.
    preview: () => (preview.base >= confirmed ? previewText(preview) : ''),
    backlog: () => transcriber.backlog(),
    level: () => (paused ? 0 : level),
    pause() {
      if (stopped || paused) return;
      paused = true;
      setKeepAliveMode('받아쓰기 잠시 멈춤', '이어서를 누르면 다시 녹음해요.', 'paused');
    },
    resume() {
      if (stopped || !paused) return;
      paused = false;
      setKeepAliveMode('받아쓰는 중', recordingText, 'recording');
    },
    paused: () => paused,
    async cancel() {
      await stop();
      original?.discard();
      await transcriber.cancel();
      clearSession();
      stopKeepAlive();
      release();
    },
    async finish(onProgress) {
      await stop();
      try {
        if (total < BYTES_PER_SECOND / 2) {
          original?.discard();
          original = null;
          await transcriber.cancel();
          clearSession();
          throw new SttError('녹음이 너무 짧아요. 다시 말해 주세요.');
        }
        // 원본은 받아쓰기가 실패해도 남겨요. 나중에 다시 받아쓸 수 있어요.
        original?.finish();

        // 먼저 빠른 모델(예: SenseVoice)로 남은 조각을 바로 마무리해 결과를 즉시 보여 줘요.
        // 2단계 정밀 보정이 켜져 있으면 결과 화면을 띄운 뒤 refine()으로 뒤에서 다듬어요.
        chunker.flush();
        await transcriber.idle(onProgress);
        clearSession();
        return {
          ...resultOf(segments, Math.round((total / BYTES_PER_SECOND) * 1000)),
          modelId: model.id,
          ...(original && !tempAudioForRefine ? { recordingId: original.id } : {}),
          ...(desktopPieces?.length
            ? { audioKey: keepDesktopAudio(joinBytes(desktopPieces), options.keepAudio) }
            : {}),
        };
      } finally {
        stopKeepAlive();
        release();
      }
    },
    canRefine: () => Boolean(refines && original),
    refine(onProgress) {
      if (!refines || !original) return null;
      const savedId = original.id;
      const rec = listRecordings().find((r) => r.id === savedId);
      if (!rec) return null;
      let cancelled = false;
      let activeJob: TranscribeJob | null = null;
      const cleanupTemp = () => {
        if (tempAudioForRefine) removeRecording(rec.id);
      };
      const promise = (async (): Promise<SttResult | null> => {
        try {
          if (cloud) {
            activeJob = cloudTranscribeJob(rec, onProgress, {
              words: options.words,
              domains: options.domains,
            });
            const fromCloud = await activeJob.promise;
            if (!fromCloud || cancelled) return null;
            return tempAudioForRefine ? fromCloud : { ...fromCloud, recordingId: rec.id };
          }
          if (!refineModel) return null;
          // SenseVoice(240MB)를 닫아 메모리를 비운 뒤 정밀 모델을 열어요.
          await releaseStt();
          if (cancelled) return null;
          activeJob = transcribeRecordingJob(refineModel, rec, onProgress, {
            words: options.words,
            domains: options.domains,
            denoise: options.denoise,
            highAccuracy: true,
          });
          const refined = await activeJob.promise;
          if (!refined || cancelled) return null;
          if (tempAudioForRefine) {
            return {
              text: refined.text,
              segments: refined.segments,
              durationMs: refined.durationMs,
              modelId: refineModel.id,
            };
          }
          return { ...refined, modelId: refineModel.id };
        } finally {
          cleanupTemp();
        }
      })();
      return {
        promise,
        async cancel() {
          cancelled = true;
          await activeJob?.cancel();
          cleanupTemp();
        },
      };
    },
    discardRefine() {
      if (tempAudioForRefine && original) removeRecording(original.id);
    },
  };
}

/** 미리 받아쓰기 상태. base: 이 소리가 시작하는 곳(지금까지 조각으로 넘긴 바이트) */
interface PreviewState {
  base: number;
  /** 고정한 문장들. 다시 받아쓰지 않아요. */
  frozen: string[];
  /** 고정한 문장이 끝나는 곳(base부터 바이트). 다음엔 여기부터 받아써요. */
  frozenBytes: number;
  /** 지난번에 고정 안 된 문장들(frozenBytes부터 ms). 다음 결과와 비교해요. */
  last: PreviewSegment[];
}

const emptyPreview = (base: number): PreviewState => ({
  base,
  frozen: [],
  frozenBytes: 0,
  last: [],
});

const previewText = (p: PreviewState) => [...p.frozen, ...p.last.map((s) => s.text)].join(' ');

function advancePreview(at: PreviewState, found: PreviewSegment[], windowMs: number): PreviewState {
  const n = settledCount(at.last, found, windowMs);
  if (n === 0) return { ...at, last: found };
  const endMs = found[n - 1]!.endMs;
  // 16비트라 2바이트 단위로 잘라요.
  const bytes = Math.floor(((endMs / 1000) * BYTES_PER_SECOND) / 2) * 2;
  return {
    base: at.base,
    frozen: [...at.frozen, ...found.slice(0, n).map((s) => s.text)],
    frozenBytes: at.frozenBytes + bytes,
    last: found.slice(n).map((s) => ({ text: s.text, endMs: Math.max(0, s.endMs - endMs) })),
  };
}

/** 앱이 꺼져서 다 못 받아쓴 녹음이 있으면 그 길이(초), 없으면 null */
export function leftoverSeconds(): number | null {
  const left = leftover();
  if (!left) return null;
  const ends = [
    ...left.segments.map((s) => s.endMs),
    ...left.chunks.map((c) => c.offsetMs + (c.file.size / BYTES_PER_SECOND) * 1000),
  ];
  return Math.round(Math.max(0, ...ends) / 1000);
}

/** 다 못 받아쓴 녹음을 이어서 받아써요. */
export async function resumeLeftover(
  model: SttModel,
  onProgress?: (ratio: number) => void,
  options: DictationOptions = {},
): Promise<SttResult> {
  ensureAvailable();
  if (!isDownloaded(model)) throw new SttError('먼저 음성 인식 모델을 받아 주세요.');
  const left = leftover();
  if (!left) throw new SttError('이어서 받아쓸 녹음이 없어요.');
  const durationMs = (leftoverSeconds() ?? 0) * 1000;
  const release = hold();
  try {
    const transcriber = createTranscriber(
      contextFor(model),
      left.segments,
      options.words,
      undefined,
      false,
      false,
      options.domains,
    );
    for (const chunk of left.chunks) transcriber.add(Promise.resolve(chunk));
    await transcriber.idle(onProgress);
    clearSession();
    return resultOf(left.segments, durationMs);
  } finally {
    release();
  }
}

/** 파일에서 읽는 한 번 크기. 마이크와 같게 해서 쉬는 곳을 똑같이 찾아요. */
const READ_BYTES = 4096;
/** 밀린 조각이 이만큼이면 파일 읽기를 잠깐 쉬어요(메모리를 조각 몇 개만큼만 써요). */
const READ_AHEAD = 2;

/** 조각들을 한 덩어리로 이어 붙여요. */
function joinBytes(pieces: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 받아쓸 소리(16kHz 모노 16비트 PCM)를 차례로 읽는 곳. 남긴 녹음 파일이나 메모리예요. */
interface PcmSource {
  /** 소리 바이트 수(WAV 머리 빼고) */
  total: number;
  open(): { read(bytes: number): Uint8Array; close(): void };
}

function fileSource(file: Recording['file']): PcmSource {
  return {
    total: Math.max(0, file.size - WAV_HEADER_BYTES),
    open() {
      const handle = file.open(FileMode.ReadOnly);
      handle.offset = WAV_HEADER_BYTES;
      return { read: (bytes) => handle.readBytesSync(bytes), close: () => handle.close() };
    },
  };
}

function memorySource(pcm: Uint8Array): PcmSource {
  return {
    total: pcm.length - (pcm.length % 2),
    open() {
      let at = 0;
      return {
        read(bytes) {
          const out = pcm.subarray(at, at + bytes);
          at += out.length;
          return out;
        },
        close() {},
      };
    },
  };
}

/**
 * 소리를 처음부터 끝까지 받아쓰는 취소 가능한 작업이에요. prepare가 읽을 곳을 줘요.
 * - Whisper 모델로 28초 이하 짧은 녹음을 처리할 때는 30초 창 하나에 바로 넣어 인코더를 1번만 돌리고
 *   중복 Silero VAD도 건너뛰어 지연 시간을 크게 줄여요.
 * - 긴 녹음은 Whisper 30초 창에 가깝게 묶어(20~24초) 인코더 호출 수를 줄여요.
 */
function sourceJob(
  model: SttModel,
  prepare: (
    isCancelled: () => boolean,
  ) => Promise<{ source: PcmSource; cleanup?: () => void } | null>,
  onProgress: ((ratio: number) => void) | undefined,
  options: DictationOptions,
  recordingId?: string,
): TranscribeJob {
  ensureAvailable();
  if (!isDownloaded(model)) throw new SttError('먼저 음성 인식 모델을 받아 주세요.');
  let cancelled = false;
  let transcriber: ReturnType<typeof createTranscriber> | null = null;
  let cleanup: (() => void) | undefined;
  const runCleanup = () => {
    cleanup?.();
    cleanup = undefined;
  };

  const promise = (async (): Promise<SttResult | null> => {
    const release = hold();
    try {
      clearSession();
      const prepared = await prepare(() => cancelled);
      cleanup = prepared?.cleanup;
      if (!prepared || cancelled) return null;
      const { source } = prepared;
      const highAccuracy = options.highAccuracy ?? model.id === 'turbo-ko';
      const segments: SttSegment[] = [];
      transcriber = createTranscriber(
        contextFor(model),
        segments,
        options.words,
        undefined,
        false,
        highAccuracy,
        options.domains,
      );
      const total = source.total;
      const shortSinglePass =
        model.engine === 'whisper' &&
        total > 0 &&
        total <= SHORT_WHISPER_SECONDS * BYTES_PER_SECOND;

      if (shortSinglePass) {
        const reader = source.open();
        let pcm: Uint8Array;
        try {
          pcm = reader.read(total);
        } finally {
          reader.close();
        }
        if (cancelled) return null;
        if (rmsOf(pcm) >= SILENT_RMS) {
          const enhanced = enhanceSpeechPcm(pcm);
          transcriber.add(saveChunk(0, enhanced), undefined, { sure: true });
        }
        await transcriber.idle(onProgress);
      } else {
        prepareVad();
        let confirmed = 0;
        const chunker = createChunker(
          (chunk) => {
            if (cancelled) return;
            const end = Math.round((chunk.offsetMs / 1000) * BYTES_PER_SECOND) + chunk.pcm.length;
            let sure = true;
            const saved = speechOnly(chunk).then((kept) => {
              if (!kept || cancelled) return null;
              sure = kept.sure;
              return saveChunk(kept.offsetMs, kept.pcm);
            });
            transcriber!.add(saved, () => (confirmed = Math.max(confirmed, end)), {
              get sure() {
                return sure;
              },
            });
          },
          findGap,
          offlineChunkerOptionsFor(model),
        );
        const report = () => onProgress?.(total === 0 ? 1 : Math.min(0.99, confirmed / total));
        const timer = onProgress ? setInterval(report, 300) : null;
        try {
          const reader = source.open();
          try {
            let read = 0;
            while (read < total && !cancelled) {
              while (transcriber.backlog() >= READ_AHEAD && !cancelled) {
                await new Promise((r) => setTimeout(r, 200));
              }
              if (cancelled) break;
              const bytes = reader.read(Math.min(READ_BYTES, total - read));
              if (bytes.length === 0) break;
              read += bytes.length;
              chunker.push(bytes);
            }
          } finally {
            reader.close();
          }
          if (!cancelled) {
            chunker.flush();
            await transcriber.idle();
          }
        } catch (e) {
          if (cancelled) return null;
          if (e instanceof SttError) throw e;
          throw new SttError('녹음 원본을 다시 받아쓰지 못했어요.', e);
        } finally {
          if (timer) clearInterval(timer);
        }
      }

      if (cancelled) return null;
      clearSession();
      onProgress?.(1);
      return {
        ...resultOf(segments, Math.round((total / BYTES_PER_SECOND) * 1000)),
        ...(recordingId ? { recordingId } : {}),
        modelId: model.id,
      };
    } catch (e) {
      if (cancelled) return null;
      if (e instanceof SttError) throw e;
      throw new SttError('녹음 원본을 다시 받아쓰지 못했어요.', e);
    } finally {
      runCleanup();
      release();
    }
  })();

  return {
    promise,
    async cancel() {
      cancelled = true;
      await transcriber?.cancel().catch(() => {});
      runCleanup();
      clearSession();
    },
  };
}

/** 남겨 둔 녹음 원본을 다시 받아쓰는 취소 가능한 작업이에요. */
export function transcribeRecordingJob(
  model: SttModel,
  recording: Recording,
  onProgress?: (ratio: number) => void,
  options: DictationOptions = {},
): TranscribeJob {
  return sourceJob(
    model,
    async (isCancelled) => {
      // GTCRN 신경망 잡음 제거가 켜져 있으면 무거운 STT 모델을 띄우기 전에 먼저 돌려 메모리를 아껴요.
      if (!options.denoise) return { source: fileSource(recording.file) };
      const denoised: DenoisedTemp | null = await denoiseRecordingToTempFile(recording);
      const cleanup = () => denoised?.cleanup();
      if (isCancelled()) {
        cleanup();
        return null;
      }
      return { source: fileSource(denoised?.file ?? recording.file), cleanup };
    },
    onProgress,
    options,
    recording.id,
  );
}

/**
 * 남겨 둔 녹음 원본을 다시 받아써요. 예: 빠른 모델로 받아쓴 걸 정확한 모델로 다시.
 */
export async function transcribeRecording(
  model: SttModel,
  recording: Recording,
  onProgress?: (ratio: number) => void,
  options: DictationOptions = {},
): Promise<SttResult> {
  const result = await transcribeRecordingJob(model, recording, onProgress, options).promise;
  if (!result) throw new SttError('받아쓰기를 취소했어요.');
  return result;
}

/**
 * 메모리에 있는 소리(16kHz 모노 16비트 PCM)를 받아써요. 데스크톱에서 가져온 음성 파일처럼
 * 기기에 녹음 파일로 남기지 않는 소리에 써요. 녹음 원본이 없어서 결과에 recordingId가 없어요.
 */
export async function transcribePcm(
  model: SttModel,
  pcm: Uint8Array,
  onProgress?: (ratio: number) => void,
  options: DictationOptions = {},
): Promise<SttResult> {
  const job = sourceJob(model, async () => ({ source: memorySource(pcm) }), onProgress, options);
  const result = await job.promise;
  if (!result) throw new SttError('받아쓰기를 취소했어요.');
  return isDesktopSttAvailable()
    ? { ...result, audioKey: keepDesktopAudio(pcm, options.keepAudio) }
    : result;
}

/** 다 못 받아쓴 녹음을 버려요. */
export const discardLeftover = clearSession;

/** 열어 둔 모델을 닫아요(메모리 정리). 모델을 지우기 전에 불러요. */
export async function releaseStt(): Promise<void> {
  cancelIdleRelease();
  await releaseVad();
  const context = loaded?.context;
  const preview = previewLoaded?.context;
  loaded = null;
  previewLoaded = null;
  await context?.then((c) => c.release()).catch(() => {});
  await preview?.then((c) => c.release()).catch(() => {});
}
