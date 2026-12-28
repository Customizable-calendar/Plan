import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Electron 메인 프로세스에서 sherpa-onnx-node로 오프라인 음성 인식을 돌려요.
// 모바일(apps/mobile/features/stt/models.ts)과 같은 SenseVoice int8(240MB) 모델을
// 사용자 데이터 폴더(userData/stt)에 받아 두고, 소리는 절대 외부 서버로 보내지 않아요.

export interface DesktopModelFile {
  name: string;
  url: string;
  bytes: number;
}

export interface DesktopModelSpec {
  id: 'large-v3-turbo' | 'large-v3' | 'turbo-ko' | 'sensevoice' | 'speakers';
  engine: 'whisper' | 'sensevoice' | 'speakers';
  dir: string;
  files: readonly DesktopModelFile[];
}

export interface DesktopModelStatus {
  id: DesktopModelSpec['id'];
  downloaded: boolean;
  partial: number | null;
}

export interface DesktopTranscribeInput {
  modelId: string;
  pcm: Uint8Array;
  sampleRate?: number;
  language?: 'ko' | 'auto';
  prompt?: string;
}

export interface DesktopTranscribeResult {
  result: string;
  segments: { text: string; t0: number; t1: number }[];
}

const SENSE_VOICE_URL =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/';
const WHISPER_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/';
const WHISPER_TURBO_KO_URL =
  'https://huggingface.co/JoaoZaokk/whisper-large-v3-turbo-korean-ggml/resolve/c4f74b15c9d4e7889871c5450327b5fd1f13f059/';

export const DESKTOP_MODELS: readonly DesktopModelSpec[] = [
  {
    id: 'large-v3-turbo',
    engine: 'whisper',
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
    id: 'turbo-ko',
    engine: 'whisper',
    dir: 'whisper',
    files: [
      {
        name: 'ggml-whisper-large-v3-turbo-korean-q5_0.bin',
        url: `${WHISPER_TURBO_KO_URL}ggml-whisper-large-v3-turbo-korean-q5_0.bin`,
        bytes: 574_041_195,
      },
    ],
  },
  {
    id: 'sensevoice',
    engine: 'sensevoice',
    dir: 'sense-voice-int8',
    files: [
      { name: 'model.int8.onnx', url: `${SENSE_VOICE_URL}model.int8.onnx`, bytes: 239_233_841 },
      { name: 'tokens.txt', url: `${SENSE_VOICE_URL}tokens.txt`, bytes: 315_894 },
    ],
  },
  // 화자 구분(speakers.ts). 받아쓰기 모델이 아니라 transcribe에는 못 써요.
  {
    id: 'speakers',
    engine: 'speakers',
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
  },
];

const SAMPLE_RATE = 16_000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
const MAX_CHUNK_SECONDS = 30;

/** SenseVoice 모델이 붙이는 언어·감정 꼬리표(<|ko|><|NEUTRAL|> 등)를 지워요. */
export function stripSenseVoiceTags(text: string): string {
  return text
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/^\s*language\s+\w+\s*/i, '')
    .replace(/<\/?asr_text>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 16비트 부호 있는 리틀엔디안 PCM을 -1~1 Float32Array로 바꿔요. */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const count = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/** 30초보다 긴 PCM은 2바이트 경계에 맞춰 비슷한 길이로 나눠요. */
export function splitPcmBytes(bytes: Uint8Array, maxSeconds = MAX_CHUNK_SECONDS): Uint8Array[] {
  const maxBytes = maxSeconds * BYTES_PER_SECOND;
  if (bytes.length <= maxBytes) return [bytes];
  const parts = Math.ceil(bytes.length / maxBytes);
  const size = Math.ceil(bytes.length / parts / 2) * 2;
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) {
    out.push(bytes.subarray(at, Math.min(bytes.length, at + size)));
  }
  return out;
}

function specFor(modelId: string): DesktopModelSpec {
  const found = DESKTOP_MODELS.find((m) => m.id === modelId);
  if (!found) throw new Error(`지원하지 않는 데스크탑 음성 모델이에요: ${modelId}`);
  return found;
}

function modelDir(baseDir: string, spec: DesktopModelSpec): string {
  return path.join(baseDir, 'stt', spec.dir);
}

function fileSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return -1;
  }
}

export function listDesktopModels(baseDir: string): DesktopModelStatus[] {
  return DESKTOP_MODELS.map((spec) => {
    const dir = modelDir(baseDir, spec);
    const total = spec.files.reduce((sum, f) => sum + f.bytes, 0);
    let received = 0;
    let allReady = true;
    for (const f of spec.files) {
      const finalSize = fileSize(path.join(dir, f.name));
      if (finalSize === f.bytes) {
        received += f.bytes;
      } else {
        allReady = false;
        const partSize = fileSize(path.join(dir, `${f.name}.part`));
        if (partSize > 0) received += Math.min(partSize, f.bytes);
      }
    }
    return {
      id: spec.id,
      downloaded: allReady,
      partial: !allReady && received > 0 ? received / total : null,
    };
  });
}

const activeDownloads = new Map<string, AbortController>();

export function cancelDesktopDownload(modelId: string): void {
  activeDownloads.get(modelId)?.abort();
  activeDownloads.delete(modelId);
}

export async function downloadDesktopModel(
  baseDir: string,
  modelId: string,
  onProgress: (ratio: number) => void,
): Promise<void> {
  const spec = specFor(modelId);
  if (activeDownloads.has(spec.id)) return;

  const controller = new AbortController();
  activeDownloads.set(spec.id, controller);

  const dir = modelDir(baseDir, spec);
  fs.mkdirSync(dir, { recursive: true });
  const totalBytes = spec.files.reduce((sum, f) => sum + f.bytes, 0);

  try {
    let completedBefore = 0;
    for (const f of spec.files) {
      const finalPath = path.join(dir, f.name);
      if (fileSize(finalPath) === f.bytes) {
        completedBefore += f.bytes;
        onProgress(Math.min(1, completedBefore / totalBytes));
        continue;
      }

      const partPath = path.join(dir, `${f.name}.part`);
      let start = fileSize(partPath);
      if (start < 0 || start > f.bytes) {
        if (start >= 0) fs.rmSync(partPath, { force: true });
        start = 0;
      }

      const headers: Record<string, string> = {};
      if (start > 0) headers.Range = `bytes=${start}-`;

      const res = await fetch(f.url, { headers, signal: controller.signal });
      if (!res.ok || !res.body) {
        throw new Error(`모델을 내려받지 못했어요 (HTTP ${res.status}).`);
      }

      const append = start > 0 && res.status === 206;
      if (!append && start > 0) {
        fs.rmSync(partPath, { force: true });
        start = 0;
      }

      const writer = fs.createWriteStream(partPath, { flags: append ? 'a' : 'w' });
      let written = start;
      try {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          writer.write(Buffer.from(value));
          written += value.byteLength;
          onProgress(Math.min(1, (completedBefore + written) / totalBytes));
        }
        await new Promise<void>((resolve, reject) => {
          writer.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      } catch (err) {
        writer.destroy();
        throw err;
      }

      if (fileSize(partPath) !== f.bytes) {
        fs.rmSync(partPath, { force: true });
        throw new Error('모델 파일 크기가 맞지 않아요. 다시 받아 주세요.');
      }

      fs.rmSync(finalPath, { force: true });
      fs.renameSync(partPath, finalPath);
      completedBefore += f.bytes;
      onProgress(Math.min(1, completedBefore / totalBytes));
    }
  } finally {
    activeDownloads.delete(spec.id);
  }
}

interface SherpaStream {
  acceptWaveform(obj: { samples: Float32Array; sampleRate: number }): void;
}
interface SherpaRecognizer {
  createStream(): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<{ text?: string }>;
}
interface SherpaModule {
  OfflineRecognizer: {
    createAsync(config: Record<string, unknown>): Promise<SherpaRecognizer>;
  };
}

interface WhisperAddonModule {
  transcribe(options: Record<string, unknown>): Promise<{
    transcription?: (string[] | string)[];
  }>;
}

// 언어(ko, auto)마다 따로 열어 둬요. 언어 자동에서 잘못 알아들은 조각을 한국어로 다시 받아쓸 때 다시 열지 않아요.
const cached = new Map<string, Promise<SherpaRecognizer>>();
let whisperUseGpu = true;
let decodeQueue: Promise<unknown> = Promise.resolve();

function loadSherpa(): SherpaModule {
  // 네이티브 애드온은 실제 받아쓰기를 돌릴 때 불러와요.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('sherpa-onnx-node') as SherpaModule;
}

function loadWhisperAddon(): WhisperAddonModule {
  // Vulkan GPU / OpenBLAS CPU 가속 whisper.cpp 애드온
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@kutalia/whisper-node-addon') as WhisperAddonModule;
}

/** "00:01:02.340" 또는 "00:01:02,340" 시각 문자열을 10ms 단위로 바꿔요. */
function parseTimestamp10ms(raw: string): number | null {
  const m = /(\d{2}):(\d{2}):(\d{2})[.,](\d{3})/.exec(raw);
  if (!m) return null;
  const ms = Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + Number(m[4]);
  return Math.round(ms / 10);
}

/** whisper-node-addon 출력([start, end, text][] 또는 string[])을 engine.ts 세그먼트 모양으로 변환해요. */
export function parseWhisperSegments(
  rows: readonly (readonly string[] | string)[] | undefined,
  offsetBytes: number,
  partBytes: number,
): DesktopTranscribeResult['segments'] {
  const base10ms = Math.round(offsetBytes / 32 / 10);
  const end10ms = Math.round((offsetBytes + partBytes) / 32 / 10);
  const out: DesktopTranscribeResult['segments'] = [];

  for (const row of rows ?? []) {
    if (typeof row === 'string') {
      const text = row.trim();
      if (text) out.push({ text, t0: base10ms, t1: end10ms });
      continue;
    }
    if (row.length >= 3) {
      const text = String(row[2] ?? '').trim();
      if (!text) continue;
      const startRel = parseTimestamp10ms(String(row[0] ?? ''));
      const endRel = parseTimestamp10ms(String(row[1] ?? ''));
      const t0 = startRel !== null ? base10ms + startRel : base10ms;
      const t1 = endRel !== null ? Math.max(t0, base10ms + endRel) : end10ms;
      out.push({ text, t0, t1 });
    } else if (row.length > 0) {
      const text = String(row[row.length - 1] ?? '').trim();
      if (text) out.push({ text, t0: base10ms, t1: end10ms });
    }
  }
  return out;
}

async function decodeWithWhisper(
  modelPath: string,
  pcm: Uint8Array,
  language: 'ko' | 'auto',
  prompt?: string,
): Promise<DesktopTranscribeResult> {
  if (!fs.existsSync(modelPath)) {
    throw new Error('먼저 데스크탑 음성 인식 모델을 받아 주세요.');
  }
  const addon = loadWhisperAddon();
  const nThreads = Math.min(8, Math.max(2, os.cpus().length - 1));
  const segments: DesktopTranscribeResult['segments'] = [];
  let at = 0;

  for (const part of splitPcmBytes(pcm, MAX_CHUNK_SECONDS)) {
    const samples = pcm16ToFloat32(part);
    const runAttempt = (useGpu: boolean) =>
      addon.transcribe({
        model: modelPath,
        pcmf32: samples,
        language: language === 'auto' ? 'auto' : 'ko',
        translate: false,
        use_gpu: useGpu,
        flash_attn: useGpu,
        no_prints: true,
        no_timestamps: false,
        n_threads: nThreads,
        ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
      });

    let res: { transcription?: (string[] | string)[] };
    try {
      res = await runAttempt(whisperUseGpu);
    } catch (err) {
      if (!whisperUseGpu) throw err;
      // Vulkan GPU가 없는 PC에서는 자동으로 CPU(OpenBLAS) 모드로 내려가 이어서 처리해요.
      whisperUseGpu = false;
      res = await runAttempt(false);
    }

    segments.push(...parseWhisperSegments(res.transcription, at, part.byteLength));
    at += part.byteLength;
  }

  return {
    result: segments.map((s) => s.text).join(' '),
    segments,
  };
}

function getRecognizer(
  baseDir: string,
  spec: DesktopModelSpec,
  language: 'ko' | 'auto',
): Promise<SherpaRecognizer> {
  const key = `${spec.id}:${language}`;
  const open = cached.get(key);
  if (open) return open;

  const dir = modelDir(baseDir, spec);
  const modelPath = path.join(dir, spec.files[0]!.name);
  const tokensPath = path.join(dir, spec.files[1]!.name);
  if (!fs.existsSync(modelPath) || !fs.existsSync(tokensPath)) {
    return Promise.reject(new Error('먼저 데스크탑 음성 인식 모델(SenseVoice)을 받아 주세요.'));
  }

  const numThreads = Math.min(8, Math.max(2, os.cpus().length - 1));
  const recognizer = loadSherpa().OfflineRecognizer.createAsync({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: modelPath,
        language,
        useInverseTextNormalization: 1,
      },
      tokens: tokensPath,
      numThreads,
      debug: 0,
      provider: 'cpu',
    },
  });

  cached.set(key, recognizer);
  recognizer.catch(() => {
    if (cached.get(key) === recognizer) cached.delete(key);
  });
  return recognizer;
}

export function releaseDesktopStt(): void {
  cached.clear();
}

export function deleteDesktopModel(baseDir: string, modelId: string): void {
  const spec = specFor(modelId);
  cancelDesktopDownload(spec.id);
  for (const key of [...cached.keys()]) if (key.startsWith(`${spec.id}:`)) cached.delete(key);
  const dir = modelDir(baseDir, spec);
  for (const f of spec.files) {
    fs.rmSync(path.join(dir, f.name), { force: true });
    fs.rmSync(path.join(dir, `${f.name}.part`), { force: true });
  }
}

export function transcribeDesktopPcm(
  baseDir: string,
  input: DesktopTranscribeInput,
): Promise<DesktopTranscribeResult> {
  const spec = specFor(input.modelId);
  const language = input.language ?? 'ko';
  const sampleRate = input.sampleRate ?? SAMPLE_RATE;

  const run = decodeQueue.then(async (): Promise<DesktopTranscribeResult> => {
    if (input.pcm.byteLength < 2) return { result: '', segments: [] };
    if (spec.engine === 'speakers') throw new Error('화자 구분 모델로는 받아쓸 수 없어요.');
    if (spec.engine === 'whisper') {
      const modelPath = path.join(modelDir(baseDir, spec), spec.files[0]!.name);
      return decodeWithWhisper(modelPath, input.pcm, language, input.prompt);
    }
    const recognizer = await getRecognizer(baseDir, spec, language);
    const segments: DesktopTranscribeResult['segments'] = [];
    let at = 0;

    for (const part of splitPcmBytes(input.pcm)) {
      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples: pcm16ToFloat32(part), sampleRate });
      const raw = await recognizer.decodeAsync(stream);
      const text = stripSenseVoiceTags(raw.text ?? '');
      // whisper.cpp와 같은 10ms 단위
      const t0 = Math.round(at / 32 / 10);
      at += part.byteLength;
      if (text) segments.push({ text, t0, t1: Math.round(at / 32 / 10) });
    }

    return {
      result: segments.map((s) => s.text).join(' '),
      segments,
    };
  });

  decodeQueue = run.catch(() => {});
  return run;
}
