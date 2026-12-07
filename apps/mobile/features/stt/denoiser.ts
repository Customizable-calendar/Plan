import { File } from 'expo-file-system';

import { ensureDenoiserModel } from './models';
import type { Recording } from './recordings';
import { hasSherpa, sherpa } from './sherpa';

// 신경망 잡음 제거(GTCRN, sherpa-onnx 내장). (담당: B)
// 카페 소음, 에어컨 소리, 멀리서 말한 회의실 잔향을 기기 안에서 깎은 뒤 정밀 받아쓰기에 넘겨요.
// 원본 녹음 파일은 건드리지 않고 임시 WAV만 만들어 쓰고 바로 지워요.

/** 이보다 긴 녹음은 한 번에 메모리에 올리면 무거울 수 있어서 원본으로 바로 받아써요. */
export const MAX_DENOISE_SECONDS = 30 * 60;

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

/**
 * 녹음 원본 WAV를 GTCRN 신경망 잡음 제거로 통과시킨 임시 WAV를 돌려줘요.
 * 오프라인이거나 지원하지 않는 빌드거나 30분이 넘거나 실패하면 조용히 null을 돌려줘서
 * 원본 WAV로 받아쓰기가 멈추지 않고 그대로 이어져요.
 */
export async function denoiseRecordingToTempFile(
  recording: Recording,
): Promise<DenoisedTemp | null> {
  if (recording.seconds > MAX_DENOISE_SECONDS) return null;
  const api = denoisingApi();
  if (!api) return null;

  let initialized = false;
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

    const res = await api.denoiseFile(recording.file.uri);
    if (!res.success || !res.outputPath) return null;

    const file = new File(toFileUri(res.outputPath));
    if (!file.exists || file.size <= 44) {
      if (file.exists) file.delete();
      return null;
    }

    return {
      file,
      cleanup() {
        try {
          if (file.exists) file.delete();
        } catch {
          // 임시 캐시 파일이라 지우지 못해도 다음에 OS가 정리해요.
        }
      },
    };
  } catch {
    return null;
  } finally {
    if (initialized) {
      await api.release().catch(() => {});
    }
  }
}
