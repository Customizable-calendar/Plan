import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  listDesktopModels,
  pcm16ToFloat32,
  splitPcmBytes,
  stripSenseVoiceTags,
} from '../src/stt.js';

describe('desktop stt helpers', () => {
  it('SenseVoice 언어·감정 꼬리표를 깔끔하게 지워요', () => {
    expect(stripSenseVoiceTags('<|ko|><|NEUTRAL|><|Speech|> 안녕하세요. ')).toBe('안녕하세요.');
    expect(stripSenseVoiceTags('language Korean<asr_text>API 정리했어요.</asr_text>')).toBe(
      'API 정리했어요.',
    );
  });

  it('16비트 PCM을 -1~1 Float32Array로 정확히 바꿔요', () => {
    const buf = new ArrayBuffer(6);
    const view = new DataView(buf);
    view.setInt16(0, 0, true);
    view.setInt16(2, 16384, true);
    view.setInt16(4, -32768, true);
    const samples = pcm16ToFloat32(new Uint8Array(buf));
    expect(samples.length).toBe(3);
    expect(samples[0]).toBeCloseTo(0, 5);
    expect(samples[1]).toBeCloseTo(0.5, 5);
    expect(samples[2]).toBeCloseTo(-1, 5);
  });

  it('30초가 넘는 PCM을 2바이트 경계로 나눠요', () => {
    const fortySeconds = new Uint8Array(40 * 32_000);
    const parts = splitPcmBytes(fortySeconds, 30);
    expect(parts.length).toBe(2);
    expect(parts[0]!.length % 2).toBe(0);
    expect(parts[0]!.length + parts[1]!.length).toBe(fortySeconds.length);
  });

  it('모델 파일이 없으면 downloaded=false, partial=null을 돌려줘요', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noteapp-stt-test-'));
    try {
      const list = listDesktopModels(tmp);
      expect(list).toEqual([{ id: 'sensevoice', downloaded: false, partial: null }]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
