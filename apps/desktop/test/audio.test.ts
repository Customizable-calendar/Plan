import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  deleteDesktopAudio,
  listDesktopAudio,
  readDesktopAudio,
  saveDesktopAudio,
  wavHeader,
} from '../src/audio.js';

const dirs: string[] = [];
const tempDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'noteapp-audio-test-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('desktop audio', () => {
  it('WAV 머리에 소리 길이와 16kHz 모노를 적어요', () => {
    const h = wavHeader(32_000);
    expect(h.toString('ascii', 0, 4)).toBe('RIFF');
    expect(h.readUInt32LE(24)).toBe(16_000);
    expect(h.readUInt16LE(22)).toBe(1);
    expect(h.readUInt32LE(40)).toBe(32_000);
  });

  it('남기고, 읽고, 목록에 보이고, 지워요', async () => {
    const base = tempDir();
    const pcm = new Uint8Array([1, 2, 3, 4, 5]);
    await saveDesktopAudio(base, 'desktop-audio-1', pcm);
    expect(Array.from((await readDesktopAudio(base, 'desktop-audio-1'))!)).toEqual([1, 2, 3, 4]);
    expect(listDesktopAudio(base)).toEqual([{ id: 'desktop-audio-1', bytes: 48 }]);
    deleteDesktopAudio(base);
    expect(listDesktopAudio(base)).toEqual([]);
    expect(await readDesktopAudio(base, 'desktop-audio-1')).toBeNull();
  });

  it('폴더 밖을 가리키는 이름은 막아요', async () => {
    const base = tempDir();
    await expect(saveDesktopAudio(base, '../evil', new Uint8Array(2))).rejects.toThrow();
    expect(await readDesktopAudio(base, '..\evil')).toBeNull();
  });
});
