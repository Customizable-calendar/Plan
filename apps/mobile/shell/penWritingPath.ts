// 앱 아이콘(접힌 문서+말풍선) 안의 시그니처 파형을 펜이 직접 그리는 경로와
// 균일 호길이(arc-length) 샘플링 유틸이에요.
// 경로 x좌표가 왼쪽에서 오른쪽으로 단조 증가하므로 GPU translateX 클립 마스크와
// 펜 촉 좌표(x, y)가 프레임마다 정확히 맞물려 60fps로 움직여요.

export const STAGE_WIDTH = 220;
export const STAGE_HEIGHT = 188;

export interface Point {
  x: number;
  y: number;
}

interface CubicSegment {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
}

export interface SampledStroke {
  d: string;
  totalLength: number;
  xs: number[];
  ys: number[];
  tilts: number[];
}

// 앱 아이콘 1024 좌표계의 시그니처 파형을 중앙 144x144 스쿼클 배지(x=38..182, y=22..166)에 맞춘 좌표예요.
const WAVE_SEGMENTS: CubicSegment[] = [
  {
    p0: { x: 82.8, y: 90.2 },
    p1: { x: 88.9, y: 90.2 },
    p2: { x: 91.9, y: 75.3 },
    p3: { x: 99.5, y: 75.3 },
  },
  {
    p0: { x: 99.5, y: 75.3 },
    p1: { x: 107.1, y: 75.3 },
    p2: { x: 112.9, y: 101.1 },
    p3: { x: 120.5, y: 101.1 },
  },
  {
    p0: { x: 120.5, y: 101.1 },
    p1: { x: 128.1, y: 101.1 },
    p2: { x: 131.1, y: 86.1 },
    p3: { x: 137.2, y: 86.1 },
  },
];

// 파형이 끝난 뒤 펜이 가볍게 찍고 올라가는 마무리 빛점 위치예요.
export const DOT_POINT: Point = { x: 147, y: 83.5 };

function evalCubic(seg: CubicSegment, u: number): Point {
  const m = 1 - u;
  const m2 = m * m;
  const u2 = u * u;
  return {
    x: m2 * m * seg.p0.x + 3 * m2 * u * seg.p1.x + 3 * m * u2 * seg.p2.x + u2 * u * seg.p3.x,
    y: m2 * m * seg.p0.y + 3 * m2 * u * seg.p1.y + 3 * m * u2 * seg.p2.y + u2 * u * seg.p3.y,
  };
}

function buildPathD(segments: CubicSegment[]): string {
  const first = segments[0].p0;
  const parts = [`M ${first.x} ${first.y}`];
  for (const s of segments) {
    parts.push(`C ${s.p1.x} ${s.p1.y} ${s.p2.x} ${s.p2.y} ${s.p3.x} ${s.p3.y}`);
  }
  return parts.join(' ');
}

function sampleStroke(segments: CubicSegment[], sampleCount: number): SampledStroke {
  const dense: Point[] = [];
  const stepsPerSeg = 32;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const start = i === 0 ? 0 : 1;
    for (let step = start; step <= stepsPerSeg; step += 1) {
      dense.push(evalCubic(seg, step / stepsPerSeg));
    }
  }

  // 누적 호길이를 계산해요.
  const cumLen: number[] = [0];
  for (let i = 1; i < dense.length; i += 1) {
    const dx = dense[i].x - dense[i - 1].x;
    const dy = dense[i].y - dense[i - 1].y;
    cumLen.push(cumLen[i - 1] + Math.hypot(dx, dy));
  }
  const totalLength = cumLen[cumLen.length - 1];

  // 전체 길이를 sampleCount 등분한 지점의 좌표와 필기 기울기(deg)를 뽑아요.
  const xs: number[] = [];
  const ys: number[] = [];
  const tilts: number[] = [];
  let cursor = 0;

  for (let i = 0; i < sampleCount; i += 1) {
    const target = (totalLength * i) / (sampleCount - 1);
    while (cursor < cumLen.length - 2 && cumLen[cursor + 1] < target) {
      cursor += 1;
    }
    const segLen = cumLen[cursor + 1] - cumLen[cursor] || 1;
    const ratio = (target - cumLen[cursor]) / segLen;
    const a = dense[cursor];
    const b = dense[cursor + 1];
    xs.push(a.x + (b.x - a.x) * ratio);
    ys.push(a.y + (b.y - a.y) * ratio);

    // 곡선이 오르내릴 때 손목이 자연스럽게 기울어지는 각도예요(-8도 ~ +8도).
    const rawDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const clamped = Math.max(-8, Math.min(8, rawDeg * 0.14));
    tilts.push(clamped);
  }

  return { d: buildPathD(segments), totalLength, xs, ys, tilts };
}

export const WAVE_STROKE = sampleStroke(WAVE_SEGMENTS, 72);

// Reanimated 워크렛(UI 스레드)에서 미리 계산한 배열을 선형 보간해 부드러운 값을 꺼내요.
export function sampleTable(values: readonly number[], progress: number): number {
  'worklet';
  const clamped = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  const maxIndex = values.length - 1;
  const exact = clamped * maxIndex;
  const low = Math.floor(exact);
  const high = low < maxIndex ? low + 1 : maxIndex;
  const frac = exact - low;
  return values[low] + (values[high] - values[low]) * frac;
}
