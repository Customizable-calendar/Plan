// 온디바이스 음성 인식 전처리(16kHz 모노 16비트 PCM). (담당: B)
// 회의실 잔향·에어컨 저주파 잡음(DC 오프셋, ~85Hz 이하)을 깎고,
// 작은 목소리는 말소리 구간 기준 음량으로 부드럽게 올려서 VAD·STT 인식률을 높여요.

const SAMPLE_RATE = 16_000;
/** 1차 하이패스 필터 차단 주파수(Hz). 에어컨·책상 진동·숨소리 저주파를 줄여요. */
const HIGHPASS_HZ = 85;
/** 1차 하이패스 계수 alpha = RC / (RC + dt) */
const HIGHPASS_ALPHA = 1 / (1 + (2 * Math.PI * HIGHPASS_HZ) / SAMPLE_RATE);

/** 활성 말소리 분석 프레임 크기(20ms = 320샘플) */
const FRAME_SAMPLES = 320;
/** 이 RMS보다 큰 프레임만 말소리 후보로 봐요. 조용한 방 잡음을 증폭하지 않아요. */
const ACTIVE_RMS_FLOOR = 250;
/** Whisper·SenseVoice가 가장 잘 알아듣는 목표 말소리 RMS (약 -19 dBFS) */
const TARGET_SPEECH_RMS = 3600;
/** 최대 증폭 배수. 너무 크게 올리면 주변 잡음이 커져서 4배로 제한해요. */
const MAX_GAIN = 4.0;
/** 최소 배수. 이미 너무 큰 소리는 살짝 낮춰 찢어짐을 막아요. */
const MIN_GAIN = 0.4;
/** 이 진폭(약 -1.4 dBFS) 위는 소프트 리미터(tanh)로 부드럽게 눌러 클리핑을 막아요. */
const SOFT_KNEE = 28_000;
const INT16_MAX = 32_767;

export interface EnhancePcmOptions {
  /** 목표 말소리 RMS. 기본 3600 */
  targetRms?: number;
  /** 최대 증폭 배수. 기본 4.0 */
  maxGain?: number;
}

/**
 * 16kHz 모노 16비트 리틀엔디안 PCM을 전처리한 새 Uint8Array로 돌려줘요.
 * 원본 바이트는 건드리지 않아서 녹음 원본 재생 음질에는 영향이 없어요.
 */
export function enhanceSpeechPcm(pcm: Uint8Array, options: EnhancePcmOptions = {}): Uint8Array {
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount === 0) return pcm.slice();

  const targetRms = options.targetRms ?? TARGET_SPEECH_RMS;
  const maxGain = options.maxGain ?? MAX_GAIN;

  const inView = new DataView(pcm.buffer, pcm.byteOffset, sampleCount * 2);
  const filtered = new Float32Array(sampleCount);

  // 1) 1차 하이패스 필터: y[n] = alpha * (y[n-1] + x[n] - x[n-1])
  let prevX = inView.getInt16(0, true);
  let prevY = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const x = inView.getInt16(i * 2, true);
    const y = HIGHPASS_ALPHA * (prevY + x - prevX);
    filtered[i] = y;
    prevX = x;
    prevY = y;
  }

  // 2) 활성 말소리 프레임(20ms) RMS 측정 → 75백분위수로 대표 말소리 크기 계산
  const activeRms: number[] = [];
  for (let start = 0; start < sampleCount; start += FRAME_SAMPLES) {
    const end = Math.min(sampleCount, start + FRAME_SAMPLES);
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const v = filtered[i]!;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / (end - start));
    if (rms >= ACTIVE_RMS_FLOOR) activeRms.push(rms);
  }

  // 활성 말소리가 없으면(무음·배경 잡음뿐이면) 증폭하지 않고 하이패스만 적용해요.
  let gain = 1;
  if (activeRms.length > 0) {
    activeRms.sort((a, b) => a - b);
    const speechRms = activeRms[Math.floor((activeRms.length - 1) * 0.75)]!;
    const rawGain = targetRms / speechRms;
    gain = Math.min(maxGain, Math.max(MIN_GAIN, rawGain));
  }

  // 3) 게인 적용 + 소프트 리미터(클리핑 방지)
  const out = new Uint8Array(sampleCount * 2);
  const outView = new DataView(out.buffer);
  const headroom = INT16_MAX - SOFT_KNEE;

  for (let i = 0; i < sampleCount; i += 1) {
    let v = filtered[i]! * gain;
    const abs = Math.abs(v);
    if (abs > SOFT_KNEE) {
      const excess = (abs - SOFT_KNEE) / headroom;
      v = Math.sign(v) * (SOFT_KNEE + headroom * Math.tanh(excess));
    }
    const clamped = Math.max(-32_768, Math.min(INT16_MAX, Math.round(v)));
    outView.setInt16(i * 2, clamped, true);
  }

  return out;
}
