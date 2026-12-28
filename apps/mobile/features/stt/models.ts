import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { isDesktopModelDownloaded, isDesktopSttAvailable } from './desktop';
import { SttError } from './errors';

// 받아쓰기 모델은 앱에 넣지 않고 처음 쓸 때 기기에 받아요. 크기로 다 받았는지 확인해요.
// 모델을 바꾸면 bytes도 같이 바꿔요.
// - SenseVoice int8(sherpa-onnx, FunASR 모델 라이선스 1.1): 기본 추천. 비자기회귀 방식이라
//   CPU에서도 실시간에 가깝게 빨라요. 내 단어 예시(prompt)는 못 쓰지만 긴 회의 실시간 받아쓰기에 유리해요.
// - whisper-large-v3-turbo 한국어 파인튜닝(whisper.cpp ggml q5_0, Apache-2.0): 한국어 정확도 우선.
// - whisper base(whisper.cpp ggml, MIT): 가벼워요. 오래된 폰에서 빠르게 받아쓸 때 써요.
// 예전에 있던 whisper small, Qwen3-ASR, BuzzASR 파일은 RETIRED로 지워서 공간을 돌려줘요.
export type SttModelId = 'sensevoice' | 'turbo-ko' | 'base' | 'large-v3-turbo' | 'large-v3';

/** 받을 파일 하나 */
export interface ModelFile {
  name: string;
  url: string;
  bytes: number;
}

/** 같이 받는 파일 묶음(모델 하나). dir: Documents/stt 아래 폴더, 없으면 바로 아래 */
export interface ModelPack {
  label: string;
  note: string;
  dir?: string;
  files: ModelFile[];
}

export interface SttModel extends ModelPack {
  id: SttModelId;
  engine: 'whisper' | 'sensevoice';
  /** 데스크탑(PC) 전용 대용량 고성능 모델 */
  desktopOnly?: boolean;
}

const WHISPER_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/';
// 고친 모델이 올라와도 받는 파일이 바뀌지 않게 커밋으로 고정해요.
const WHISPER_TURBO_KO_URL =
  'https://huggingface.co/JoaoZaokk/whisper-large-v3-turbo-korean-ggml/resolve/c4f74b15c9d4e7889871c5450327b5fd1f13f059/';
const SENSE_VOICE_URL =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/';

export const MODELS: SttModel[] = [
  {
    id: 'large-v3-turbo',
    engine: 'whisper',
    desktopOnly: true,
    label: '고성능 추천 (Whisper Large v3 Turbo Q8, PC)',
    note: '한영 혼용, 전문용어, 숫자 정확도 우수, GPU 가속, 874MB',
    dir: 'whisper',
    files: [
      {
        name: 'ggml-large-v3-turbo-q8_0.bin',
        url: `${WHISPER_URL}ggml-large-v3-turbo-q8_0.bin`,
        bytes: 874_188_075,
      },
    ],
  },
  {
    id: 'large-v3',
    engine: 'whisper',
    desktopOnly: true,
    label: '최고 정밀 (Whisper Large v3, PC)',
    note: '15억 파라미터 풀모델, 전문용어, 긴 회의 최상 정확도, GPU 가속, 1.08GB',
    dir: 'whisper',
    files: [
      {
        name: 'ggml-large-v3-q5_0.bin',
        url: `${WHISPER_URL}ggml-large-v3-q5_0.bin`,
        bytes: 1_081_140_203,
      },
    ],
  },
  {
    id: 'sensevoice',
    engine: 'sensevoice',
    label: '아주 빠르게 (SenseVoice)',
    note: '실시간에 가까운 속도, 기본 추천, 240MB',
    dir: 'sense-voice-int8',
    files: [
      { name: 'model.int8.onnx', url: `${SENSE_VOICE_URL}model.int8.onnx`, bytes: 239_233_841 },
      { name: 'tokens.txt', url: `${SENSE_VOICE_URL}tokens.txt`, bytes: 315_894 },
    ],
  },
  {
    id: 'turbo-ko',
    engine: 'whisper',
    label: '더 정확하게 (whisper turbo 한국어)',
    note: '한국어 특화, 속도와 정확도 균형, 547MB',
    files: [
      {
        name: 'ggml-whisper-large-v3-turbo-korean-q5_0.bin',
        url: `${WHISPER_TURBO_KO_URL}ggml-whisper-large-v3-turbo-korean-q5_0.bin`,
        bytes: 574_041_195,
      },
    ],
  },
  {
    id: 'base',
    engine: 'whisper',
    label: '가볍게 (whisper base)',
    note: '오래된 폰에 적당, 60MB',
    files: [
      { name: 'ggml-base-q5_1.bin', url: `${WHISPER_URL}ggml-base-q5_1.bin`, bytes: 59_707_625 },
    ],
  },
];

/** 2단계 정밀 보정에 쓰는 한국어 정밀 모델 */
export const REFINE_MODEL_IDS: readonly SttModelId[] = ['turbo-ko'];

/** 회색 글을 맡는 가벼운 모델(whisper base) */
export const PREVIEW_MODEL = MODELS.find((m) => m.id === 'base')!;

/** 예전에 받을 수 있던 모델. 받아 둔 파일이 남아 있으면 지워서 공간을 돌려줘요. */
const RETIRED: ModelPack[] = [
  {
    label: 'whisper small',
    note: '',
    files: [{ name: 'ggml-small-q5_1.bin', url: '', bytes: 190_085_487 }],
  },
  {
    label: 'Qwen3-ASR 0.6B',
    note: '',
    dir: 'qwen3-asr-0.6b-int8',
    files: [
      { name: 'conv_frontend.onnx', url: '', bytes: 44_148_281 },
      { name: 'encoder.int8.onnx', url: '', bytes: 182_491_662 },
      { name: 'decoder.int8.onnx', url: '', bytes: 755_914_231 },
      { name: 'tokenizer/merges.txt', url: '', bytes: 1_671_853 },
      { name: 'tokenizer/tokenizer_config.json', url: '', bytes: 12_487 },
      { name: 'tokenizer/vocab.json', url: '', bytes: 2_776_833 },
    ],
  },
  {
    label: 'Qwen3-ASR 1.7B',
    note: '',
    dir: 'qwen3-asr-1.7b-q8',
    files: [
      { name: 'Qwen3-ASR-1.7B-Q8_0.gguf', url: '', bytes: 2_165_034_944 },
      { name: 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf', url: '', bytes: 355_709_344 },
    ],
  },
  {
    // Android CPU에서 turbo-ko보다 몇 배 느리고 메모리도 1GB 넘게 써서 뺐어요.
    label: 'BuzzASR 한국어',
    note: '',
    files: [{ name: 'ggml-buzzasr-korean-q5_0.bin', url: '', bytes: 1_081_160_367 }],
  },
];

/** 예전 모델 파일을 지워요. 지운 게 있으면 true */
export function removeRetiredModels(): boolean {
  if (Platform.OS === 'web') return false;
  let removed = false;
  for (const pack of RETIRED) {
    for (const f of pack.files) {
      for (const name of [f.name, `${f.name}.part`, `${f.name}.piece`]) {
        try {
          const file = new File(packDir(pack), name);
          if (file.exists) {
            file.delete();
            removed = true;
          }
        } catch {
          // 못 지우면 다음에 다시 해 봐요.
        }
      }
    }
  }
  return removed;
}

/**
 * 누가 말했는지 나누는(화자 구분) 모델. 받아쓴 뒤에 녹음 원본으로 돌려요(sherpa-onnx, SpokenLog 참고).
 * pyannote segmentation 3.0(MIT) + 3D-Speaker ERes2Net(Apache-2.0), 약 45MB.
 */
export const SPEAKER_MODEL: ModelPack = {
  label: '화자 구분',
  note: '누가 말했는지 나눠요, 45MB',
  dir: 'speakers',
  files: [
    {
      name: 'model.onnx',
      url: 'https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/main/model.onnx',
      bytes: 5_992_913,
    },
    {
      name: '3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx',
      url: 'https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx',
      bytes: 39_593_762,
    },
  ],
};

function folder(): Directory {
  const dir = new Directory(Paths.document, 'stt');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** 모델 파일이 있는 폴더 */
export function packDir(pack: ModelPack): Directory {
  if (!pack.dir) return folder();
  const dir = new Directory(folder(), pack.dir);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** 모델 파일. 이름에 폴더가 있으면(tokenizer/vocab.json) 그 폴더를 만들어 둬요. */
export function packFile(pack: ModelPack, name: string): File {
  const slash = name.lastIndexOf('/');
  if (slash < 0) return new File(packDir(pack), name);
  const dir = new Directory(packDir(pack), name.slice(0, slash));
  if (!dir.exists) dir.create({ intermediates: true });
  return new File(dir, name.slice(slash + 1));
}

/** whisper 모델 파일(파일이 하나예요) */
export function modelFile(model: SttModel): File {
  return packFile(model, model.files[0]!.name);
}

export const packBytes = (pack: ModelPack) => pack.files.reduce((sum, f) => sum + f.bytes, 0);

export function isDownloaded(pack: ModelPack): boolean {
  if (isDesktopSttAvailable()) {
    const id = 'id' in pack ? String((pack as SttModel).id) : '';
    return id ? isDesktopModelDownloaded(id) : false;
  }
  if (Platform.OS === 'web') return false;
  return pack.files.every((f) => {
    const file = packFile(pack, f.name);
    return file.exists && file.size === f.bytes;
  });
}

/** 한 번에 받는 크기. 끊기면 다음엔 받은 데까지 건너뛰고 이어서 받아요. */
const PIECE_BYTES = 16 * 1024 * 1024;

const partOf = (pack: ModelPack, f: ModelFile) => packFile(pack, `${f.name}.part`);

/** 이 파일을 지금까지 받은 바이트 */
function receivedOf(pack: ModelPack, f: ModelFile): number {
  const file = packFile(pack, f.name);
  if (file.exists && file.size === f.bytes) return f.bytes;
  const part = partOf(pack, f);
  return part.exists ? Math.min(part.size, f.bytes) : 0;
}

/** 받다 만 모델이 있으면 받은 비율(0~1), 없으면 null. 다시 받기를 누르면 여기서부터 이어 받아요. */
export function partialRatio(pack: ModelPack): number | null {
  if (isDownloaded(pack)) return null;
  const got = pack.files.reduce((sum, f) => sum + receivedOf(pack, f), 0);
  return got > 0 ? got / packBytes(pack) : null;
}

/**
 * 모델을 받아요. 파일마다 16MB씩(HTTP Range) 받아서 .part 뒤에 붙이고, 크기가 맞으면 이름을 바꿔요.
 * 인터넷이 끊기거나 앱이 꺼지거나 멈춰도 .part가 남아서, 다음에 받은 데부터 이어 받아요(SpokenLog 참고).
 */
export async function downloadModel(
  pack: ModelPack,
  onProgress: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const total = packBytes(pack);
  let before = 0; // 앞 파일들 바이트
  for (const f of pack.files) {
    if (receivedOf(pack, f) < f.bytes || !packFile(pack, f.name).exists) {
      const base = before;
      await downloadFile(
        pack,
        f,
        (bytes) => onProgress(Math.min(1, (base + bytes) / total)),
        signal,
      );
    }
    before += f.bytes;
  }
}

async function downloadFile(
  pack: ModelPack,
  f: ModelFile,
  onBytes: (bytes: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const part = partOf(pack, f);
  if (part.exists && part.size > f.bytes) part.delete();
  if (!part.exists) part.create();
  const piece = packFile(pack, `${f.name}.piece`);
  try {
    while (part.size < f.bytes) {
      const start = part.size;
      const end = Math.min(start + PIECE_BYTES, f.bytes) - 1;
      if (piece.exists) piece.delete();
      await File.downloadFileAsync(f.url, piece, {
        headers: { Range: `bytes=${start}-${end}` },
        idempotent: true,
        signal,
        onProgress: ({ bytesWritten }) => onBytes(start + bytesWritten),
      });
      if (piece.size === f.bytes && start === 0) {
        // 서버가 나눠 받기를 무시하고 통째로 보냈어요. 그대로 써요.
        part.delete();
        await piece.move(part);
        break;
      }
      if (piece.size !== end - start + 1) {
        // 나눠 받기가 안 되는 응답이에요. 이어 붙이면 파일이 깨져서 처음부터 다시 받게 해요.
        part.delete();
        throw new SttError('모델 파일을 이어 받지 못했어요. 다시 받아 주세요.');
      }
      await part.write(await piece.bytes(), { append: true });
      piece.delete();
      onBytes(part.size);
    }
  } catch (e) {
    if (piece.exists) piece.delete();
    if (signal?.aborted)
      throw new SttError('받기를 멈췄어요. 다시 누르면 받은 데부터 이어 받아요.');
    if (e instanceof SttError) throw e;
    throw new SttError(
      '모델을 받지 못했어요. 인터넷 연결을 확인하고 다시 누르면 받은 데부터 이어 받아요.',
      e,
    );
  }
  if (part.size !== f.bytes) {
    part.delete();
    throw new SttError('모델 파일이 덜 받아졌어요. 다시 받아 주세요.');
  }
  const file = packFile(pack, f.name);
  if (file.exists) file.delete();
  // SDK 58부터 move가 Promise예요. 기다리지 않으면 이름이 바뀌기 전에 목록을 다시 봐서 "받기"가 그대로 남아요.
  await part.move(file);
}

export function deleteModel(pack: ModelPack): void {
  for (const f of pack.files) {
    for (const name of [f.name, `${f.name}.part`, `${f.name}.piece`]) {
      const file = packFile(pack, name);
      if (file.exists) file.delete();
    }
  }
}

// ---------- 말소리 감지(VAD) 모델 ----------
// Silero VAD(MIT)의 ggml 판이에요. 작아서(약 0.9MB) 처음 받아쓸 때 알아서 받아요.
// 못 받으면 소리 크기만 보고 잘라요(받아쓰기는 그대로 돼요).

const VAD_MODEL = {
  file: 'ggml-silero-v6.2.0.bin',
  bytes: 885_098,
  url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin',
};

export function vadFile(): File {
  return new File(folder(), VAD_MODEL.file);
}

/** VAD 모델이 없으면 받아요. 실패하면 던져요. */
export async function ensureVadModel(): Promise<File> {
  const file = vadFile();
  if (file.exists && file.size === VAD_MODEL.bytes) return file;
  const part = new File(folder(), `${VAD_MODEL.file}.part`);
  if (part.exists) part.delete();
  await File.downloadFileAsync(VAD_MODEL.url, part, { idempotent: true });
  if (part.size !== VAD_MODEL.bytes) {
    part.delete();
    throw new SttError('말소리 감지 모델이 덜 받아졌어요.');
  }
  if (file.exists) file.delete();
  await part.move(file);
  return file;
}

// ---------- 신경망 잡음 제거(GTCRN) 모델 ----------
// sherpa-onnx 공식 GTCRN(MIT, 523KB)이에요. 작아서 정밀 보정이나 파일 받아쓰기를 처음 돌릴 때 알아서 받아요.
// 못 받거나 오프라인이면 원본 소리로 그대로 받아써요.

const DENOISER_MODEL = {
  file: 'gtcrn_simple.onnx',
  bytes: 535_638,
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/gtcrn_simple.onnx',
};

export function denoiserFile(): File {
  return new File(folder(), DENOISER_MODEL.file);
}

/** GTCRN 잡음 제거 모델이 없으면 받아요. 실패하면 던져요. */
export async function ensureDenoiserModel(): Promise<File> {
  const file = denoiserFile();
  if (file.exists && file.size === DENOISER_MODEL.bytes) return file;
  const part = new File(folder(), `${DENOISER_MODEL.file}.part`);
  if (part.exists) part.delete();
  await File.downloadFileAsync(DENOISER_MODEL.url, part, { idempotent: true });
  if (part.size !== DENOISER_MODEL.bytes) {
    part.delete();
    throw new SttError('잡음 제거 모델이 덜 받아졌어요.');
  }
  if (file.exists) file.delete();
  await part.move(file);
  return file;
}
