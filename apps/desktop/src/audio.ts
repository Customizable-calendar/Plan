import fs from 'node:fs';
import path from 'node:path';

// 데스크톱 받아쓰기 소리 보관: "녹음 원본 남기기"를 켜면 사용자 데이터 폴더(userData/stt/recordings)에
// 16kHz 모노 16비트 WAV로 남겨요. 앱을 다시 열어도 노트에서 다시 듣고 화자를 나눌 수 있어요.
// 소리는 이 PC에만 있고 밖으로 안 나가요.

const SAMPLE_RATE = 16_000;
const HEADER_BYTES = 44;
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export interface DesktopAudioEntry {
  id: string;
  bytes: number;
}

function folder(baseDir: string): string {
  return path.join(baseDir, 'stt', 'recordings');
}

function fileOf(baseDir: string, id: string): string {
  if (!ID.test(id)) throw new Error('녹음 이름이 올바르지 않아요.');
  return path.join(folder(baseDir), `${id}.wav`);
}

/** 16kHz 모노 16비트 PCM WAV 머리(44바이트) */
export function wavHeader(dataBytes: number): Buffer {
  const h = Buffer.alloc(HEADER_BYTES);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + dataBytes, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // 모노
  h.writeUInt32LE(SAMPLE_RATE, 24);
  h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(dataBytes, 40);
  return h;
}

export async function saveDesktopAudio(
  baseDir: string,
  id: string,
  pcm: Uint8Array,
): Promise<void> {
  const file = fileOf(baseDir, id);
  await fs.promises.mkdir(folder(baseDir), { recursive: true });
  const data = pcm.subarray(0, pcm.length - (pcm.length % 2));
  const temp = `${file}.part`;
  await fs.promises.writeFile(temp, Buffer.concat([wavHeader(data.length), data]));
  await fs.promises.rename(temp, file);
}

/** 남긴 소리(WAV 머리 뺀 PCM). 없으면 null이에요. */
export async function readDesktopAudio(baseDir: string, id: string): Promise<Uint8Array | null> {
  try {
    const buf = await fs.promises.readFile(fileOf(baseDir, id));
    return buf.length > HEADER_BYTES ? new Uint8Array(buf.subarray(HEADER_BYTES)) : null;
  } catch {
    return null;
  }
}

export function listDesktopAudio(baseDir: string): DesktopAudioEntry[] {
  try {
    return fs
      .readdirSync(folder(baseDir))
      .filter((name) => name.endsWith('.wav') && ID.test(name.slice(0, -4)))
      .map((name) => ({
        id: name.slice(0, -4),
        bytes: fs.statSync(path.join(folder(baseDir), name)).size,
      }));
  } catch {
    return [];
  }
}

/** id가 없으면 남긴 소리를 모두 지워요. */
export function deleteDesktopAudio(baseDir: string, id?: string): void {
  const ids = id ? [id] : listDesktopAudio(baseDir).map((e) => e.id);
  for (const one of ids) fs.rmSync(fileOf(baseDir, one), { force: true });
}
