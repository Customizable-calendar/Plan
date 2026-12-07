import { File, FileMode } from 'expo-file-system';

import { BYTES_PER_SECOND } from './chunker';
import { ensureDenoiserModel } from './models';
import {
  appendWavPcmToHandle,
  createTempWavFile,
  type Recording,
  sliceWavToTempFile,
  WAV_HEADER_BYTES,
  wavHeader,
} from './recordings';
import { hasSherpa, sherpa } from './sherpa';

// 신경망 잡음 제거(GTCRN, sherpa-onnx 내장). (담당: B)
// 카페 소음, 에어컨 소리, 멀리서 말한 회의실 잔향을 기기 안에서 깎은 뒤 정밀 받아쓰기나 화자 구분에 넘겨요.
// 원본 녹음 파일은 건드리지 않고 임시 WAV만 만들어 쓰고 바로 지워요.
// 10분이 넘는 긴 녹음(최대 3시간)은 10분 조각으로 나눠 처리한 뒤 하나의 임시 WAV로 합쳐 메모리를 아껴요.

/** 최대 잡음 제거 가능 길이(3시간, 녹음 최대 길이와 동일). */
export const MAX_DENOISE_SECONDS = 3 * 60 * 60;
/** 한 번에 GTCRN에 넣는 최대 길이(10분 ≈ 19MB PCM). 이보다 길면 조각으로 나눠 처리해요. */
const DENOISE_CHUNK_SECONDS = 10 * 60;

interface SherpaDenoising {
  init(config: {
    modelFile: string;
    numThreads?: number;
    provider?: 'cpu' | 'gpu';
    debug?: boolean;
  }): Promise<{ success: boolean; sampleRate: number; error?: string }>;
  denoiseFile(filePath: string): Promise<{
    success: boolean;
    outputPath: string;
    durationMs: number;
    error?: string;
  }>;
  release(): Promise<{ released: boolean }>;
}

function denoisingApi(): SherpaDenoising | null {
  if (!hasSherpa()) return null;
  const mod = sherpa() as { Denoising?: SherpaDenoising };
  if (!mod.Denoising || typeof mod.Denoising.init !== 'function') return null;
  return mod.Denoising;
}

/** 이 앱 빌드에서 신경망 잡음 제거(GTCRN)를 쓸 수 있는지 */
export function canDenoise(): boolean {
  return denoisingApi() !== null;
}

export interface DenoisedTemp {
  file: File;
  cleanup: () => void;
}

const toFileUri = (path: string) => (path.startsWith('file://') ? path : `file://${path}`);

const safeDelete = (file: File | null | undefined) => {
  if (!file) return;
  try {
    if (file.exists) file.delete();
  } catch {
    // 임시 캐시 파일이라 지우지 못해도 다음에 OS가 정리해요.
  }
};

/**
 * 녹음 원본 WAV를 GTCRN 신경망 잡음 제거로 통과시킨 임시 WAV를 돌려줘요.
 * 10분 이하는 한 번에, 10분~3시간 녹음은 10분 조각으로 나눠 처리해 메모리를 아껴요.
 * 오프라인이거나 지원하지 않는 빌드거나 실패하면 조용히 null을 돌려줘서 원본 WAV로 그대로 이어져요.
 */
export async function denoiseRecordingToTempFile(
  recording: Recording,
): Promise<DenoisedTemp | null> {
  if (recording.seconds > MAX_DENOISE_SECONDS) return null;
  const api = denoisingApi();
  if (!api) return null;

  let initialized = false;
  let combinedFile: File | null = null;
  try {
    const modelFile = await ensureDenoiserModel();
    const init = await api.init({
      modelFile: modelFile.uri,
      numThreads: 2,
      provider: 'cpu',
      debug: false,
    });
    if (!init.success) return null;
    initialized = true;

    const totalPcm = Math.max(0, recording.file.size - WAV_HEADER_BYTES);
    const chunkBytes = DENOISE_CHUNK_SECONDS * BYTES_PER_SECOND;

    // 10분 이하 짧은 녹음은 파일 복사 없이 바로 한 번에 잡음을 제거해요.
    if (totalPcm <= chunkBytes) {
      const res = await api.denoiseFile(recording.file.uri);
      if (!res.success || !res.outputPath) return null;

      const file = new File(toFileUri(res.outputPath));
      if (!file.exists || file.size <= WAV_HEADER_BYTES) {
        safeDelete(file);
        return null;
      }

      return {
        file,
        cleanup() {
          safeDelete(file);
        },
      };
    }

    // 10분~3시간 긴 녹음은 10분 조각으로 나눠 순차 처리하고, 조각 임시 파일은 매번 즉시 지워요.
    combinedFile = createTempWavFile('denoised');
    const outHandle = combinedFile.open(FileMode.ReadWrite);
    let writtenBytes = 0;
    try {
      outHandle.writeBytesSync(wavHeader(0));
      for (let offset = 0; offset < totalPcm; offset += chunkBytes) {
        const len = Math.min(chunkBytes, totalPcm - offset);
        const sliceFile = sliceWavToTempFile(recording.file, offset, len, 'denoise-in');
        let denoisedChunk: File | null = null;
        try {
          const res = await api.denoiseFile(sliceFile.uri);
          if (!res.success || !res.outputPath) return null;
          denoisedChunk = new File(toFileUri(res.outputPath));
          if (!denoisedChunk.exists || denoisedChunk.size <= WAV_HEADER_BYTES) return null;
          writtenBytes += appendWavPcmToHandle(outHandle, denoisedChunk);
        } finally {
          safeDelete(sliceFile);
          safeDelete(denoisedChunk);
        }
      }
      outHandle.offset = 0;
      outHandle.writeBytesSync(wavHeader(writtenBytes));
    } finally {
      outHandle.close();
    }

    if (writtenBytes <= 0 || !combinedFile.exists) {
      safeDelete(combinedFile);
      return null;
    }

    const resultFile = combinedFile;
    combinedFile = null;
    return {
      file: resultFile,
      cleanup() {
        safeDelete(resultFile);
      },
    };
  } catch {
    safeDelete(combinedFile);
    return null;
  } finally {
    if (initialized) {
      await api.release().catch(() => {});
    }
  }
}
