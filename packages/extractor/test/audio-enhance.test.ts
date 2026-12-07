import { describe, expect, it } from 'vitest';

import { enhanceSpeechPcm } from '../src';

function makeSinePcm(freqHz: number, amplitude: number, samples: number, dcOffset = 0): Uint8Array {
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples; i += 1) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / 16_000) * amplitude + dcOffset;
    view.setInt16(i * 2, Math.max(-32_768, Math.min(32_767, Math.round(s))), true);
  }
  return bytes;
}

function rmsOf(bytes: Uint8Array): number {
  const n = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = view.getInt16(i * 2, true);
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

function peakOf(bytes: Uint8Array): number {
  const n = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  let peak = 0;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(view.getInt16(i * 2, true)));
  return peak;
}

describe('enhanceSpeechPcm', () => {
  it('작은 목소리 구간은 목표 음량으로 증폭한다', () => {
    // 440Hz, RMS 약 707 (작은 말소리)
    const quiet = makeSinePcm(440, 1000, 3200);
    const enhanced = enhanceSpeechPcm(quiet);
    expect(rmsOf(enhanced)).toBeGreaterThan(rmsOf(quiet) * 3);
    expect(rmsOf(enhanced)).toBeLessThan(4500);
  });

  it('조용한 배경 잡음만 있으면 증폭하지 않는다', () => {
    // RMS 약 70 (활성 말소리 바닥 250 미만)
    const roomNoise = makeSinePcm(440, 100, 3200);
    const enhanced = enhanceSpeechPcm(roomNoise);
    expect(rmsOf(enhanced)).toBeLessThan(120);
  });

  it('DC 오프셋과 저주파(20Hz) 진동 잡음을 크게 줄인다', () => {
    const rumble = makeSinePcm(20, 4000, 3200, 2000);
    const enhanced = enhanceSpeechPcm(rumble);
    // 85Hz 하이패스 통과 후 저주파 에너지가 원본보다 확실히 줄어야 해요.
    const view = new DataView(enhanced.buffer);
    let mean = 0;
    for (let i = 0; i < 3200; i += 1) mean += view.getInt16(i * 2, true);
    expect(Math.abs(mean / 3200)).toBeLessThan(200);
  });

  it('큰 소리도 클리핑 없이 Int16 범위 안에 부드럽게 유지한다', () => {
    const loud = makeSinePcm(440, 30_000, 3200);
    const enhanced = enhanceSpeechPcm(loud);
    expect(peakOf(enhanced)).toBeLessThanOrEqual(32_767);
    expect(rmsOf(enhanced)).toBeLessThan(rmsOf(loud));
  });
});
