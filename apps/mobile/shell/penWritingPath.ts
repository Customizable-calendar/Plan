// 펜 필기 로딩 모션에서 쓰는 베지어 곡선 경로와 균일 호길이(arc-length) 샘플링 유틸이에요.
// SVG strokeDashoffset은 선의 실제 길이에 비례하므로, 같은 길이 비율로 펜 촉 좌표(x, y)를
// 미리 뽑아 두면 애니메이션 프레임마다 펜 촉과 잉크 끝점이 정확히 맞물려 움직여요.

export const STAGE_WIDTH = 220;
export const STAGE_HEIGHT = 156;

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

const LINE_1_SEGMENTS: CubicSegment[] = [
  { p0: { x: 44, y: 67 }, p1: { x: 50, y: 54 }, p2: { x: 59, y: 54 }, p3: { x: 66, y: 66 } },
  { p0: { x: 66, y: 66 }, p1: { x: 72, y: 74 }, p2: { x: 80, y: 57 }, p3: { x: 90, y: 65 } },
  { p0: { x: 90, y: 65 }, p1: { x: 98, y: 72 }, p2: { x: 108, y: 55 }, p3: { x: 118, y: 65 } },
  { p0: { x: 118, y: 65 }, p1: { x: 126, y: 73 }, p2: { x: 136, y: 57 }, p3: { x: 146, y: 65 } },
  { p0: { x: 146, y: 65 }, p1: { x: 154, y: 70 }, p2: { x: 162, y: 61 }, p3: { x: 170, y: 64 } },
];

const LINE_2_SEGMENTS: CubicSegment[] = [
  { p0: { x: 44, y: 101 }, p1: { x: 52, y: 87 }, p2: { x: 62, y: 108 }, p3: { x: 74, y: 98 } },
  { p0: { x: 74, y: 98 }, p1: { x: 84, y: 89 }, p2: { x: 94, y: 107 }, p3: { x: 106, y: 98 } },
  { p0: { x: 106, y: 98 }, p1: { x: 114, y: 92 }, p2: { x: 120, y: 102 }, p3: { x: 128, y: 99 } },
];

export const DOT_POINT: Point = { x: 140, y: 100 };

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
  const stepsPerSeg = 28;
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

    // 곡선이 올라가고 내려갈 때 손목이 자연스럽게 기울어지는 각도예요(-7도 ~ +7도).
    const rawDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const clamped = Math.max(-7, Math.min(7, rawDeg * 0.14));
    tilts.push(clamped);
  }

  return { d: buildPathD(segments), totalLength, xs, ys, tilts };
}

export const LINE_1 = sampleStroke(LINE_1_SEGMENTS, 64);
export const LINE_2 = sampleStroke(LINE_2_SEGMENTS, 44);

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
