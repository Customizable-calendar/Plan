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
  id: 'sensevoice';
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
}

export interface DesktopTranscribeResult {
  result: string;
  segments: { text: string; t0: number; t1: number }[];
}

const SENSE_VOICE_URL =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/';

export const DESKTOP_MODELS: readonly DesktopModelSpec[] = [
  {
    id: 'sensevoice',
    dir: 'sense-voice-int8',
    files: [
      { name: 'model.int8.onnx', url: `${SENSE_VOICE_URL}model.int8.onnx`, bytes: 239_233_841 },
      { name: 'tokens.txt', url: `${SENSE_VOICE_URL}tokens.txt`, bytes: 315_894 },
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

let cached: { key: string; recognizer: Promise<SherpaRecognizer> } | null = null;
let decodeQueue: Promise<unknown> = Promise.resolve();

function loadSherpa(): SherpaModule {
  // 네이티브 애드온은 실제 받아쓰기를 돌릴 때 불러와요.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('sherpa-onnx-node') as SherpaModule;
}

function getRecognizer(
  baseDir: string,
  spec: DesktopModelSpec,
  language: 'ko' | 'auto',
): Promise<SherpaRecognizer> {
  const key = `${spec.id}:${language}`;
  if (cached?.key === key) return cached.recognizer;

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

  const entry = { key, recognizer };
  cached = entry;
  recognizer.catch(() => {
    if (cached === entry) cached = null;
  });
  return recognizer;
}

export function releaseDesktopStt(): void {
  cached = null;
}

export function deleteDesktopModel(baseDir: string, modelId: string): void {
  const spec = specFor(modelId);
  cancelDesktopDownload(spec.id);
  if (cached?.key.startsWith(`${spec.id}:`)) cached = null;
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
