// 순수 TypeScript로 작성한 로컬 해시태그 임베딩 수학 · 토크나이저 · 의미 유사도 엔진이에요.
// React Native / Expo / Node(node --test) 어디서든 동일하게 실행돼요.
import type { TagCategory, TagSuggestion } from '@noteapp/shared';

export type SafetensorsLayout = {
  dataStart: number;
  weightsOffset: number;
  embeddingsOffset: number;
  vocabSize: number;
  dim: number;
};

/**
 * 500k+ Unigram 어휘를 JS `Map`(132MB+ 힙) 대신 flat UTF-8 바이트 버퍼와
 * 오픈-어드레싱 FNV-1a TypedArray 해시 테이블(~15MB)로 보관해 모바일 OOM을 방지해요.
 */
export type UnigramVocabIndex = {
  vocabSize: number;
  maxPieceLen: number;
  bytes: Uint8Array;
  offsets: Uint32Array;
  scores: Float64Array;
  slots: Int32Array;
  mask: number;
};

export type SemanticLinkReason = 'embedding' | 'synonym' | 'context' | 'category';

export type SemanticTagLink = {
  source: string;
  target: string;
  similarity: number;
  reason: SemanticLinkReason;
};

type SafetensorsTensorEntry = {
  dtype?: string;
  shape?: number[];
  data_offsets?: number[];
};

const EXPLICIT_TAG_RE = /(?:^|[^\p{L}\p{M}\p{N}_/#.-])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)/gu;

/**
 * safetensors 파일 앞부분(헤더)을 읽어 `weights(F32)`와 `embeddings(I8)` 바이트 위치를 계산해요.
 * 전체 130MB를 메모리에 올리지 않고 필요한 토큰 행만 건너뛰어 읽기 위해 사용해요.
 */
export function parseSafetensorsHeader(buffer: ArrayBuffer): SafetensorsLayout {
  if (buffer.byteLength < 8) {
    throw new Error('임베딩 모델 헤더가 손상되었어요.');
  }
  const view = new DataView(buffer);
  const low = view.getUint32(0, true);
  const high = view.getUint32(4, true);
  const headerLen = low + high * 2 ** 32;
  if (!Number.isFinite(headerLen) || headerLen <= 0 || 8 + headerLen > buffer.byteLength) {
    throw new Error('임베딩 모델 헤더 길이가 올바르지 않아요.');
  }

  const headerText = new TextDecoder().decode(new Uint8Array(buffer, 8, headerLen));
  const parsed = JSON.parse(headerText) as Record<string, SafetensorsTensorEntry>;
  const weights = parsed.weights;
  const embeddings = parsed.embeddings;

  if (
    !weights?.data_offsets ||
    weights.data_offsets.length !== 2 ||
    !embeddings?.data_offsets ||
    embeddings.data_offsets.length !== 2 ||
    !embeddings.shape ||
    embeddings.shape.length !== 2
  ) {
    throw new Error('지원하지 않는 safetensors 텐서 구조예요.');
  }

  const [vocabSize, dim] = embeddings.shape;
  if (vocabSize <= 0 || dim <= 0) {
    throw new Error('임베딩 차원 정보가 올바르지 않아요.');
  }

  const dataStart = 8 + headerLen;
  return {
    dataStart,
    weightsOffset: dataStart + weights.data_offsets[0],
    embeddingsOffset: dataStart + embeddings.data_offsets[0],
    vocabSize,
    dim,
  };
}

const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;

function hashBytesFnv1a(buf: Uint8Array, start: number, end: number): number {
  let h = FNV_OFFSET_BASIS;
  for (let i = start; i < end; i += 1) {
    h ^= buf[i];
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

function bytesEqualSlice(
  a: Uint8Array,
  aStart: number,
  aEnd: number,
  b: Uint8Array,
  bStart: number,
  bEnd: number,
): boolean {
  const len = aEnd - aStart;
  if (len !== bEnd - bStart) return false;
  for (let i = 0; i < len; i += 1) {
    if (a[aStart + i] !== b[bStart + i]) return false;
  }
  return true;
}

/** 단일 UTF-16 코드포인트를 UTF-8 바이트로 버퍼에 쓰고 다음 쓰기 위치를 반환해요. */
function writeCodePointUtf8(cp: number, out: Uint8Array, pos: number): number {
  if (cp <= 0x7f) {
    out[pos] = cp;
    return pos + 1;
  }
  if (cp <= 0x7ff) {
    out[pos] = 0xc0 | (cp >> 6);
    out[pos + 1] = 0x80 | (cp & 0x3f);
    return pos + 2;
  }
  if (cp <= 0xffff) {
    out[pos] = 0xe0 | (cp >> 12);
    out[pos + 1] = 0x80 | ((cp >> 6) & 0x3f);
    out[pos + 2] = 0x80 | (cp & 0x3f);
    return pos + 3;
  }
  out[pos] = 0xf0 | (cp >> 18);
  out[pos + 1] = 0x80 | ((cp >> 12) & 0x3f);
  out[pos + 2] = 0x80 | ((cp >> 6) & 0x3f);
  out[pos + 3] = 0x80 | (cp & 0x3f);
  return pos + 4;
}

function encodeStringToUtf8WithOffsets(text: string): {
  bytes: Uint8Array;
  charToByte: Int32Array;
} {
  const n = text.length;
  const bytes = new Uint8Array(n * 3 + 4);
  const charToByte = new Int32Array(n + 1);
  let bytePos = 0;
  for (let i = 0; i < n; i += 1) {
    charToByte[i] = bytePos;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < n) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        const cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        bytePos = writeCodePointUtf8(cp, bytes, bytePos);
        i += 1;
        charToByte[i] = bytePos;
        continue;
      }
    }
    bytePos = writeCodePointUtf8(code, bytes, bytePos);
  }
  charToByte[n] = bytePos;
  return { bytes: bytes.subarray(0, bytePos), charToByte };
}

function parseHex4(text: string, pos: number): number {
  let val = 0;
  for (let k = 0; k < 4; k += 1) {
    const ch = text.charCodeAt(pos + k);
    val <<= 4;
    if (ch >= 48 && ch <= 57) val |= ch - 48;
    else if (ch >= 65 && ch <= 70) val |= ch - 55;
    else if (ch >= 97 && ch <= 102) val |= ch - 87;
    else return -1;
  }
  return val;
}

function finalizeCompactUnigramIndex(
  vocabSize: number,
  maxPieceLen: number,
  rawBytes: Uint8Array,
  byteLen: number,
  rawOffsets: Uint32Array,
  rawScores: Float64Array,
): UnigramVocabIndex {
  const bytes =
    rawBytes.byteLength > byteLen + 65536 ? rawBytes.slice(0, byteLen) : rawBytes.subarray(0, byteLen);
  const offsets =
    rawOffsets.length > vocabSize + 4096
      ? rawOffsets.slice(0, vocabSize + 1)
      : rawOffsets.subarray(0, vocabSize + 1);
  const scores =
    rawScores.length > vocabSize + 4096
      ? rawScores.slice(0, vocabSize)
      : rawScores.subarray(0, vocabSize);

  let cap = 16;
  const minCap = Math.max(16, Math.ceil(vocabSize * 1.5));
  while (cap < minCap) cap <<= 1;
  const mask = cap - 1;
  const slots = new Int32Array(cap).fill(-1);

  for (let id = 0; id < vocabSize; id += 1) {
    const start = offsets[id];
    const end = offsets[id + 1];
    if (end <= start && id > 0) continue;
    let slot = hashBytesFnv1a(bytes, start, end) & mask;
    while (true) {
      const existing = slots[slot];
      if (existing === -1) {
        slots[slot] = id;
        break;
      }
      if (bytesEqualSlice(bytes, offsets[existing], offsets[existing + 1], bytes, start, end)) {
        // 중복 piece가 있을 때 기존 Map.set과 동일하게 나중 ID가 우선해요.
        slots[slot] = id;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }

  return {
    vocabSize,
    maxPieceLen,
    bytes,
    offsets,
    scores,
    slots,
    mask,
  };
}

/**
 * 대용량 `tokenizer.json`(50만+ 어휘)에서 `JSON.parse` 중간 배열/객체 폭증 없이
 * `"model": { ... "vocab": [[piece, score], ...] }` 구간을 스트리밍 스캔해 flat TypedArray로 적재해요.
 */
function tryBuildUnigramIndexStreaming(text: string): UnigramVocabIndex | null {
  const len = text.length;
  // 문자열 리터럴을 건너뛰며 최상위/중첩 `"model"` 안의 `"vocab"` 배열 시작 `[`을 찾아요.
  let pos = 0;
  let inModel = false;
  let modelDepth = -1;
  let depth = 0;
  let vocabArrayStart = -1;

  while (pos < len) {
    const ch = text.charCodeAt(pos);
    if (ch === 34) {
      // '"'
      const strStart = pos + 1;
      pos += 1;
      while (pos < len) {
        const c = text.charCodeAt(pos);
        if (c === 92) {
          pos += 2;
          continue;
        }
        if (c === 34) break;
        pos += 1;
      }
      const strEnd = pos;
      pos += 1;
      // 키인지 확인하기 위해 공백 뒤 ':' 검사
      let look = pos;
      while (look < len && text.charCodeAt(look) <= 32) look += 1;
      if (look < len && text.charCodeAt(look) === 58) {
        const keyLen = strEnd - strStart;
        if (keyLen === 5 && text.startsWith('model', strStart)) {
          let valPos = look + 1;
          while (valPos < len && text.charCodeAt(valPos) <= 32) valPos += 1;
          if (valPos < len && text.charCodeAt(valPos) === 123) {
            inModel = true;
            modelDepth = depth + 1;
          }
        } else if (inModel && depth === modelDepth && keyLen === 5 && text.startsWith('vocab', strStart)) {
          let valPos = look + 1;
          while (valPos < len && text.charCodeAt(valPos) <= 32) valPos += 1;
          if (valPos < len && text.charCodeAt(valPos) === 91) {
            vocabArrayStart = valPos + 1;
            break;
          }
        }
      }
      continue;
    }
    if (ch === 123 || ch === 91) {
      depth += 1;
    } else if (ch === 125 || ch === 93) {
      if (inModel && depth === modelDepth) {
        inModel = false;
        modelDepth = -1;
      }
      depth -= 1;
    }
    pos += 1;
  }

  if (vocabArrayStart < 0) return null;

  let byteCap = Math.max(4096, Math.min(12 * 1024 * 1024, Math.floor(len * 0.42)));
  let entryCap = Math.max(256, Math.min(600_000, Math.floor(len / 28)));
  let rawBytes = new Uint8Array(byteCap);
  let rawOffsets = new Uint32Array(entryCap + 1);
  let rawScores = new Float64Array(entryCap);
  let byteLen = 0;
  let vocabSize = 0;
  let maxPieceLen = 1;

  const ensureBytes = (extra: number) => {
    if (byteLen + extra <= byteCap) return;
    while (byteCap < byteLen + extra) byteCap *= 2;
    const grown = new Uint8Array(byteCap);
    grown.set(rawBytes.subarray(0, byteLen));
    rawBytes = grown;
  };
  const ensureEntry = () => {
    if (vocabSize < entryCap) return;
    entryCap *= 2;
    const nextOff = new Uint32Array(entryCap + 1);
    nextOff.set(rawOffsets.subarray(0, vocabSize + 1));
    rawOffsets = nextOff;
    const nextScores = new Float64Array(entryCap);
    nextScores.set(rawScores.subarray(0, vocabSize));
    rawScores = nextScores;
  };

  let p = vocabArrayStart;
  while (p < len) {
    while (p < len && (text.charCodeAt(p) <= 32 || text.charCodeAt(p) === 44)) p += 1;
    if (p >= len) return null;
    if (text.charCodeAt(p) === 93) {
      // ']' vocab 배열 끝
      rawOffsets[vocabSize] = byteLen;
      return finalizeCompactUnigramIndex(
        vocabSize,
        maxPieceLen,
        rawBytes,
        byteLen,
        rawOffsets,
        rawScores,
      );
    }
    if (text.charCodeAt(p) !== 91) return null; // '['
    p += 1;
    while (p < len && text.charCodeAt(p) <= 32) p += 1;
    if (p >= len || text.charCodeAt(p) !== 34) return null; // '"'
    p += 1;

    ensureEntry();
    rawOffsets[vocabSize] = byteLen;
    let pieceUtf16Len = 0;

    while (p < len) {
      const c = text.charCodeAt(p);
      if (c === 34) {
        p += 1;
        break;
      }
      ensureBytes(4);
      if (c === 92) {
        // '\' escape
        p += 1;
        if (p >= len) return null;
        const esc = text.charCodeAt(p);
        p += 1;
        let cp = -1;
        if (esc === 34) cp = 34;
        else if (esc === 92) cp = 92;
        else if (esc === 47) cp = 47;
        else if (esc === 98) cp = 8;
        else if (esc === 102) cp = 12;
        else if (esc === 110) cp = 10;
        else if (esc === 114) cp = 13;
        else if (esc === 116) cp = 9;
        else if (esc === 117 && p + 4 <= len) {
          const u1 = parseHex4(text, p);
          if (u1 < 0) return null;
          p += 4;
          if (
            u1 >= 0xd800 &&
            u1 <= 0xdbff &&
            p + 6 <= len &&
            text.charCodeAt(p) === 92 &&
            text.charCodeAt(p + 1) === 117
          ) {
            const u2 = parseHex4(text, p + 2);
            if (u2 >= 0xdc00 && u2 <= 0xdfff) {
              p += 6;
              cp = ((u1 - 0xd800) << 10) + (u2 - 0xdc00) + 0x10000;
              byteLen = writeCodePointUtf8(cp, rawBytes, byteLen);
              pieceUtf16Len += 2;
              continue;
            }
          }
          cp = u1;
        } else {
          return null;
        }
        byteLen = writeCodePointUtf8(cp, rawBytes, byteLen);
        pieceUtf16Len += 1;
        continue;
      }
      if (c >= 0xd800 && c <= 0xdbff && p + 1 < len) {
        const low = text.charCodeAt(p + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          const cp = ((c - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
          byteLen = writeCodePointUtf8(cp, rawBytes, byteLen);
          pieceUtf16Len += 2;
          p += 2;
          continue;
        }
      }
      byteLen = writeCodePointUtf8(c, rawBytes, byteLen);
      pieceUtf16Len += 1;
      p += 1;
    }

    while (p < len && text.charCodeAt(p) <= 32) p += 1;
    if (p >= len || text.charCodeAt(p) !== 44) return null; // ','
    p += 1;
    while (p < len && text.charCodeAt(p) <= 32) p += 1;
    const numStart = p;
    while (p < len) {
      const nc = text.charCodeAt(p);
      if (nc === 93 || nc <= 32 || nc === 44) break;
      p += 1;
    }
    const score = Number(text.slice(numStart, p));
    if (!Number.isFinite(score)) return null;
    while (p < len && text.charCodeAt(p) <= 32) p += 1;
    if (p >= len || text.charCodeAt(p) !== 93) return null; // ']'
    p += 1;

    rawScores[vocabSize] = score;
    if (pieceUtf16Len > maxPieceLen) maxPieceLen = pieceUtf16Len;
    vocabSize += 1;
  }

  return null;
}

/**
 * Hugging Face `tokenizer.json`의 SentencePiece Unigram vocab(`[piece, score][]`)을
 * 저메모리 flat TypedArray 해시 테이블(~15MB)로 색인해요.
 */
export function buildUnigramIndex(tokenizerJsonText: string): UnigramVocabIndex {
  const streamed = tryBuildUnigramIndexStreaming(tokenizerJsonText);
  if (streamed) return streamed;

  const parsed = JSON.parse(tokenizerJsonText) as {
    model?: { vocab?: unknown };
  };
  const vocab = parsed.model?.vocab;
  if (!Array.isArray(vocab)) {
    throw new Error('지원하지 않는 토크나이저 형식이에요.');
  }

  let byteCap = Math.max(256, vocab.length * 12);
  let rawBytes = new Uint8Array(byteCap);
  const rawOffsets = new Uint32Array(vocab.length + 1);
  const rawScores = new Float64Array(vocab.length);
  let byteLen = 0;
  let maxPieceLen = 1;

  for (let i = 0; i < vocab.length; i += 1) {
    rawOffsets[i] = byteLen;
    const entry = vocab[i];
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'number') {
      rawScores[i] = -1e9;
      continue;
    }
    const piece = entry[0];
    if (piece.length > maxPieceLen) maxPieceLen = piece.length;
    const needed = piece.length * 3 + 4;
    if (byteLen + needed > byteCap) {
      while (byteCap < byteLen + needed) byteCap *= 2;
      const grown = new Uint8Array(byteCap);
      grown.set(rawBytes.subarray(0, byteLen));
      rawBytes = grown;
    }
    for (let k = 0; k < piece.length; k += 1) {
      const code = piece.charCodeAt(k);
      if (code >= 0xd800 && code <= 0xdbff && k + 1 < piece.length) {
        const low = piece.charCodeAt(k + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          const cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
          byteLen = writeCodePointUtf8(cp, rawBytes, byteLen);
          k += 1;
          continue;
        }
      }
      byteLen = writeCodePointUtf8(code, rawBytes, byteLen);
    }
    rawScores[i] = entry[1];
  }
  rawOffsets[vocab.length] = byteLen;
  return finalizeCompactUnigramIndex(
    vocab.length,
    maxPieceLen,
    rawBytes,
    byteLen,
    rawOffsets,
    rawScores,
  );
}

const UNIGRAM_PUNCT_PAD_RE = /([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;

/**
 * Unigram Viterbi DP로 문장을 가장 확률이 높은 서브워드 ID 목록으로 나눠요.
 * 롤링 FNV-1a 해시와 flat UTF-8 슬라이스 비교로 문자열 할당 없이 O(1) 조회해요.
 * 특수 토큰과 공백 마커(`id <= 4`)는 제외해 의미 있는 토큰만 남겨요.
 */
export function tokenizeUnigram(text: string, index: UnigramVocabIndex): number[] {
  const cleaned = text
    .normalize('NFKC')
    .replace(UNIGRAM_PUNCT_PAD_RE, ' $1 ')
    .trim()
    .replace(/\s+/g, '▁');
  if (!cleaned) return [];

  const norm = `▁${cleaned}`;
  const n = norm.length;
  const { bytes: normBytes, charToByte } = encodeStringToUtf8WithOffsets(norm);
  const maxStep = Math.max(1, Math.min(index.maxPieceLen, 16));
  const dp = new Float64Array(n + 1).fill(-1e18);
  const back = new Int32Array(n + 1).fill(-1);
  const backId = new Int32Array(n + 1).fill(-1);
  dp[0] = 0;

  const { bytes: vocabBytes, offsets: vocabOffsets, scores: vocabScores, slots, mask } = index;

  for (let i = 0; i < n; i += 1) {
    if (dp[i] <= -1e17) continue;
    const bStart = charToByte[i];
    const limit = Math.min(n, i + maxStep);
    let matchedAny = false;
    let rollingHash = FNV_OFFSET_BASIS;
    let prevByteEnd = bStart;

    for (let j = i + 1; j <= limit; j += 1) {
      const bEnd = charToByte[j];
      for (let b = prevByteEnd; b < bEnd; b += 1) {
        rollingHash ^= normBytes[b];
        rollingHash = Math.imul(rollingHash, FNV_PRIME);
      }
      prevByteEnd = bEnd;
      if (bEnd === bStart) continue;

      let slot = (rollingHash >>> 0) & mask;
      let hitId = -1;
      while (true) {
        const candId = slots[slot];
        if (candId === -1) break;
        if (
          bytesEqualSlice(
            vocabBytes,
            vocabOffsets[candId],
            vocabOffsets[candId + 1],
            normBytes,
            bStart,
            bEnd,
          )
        ) {
          hitId = candId;
          break;
        }
        slot = (slot + 1) & mask;
      }

      if (hitId >= 0) {
        matchedAny = true;
        const cand = dp[i] + vocabScores[hitId];
        if (cand > dp[j]) {
          dp[j] = cand;
          back[j] = i;
          backId[j] = hitId;
        }
      }
    }
    if (!matchedAny) {
      const cand = dp[i] - 20;
      if (cand > dp[i + 1]) {
        dp[i + 1] = cand;
        back[i + 1] = i;
        backId[i + 1] = -1;
      }
    }
  }

  const ids: number[] = [];
  for (let cur = n; cur > 0 && back[cur] >= 0; cur = back[cur]) {
    if (backId[cur] > 4) {
      ids.push(backId[cur]);
    }
  }
  return ids.reverse();
}

/**
 * INT8 양자화 임베딩 행과 토큰별 F32 스케일(`weights`)을 역양자화해 합산한 뒤 L2 정규화해요.
 */
export function poolQuantizedRows(
  rows: readonly { scale: number; values: Int8Array }[],
  dim: number,
): Float32Array {
  const out = new Float32Array(dim);
  for (const row of rows) {
    const len = Math.min(dim, row.values.length);
    for (let d = 0; d < len; d++) {
      out[d] += row.values[d] * row.scale;
    }
  }
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    normSq += out[d] * out[d];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let d = 0; d < dim; d++) {
      out[d] /= norm;
    }
  }
  return out;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

function l2NormalizeVector(vec: Float32Array): Float32Array | null {
  let normSq = 0;
  for (let d = 0; d < vec.length; d++) {
    normSq += vec[d] * vec[d];
  }
  const norm = Math.sqrt(normSq);
  if (!(norm > 1e-6)) return null;
  const out = new Float32Array(vec.length);
  for (let d = 0; d < vec.length; d++) {
    out[d] = vec[d] / norm;
  }
  return out;
}

/** 태그 자체 벡터(72%)와 일정 제목 문맥 벡터(28%)를 고정 비율로 합성하고 L2 정규화해요. */
export function blendTagAndContextVectors(
  tagVec: Float32Array | null,
  contextVec: Float32Array | null,
  tagWeight = 0.72,
): Float32Array | null {
  if (!tagVec && !contextVec) return null;
  if (!tagVec) return contextVec;
  if (!contextVec) return tagVec;
  const dim = Math.min(tagVec.length, contextVec.length);
  if (dim === 0) return tagVec;
  const wTag = Math.max(0, Math.min(1, tagWeight));
  const wCtx = 1 - wTag;
  const blended = new Float32Array(dim);
  for (let d = 0; d < dim; d++) {
    blended[d] = tagVec[d] * wTag + contextVec[d] * wCtx;
  }
  return l2NormalizeVector(blended) ?? tagVec;
}

/**
 * 정적 임베딩(Model2Vec 등)의 공통 평균 방향과 상위 주성분 편향(Adaptive ABTT Top-2)을
 * 제로할당 거듭제곱 반복(power iteration)으로 제거해 무관한 태그 간 이방성 기저 유사도를 낮춰요.
 * 표본이 적은 경우(minCount 미만)에는 왜곡을 막기 위해 원형 벡터를 그대로 돌려줘요.
 */
export function centerAndNormalizeVectors(
  vectors: ReadonlyMap<string, Float32Array>,
  shrinkage = 0.5,
  minCount = 6,
  maxRemovedPcs?: number,
): Map<string, Float32Array> {
  if (vectors.size < minCount) {
    return new Map(vectors);
  }
  let dim = 0;
  for (const vec of vectors.values()) {
    if (vec.length > 0) {
      dim = vec.length;
      break;
    }
  }
  if (dim === 0) return new Map(vectors);

  const validKeys: string[] = [];
  const validVecs: Float32Array[] = [];
  for (const [key, vec] of vectors.entries()) {
    if (vec.length === dim) {
      validKeys.push(key);
      validVecs.push(vec);
    }
  }
  const m = validVecs.length;
  if (m < minCount) {
    return new Map(vectors);
  }

  const mean = new Float32Array(dim);
  for (let i = 0; i < m; i += 1) {
    const vec = validVecs[i];
    for (let d = 0; d < dim; d += 1) {
      mean[d] += vec[d];
    }
  }
  const invM = 1 / m;
  for (let d = 0; d < dim; d += 1) {
    mean[d] *= invM;
  }

  // 짧은 태그 기본값: Adaptive ABTT Top-1/Top-2 제거.
  // 긴 문서(`maxRemovedPcs = 0`): 상위 PC가 주제 분산(52~81%)을 담으므로 평균 중심화만 적용해요.
  const autoPcs = m >= 14 ? 2 : m >= 9 ? 1 : 0;
  const effPcs =
    maxRemovedPcs === undefined ? autoPcs : Math.max(0, Math.min(autoPcs, maxRemovedPcs));
  const s = Math.max(0, Math.min(1, shrinkage));
  const flat = new Float32Array(m * dim);
  for (let i = 0; i < m; i += 1) {
    const vec = validVecs[i];
    const base = i * dim;
    for (let d = 0; d < dim; d += 1) {
      flat[base + d] = vec[d] - s * mean[d];
    }
  }

  if (effPcs > 0) {
    const pcs: Float32Array[] = [];
    const u = new Float32Array(dim);
    const next = new Float32Array(dim);
    const proj = new Float32Array(m);
    const pcShrink = m / (m + 10);

    for (let r = 0; r < effPcs; r += 1) {
      let normSq = 0;
      for (let d = 0; d < dim; d += 1) {
        const val = Math.sin((d + 1) * (r + 1.37));
        u[d] = val;
        normSq += val * val;
      }
      if (normSq <= 1e-12) break;
      let invNorm = 1 / Math.sqrt(normSq);
      for (let d = 0; d < dim; d += 1) u[d] *= invNorm;

      for (let iter = 0; iter < 15; iter += 1) {
        next.fill(0);
        for (let i = 0; i < m; i += 1) {
          const base = i * dim;
          let dot = 0;
          for (let d = 0; d < dim; d += 1) dot += flat[base + d] * u[d];
          proj[i] = dot;
        }
        for (let i = 0; i < m; i += 1) {
          const p = proj[i];
          const base = i * dim;
          for (let d = 0; d < dim; d += 1) next[d] += p * flat[base + d];
        }
        for (const prevPc of pcs) {
          let overlap = 0;
          for (let d = 0; d < dim; d += 1) overlap += next[d] * prevPc[d];
          for (let d = 0; d < dim; d += 1) next[d] -= overlap * prevPc[d];
        }
        let nSq = 0;
        for (let d = 0; d < dim; d += 1) nSq += next[d] * next[d];
        if (nSq <= 1e-12) {
          normSq = 0;
          break;
        }
        invNorm = 1 / Math.sqrt(nSq);
        for (let d = 0; d < dim; d += 1) u[d] = next[d] * invNorm;
        normSq = nSq;
      }

      if (normSq <= 1e-12) break;
      const pc = new Float32Array(u);
      pcs.push(pc);
      for (let i = 0; i < m; i += 1) {
        const base = i * dim;
        let dot = 0;
        for (let d = 0; d < dim; d += 1) dot += flat[base + d] * pc[d];
        const remove = pcShrink * dot;
        for (let d = 0; d < dim; d += 1) flat[base + d] -= remove * pc[d];
      }
    }
  }

  const out = new Map<string, Float32Array>();
  for (const [key, vec] of vectors.entries()) {
    if (vec.length !== dim) out.set(key, vec);
  }
  for (let i = 0; i < m; i += 1) {
    const centered = flat.slice(i * dim, (i + 1) * dim);
    out.set(validKeys[i], l2NormalizeVector(centered) ?? validVecs[i]);
  }
  return out;
}

/**
 * 긴 문서 임베딩 전용 보정(`k_pcs = 0`, 평균 중심화 + L2 정규화만 적용해요).
 * 긴 글 코퍼스에서는 상위 2개 주성분(PC1·PC2)이 주제 분리 분산의 52~81%를 차지하므로
 * 짧은 태그용 ABTT Top-2 제거를 분리해 주제 축 손상을 막아요.
 */
export function centerDocumentVectors(
  vectors: ReadonlyMap<string, Float32Array>,
  shrinkage = 1.0,
  minCount = 4,
): Map<string, Float32Array> {
  return centerAndNormalizeVectors(vectors, shrinkage, minCount, 0);
}

/** 보정된 임베딩 코사인 유사도를 평탄 클램핑 없이 단조 지수 포화 곡선(`[0, 0.98]`)으로 정규화해요. */
export function calibrateEmbeddingCosine(rawCos: number): number {
  if (!Number.isFinite(rawCos) || rawCos < 0.16) return 0;
  return 0.55 + 0.43 * (1 - Math.exp(-3.4 * (rawCos - 0.16)));
}

// ---------- 기본 내장 한국어/영어 유의어 · 형태소 유사도 ----------

export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['과제', '숙제', '레포트', '리포트', '보고서', 'assignment', 'homework', 'report'],
  ['시험', '중간고사', '기말고사', '퀴즈', '모의고사', '필기', '실기', 'exam', 'midterm', 'final'],
  ['공부', '학습', '시험', '중간고사', '기말고사', '복습', '예습', '강의', '스터디', '학습일지', '문제', 'study'],
  ['영어', '토익', '토플', '오픽', '회화', '어학', 'english', 'toeic'],
  [
    '운동',
    '헬스',
    '헬스장',
    '러닝',
    '조깅',
    '달리기',
    '요가',
    '스트레칭',
    '필라테스',
    '수영',
    '등산',
    '산책',
    '근력',
    '근력운동',
    '코어운동',
    '웨이트',
    '클라이밍',
    '자전거',
    '라이딩',
    'workout',
    'gym',
  ],
  ['회의', '미팅', '스탠드업', '싱크', '면담', '면접', '협의', '주간회의', '체크인'],
  ['점심', '저녁', '식사', '회식', '브런치', '카페', '커피'],
  [
    '개발',
    '코딩',
    '구현',
    '프로그래밍',
    '백엔드',
    '프론트엔드',
    'api',
    '코드리뷰',
    '리팩터링',
    '리팩토링',
    '디버깅',
    '버그',
    '테스트',
    'qa',
  ],
  ['디자인', 'ui', 'ux', 'ui_ux', '피그마', '시안', '와이어프레임', '프로토타입', '브랜딩', '디자인시스템', 'figma'],
  ['프로젝트', '캡스톤', '캡스톤디자인', '해커톤', '포트폴리오', '사이드프로젝트'],
  [
    '발표',
    '프레젠테이션',
    '프리젠테이션',
    '피피티',
    'ppt',
    '중간발표',
    '기말발표',
    '최종발표',
    '데모',
    '리허설',
    '피칭',
    '슬라이드',
    '스토리보드',
    '세미나',
    'presentation',
  ],
  ['독서', '서적', '책', '논문', '리뷰', '요약'],
  ['병원', '치과', '내과', '검진', '건강', '진료'],
  ['회고', '복기', '회고록', '정리', '피드백'],
  ['기획', '스펙', '로드맵', '제안서', '요구사항', '설계', '아키텍처'],
  ['배포', '릴리즈', '스테이지', '프로덕션', '빌드', '파이프라인'],
];

const GROUP_INDEX_BY_WORD = new Map<string, number[]>();
SYNONYM_GROUPS.forEach((group, groupIdx) => {
  for (const word of group) {
    const key = word.toLowerCase();
    const list = GROUP_INDEX_BY_WORD.get(key) ?? [];
    list.push(groupIdx);
    GROUP_INDEX_BY_WORD.set(key, list);
  }
});

function cleanTagWord(tag: string): string {
  return tag.trim().replace(/^#+/, '').replace(/#+$/g, '').toLowerCase();
}

function jamoDiceSimilarity(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen <= 1) return 0;
  // 첫 글자만 같은 2음절 한자어/서브워드 함정(적금/적도, 치과/치킨)과 짧은 길이 불균형 오연결을 차단해요.
  if (a.length === 2 && b.length === 2 && a[0] === b[0] && a[1] !== b[1]) return 0;
  if (minLen <= 2 && maxLen - minLen > 2) return 0;

  const nfdA = a.normalize('NFD');
  const nfdB = b.normalize('NFD');
  if (nfdA.length < 4 || nfdB.length < 4) return 0;

  const bigramsA: string[] = [];
  for (let i = 0; i < nfdA.length - 1; i++) bigramsA.push(nfdA.slice(i, i + 2));

  const countsB = new Map<string, number>();
  for (let i = 0; i < nfdB.length - 1; i++) {
    const bg = nfdB.slice(i, i + 2);
    countsB.set(bg, (countsB.get(bg) ?? 0) + 1);
  }

  let overlap = 0;
  for (const bg of bigramsA) {
    const rem = countsB.get(bg) ?? 0;
    if (rem > 0) {
      overlap += 1;
      countsB.set(bg, rem - 1);
    }
  }
  const dice = (2 * overlap) / (bigramsA.length + (nfdB.length - 1));
  // 2글자 이하 짧은 단어와 앞글자가 다른 단어(예: 로그 vs 블로그)는 우연한 자모 겹침을 엄격히 차단해요.
  const minDice = minLen <= 2 && a[0] !== b[0] ? 0.78 : 0.48;
  if (dice < minDice) return 0;
  return Math.min(0.8, dice * 1.05);
}

/**
 * 노이즈가 큰 2-gram 자모 Dice를 제외하고 유의어 사전과 엄격한 복합어(접두/3글자 이상 접미)만
 * 검사하는 안전한 어휘 유사도예요. Guarded Hybrid-BSC에서 오연결 방지 가드로 사용해요.
 */
export function computeGuardedSynonymSimilarity(tagA: string, tagB: string): number {
  const a = cleanTagWord(tagA);
  const b = cleanTagWord(tagB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const groupsA = GROUP_INDEX_BY_WORD.get(a);
  const groupsB = GROUP_INDEX_BY_WORD.get(b);
  if (groupsA && groupsB && groupsA.some((g) => groupsB.includes(g))) {
    return 0.86;
  }

  const matchesKeyword = (word: string, kw: string) =>
    word === kw || word.startsWith(kw) || (kw.length >= 3 && word.includes(kw));
  let bestStemGroup = 0;
  for (let gIdx = 0; gIdx < SYNONYM_GROUPS.length; gIdx++) {
    const group = SYNONYM_GROUPS[gIdx];
    const hitA = group.some((kw) => kw.length >= 2 && matchesKeyword(a, kw));
    const hitB = group.some((kw) => kw.length >= 2 && matchesKeyword(b, kw));
    if (hitA && hitB) {
      bestStemGroup = 0.74;
      break;
    }
  }

  let substringScore = 0;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (
    shorter.length >= 2 &&
    (longer.startsWith(shorter) || (shorter.length >= 3 && longer.endsWith(shorter)))
  ) {
    substringScore = 0.78;
  }

  return Math.max(bestStemGroup, substringScore);
}

/**
 * 유의어 사전, 부분 문자열/어근 공유, 한글 자모 2-gram Dice 유사도를 합산해요.
 */
export function computeLexicalSimilarity(tagA: string, tagB: string): number {
  const guarded = computeGuardedSynonymSimilarity(tagA, tagB);
  if (guarded >= 0.86) return guarded;
  const a = cleanTagWord(tagA);
  const b = cleanTagWord(tagB);
  if (!a || !b) return 0;
  const jamoScore = jamoDiceSimilarity(a, b);
  return Math.max(guarded, jamoScore);
}

function normalizeTagList(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawTags) {
    const cleaned = raw
      .trim()
      .replace(/^#+/, '')
      .replace(/#+$/g, '')
      .replace(/\s+/g, '_')
      .toLowerCase();
    if (!cleaned) continue;
    const tag = `#${cleaned}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      result.push(tag);
    }
  }
  return result;
}

function extractInlineTagsFallback(title: string): string[] {
  const seen = new Set<string>();
  for (const match of title.normalize('NFKC').matchAll(EXPLICIT_TAG_RE)) {
    seen.add(`#${match[1].toLowerCase()}`);
  }
  return [...seen];
}

function buildCoNeighbors(
  items: readonly { id: string; title: string; tags?: readonly string[] }[],
): Map<string, Set<string>> {
  const coNeighbors = new Map<string, Set<string>>();
  for (const item of items) {
    const tags =
      item.tags && item.tags.length > 0
        ? normalizeTagList(item.tags)
        : extractInlineTagsFallback(item.title);
    for (const tag of tags) {
      if (!coNeighbors.has(tag)) coNeighbors.set(tag, new Set());
      const nb = coNeighbors.get(tag)!;
      for (const other of tags) {
        if (other !== tag) nb.add(other);
      }
    }
  }
  return coNeighbors;
}

function buildSameCategoryPairs(
  categories: readonly Pick<TagCategory, 'tags'>[] | undefined,
  allowedTags?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): Set<string> {
  const pairs = new Set<string>();
  for (const category of categories ?? []) {
    const raw = normalizeTagList(category.tags);
    const catTags = allowedTags ? raw.filter((t) => allowedTags.has(t)) : raw;
    for (let i = 0; i < catTags.length; i++) {
      for (let j = i + 1; j < catTags.length; j++) {
        const [s, t] =
          catTags[i] < catTags[j] ? [catTags[i], catTags[j]] : [catTags[j], catTags[i]];
        pairs.add(`${s}:${t}`);
      }
    }
  }
  return pairs;
}

function computeCoNeighborJaccard(
  nbA: ReadonlySet<string> | undefined,
  nbB: ReadonlySet<string> | undefined,
): number {
  if (!nbA || !nbB || nbA.size === 0 || nbB.size === 0) return 0;
  let shared = 0;
  for (const t of nbA) {
    if (nbB.has(t)) shared += 1;
  }
  if (shared < 2) return 0;
  const unionSize = nbA.size + nbB.size - shared;
  const jaccard = unionSize > 0 ? shared / unionSize : 0;
  return 0.55 + jaccard * 0.35;
}

export interface HybridTagSimilarityOptions {
  vectors?: ReadonlyMap<string, Float32Array> | null;
  categories?: readonly Pick<TagCategory, 'tags'>[];
  items?: readonly { id: string; title: string; tags?: readonly string[] }[];
}

/**
 * 사용자 태그 카테고리(0.90), 로컬 INT8 임베딩 벡터(이방성 보정 코사인),
 * 유의어/자모 어휘 유사도, 2-hop 동시 출현 문맥을 하나로 통합한 태그 유사도 함수를 만들어요.
 */
export function createHybridTagSimilarity(
  options?: HybridTagSimilarityOptions,
): (tagA: string, tagB: string) => number {
  const calibratedVectors = options?.vectors ? centerAndNormalizeVectors(options.vectors) : undefined;
  const sameCategoryPairs = buildSameCategoryPairs(options?.categories);
  const coNeighbors = options?.items ? buildCoNeighbors(options.items) : undefined;

  return (rawA: string, rawB: string): number => {
    const wordA = cleanTagWord(rawA);
    const wordB = cleanTagWord(rawB);
    if (!wordA || !wordB) return 0;
    if (wordA === wordB) return 1;

    const a = `#${wordA}`;
    const b = `#${wordB}`;
    const pairKey = a < b ? `${a}:${b}` : `${b}:${a}`;
    const catSim = sameCategoryPairs.has(pairKey) ? 0.9 : 0;

    let embSim = 0;
    if (calibratedVectors) {
      const vecA = calibratedVectors.get(a);
      const vecB = calibratedVectors.get(b);
      if (vecA && vecB) {
        embSim = calibrateEmbeddingCosine(cosineSimilarity(vecA, vecB));
      }
    }

    const lexSim = computeLexicalSimilarity(a, b);
    const ctxSim = coNeighbors
      ? computeCoNeighborJaccard(coNeighbors.get(a), coNeighbors.get(b))
      : 0;

    const fused =
      embSim > 0 && lexSim > 0
        ? Math.min(0.98, Math.max(embSim, lexSim) + 0.05 * Math.min(embSim, lexSim))
        : Math.max(embSim, lexSim);

    return Math.max(catSim, fused, ctxSim);
  };
}

/**
 * 로컬 임베딩 벡터(있을 때), 유의어/자모 유사도, 2-hop 동시 출현 문맥을 결합해
 * 노드당 상위 `maxNeighborsPerNode`개의 의미 유사 연결을 추출해요.
 */
export function computeSemanticLinks(
  items: readonly { id: string; title: string; tags?: readonly string[] }[],
  options?: {
    vectors?: ReadonlyMap<string, Float32Array>;
    categories?: readonly Pick<TagCategory, 'tags'>[];
    minSimilarity?: number;
    maxNeighborsPerNode?: number;
    customTagSimilarity?: (tagA: string, tagB: string) => number;
    customReason?: SemanticLinkReason;
  },
): SemanticTagLink[] {
  const calibratedVectors = options?.vectors
    ? centerAndNormalizeVectors(options.vectors)
    : undefined;

  const coNeighbors = buildCoNeighbors(items);
  // 사용자가 수락한 카테고리 묶음 안의 태그 쌍을 미리 기록해 그래프와 클러스터에 반영해요.
  const sameCategoryPairs = buildSameCategoryPairs(options?.categories, coNeighbors);

  const allTags = [...coNeighbors.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  // 태그 수가 많아질수록 기준 유사도를 높이고 노드당 최대 이웃 수를 줄여 그래프가 과밀해지지 않게 자동 조절해요.
  const autoMinSimilarity = allTags.length > 60 ? 0.74 : allTags.length > 25 ? 0.68 : 0.6;
  const autoMaxNeighbors = allTags.length > 25 ? 2 : 3;
  const minSimilarity = options?.minSimilarity ?? autoMinSimilarity;
  const maxNeighborsPerNode = options?.maxNeighborsPerNode ?? autoMaxNeighbors;
  const candidates: SemanticTagLink[] = [];

  // O(N) 사전 인덱싱으로 O(N^2) 루프 안의 유의어 그룹 반복 스캔과 NFD 재할당 병목을 제거해요.
  const tagWords = allTags.map((tag) => cleanTagWord(tag));
  const exactGroupMask = new Int32Array(allTags.length);
  const stemGroupMask = new Int32Array(allTags.length);
  for (let i = 0; i < allTags.length; i += 1) {
    const word = tagWords[i];
    if (!word) continue;
    const exactGroups = GROUP_INDEX_BY_WORD.get(word);
    if (exactGroups) {
      let mask = 0;
      for (const g of exactGroups) {
        if (g < 31) mask |= 1 << g;
      }
      exactGroupMask[i] = mask;
    }
    let sMask = 0;
    for (let gIdx = 0; gIdx < SYNONYM_GROUPS.length && gIdx < 31; gIdx += 1) {
      const group = SYNONYM_GROUPS[gIdx];
      if (
        group.some(
          (kw) => kw.length >= 2 && (word === kw || word.startsWith(kw) || (kw.length >= 3 && word.includes(kw))),
        )
      ) {
        sMask |= 1 << gIdx;
      }
    }
    stemGroupMask[i] = sMask;
  }

  for (let i = 0; i < allTags.length; i++) {
    const a = allTags[i];
    const wordA = tagWords[i];
    const nbA = coNeighbors.get(a);
    const vecA = calibratedVectors?.get(a);
    for (let j = i + 1; j < allTags.length; j++) {
      const b = allTags[j];
      const wordB = tagWords[j];
      const nbB = coNeighbors.get(b);

      if (sameCategoryPairs.has(`${a}:${b}`)) {
        candidates.push({ source: a, target: b, similarity: 0.9, reason: 'category' });
        continue;
      }

      if (allTags.length > 25 && nbA?.has(b)) {
        continue;
      }

      if (options?.customTagSimilarity) {
        const customSim = options.customTagSimilarity(a, b);
        if (customSim >= minSimilarity) {
          candidates.push({
            source: a,
            target: b,
            similarity: customSim,
            reason: options.customReason ?? 'context',
          });
        }
        continue;
      }

      let modelSim = 0;
      const vecB = calibratedVectors?.get(b);
      if (vecA && vecB) {
        modelSim = calibrateEmbeddingCosine(cosineSimilarity(vecA, vecB));
      }

      // 사전 계산된 비트마스크로 O(1) 유의어·어근 판정 수행
      let lexicalSim = 0;
      if ((exactGroupMask[i] & exactGroupMask[j]) !== 0) {
        lexicalSim = 0.86;
      } else {
        if ((stemGroupMask[i] & stemGroupMask[j]) !== 0) lexicalSim = 0.74;
        const shorter = wordA.length <= wordB.length ? wordA : wordB;
        const longer = wordA.length <= wordB.length ? wordB : wordA;
        if (
          shorter.length >= 2 &&
          (longer.startsWith(shorter) || (shorter.length >= 3 && longer.endsWith(shorter)))
        ) {
          lexicalSim = Math.max(lexicalSim, 0.78);
        }
        // 임베딩 벡터가 모두 있으면 느린 2-gram 자모 Dice를 생략하고, 없을 때만 자모 폴백을 실행해요.
        if (lexicalSim < 0.86 && !(vecA && vecB)) {
          lexicalSim = Math.max(lexicalSim, jamoDiceSimilarity(wordA, wordB));
        }
      }

      // 임베딩 단독 2음절 동일 첫글자 서브워드 함정(적금/적도, 치과/치킨)을 감쇠 차단해요.
      if (
        modelSim > 0 &&
        lexicalSim === 0 &&
        wordA.length === 2 &&
        wordB.length === 2 &&
        wordA[0] === wordB[0] &&
        wordA[1] !== wordB[1]
      ) {
        modelSim *= 0.55;
      }

      const contextSim = computeCoNeighborJaccard(nbA, nbB);

      if (modelSim >= minSimilarity && modelSim >= lexicalSim * 0.95) {
        candidates.push({ source: a, target: b, similarity: modelSim, reason: 'embedding' });
      } else if (lexicalSim >= minSimilarity) {
        candidates.push({ source: a, target: b, similarity: lexicalSim, reason: 'synonym' });
      } else if (contextSim >= minSimilarity) {
        candidates.push({ source: a, target: b, similarity: contextSim, reason: 'context' });
      }
    }
  }

  const tagFreq = new Map<string, number>();
  for (const item of items) {
    const tags =
      item.tags && item.tags.length > 0
        ? normalizeTagList(item.tags)
        : extractInlineTagsFallback(item.title);
    for (const tag of tags) {
      tagFreq.set(tag, (tagFreq.get(tag) ?? 0) + 1);
    }
  }

  // 유사도 → 양 끝 태그 합산 빈도 → 결정적 가나다순으로 정렬해 매 실행 결과가 일관되게 해요.
  candidates.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    const freqDiff =
      (tagFreq.get(b.source) ?? 0) +
      (tagFreq.get(b.target) ?? 0) -
      ((tagFreq.get(a.source) ?? 0) + (tagFreq.get(a.target) ?? 0));
    if (freqDiff !== 0) return freqDiff;
    return a.source.localeCompare(b.source, 'ko') || a.target.localeCompare(b.target, 'ko');
  });

  // 1차 스패닝 패스: 고신뢰 간선(>= 0.80)이 유의어 그룹을 끊지 않고 연결하되 컴포넌트 상한(10개)으로 체이닝을 막아요.
  const parent = new Map<string, string>();
  const compSize = new Map<string, number>();
  const findRoot = (x: string): string => {
    let cur = x;
    while (parent.has(cur) && parent.get(cur) !== cur) {
      cur = parent.get(cur)!;
    }
    let walk = x;
    while (parent.has(walk) && parent.get(walk) !== cur) {
      const next = parent.get(walk)!;
      parent.set(walk, cur);
      walk = next;
    }
    return cur;
  };
  const unionComps = (a: string, b: string) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra === rb) return;
    const sa = compSize.get(ra) ?? 1;
    const sb = compSize.get(rb) ?? 1;
    parent.set(rb, ra);
    compSize.set(ra, sa + sb);
  };

  const degree = new Map<string, number>();
  const kept: SemanticTagLink[] = [];
  const usedKeys = new Set<string>();
  const MAX_SPAN_COMPONENT = 10;

  for (const link of candidates) {
    if (link.similarity < 0.8 && link.reason !== 'category') continue;
    const degA = degree.get(link.source) ?? 0;
    const degB = degree.get(link.target) ?? 0;
    if (degA >= maxNeighborsPerNode || degB >= maxNeighborsPerNode) continue;
    const ra = findRoot(link.source);
    const rb = findRoot(link.target);
    if (ra === rb) continue;
    const combinedSize = (compSize.get(ra) ?? 1) + (compSize.get(rb) ?? 1);
    if (link.reason !== 'category' && combinedSize > MAX_SPAN_COMPONENT) continue;

    unionComps(link.source, link.target);
    degree.set(link.source, degA + 1);
    degree.set(link.target, degB + 1);
    kept.push(link);
    usedKeys.add(`${link.source}:${link.target}`);
  }

  // 2차 채움 패스: 남은 여유 차수 내에서 상위 유사도 연결을 보강해요.
  for (const link of candidates) {
    const key = `${link.source}:${link.target}`;
    if (usedKeys.has(key)) continue;
    const degA = degree.get(link.source) ?? 0;
    const degB = degree.get(link.target) ?? 0;
    if (degA >= maxNeighborsPerNode || degB >= maxNeighborsPerNode) continue;
    degree.set(link.source, degA + 1);
    degree.set(link.target, degB + 1);
    kept.push(link);
  }
  return kept;
}

const CATEGORY_THEME_RULES: readonly { name: string; keywords: readonly string[] }[] = [
  {
    name: '학업과 과제',
    keywords: [
      '과제',
      '숙제',
      '레포트',
      '리포트',
      '보고서',
      '공부',
      '학습',
      '시험',
      '중간고사',
      '기말고사',
      '토익',
      '복습',
      '스터디',
      '학업',
    ],
  },
  {
    name: '운동과 건강',
    keywords: [
      '운동',
      '헬스',
      '헬스장',
      '러닝',
      '조깅',
      '달리기',
      '요가',
      '스트레칭',
      '필라테스',
      '병원',
      '치과',
      '내과',
      '검진',
      '건강',
      '진료',
    ],
  },
  {
    name: '회의와 협업',
    keywords: [
      '회의',
      '미팅',
      '스탠드업',
      '싱크',
      '면담',
      '협의',
      '발표',
      '프레젠테이션',
      '데모',
      '리허설',
      '멘토링',
      '체크인',
    ],
  },
  {
    name: '개발과 배포',
    keywords: [
      '개발',
      '코딩',
      '백엔드',
      '프론트엔드',
      'api',
      '코드리뷰',
      '리팩터링',
      '리팩토링',
      '배포',
      '릴리즈',
      '스테이지',
      '테스트',
      '아키텍처',
      '그래프',
    ],
  },
  {
    name: '식사와 모임',
    keywords: ['점심', '저녁', '식사', '회식', '브런치', '카페', '커피'],
  },
  {
    name: '독서와 회고',
    keywords: ['독서', '서적', '논문', '요약', '회고', '복기', '회고록', '피드백', '학습일지'],
  },
  {
    name: '기획과 설계',
    keywords: ['기획', '스펙', '로드맵', '제안서', '요구사항', '설계', '디자인', '시안', '캡스톤', '프로젝트'],
  },
];

function inferGroupName(groupTags: readonly string[]): string {
  const words = groupTags.map((t) => cleanTagWord(t));
  let bestName = '';
  let bestScore = 0;

  for (const theme of CATEGORY_THEME_RULES) {
    let score = 0;
    for (const w of words) {
      if (theme.keywords.some((kw) => w === kw || w.includes(kw))) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestName = theme.name;
    }
  }
  if (bestName) return bestName;
  const rep = words[0] ?? '주제';
  return `${rep} 묶음`.slice(0, 30);
}

/**
 * 팀 AI가 없어도 의미 유사도 링크와 유의어 규칙만으로 해시태그 카테고리 분류 추천을 만들어요(C 규칙 추천).
 */
export function suggestLocalTagCategories(
  tags: readonly string[],
  semanticLinks: readonly SemanticTagLink[],
  categories: readonly Pick<TagCategory, 'id' | 'name' | 'tags'>[],
): TagSuggestion[] {
  const used = new Set(categories.flatMap((c) => c.tags));
  const freeTags = [...new Set(tags)].filter((t) => !used.has(t));
  if (freeTags.length === 0) return [];

  const simByPair = new Map<string, number>();
  for (const link of semanticLinks) {
    const [s, t] =
      link.source < link.target ? [link.source, link.target] : [link.target, link.source];
    const key = `${s}:${t}`;
    simByPair.set(key, Math.max(simByPair.get(key) ?? 0, link.similarity));
  }
  const pairSim = (a: string, b: string) => {
    const [s, t] = a < b ? [a, b] : [b, a];
    return Math.max(simByPair.get(`${s}:${t}`) ?? 0, computeLexicalSimilarity(a, b));
  };

  const out: TagSuggestion[] = [];
  const assigned = new Set<string>();

  // 1) 기존 카테고리에 있는 태그와 뜻이 비슷한 미분류 태그를 먼저 배정 추천해요.
  for (const tag of freeTags) {
    let bestCatId: string | undefined;
    let bestSim = 0;
    for (const cat of categories) {
      for (const existingTag of cat.tags) {
        const sim = pairSim(tag, existingTag);
        if (sim >= 0.7 && sim > bestSim) {
          bestSim = sim;
          bestCatId = cat.id;
        }
      }
    }
    if (bestCatId) {
      assigned.add(tag);
      out.push({ kind: 'assign', tag, categoryId: bestCatId });
    }
  }

  // 2) 남은 미분류 태그끼리 의미 유사도로 묶어 새 카테고리 추천을 만들어요.
  const remaining = freeTags.filter((t) => !assigned.has(t));
  const adj = new Map<string, string[]>();
  for (const t of remaining) adj.set(t, []);

  for (let i = 0; i < remaining.length; i++) {
    for (let j = i + 1; j < remaining.length; j++) {
      const a = remaining[i];
      const b = remaining[j];
      if (pairSim(a, b) >= 0.72) {
        adj.get(a)!.push(b);
        adj.get(b)!.push(a);
      }
    }
  }

  const visited = new Set<string>();
  for (const seed of remaining) {
    if (visited.has(seed)) continue;
    const comp: string[] = [];
    const queue = [seed];
    visited.add(seed);
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      comp.push(cur);
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    if (comp.length >= 2) {
      const groupTags = comp.slice(0, 6);
      out.push({
        kind: 'group',
        name: inferGroupName(groupTags),
        tags: groupTags,
      });
    }
  }

  return out;
}


/** 로컬 임베딩 인메모리 캐시 상한(장시간 문서 편집 시 Float32Array 누수 방지) */
export const MAX_EMBEDDING_CACHE_ENTRIES = 256;

export function lruMapGet<V>(cache: Map<string, V>, key: string): V | undefined {
  const value = cache.get(key);
  if (value !== undefined) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
}

export function lruMapSet<V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries = MAX_EMBEDDING_CACHE_ENTRIES,
): void {
  if (maxEntries <= 0) return;
  if (cache.has(key)) {
    cache.delete(key);
  } else {
    while (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}
