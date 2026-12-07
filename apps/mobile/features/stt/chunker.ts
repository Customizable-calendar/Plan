// 긴 녹음을 말이 쉬는 곳에서 20~30초 조각으로 잘라요. (담당: B)
// 조각마다 따로 받아써서 녹음 길이에 상관없이 메모리는 조각 하나만큼만 써요.
// 조각 경계에 0.45초 겹침을 두어 말이 잘리지 않게 하고, 쉬는 곳은 소리 크기(RMS)와 VAD로 찾아요.

export const SAMPLE_RATE = 16_000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2; // 16비트 모노

/** 이만큼 모이면 짧은 쉼(0.4초)에서 자르기 시작해요. */
const MIN_BYTES = 12 * BYTES_PER_SECOND;
/** 이만큼 모인 뒤 길게 쉬면(1.2초) 바로 잘라서 첫 글이 빨리 나오게 해요(VAC 방식). */
const EARLY_MIN_BYTES = 6 * BYTES_PER_SECOND;
/** 이만큼 모이면 쉬는 곳이 없어도 제일 조용한 곳에서 잘라요. */
const MAX_BYTES = 30 * BYTES_PER_SECOND;
/** 말소리 감지가 늦어져도 이만큼 넘으면 바로 잘라요. */
const HARD_BYTES = 40 * BYTES_PER_SECOND;
/** 이만큼 조용하면 말이 쉰 거로 봐요. */
const PAUSE_BYTES = 0.4 * BYTES_PER_SECOND;
/** 이만큼 길게 조용하면 한 문단이 끝난 거로 봐요. */
const LONG_PAUSE_BYTES = 1.2 * BYTES_PER_SECOND;
/** 조각 경계 기본 겹침(초). 자른 지점의 단어가 반으로 끊기지 않게 앞 조각 끝을 다음 조각 머리에 붙여요. */
const DEFAULT_OVERLAP_SECONDS = 0.45;
/** 조각 전체에서 제일 큰 소리가 이보다 작으면 말이 없는 조각이에요. (16비트 최대 32767) */
export const SILENT_RMS = 300;

interface Piece {
  bytes: Uint8Array;
  rms: number;
}

export interface Chunk {
  pcm: Uint8Array;
  /** 녹음 시작부터 이 조각이 시작하는 곳(ms) */
  offsetMs: number;
  /** 말이 없는 조각. 받아쓰면 없는 말을 지어낼 수 있어서 건너뛰어요. */
  silent: boolean;
}

/** 소리 크기(rms)를 막대 높이 0~1로 바꿔요. -60dB 아래는 0, 0dB(최대)는 1이에요. */
export function levelOf(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms / 32767);
  return Math.min(1, Math.max(0, (db + 60) / 60));
}

/** 말이 들린다고 볼 막대 높이(조용한 조각 기준 소리의 두 배쯤) */
export const SPEECH_LEVEL = levelOf(SILENT_RMS * 2);

export function rmsOf(bytes: Uint8Array): number {
  const n = Math.floor(bytes.length / 2);
  if (n === 0) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = view.getInt16(i * 2, true);
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** 소리(pcm)에서 minBytes 뒤에 자를 곳(바이트)을 찾아요. 못 찾으면 null */
export type FindGap = (pcm: Uint8Array, minBytes: number) => Promise<number | null>;

function concat(pieces: Piece[]): Uint8Array {
  const size = pieces.reduce((s, p) => s + p.bytes.length, 0);
  const out = new Uint8Array(size - (size % 2));
  let at = 0;
  for (const p of pieces) {
    const n = Math.min(p.bytes.length, out.length - at);
    out.set(p.bytes.subarray(0, n), at);
    at += n;
  }
  return out;
}

/** taken 끝부분에서 최대 maxBytes만큼 겹침용 조각을 골라요(항상 최소 1개는 비워 앞으로 진행해요). */
function tailOverlap(taken: Piece[], maxBytes: number): { pieces: Piece[]; bytes: number } {
  if (maxBytes <= 0 || taken.length <= 1) return { pieces: [], bytes: 0 };
  const kept: Piece[] = [];
  let bytes = 0;
  for (let i = taken.length - 1; i >= 1; i--) {
    const piece = taken[i]!;
    if (bytes + piece.bytes.length > maxBytes && kept.length > 0) break;
    kept.unshift(piece);
    bytes += piece.bytes.length;
    if (bytes >= maxBytes) break;
  }
  return { pieces: kept, bytes };
}

/** 모델 속도에 따라 조각 분할 간격을 조절할 때 넘기는 옵션(초 단위) */
export interface ChunkerOptions {
  /** 이만큼 모이면 짧은 쉼(0.4초)에서 자르기 시작해요. */
  minSeconds?: number;
  /** 이만큼 모인 뒤 길게 쉬면 바로 잘라서 첫 글이 빨리 나오게 해요. */
  earlyMinSeconds?: number;
  /** 길게 쉰 거로 볼 무음 길이(초). */
  longPauseSeconds?: number;
  /** 다음 조각 머리에 남길 경계 겹침 길이(초). 기본 0.45초 */
  overlapSeconds?: number;
}

/**
 * 녹음 데이터를 받아서 조각이 되면 onChunk로 넘겨요.
 * push()는 녹음 데이터가 올 때마다, flush()는 녹음을 끝낼 때 불러요.
 * findGap을 주면 30초가 되도록 쉬는 곳을 못 찾았을 때 말소리 감지로 말이 끊기지 않는 곳을 찾아요.
 */
export function createChunker(
  onChunk: (chunk: Chunk) => void,
  findGap?: FindGap,
  options?: ChunkerOptions,
) {
  const minBytes = Math.round(
    (options?.minSeconds ?? MIN_BYTES / BYTES_PER_SECOND) * BYTES_PER_SECOND,
  );
  const earlyMinBytes = Math.round(
    (options?.earlyMinSeconds ?? EARLY_MIN_BYTES / BYTES_PER_SECOND) * BYTES_PER_SECOND,
  );
  const longPauseBytes = Math.round(
    (options?.longPauseSeconds ?? LONG_PAUSE_BYTES / BYTES_PER_SECOND) * BYTES_PER_SECOND,
  );
  const overlapBytes =
    Math.round((options?.overlapSeconds ?? DEFAULT_OVERLAP_SECONDS) * BYTES_PER_SECOND) & ~1;

  let pieces: Piece[] = [];
  let pending = 0;
  let emitted = 0; // 현재 pieces[0]이 가리키는 녹음 시작 위치(바이트)

  const emit = (count: number, keepOverlap = true) => {
    const taken = pieces.slice(0, count);
    const rest = pieces.slice(count);
    const size = taken.reduce((s, p) => s + p.bytes.length, 0);
    const overlap = keepOverlap ? tailOverlap(taken, overlapBytes) : { pieces: [], bytes: 0 };
    pieces = [...overlap.pieces, ...rest];
    const advanced = size - overlap.bytes;
    pending = Math.max(0, pending - advanced);
    const pcm = concat(taken);
    const offsetMs = Math.round((emitted / BYTES_PER_SECOND) * 1000);
    emitted += advanced;
    const loudest = taken.reduce((m, p) => Math.max(m, p.rms), 0);
    if (pcm.length > 0) onChunk({ pcm, offsetMs, silent: loudest < SILENT_RMS });
  };

  /** 끝에서 pauseBytes만큼이 조각 평소 소리보다 확실히 작으면 쉬는 곳이에요. */
  const endsWithPause = (pauseBytes = PAUSE_BYTES) => {
    const level = median(pieces.map((p) => p.rms));
    let quiet = 0;
    for (let i = pieces.length - 1; i >= 0; i--) {
      const p = pieces[i]!;
      if (p.rms > Math.max(level * 0.35, SILENT_RMS * 0.5)) break;
      quiet += p.bytes.length;
      if (quiet >= pauseBytes) return true;
    }
    return false;
  };

  /** MIN~MAX 사이에서 제일 조용한 곳 바로 뒤까지의 개수 */
  const quietestCut = () => {
    let at = 0;
    let best = pieces.length;
    let bestRms = Infinity;
    for (let i = 0; i < pieces.length; i++) {
      at += pieces[i]!.bytes.length;
      if (at < minBytes) continue;
      if (pieces[i]!.rms <= bestRms) {
        bestRms = pieces[i]!.rms;
        best = i + 1;
      }
    }
    return best;
  };

  /** 앞에서부터 bytes만큼 덮는 조각 수 */
  const countFor = (bytes: number) => {
    let at = 0;
    for (let i = 0; i < pieces.length; i++) {
      at += pieces[i]!.bytes.length;
      if (at >= bytes) return i + 1;
    }
    return pieces.length;
  };

  let searching = false;
  /** 말소리 감지로 자를 곳을 찾아요. 찾는 동안 다른 데서 먼저 잘랐으면 버려요. */
  const searchGap = (find: FindGap) => {
    searching = true;
    const from = emitted;
    find(concat(pieces), minBytes)
      .catch(() => null)
      .then((cut) => {
        searching = false;
        if (emitted !== from || pieces.length === 0) return;
        emit(cut === null ? quietestCut() : countFor(cut));
      });
  };

  return {
    push(bytes: Uint8Array) {
      pieces.push({ bytes, rms: rmsOf(bytes) });
      pending += bytes.length;
      if (pending < earlyMinBytes) return;
      if (pending < minBytes) {
        if (endsWithPause(longPauseBytes)) emit(pieces.length);
        return;
      }
      if (endsWithPause()) emit(pieces.length);
      else if (pending >= HARD_BYTES || (pending >= MAX_BYTES && !findGap)) emit(quietestCut());
      else if (pending >= MAX_BYTES && !searching) searchGap(findGap!);
    },
    flush() {
      if (pieces.length) emit(pieces.length, false);
    },
    /** 아직 조각이 안 된 소리 길이(바이트) */
    pendingBytes: () => pending,
    /** 아직 조각이 안 된 소리 (미리 받아쓰기용) */
    pendingPcm: () => concat(pieces),
    /** 현재 조각 시작 위치(바이트) */
    emittedBytes: () => emitted,
  };
}
