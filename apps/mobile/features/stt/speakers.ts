import {
  mergeSpeakerTurnWindows,
  type SpeakerTurn,
  type SpeakerTurnWindow,
} from '@noteapp/extractor';
import type { File } from 'expo-file-system';

import { BYTES_PER_SECOND } from './chunker';
import { canDenoise, type DenoisedTemp, denoiseRecordingToTempFile } from './denoiser';
import { desktopSttBridge, isDesktopModelDownloaded, syncDesktopModelCache } from './desktop';
import { downloadModel, isDownloaded, packDir, packFile, SPEAKER_MODEL } from './models';
import { type Recording, sliceWavToTempFile, WAV_HEADER_BYTES } from './recordings';
import { hasSherpa, sherpa } from './sherpa';
// 화자 구분: 녹음 원본에서 누가 언제 말했는지 나눠서 받아쓴 글에 "화자 1, 화자 2"를 붙여요. (담당: B)
// sherpa-onnx(pyannote 분할 + 3D-Speaker 목소리 특징)를 기기 안에서 돌려요. 소리는 밖으로 안 나가요(SpokenLog 참고).
// "화자 1"은 이 녹음 안에서 목소리를 나눈 것일 뿐, 실제로 누구인지는 몰라요.
// 15분 넘는 긴 녹음(최대 3시간)은 30초씩 겹치는 15분 창으로 나눠 분석한 뒤 겹침 구간으로 화자 번호를 이어 붙여요.

/** 화자 구분 최대 길이(3시간, 녹음 최대 길이와 동일). */
export const MAX_SPEAKER_SECONDS = 3 * 60 * 60;
/** 긴 녹음을 나눠 분석하는 창 길이(15분)와 창 사이 겹침(30초). */
const SPEAKER_WINDOW_SECONDS = 15 * 60;
const SPEAKER_OVERLAP_SECONDS = 30;

interface SherpaDiarization {
  init(config: {
    segmentationModelDir: string;
    segmentationModelFile?: string;
    embeddingModelFile: string;
    numThreads?: number;
    minDurationOn?: number;
    minDurationOff?: number;
    numClusters?: number;
    threshold?: number;
  }): Promise<{ success: boolean; error?: string }>;
  processFile(
    filePath: string,
    numClusters?: number,
    threshold?: number,
  ): Promise<{
    success: boolean;
    segments: { start: number; end: number; speaker: number }[];
    error?: string;
  }>;
  release(): Promise<unknown>;
}

const diarization = () => (sherpa() as { Diarization: SherpaDiarization }).Diarization;

/** 데스크톱 앱 메인 프로세스의 화자 모델 id(apps/desktop/src/stt.ts DESKTOP_MODELS) */
const DESKTOP_SPEAKER_MODEL = 'speakers';

const desktopSpeakers = () => {
  const bridge = desktopSttBridge();
  return bridge?.findSpeakers ? bridge : null;
};

/** 이 앱 빌드에서 화자 구분을 쓸 수 있는지(새 APK Android, 새 데스크톱 앱) */
export const canFindSpeakers = () => hasSherpa() || desktopSpeakers() !== null;

export const speakerModelReady = () =>
  desktopSpeakers() ? isDesktopModelDownloaded(DESKTOP_SPEAKER_MODEL) : isDownloaded(SPEAKER_MODEL);

export async function downloadSpeakerModel(
  onProgress: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const bridge = desktopSpeakers();
  if (!bridge) return downloadModel(SPEAKER_MODEL, onProgress, signal);
  const unsub = bridge.onDownloadProgress(({ modelId, ratio }) => {
    if (modelId === DESKTOP_SPEAKER_MODEL) onProgress(ratio);
  });
  const stop = () => void bridge.cancelDownload(DESKTOP_SPEAKER_MODEL);
  signal?.addEventListener('abort', stop);
  try {
    await bridge.downloadModel(DESKTOP_SPEAKER_MODEL);
    syncDesktopModelCache(await bridge.listModels());
  } finally {
    signal?.removeEventListener('abort', stop);
    unsub();
  }
}

/** 화자를 나눌 소리: 휴대폰에 남긴 녹음, 또는 데스크톱 메모리에 둔 소리(16kHz 모노 16비트 PCM) */
export type SpeakerSource = Recording | { pcm: Uint8Array };

const toTurns = (segments: readonly { start: number; end: number; speaker: number }[]) =>
  segments.map((s) => ({
    startMs: Math.round(s.start * 1000),
    endMs: Math.round(s.end * 1000),
    speaker: s.speaker,
  }));

/** 데스크톱: 메인 프로세스 작업 스레드로 나눠요. 긴 소리는 휴대폰처럼 겹치는 15분 창으로 나눠 이어 붙여요. */
async function findSpeakersOnDesktop(
  pcm: Uint8Array,
  speakers: number | undefined,
  onProgress?: (ratio: number) => void,
): Promise<SpeakerTurn[]> {
  const bridge = desktopSpeakers();
  if (!bridge?.findSpeakers)
    throw new Error('이 데스크톱 앱은 화자 구분을 못 해요. 새로 받아 주세요.');
  const total = pcm.length - (pcm.length % 2);
  const windowBytes = SPEAKER_WINDOW_SECONDS * BYTES_PER_SECOND;
  const stepBytes = (SPEAKER_WINDOW_SECONDS - SPEAKER_OVERLAP_SECONDS) * BYTES_PER_SECOND;
  const windows: SpeakerTurnWindow[] = [];
  const starts: number[] = [];
  for (let offset = 0; offset < total; offset += stepBytes) {
    starts.push(offset);
    if (offset + windowBytes >= total) break;
  }
  for (let i = 0; i < starts.length; i++) {
    const offset = starts[i]!;
    const slice = pcm.subarray(offset, Math.min(total, offset + windowBytes));
    const found = await bridge.findSpeakers({ pcm: slice, speakers });
    windows.push({
      offsetMs: Math.round((offset / BYTES_PER_SECOND) * 1000),
      turns: toTurns(found),
    });
    onProgress?.((i + 1) / starts.length);
  }
  return windows.length === 1 ? windows[0]!.turns : mergeSpeakerTurnWindows(windows);
}

export interface FindSpeakersOptions {
  /** 긴 녹음의 창별 진행률(0~1) */
  onProgress?: (ratio: number) => void;
  /** 켜 두면 화자 구분 전에 GTCRN 신경망 잡음 제거를 먼저 돌려 목소리 특징을 선명하게 해요. */
  denoise?: boolean;
}

const safeDelete = (file: File | null) => {
  if (!file) return;
  try {
    if (file.exists) file.delete();
  } catch {
    // 임시 캐시 파일이라 지우지 못해도 다음에 OS가 정리해요.
  }
};

/**
 * 녹음 원본에서 말한 사람 구간을 찾아요. speakers: 사람 수를 알면(2~8), 모르면 알아서 찾아요.
 * 15분 이하는 한 번에, 15분~3시간 녹음은 30초 겹치는 15분 창으로 나눠 분석하고 화자 번호를 이어 붙여요.
 * SpokenLog와 같은 기본값이에요(threshold 0.5, 말 0.3초, 쉼 0.5초).
 */
export async function findSpeakers(
  source: SpeakerSource,
  speakers?: number,
  options?: FindSpeakersOptions,
): Promise<SpeakerTurn[]> {
  if ('pcm' in source) {
    if (source.pcm.length / BYTES_PER_SECOND > MAX_SPEAKER_SECONDS)
      throw new Error(`화자 구분은 ${MAX_SPEAKER_SECONDS / 3600}시간 이하 녹음만 돼요.`);
    if (!speakerModelReady()) throw new Error('먼저 화자 구분 모델을 받아 주세요.');
    return findSpeakersOnDesktop(source.pcm, speakers, options?.onProgress);
  }
  const recording = source;
  if (recording.seconds > MAX_SPEAKER_SECONDS)
    throw new Error(`화자 구분은 ${MAX_SPEAKER_SECONDS / 3600}시간 이하 녹음만 돼요.`);
  if (!speakerModelReady()) throw new Error('먼저 화자 구분 모델을 받아 주세요.');

  let denoised: DenoisedTemp | null = null;
  if (options?.denoise && canDenoise()) {
    denoised = await denoiseRecordingToTempFile(recording);
  }

  const sourceFile = denoised?.file ?? recording.file;
  const d = diarization();
  const numClusters = speakers && speakers >= 2 ? speakers : -1;
  let initialized = false;
  try {
    const init = await d.init({
      segmentationModelDir: packDir(SPEAKER_MODEL).uri,
      segmentationModelFile: SPEAKER_MODEL.files[0]!.name,
      embeddingModelFile: packFile(SPEAKER_MODEL, SPEAKER_MODEL.files[1]!.name).uri,
      numThreads: 4,
      minDurationOn: 0.3,
      minDurationOff: 0.5,
      numClusters,
      threshold: 0.5,
    });
    if (!init.success) throw new Error(init.error ?? '화자 구분 모델을 열지 못했어요.');
    initialized = true;

    const totalPcm = Math.max(0, sourceFile.size - WAV_HEADER_BYTES);
    const windowBytes = SPEAKER_WINDOW_SECONDS * BYTES_PER_SECOND;
    const stepBytes = (SPEAKER_WINDOW_SECONDS - SPEAKER_OVERLAP_SECONDS) * BYTES_PER_SECOND;

    // 15분 이하 짧은 녹음은 한 번에 처리해요.
    if (totalPcm <= windowBytes) {
      const result = await d.processFile(sourceFile.uri, numClusters, 0.5);
      if (!result.success) throw new Error(result.error ?? '화자를 나누지 못했어요.');
      options?.onProgress?.(1);
      return result.segments.map((s) => ({
        startMs: Math.round(s.start * 1000),
        endMs: Math.round(s.end * 1000),
        speaker: s.speaker,
      }));
    }

    // 15분~3시간 긴 녹음은 30초 겹침 창으로 나눠 순차 분석하고 전역 화자 번호로 이어 붙여요.
    const starts: number[] = [];
    for (let offset = 0; offset < totalPcm; offset += stepBytes) {
      starts.push(offset);
      if (offset + windowBytes >= totalPcm) break;
    }

    const windows: SpeakerTurnWindow[] = [];
    for (let i = 0; i < starts.length; i++) {
      const offset = starts[i]!;
      const len = Math.min(windowBytes, totalPcm - offset);
      const slice = sliceWavToTempFile(sourceFile, offset, len, 'speaker-win');
      try {
        const result = await d.processFile(slice.uri, numClusters, 0.5);
        if (!result.success) throw new Error(result.error ?? '화자를 나누지 못했어요.');
        windows.push({
          offsetMs: Math.round((offset / BYTES_PER_SECOND) * 1000),
          turns: result.segments.map((s) => ({
            startMs: Math.round(s.start * 1000),
            endMs: Math.round(s.end * 1000),
            speaker: s.speaker,
          })),
        });
      } finally {
        safeDelete(slice);
      }
      options?.onProgress?.((i + 1) / starts.length);
    }

    return mergeSpeakerTurnWindows(windows);
  } finally {
    if (initialized) await d.release().catch(() => {});
    denoised?.cleanup();
  }
}

// 받아쓴 덩어리에 화자를 붙이고 합치는 건 순수 함수라 @noteapp/extractor에 있어요(시험 있음).
export { assignSpeakers, mergeSpeakerIds, mergeSpeakerNames } from '@noteapp/extractor';
