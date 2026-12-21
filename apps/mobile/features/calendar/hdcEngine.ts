// 순수 TypeScript 온디바이스 HDC(Hyperdimensional Computing) · 하이브리드 알고리즘 엔진이에요.
// React Native(Hermes), 웹, Node(node --test) 어디서든 동일하고 결정적으로 동작해요.
import type { TagCategory } from '@noteapp/shared';

export type HdcAlgorithmMode = 'hybrid' | 'pure-hdc';

export type HdcFeatureKey =
  | 'wordSplit'
  | 'hashtagExtract'
  | 'similarityGraph'
  | 'goldenHour';

export interface HdcTestConfig {
  /** 전체 HDC 테스트 모드 마스터 스위치 (기본 false로 기존 동작 100% 보존) */
  enabled: boolean;
  /** 'hybrid'(권장 Guarded Hybrid-BSC) | 'pure-hdc'(순수 BSC-HDC 비교) */
  mode: HdcAlgorithmMode;
  /** 단어 분리 및 자모 8192-bit HDC 오타·표기 정규화 */
  wordSplit: boolean;
  /** 해시태그 추출 및 QuantHD/OnlineHD 온라인 프로토타입 보강 */
  hashtagExtract: boolean;
  /** 연결망 유사도 및 군집 (RRI 4096-bit + Jamo 8192-bit + OnlineHD) */
  similarityGraph: boolean;
  /** 골든 시간 추천 (HDC 태그 유사도 + 24시간 순환 슬롯 전이) */
  goldenHour: boolean;
}

export const DEFAULT_HDC_TEST_CONFIG: HdcTestConfig = {
  enabled: false,
  mode: 'hybrid',
  wordSplit: true,
  hashtagExtract: true,
  similarityGraph: true,
  goldenHour: true,
};

let activeConfigGetter: (() => HdcTestConfig) | null = null;

/** 앱 스토어(`hdcConfigStore`)가 현재 HDC 테스트 설정 스냅샷을 순수 모듈에 공급하도록 등록해요. */
export function registerActiveHdcConfigGetter(getter: (() => HdcTestConfig) | null): void {
  activeConfigGetter = getter;
}

/** 현재 활성 HDC 테스트 설정을 반환해요 (테스트 환경 기본값: OFF). */
export function getActiveHdcConfig(): HdcTestConfig {
  return activeConfigGetter ? activeConfigGetter() : DEFAULT_HDC_TEST_CONFIG;
}

/** 마스터 스위치와 특정 기능 항목이 모두 켜져 있는지 판별해요. */
export function isHdcFeatureActive(
  config: HdcTestConfig | undefined,
  feature: HdcFeatureKey,
): boolean {
  const effective = config ?? getActiveHdcConfig();
  return Boolean(effective.enabled && effective[feature]);
}

// ---------- 결정적 PRNG 및 패킹 Binary Spatter Code (BSC) 원시 연산 ----------

export const HDC_DIM_RRI = 4096;
export const HDC_WORDS_RRI = HDC_DIM_RRI / 32; // 128 words = 512 B/vector
export const HDC_DIM_JAMO = 8192;
export const HDC_WORDS_JAMO = HDC_DIM_JAMO / 32; // 256 words = 1024 B/vector

/** FNV-1a 32-bit 결정적 문자열 해시예요. */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** SplitMix32 결정적 유사난수 상태 전이예요. */
function splitmix32Next(state: number): { next: number; value: number } {
  const next = (state + 0x9e3779b9) >>> 0;
  let z = next;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  const value = (z ^ (z >>> 16)) >>> 0;
  return { next, value };
}

/** SWAR 32-bit 비트 카운트(popcount)예요. */
export function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0x3f;
}

const MAX_SEED_CACHE = 4096;
const seededCache4096 = new Map<string, Uint32Array>();
const seededCache8192 = new Map<string, Uint32Array>();

/** 문자열 키에서 결정적 이진 하이퍼벡터(`Uint32Array`)를 생성하고 캐시해요. */
export function seededBsc(key: string, words: number): Uint32Array {
  const cache = words === HDC_WORDS_RRI ? seededCache4096 : words === HDC_WORDS_JAMO ? seededCache8192 : null;
  if (cache) {
    const hit = cache.get(key);
    if (hit) return hit;
  }

  const out = new Uint32Array(words);
  let state = fnv1a32(key);
  for (let w = 0; w < words; w += 1) {
    const step = splitmix32Next(state);
    state = step.next;
    out[w] = step.value;
  }

  if (cache) {
    if (cache.size >= MAX_SEED_CACHE) {
      cache.clear();
    }
    cache.set(key, out);
  }
  return out;
}

/** 두 BSC 이진 하이퍼벡터의 정규화 해밍 거리 `[0, 1]`을 계산해요. */
export function hammingBsc(a: Uint32Array, b: Uint32Array): number {
  const words = Math.min(a.length, b.length);
  if (words === 0) return 0.5;
  let diff = 0;
  for (let w = 0; w < words; w += 1) {
    diff += popcount32((a[w] ^ b[w]) >>> 0);
  }
  return diff / (words * 32);
}

/** BSC 해밍 거리를 코사인 대응 유사도 `[-1, 1]` (`1 - 2 * hamming`)로 변환해요. */
export function bscCosineSim(a: Uint32Array, b: Uint32Array): number {
  return 1 - 2 * hammingBsc(a, b);
}

/** BSC 바인딩 연산(`a XOR b`)이에요. */
export function bindBsc(a: Uint32Array, b: Uint32Array): Uint32Array {
  const words = Math.min(a.length, b.length);
  const out = new Uint32Array(words);
  for (let w = 0; w < words; w += 1) {
    out[w] = (a[w] ^ b[w]) >>> 0;
  }
  return out;
}

/** BSC 순환 비트 순열(`rho^shift(v)`)이에요. */
export function permuteBsc(vec: Uint32Array, shift: number): Uint32Array {
  const words = vec.length;
  const totalBits = words * 32;
  if (totalBits === 0) return new Uint32Array(0);
  const normShift = ((shift % totalBits) + totalBits) % totalBits;
  if (normShift === 0) return new Uint32Array(vec);

  const wordShift = normShift >>> 5;
  const bitShift = normShift & 31;
  const out = new Uint32Array(words);

  if (bitShift === 0) {
    for (let w = 0; w < words; w += 1) {
      out[(w + wordShift) % words] = vec[w];
    }
    return out;
  }

  const invBit = 32 - bitShift;
  for (let w = 0; w < words; w += 1) {
    const dest = (w + wordShift) % words;
    const prev = (w + words - 1) % words;
    out[dest] = ((vec[w] << bitShift) | (vec[prev] >>> invBit)) >>> 0;
  }
  return out;
}

/** 가중 다수결 번들링(`bundle`)으로 여러 BSC 벡터를 하나의 이진 하이퍼벡터로 합성해요. */
export function bundleBsc(
  vectors: readonly Uint32Array[],
  weights?: readonly number[],
  tieSeed = 'hdc:tie',
): Uint32Array {
  if (vectors.length === 0) return new Uint32Array(HDC_WORDS_JAMO);
  const words = vectors[0].length;
  if (vectors.length === 1 && (!weights || weights[0] >= 0)) {
    return new Uint32Array(vectors[0]);
  }

  const dim = words * 32;
  const acc = new Float32Array(dim);
  for (let i = 0; i < vectors.length; i += 1) {
    const vec = vectors[i];
    const w = weights ? weights[i] : 1;
    if (w === 0) continue;
    for (let wordIdx = 0; wordIdx < words; wordIdx += 1) {
      const bits = vec[wordIdx];
      const base = wordIdx << 5;
      for (let b = 0; b < 32; b += 1) {
        acc[base + b] += ((bits >>> b) & 1) === 1 ? w : -w;
      }
    }
  }

  const tie = seededBsc(tieSeed, words);
  const out = new Uint32Array(words);
  for (let wordIdx = 0; wordIdx < words; wordIdx += 1) {
    let packed = 0;
    const tieBits = tie[wordIdx];
    const base = wordIdx << 5;
    for (let b = 0; b < 32; b += 1) {
      const val = acc[base + b];
      const bit = val > 1e-6 ? 1 : val < -1e-6 ? 0 : (tieBits >>> b) & 1;
      if (bit) packed |= 1 << b;
    }
    out[wordIdx] = packed >>> 0;
  }
  return out;
}

function cleanCoreWord(raw: string): string {
  return raw
    .normalize('NFKC')
    .trim()
    .replace(/^#+/, '')
    .replace(/#+$/g, '')
    .toLowerCase();
}

function stripSeparators(word: string): string {
  return word.replace(/[\s_-]+/g, '');
}

function isHangulChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0xac00 && code <= 0xd7a3;
}

// ---------- 1) 자모 8192-bit BSC 인코더 & 오타·표기 정규화 (wordSplit) ----------

const jamoBscCache = new Map<string, Uint32Array>();

/**
 * 단어/태그를 경계 패딩(`^...$`) 한글 NFD 자모 3·4-gram + NFC 음절 바이그램 기반
 * 8192-bit BSC 하이퍼벡터로 인코딩해요.
 */
export function encodeJamoBsc8192(rawWord: string): Uint32Array {
  const core = stripSeparators(cleanCoreWord(rawWord));
  if (!core) return seededBsc('jamo:empty', HDC_WORDS_JAMO);

  const hit = jamoBscCache.get(core);
  if (hit) return hit;

  const nfd = `^${core.normalize('NFD')}$`;
  const nfc = `^${core}$`;
  const vecs: Uint32Array[] = [];
  const weights: number[] = [];

  for (let i = 0; i <= nfd.length - 3; i += 1) {
    vecs.push(seededBsc(`j3:${nfd.slice(i, i + 3)}`, HDC_WORDS_JAMO));
    weights.push(1.0);
  }
  for (let i = 0; i <= nfd.length - 4; i += 1) {
    vecs.push(seededBsc(`j4:${nfd.slice(i, i + 4)}`, HDC_WORDS_JAMO));
    weights.push(1.35);
  }
  for (let i = 0; i <= nfc.length - 2; i += 1) {
    vecs.push(seededBsc(`s2:${nfc.slice(i, i + 2)}`, HDC_WORDS_JAMO));
    weights.push(1.65);
  }
  if (vecs.length === 0) {
    vecs.push(seededBsc(`w:${core}`, HDC_WORDS_JAMO));
    weights.push(1.0);
  }

  const encoded = bundleBsc(vecs, weights, `jamo:tie:${core}`);
  if (jamoBscCache.size >= MAX_SEED_CACHE) {
    jamoBscCache.clear();
  }
  jamoBscCache.set(core, encoded);
  return encoded;
}

/**
 * 8192-bit 자모 BSC 유사도를 계산하고, 2글자 짧은 단어 간 우연한 자모 겹침
 * (`#과자/#과제`, `#바다/#바닥`, `#적금/#적도`, `#로그/#블로그`)을 안전하게 차단해요.
 */
export function computeJamoHdcSimilarity(rawA: string, rawB: string): number {
  const coreA = stripSeparators(cleanCoreWord(rawA));
  const coreB = stripSeparators(cleanCoreWord(rawB));
  if (!coreA || !coreB) return 0;
  if (coreA === coreB) return 1;

  const minLen = Math.min(coreA.length, coreB.length);
  const maxLen = Math.max(coreA.length, coreB.length);

  // 2글자 이하 짧은 단어끼리는 자모 1개만 달라도 전혀 다른 단어(#과자/#과제, #바다/#바닥)이므로 차단해요.
  if (minLen <= 2 && maxLen <= 2) return 0;
  // 2글자 단어가 다른 앞글자를 가진 3글자 단어(#로그/#블로그)와 겹치는 오연결도 차단해요.
  if (minLen <= 2 && coreA[0] !== coreB[0]) return 0;
  if (maxLen - minLen > 3 && !(coreA.startsWith(coreB) || coreB.startsWith(coreA))) return 0;

  const rawCos = bscCosineSim(encodeJamoBsc8192(coreA), encodeJamoBsc8192(coreB));
  const floor = minLen <= 2 ? 0.44 : 0.28;
  if (rawCos < floor) return 0;

  // 보정 범위 [floor, 0.78] -> [0.64, 0.94]
  const ratio = Math.min(1, (rawCos - floor) / Math.max(0.18, 0.78 - floor));
  return Math.round((0.64 + ratio * 0.3) * 1000) / 1000;
}

// 캘린더·개발·학습에서 자주 발생하는 외래어/표기 오타 정규화 기준 앵커예요.
const ORTHOGRAPHIC_CANONICAL_ANCHORS: readonly string[] = [
  '#리액트',
  '#캘린더',
  '#프론트엔드',
  '#백엔드',
  '#알고리즘',
  '#리팩토링',
  '#포스트그레스',
  '#타입스크립트',
  '#바이브코딩',
  '#프레젠테이션',
  '#프로그래밍',
  '#스트레칭',
  '#필라테스',
  '#클라이밍',
  '#데이터베이스',
  '#아키텍처',
  '#포트폴리오',
  '#자바스크립트',
  '#파이썬',
  '#도커',
  '#쿠버네티스',
  '#네트워크',
  '#운영체제',
  '#머신러닝',
  '#딥러닝',
  '#마케팅',
  '#디자인시스템',
  '#커뮤니케이션',
];

function jamoEditDistance(a: string, b: string): number {
  const s = a.normalize('NFD');
  const t = b.normalize('NFD');
  const m = s.length;
  const n = t.length;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);
  const dp = new Int16Array(n + 1);
  for (let j = 0; j <= n; j += 1) dp[j] = j;
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const tmp = dp[j];
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

/**
 * 8192-bit 자모 BSC 유사도와 코퍼스 빈도를 이용해 오타·띄어쓰기 변형 태그를
 * 표준 표기(`#리엑트` -> `#리액트`, `#바이브_코딩` -> `#바이브코딩`)로 정규화해요.
 */
export function canonicalizeTagWithHdc(
  rawTag: string,
  options?: {
    knownVocab?: readonly string[];
    corpusFreq?: ReadonlyMap<string, number>;
    mode?: HdcAlgorithmMode;
  },
): string {
  const cleaned = cleanCoreWord(rawTag);
  if (!cleaned) return '';
  const asTag = `#${cleaned.replace(/\s+/g, '_')}`;
  const stripped = stripSeparators(cleaned);
  if (stripped.length < 3) return asTag;

  const mode = options?.mode ?? 'hybrid';
  const freq = options?.corpusFreq;
  const selfFreq = freq?.get(asTag) ?? 0;

  const anchorSet = new Set<string>(ORTHOGRAPHIC_CANONICAL_ANCHORS);
  if (options?.knownVocab) {
    for (const v of options.knownVocab) {
      const c = cleanCoreWord(v);
      if (c && stripSeparators(c).length >= 3) anchorSet.add(`#${c.replace(/\s+/g, '_')}`);
    }
  }
  if (freq) {
    for (const [k, count] of freq.entries()) {
      if (count >= 2 && stripSeparators(cleanCoreWord(k)).length >= 3) {
        anchorSet.add(k.toLowerCase());
      }
    }
  }

  // 이미 기준 앵커에 그대로 존재하면 원형을 유지해요.
  if (anchorSet.has(asTag)) return asTag;

  // 1) 밑줄/공백만 다른 변형(`#바이브_코딩` -> `#바이브코딩`)은 즉시 정규화해요.
  for (const anchor of anchorSet) {
    const anchorCore = stripSeparators(cleanCoreWord(anchor));
    if (anchorCore === stripped) {
      const anchorFreq = freq?.get(anchor) ?? 0;
      if (anchorFreq >= selfFreq || ORTHOGRAPHIC_CANONICAL_ANCHORS.includes(anchor)) {
        return anchor;
      }
    }
  }

  // 2) 자모 8192-bit BSC 유사도 + 편집거리 가드로 오타/외래어 표기 흔들림을 정규화해요.
  const minCos = mode === 'pure-hdc' ? 0.26 : 0.28;
  const selfVec = encodeJamoBsc8192(stripped);
  let bestAnchor = asTag;
  let bestScore = 0;

  for (const anchor of anchorSet) {
    const anchorCore = stripSeparators(cleanCoreWord(anchor));
    if (anchorCore.length < 3) continue;
    if (Math.abs(anchorCore.length - stripped.length) > 1) continue;
    // 코퍼스에서 자기 자신이 더 자주 쓰인 정식 태그라면 덜 자주 쓰인 태그로 덮어쓰지 않아요.
    const anchorFreq = freq?.get(anchor) ?? 0;
    const isBuiltIn = ORTHOGRAPHIC_CANONICAL_ANCHORS.includes(anchor);
    if (!isBuiltIn && anchorFreq <= selfFreq) continue;

    // 첫 음절 초성이 다르거나 자모 편집거리가 2를 넘으면 의미가 다른 단어일 가능성이 커요.
    const dist = jamoEditDistance(stripped, anchorCore);
    if (dist <= 0 || dist > 2) continue;
    if (stripped.length <= 3 && dist > 1) continue;
    const nfdSelf = stripped.normalize('NFD');
    const nfdAnchor = anchorCore.normalize('NFD');
    if (nfdSelf[0] !== nfdAnchor[0]) continue;

    const cos = bscCosineSim(selfVec, encodeJamoBsc8192(anchorCore));
    if (cos >= minCos && cos > bestScore) {
      bestScore = cos;
      bestAnchor = anchor;
    }
  }

  return bestAnchor;
}

// 순수 HDC 단어 분리 모드용 한국어 조사 프로토타입 8192-bit BSC (받침 유무별 분리)
const KOREAN_PARTICLE_2CHAR: readonly string[] = [
  '에서',
  '으로',
  '부터',
  '까지',
  '하고',
  '이랑',
  '처럼',
  '보다',
  '에게',
  '한테',
];
const KOREAN_PARTICLE_1CHAR_BATCHIM: readonly string[] = ['은', '이', '을', '과', '의', '에', '도', '만'];
const KOREAN_PARTICLE_1CHAR_OPEN: readonly string[] = ['는', '가', '를', '와', '로', '의', '에', '도', '만'];

const PURE_HDC_PROTECTED_STEMS = new Set([
  '회의',
  '강의',
  '스터디',
  '커피',
  '정리',
  '회고',
  '보고',
  '참고',
  '요가',
  '인프라',
  '스튜디오',
  '파티',
  '마무리',
  '준비',
  '일기',
  '달리기',
  '가게',
  '문서',
  '개요',
  '서울',
  '과제',
  '과자',
  '바다',
  '바닥',
]);

let cachedParticleProto2: Uint32Array | null = null;
let cachedParticleProto1Batchim: Uint32Array | null = null;
let cachedParticleProto1Open: Uint32Array | null = null;

function hasHangulBatchim(ch: string): boolean | null {
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return null;
  return (code - 0xac00) % 28 !== 0;
}

function getParticlePrototypes(): {
  p2: Uint32Array;
  p1Batchim: Uint32Array;
  p1Open: Uint32Array;
} {
  if (!cachedParticleProto2 || !cachedParticleProto1Batchim || !cachedParticleProto1Open) {
    cachedParticleProto2 = bundleBsc(
      KOREAN_PARTICLE_2CHAR.map((s) => seededBsc(`suf2:${s}`, HDC_WORDS_JAMO)),
      undefined,
      'hdc:particle2',
    );
    cachedParticleProto1Batchim = bundleBsc(
      KOREAN_PARTICLE_1CHAR_BATCHIM.map((s) => seededBsc(`suf1:${s}`, HDC_WORDS_JAMO)),
      undefined,
      'hdc:particle1:b',
    );
    cachedParticleProto1Open = bundleBsc(
      KOREAN_PARTICLE_1CHAR_OPEN.map((s) => seededBsc(`suf1:${s}`, HDC_WORDS_JAMO)),
      undefined,
      'hdc:particle1:o',
    );
  }
  return {
    p2: cachedParticleProto2,
    p1Batchim: cachedParticleProto1Batchim,
    p1Open: cachedParticleProto1Open,
  };
}

/**
 * 순수 HDC 모드(`mode: 'pure-hdc'`)에서 받침 호환성을 반영한 8192-bit 조사 프로토타입 공명으로
 * 한국어 어절 끝의 조사를 분리하고 정규화된 단어 토큰 목록을 반환해요.
 */
export function splitWordsWithPureHdc(text: string): string[] {
  const { p2, p1Batchim, p1Open } = getParticlePrototypes();
  const rawTokens = text
    .normalize('NFKC')
    .replace(/#[\p{L}\p{N}_-]+/gu, ' ')
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));

  const out: string[] = [];
  for (let tok of rawTokens) {
    if (tok.length >= 4 && isHangulChar(tok[tok.length - 1]) && !PURE_HDC_PROTECTED_STEMS.has(tok)) {
      const suf2 = tok.slice(-2);
      const sim2 = bscCosineSim(seededBsc(`suf2:${suf2}`, HDC_WORDS_JAMO), p2);
      if (sim2 >= 0.14) {
        tok = tok.slice(0, -2);
      }
    }
    if (tok.length >= 3 && isHangulChar(tok[tok.length - 1]) && !PURE_HDC_PROTECTED_STEMS.has(tok)) {
      const suf1 = tok.slice(-1);
      const prevChar = tok[tok.length - 2];
      const batchim = hasHangulBatchim(prevChar);
      const targetProto = batchim === true ? p1Batchim : batchim === false ? p1Open : null;
      if (targetProto) {
        const sim1 = bscCosineSim(seededBsc(`suf1:${suf1}`, HDC_WORDS_JAMO), targetProto);
        if (sim1 >= 0.14) {
          tok = tok.slice(0, -1);
        }
      }
    }
    if (tok.length >= 2) {
      out.push(tok);
    }
  }
  return out;
}

// ---------- 2) IDF 가중 2차 Reflective Random Indexing (RRI 4096-bit BSC) ----------

export interface HdcCorpusItem {
  id: string;
  title: string;
  contextText?: string;
  tags?: readonly string[];
}

/**
 * 캘린더·세션 문서 코퍼스에서 Leave-One-Out IDF 가중 2차 RRI(Reflective Random Indexing)
 * 4096-bit BSC 문맥 하이퍼벡터를 결정적으로 구축해요 (태그당 512바이트, 허브 태그 간섭 억제).
 */
export function buildCorpusRriBsc4096(items: readonly HdcCorpusItem[]): Map<string, Uint32Array> {
  const itemEntries: { key: string; tags: string[] }[] = [];
  const docFreq = new Map<string, number>();

  for (const item of items) {
    const normalized = [
      ...new Set(
        (item.tags ?? [])
          .map((t) => {
            const c = cleanCoreWord(t);
            return c ? `#${c.replace(/\s+/g, '_')}` : '';
          })
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b, 'ko'));
    if (normalized.length < 2) continue;
    for (const tag of normalized) {
      docFreq.set(tag, (docFreq.get(tag) ?? 0) + 1);
    }
    itemEntries.push({ key: item.id || item.title, tags: normalized });
  }
  itemEntries.sort((a, b) => a.key.localeCompare(b.key, 'ko'));

  const totalDocs = Math.max(1, itemEntries.length);
  const sortedTags = [...docFreq.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  const idfByTag = new Map<string, number>();
  const elemByTag = new Map<string, Uint32Array>();
  for (const tag of sortedTags) {
    const df = docFreq.get(tag) ?? 1;
    // 범용 허브 태그(df ≈ N)의 가중치를 낮추고 주제 특화 태그의 문맥 신호를 살려요.
    idfByTag.set(tag, Math.log((totalDocs + 1) / (df + 0.5)) + 0.15);
    elemByTag.set(tag, seededBsc(`rri:elem:${tag}`, HDC_WORDS_RRI));
  }

  // 연속 누산기 기반 IDF 가중 동시출현 문맥 C(t) = sum_{d ni t} (docBuf - 0.5 * IDF(t) * E(t))
  // 0.5 자기 감쇠로 직접 동시출현을 보존하면서 희소 태그 독점과 허브 태그(#메모 등) 간섭을 함께 억제해요.
  const accByTag = new Map<string, Float32Array>();
  for (const tag of sortedTags) {
    accByTag.set(tag, new Float32Array(HDC_DIM_RRI));
  }
  const docBuf = new Float32Array(HDC_DIM_RRI);
  for (const entry of itemEntries) {
    docBuf.fill(0);
    for (const tag of entry.tags) {
      addSignedBscToAccumulator(docBuf, elemByTag.get(tag)!, idfByTag.get(tag)!);
    }
    for (const tag of entry.tags) {
      const target = accByTag.get(tag)!;
      const elem = elemByTag.get(tag)!;
      const selfSubtract = idfByTag.get(tag)! * 0.5;
      for (let w = 0; w < HDC_WORDS_RRI; w += 1) {
        const bits = elem[w];
        const base = w << 5;
        for (let b = 0; b < 32; b += 1) {
          const selfSigned = ((bits >>> b) & 1) === 1 ? selfSubtract : -selfSubtract;
          target[base + b] += docBuf[base + b] - selfSigned;
        }
      }
    }
  }

  const result = new Map<string, Uint32Array>();
  for (const tag of sortedTags) {
    result.set(tag, quantizeAccumulatorToBsc(accByTag.get(tag)!, `rri:tag:${tag}`));
  }
  return result;
}

// ---------- 3) OnlineHD / QuantHD 8192-bit 온라인 프로토타입 학습기 ----------

const DOMAIN_SEED_PROTOTYPES: readonly { tag: string; words: readonly string[] }[] = [
  {
    tag: '#개발',
    words: [
      '개발',
      '코딩',
      '백엔드',
      '프론트엔드',
      '리액트',
      '타입스크립트',
      '포스트그레스',
      '포스트그레',
      '데이터베이스',
      '인덱스',
      '튜닝',
      '쿼리',
      'api',
      '코드리뷰',
      '리팩토링',
      '배포',
      '디버깅',
      '서버',
      '테스트',
    ],
  },
  {
    tag: '#회의',
    words: ['회의', '미팅', '스탠드업', '싱크', '면담', '협의', '안건', '회의록', '체크인', '스크럼'],
  },
  {
    tag: '#과제',
    words: ['과제', '숙제', '레포트', '리포트', '보고서', '제출', '알고리즘', '운영체제', '실습', '캡스톤'],
  },
  {
    tag: '#시험',
    words: ['시험', '중간고사', '기말고사', '퀴즈', '모의고사', '토익', '복습', '암기', '오답노트', '기출'],
  },
  {
    tag: '#운동',
    words: ['운동', '헬스', '헬스장', '러닝', '조깅', '요가', '스트레칭', '필라테스', '수영', '클라이밍', '웨이트'],
  },
  {
    tag: '#발표',
    words: ['발표', '프레젠테이션', '슬라이드', '데모', '리허설', '피칭', '시연', '중간발표', '최종발표'],
  },
  {
    tag: '#건강',
    words: ['병원', '치과', '내과', '건강검진', '검진', '진료', '약국', '물리치료', '도수치료'],
  },
  {
    tag: '#취업',
    words: ['이력서', '레주메', '포트폴리오', '자소서', '자기소개서', '면접', '채용', '코딩테스트', '지원'],
  },
  {
    tag: '#여행',
    words: ['여행', '제주도', '항공권', '숙소', '호텔', '일정표', '패킹', '렌터카', '맛집'],
  },
  {
    tag: '#독서',
    words: ['독서', '서적', '논문', '리뷰', '요약', '발췌', '서평', '책'],
  },
];

export interface OnlineHdcPrototypeModel {
  prototypes: Map<string, Uint32Array>;
  prototypeCount: number;
  trainMs: number;
  predictTags: (
    text: string,
    options?: { excludeTags?: ReadonlySet<string>; topK?: number; minSimilarity?: number },
  ) => { tag: string; similarity: number }[];
  tagDomainSimilarity: (tagA: string, tagB: string) => number;
}

function encodeTextTokensToBsc8192(text: string): Uint32Array | null {
  const tokens = text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((t) => t.replace(/^#+/, '').trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return null;
  const vecs = tokens.slice(0, 36).map((t) => encodeJamoBsc8192(t));
  return bundleBsc(vecs, undefined, `doc8192:${tokens.slice(0, 6).join('|')}`);
}

function quantizeAccumulatorToBsc(acc: Float32Array, tieSeed: string): Uint32Array {
  const words = acc.length / 32;
  const tie = seededBsc(tieSeed, words);
  const out = new Uint32Array(words);
  for (let w = 0; w < words; w += 1) {
    let packed = 0;
    const tieBits = tie[w];
    const base = w << 5;
    for (let b = 0; b < 32; b += 1) {
      const v = acc[base + b];
      const bit = v > 1e-6 ? 1 : v < -1e-6 ? 0 : (tieBits >>> b) & 1;
      if (bit) packed |= 1 << b;
    }
    out[w] = packed >>> 0;
  }
  return out;
}

function addSignedBscToAccumulator(acc: Float32Array, vec: Uint32Array, scale: number): void {
  const words = vec.length;
  for (let w = 0; w < words; w += 1) {
    const bits = vec[w];
    const base = w << 5;
    for (let b = 0; b < 32; b += 1) {
      acc[base + b] += ((bits >>> b) & 1) === 1 ? scale : -scale;
    }
  }
}

/**
 * OnlineHD / QuantHD 반복 오분류 가감 학습(6에폭)으로 사용자 태그·카테고리·도메인 시드의
 * 8192-bit 이진 프로토타입을 온디바이스에서 학습해요.
 */
export function trainOnlineHdcTagPrototypes(
  items: readonly HdcCorpusItem[],
  categories?: readonly Pick<TagCategory, 'name' | 'tags'>[],
  options?: { epochs?: number; maxPrototypes?: number },
): OnlineHdcPrototypeModel {
  const startedAt = Date.now();
  const epochs = Math.max(1, Math.min(10, options?.epochs ?? 6));
  const maxPrototypes = Math.max(8, options?.maxPrototypes ?? 36);

  type TrainSample = { label: string; vec: Uint32Array };
  const samples: TrainSample[] = [];
  const labelCounts = new Map<string, number>();

  // 1) 기본 도메인 시드 학습 표본 (초기 콜드스타트 보강)
  for (const seed of DOMAIN_SEED_PROTOTYPES) {
    for (const w of seed.words) {
      samples.push({ label: seed.tag, vec: encodeJamoBsc8192(w) });
      labelCounts.set(seed.tag, (labelCounts.get(seed.tag) ?? 0) + 1);
    }
  }

  // 2) 사용자 카테고리 표본 (높은 신뢰도)
  for (const cat of categories ?? []) {
    const normalizedCatTags = cat.tags
      .map((t) => {
        const c = cleanCoreWord(t);
        return c ? `#${c.replace(/\s+/g, '_')}` : '';
      })
      .filter(Boolean);
    if (normalizedCatTags.length < 2) continue;
    const catLabel = normalizedCatTags[0];
    for (const t of normalizedCatTags) {
      samples.push({ label: catLabel, vec: encodeJamoBsc8192(t) });
      labelCounts.set(catLabel, (labelCounts.get(catLabel) ?? 0) + 1);
    }
  }

  // 3) 사용자 캘린더·세션 항목 표본 (2회 이상 반복된 개인 태그 중심)
  const itemTagFreq = new Map<string, number>();
  for (const item of items) {
    for (const raw of item.tags ?? []) {
      const c = cleanCoreWord(raw);
      if (!c) continue;
      const tag = `#${c.replace(/\s+/g, '_')}`;
      itemTagFreq.set(tag, (itemTagFreq.get(tag) ?? 0) + 1);
    }
  }
  const activeUserLabels = new Set(
    [...itemTagFreq.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .slice(0, maxPrototypes)
      .map(([tag]) => tag),
  );

  for (const item of items) {
    const text = (item.contextText ?? item.title).trim();
    if (!text) continue;
    const docVec = encodeTextTokensToBsc8192(text);
    if (!docVec) continue;
    for (const raw of item.tags ?? []) {
      const c = cleanCoreWord(raw);
      if (!c) continue;
      const tag = `#${c.replace(/\s+/g, '_')}`;
      if (!activeUserLabels.has(tag)) continue;
      samples.push({ label: tag, vec: docVec });
      labelCounts.set(tag, (labelCounts.get(tag) ?? 0) + 1);
    }
  }

  const labels = [...labelCounts.keys()]
    .sort((a, b) => (labelCounts.get(b) ?? 0) - (labelCounts.get(a) ?? 0) || a.localeCompare(b, 'ko'))
    .slice(0, maxPrototypes);
  const labelSet = new Set(labels);
  const filteredSamples = samples.filter((s) => labelSet.has(s.label));

  // 초기 누적기 번들링
  const accumulators = new Map<string, Float32Array>();
  for (const label of labels) {
    accumulators.set(label, new Float32Array(HDC_DIM_JAMO));
  }
  for (const sample of filteredSamples) {
    addSignedBscToAccumulator(accumulators.get(sample.label)!, sample.vec, 1.0);
  }

  // QuantHD / OnlineHD 반복 오분류 마진 업데이트
  let prototypes = new Map<string, Uint32Array>();
  const requantize = () => {
    const next = new Map<string, Uint32Array>();
    for (const label of labels) {
      next.set(label, quantizeAccumulatorToBsc(accumulators.get(label)!, `ohd:${label}`));
    }
    prototypes = next;
  };
  requantize();

  for (let epoch = 0; epoch < epochs; epoch += 1) {
    const lr = 1.0 / (1 + epoch * 0.35);
    let updates = 0;
    for (const sample of filteredSamples) {
      let bestLabel = labels[0];
      let bestSim = -2;
      let runnerUpLabel = '';
      let runnerUpSim = -2;
      let trueSim = -2;
      for (const label of labels) {
        const sim = bscCosineSim(sample.vec, prototypes.get(label)!);
        if (label === sample.label) {
          trueSim = sim;
        } else if (sim > runnerUpSim) {
          runnerUpSim = sim;
          runnerUpLabel = label;
        }
        if (sim > bestSim) {
          bestSim = sim;
          bestLabel = label;
        }
      }
      // 진정한 OnlineHD/AdaptHD 마진 규칙: 오분류 또는 최고 경쟁 클래스가 마진(0.06) 안쪽이면 가감 갱신해요.
      const rivalLabel = bestLabel !== sample.label ? bestLabel : runnerUpLabel;
      const rivalSim = bestLabel !== sample.label ? bestSim : runnerUpSim;
      if (bestLabel !== sample.label || (rivalLabel && rivalSim >= trueSim - 0.06)) {
        const trueAcc = accumulators.get(sample.label)!;
        addSignedBscToAccumulator(trueAcc, sample.vec, lr * Math.max(0.05, 1 - Math.max(0, trueSim)));
        if (rivalLabel) {
          const rivalAcc = accumulators.get(rivalLabel)!;
          addSignedBscToAccumulator(
            rivalAcc,
            sample.vec,
            -lr * Math.max(0.05, 1 - Math.max(0, rivalSim)),
          );
        }
        updates += 1;
      }
    }
    requantize();
    if (updates === 0) break;
  }

  const predictTags = (
    text: string,
    predOptions?: { excludeTags?: ReadonlySet<string>; topK?: number; minSimilarity?: number },
  ): { tag: string; similarity: number }[] => {
    const docVec = encodeTextTokensToBsc8192(text);
    if (!docVec) return [];
    const topK = predOptions?.topK ?? 3;
    const minSim = predOptions?.minSimilarity ?? 0.14;
    const scored: { tag: string; similarity: number }[] = [];
    for (const [label, proto] of prototypes.entries()) {
      if (predOptions?.excludeTags?.has(label)) continue;
      const sim = bscCosineSim(docVec, proto);
      if (sim >= minSim) {
        scored.push({ tag: label, similarity: Math.round(sim * 1000) / 1000 });
      }
    }
    scored.sort((a, b) => b.similarity - a.similarity || a.tag.localeCompare(b.tag, 'ko'));
    return scored.slice(0, topK);
  };

  // 두 태그가 동일한 학습 도메인 프로토타입에 함께 강하게 공명하면 도메인 유사도를 돌려줘요.
  const protoCacheByTag = new Map<string, { label: string; sim: number } | null>();
  const topPrototypeForTag = (rawTag: string): { label: string; sim: number } | null => {
    const key = cleanCoreWord(rawTag);
    if (!key) return null;
    if (protoCacheByTag.has(key)) return protoCacheByTag.get(key)!;
    const vec = encodeJamoBsc8192(key);
    let bestLabel = '';
    let bestSim = 0;
    for (const [label, proto] of prototypes.entries()) {
      const sim = bscCosineSim(vec, proto);
      if (sim > bestSim) {
        bestSim = sim;
        bestLabel = label;
      }
    }
    const resolved = bestSim >= 0.16 ? { label: bestLabel, sim: bestSim } : null;
    protoCacheByTag.set(key, resolved);
    return resolved;
  };

  const tagDomainSimilarity = (tagA: string, tagB: string): number => {
    const pA = topPrototypeForTag(tagA);
    const pB = topPrototypeForTag(tagB);
    if (!pA || !pB || pA.label !== pB.label) return 0;
    const minConf = Math.min(pA.sim, pB.sim);
    if (minConf < 0.16) return 0;
    return Math.min(0.84, Math.round((0.62 + (minConf - 0.16) * 0.9) * 1000) / 1000);
  };

  return {
    prototypes,
    prototypeCount: prototypes.size,
    trainMs: Math.max(0, Date.now() - startedAt),
    predictTags,
    tagDomainSimilarity,
  };
}

let cachedDefaultPrototypeModel: OnlineHdcPrototypeModel | null = null;

/** 코퍼스 컨텍스트가 따로 없을 때 쓰는 기본 도메인 시드 OnlineHD 모델을 지연 초기화해 캐시해요. */
export function getDefaultOnlineHdcPrototypeModel(): OnlineHdcPrototypeModel {
  if (!cachedDefaultPrototypeModel) {
    cachedDefaultPrototypeModel = trainOnlineHdcTagPrototypes([], undefined, { epochs: 5 });
  }
  return cachedDefaultPrototypeModel;
}

// ---------- 4) Role-Filler 문서 하이퍼벡터 & 해시태그 추출 보강 (hashtagExtract) ----------

const ROLE_TITLE_HV = seededBsc('hdc:role:title', HDC_WORDS_JAMO);
const ROLE_HEADING_HV = seededBsc('hdc:role:heading', HDC_WORDS_JAMO);
const ROLE_BODY_HV = seededBsc('hdc:role:body', HDC_WORDS_JAMO);

/**
 * 제목/소제목/본문 영역을 직교 역할 벡터(`ROLE_TITLE`, `ROLE_HEADING`, `ROLE_BODY`)와
 * XOR 바인딩·번들링한 문서 중심 하이퍼벡터로 후보 키워드 점수를 보강하거나 순수 HDC 추출을 수행해요.
 */
export function enhanceTagsWithHdcExtraction(params: {
  title: string;
  userHeadings?: readonly string[];
  bodyText?: string;
  baseTags: readonly string[];
  candidateTokens: readonly string[];
  maxTags: number;
  mode: HdcAlgorithmMode;
  corpusFreq?: ReadonlyMap<string, number>;
  preferredTags?: readonly string[];
  prototypeModel?: OnlineHdcPrototypeModel;
}): string[] {
  const {
    title,
    userHeadings = [],
    bodyText = '',
    baseTags,
    candidateTokens,
    maxTags,
    mode,
    corpusFreq,
    preferredTags,
  } = params;
  const protoModel = params.prototypeModel ?? getDefaultOnlineHdcPrototypeModel();

  const titleVec = encodeTextTokensToBsc8192(title);
  const headingVec =
    userHeadings.length > 0 ? encodeTextTokensToBsc8192(userHeadings.join(' ')) : null;
  const bodyVec = bodyText ? encodeTextTokensToBsc8192(bodyText.slice(0, 600)) : null;

  const boundVecs: Uint32Array[] = [];
  const boundWeights: number[] = [];
  if (titleVec) {
    boundVecs.push(bindBsc(ROLE_TITLE_HV, titleVec));
    boundWeights.push(2.0);
  }
  if (headingVec) {
    boundVecs.push(bindBsc(ROLE_HEADING_HV, headingVec));
    boundWeights.push(1.3);
  }
  if (bodyVec) {
    boundVecs.push(bindBsc(ROLE_BODY_HV, bodyVec));
    boundWeights.push(1.0);
  }
  const docRoleHv =
    boundVecs.length > 0 ? bundleBsc(boundVecs, boundWeights, `role:${title.slice(0, 24)}`) : null;

  const fullText = [title, ...userHeadings, bodyText.slice(0, 400)].filter(Boolean).join(' ');
  const preferredSet = new Set(
    (preferredTags ?? []).map((t) => {
      const c = cleanCoreWord(t);
      return c ? `#${c.replace(/\s+/g, '_')}` : '';
    }),
  );

  // 순수 HDC 모드: 후보 토큰을 Role-Filler 문서 중심 HV 공명 + OnlineHD 프로토타입으로 직접 랭킹해요.
  if (mode === 'pure-hdc') {
    const scoreByTag = new Map<string, number>();
    const uniqueTokens = [...new Set(candidateTokens.filter((t) => t.length >= 2))];
    for (const token of uniqueTokens) {
      const tag = `#${token.replace(/^#+/, '')}`;
      const tokVec = encodeJamoBsc8192(token);
      let resonance = 0;
      if (docRoleHv) {
        const sTitle = bscCosineSim(bindBsc(ROLE_TITLE_HV, tokVec), docRoleHv);
        const sHead = bscCosineSim(bindBsc(ROLE_HEADING_HV, tokVec), docRoleHv);
        const sBody = bscCosineSim(bindBsc(ROLE_BODY_HV, tokVec), docRoleHv);
        resonance = Math.max(sTitle * 1.6, sHead * 1.25, sBody);
      }
      if (preferredSet.has(tag)) resonance += 0.35;
      const cf = corpusFreq?.get(tag) ?? 0;
      if (cf > 1) resonance += Math.min(0.22, Math.log1p(cf) * 0.08);
      scoreByTag.set(tag, resonance);
    }

    const protoPreds = protoModel.predictTags(fullText, { topK: 2, minSimilarity: 0.16 });
    for (const pred of protoPreds) {
      const prev = scoreByTag.get(pred.tag) ?? 0;
      scoreByTag.set(pred.tag, Math.max(prev, pred.similarity * 1.45));
    }

    const ranked = [...scoreByTag.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([tag]) => tag);

    const out = ranked.slice(0, maxTags);
    return out.length > 0 ? out : [...baseTags].slice(0, maxTags);
  }

  // 하이브리드 모드: 기존 추출 태그를 보존하면서 Role-Filler 중심도 재정렬 + OnlineHD 암묵적 도메인 태그 보강해요.
  const out: string[] = [];
  const seen = new Set<string>();
  const scoredBase = baseTags.map((tag, idx) => {
    let score = 1.0 - idx * 0.12;
    if (docRoleHv) {
      const tokVec = encodeJamoBsc8192(tag);
      const roleSim = Math.max(
        bscCosineSim(bindBsc(ROLE_TITLE_HV, tokVec), docRoleHv),
        bscCosineSim(bindBsc(ROLE_HEADING_HV, tokVec), docRoleHv),
        bscCosineSim(bindBsc(ROLE_BODY_HV, tokVec), docRoleHv),
      );
      score += Math.max(0, roleSim) * 0.4;
    }
    if (preferredSet.has(tag)) score += 0.25;
    return { tag, score, idx };
  });
  scoredBase.sort((a, b) => b.score - a.score || a.idx - b.idx);

  for (const entry of scoredBase) {
    if (out.length >= maxTags) break;
    if (!seen.has(entry.tag)) {
      seen.add(entry.tag);
      out.push(entry.tag);
    }
  }

  // 여유 슬롯이 있거나 암묵적 도메인 신뢰도가 매우 높으면 OnlineHD 프로토타입 예측 태그를 보강해요.
  if (out.length < maxTags && fullText.trim().length >= 3) {
    const preds = protoModel.predictTags(fullText, {
      excludeTags: seen,
      topK: maxTags - out.length,
      minSimilarity: 0.17,
    });
    for (const pred of preds) {
      if (out.length >= maxTags) break;
      seen.add(pred.tag);
      out.push(pred.tag);
    }
  }

  return out;
}

// ---------- 5) Guarded Hybrid-BSC & Pure BSC-HDC 태그 유사도 엔진 (similarityGraph) ----------

export interface HdcSimilarityTelemetry {
  mode: HdcAlgorithmMode;
  tagCount: number;
  rriVectorCount: number;
  jamoVectorCount: number;
  prototypeCount: number;
  estimatedMemoryKb: number;
  buildMs: number;
}

export interface HdcTagSimilarityBundle {
  tagSimilarity: (tagA: string, tagB: string) => number;
  telemetry: HdcSimilarityTelemetry;
  prototypeModel: OnlineHdcPrototypeModel;
  rriVectors: Map<string, Uint32Array>;
}

/**
 * 4096-bit RRI + 8192-bit 자모 BSC + OnlineHD 프로토타입을 통합한 HDC 태그 유사도 엔진을 생성해요.
 * - `hybrid` 모드: Guarded Hybrid-BSC (유의어·복합어 가드 + 선택적 Model2Vec 보정 + BSC 3채널)
 * - `pure-hdc` 모드: 유의어 사전 없이 순수 자모 BSC + RRI BSC + OnlineHD만으로 유사도 계산
 */
export function createHdcTagSimilarity(options: {
  items: readonly HdcCorpusItem[];
  categories?: readonly Pick<TagCategory, 'name' | 'tags'>[];
  mode: HdcAlgorithmMode;
  guardedSynonymSimilarity?: (tagA: string, tagB: string) => number;
  modelVectorSimilarity?: (tagA: string, tagB: string) => number;
}): HdcTagSimilarityBundle {
  const startedAt = Date.now();
  const { items, categories, mode, guardedSynonymSimilarity, modelVectorSimilarity } = options;

  const rriVectors = buildCorpusRriBsc4096(items);
  const prototypeModel = trainOnlineHdcTagPrototypes(items, categories, { epochs: 5 });

  // 카테고리 쌍 캐시
  const sameCategoryPairs = new Set<string>();
  const allTagsSet = new Set<string>(rriVectors.keys());
  for (const item of items) {
    for (const raw of item.tags ?? []) {
      const c = cleanCoreWord(raw);
      if (c) allTagsSet.add(`#${c.replace(/\s+/g, '_')}`);
    }
  }
  for (const cat of categories ?? []) {
    const tags = [
      ...new Set(
        cat.tags
          .map((t) => {
            const c = cleanCoreWord(t);
            return c ? `#${c.replace(/\s+/g, '_')}` : '';
          })
          .filter(Boolean),
      ),
    ];
    for (const t of tags) allTagsSet.add(t);
    for (let i = 0; i < tags.length; i += 1) {
      for (let j = i + 1; j < tags.length; j += 1) {
        const [s, t] = tags[i] < tags[j] ? [tags[i], tags[j]] : [tags[j], tags[i]];
        sameCategoryPairs.add(`${s}:${t}`);
      }
    }
  }

  // 자모 벡터 미리 인코딩(메모리 및 빌드 시간 계측 정확도 보장)
  for (const tag of allTagsSet) {
    encodeJamoBsc8192(tag);
  }

  const tagSimilarity = (rawA: string, rawB: string): number => {
    const wordA = cleanCoreWord(rawA);
    const wordB = cleanCoreWord(rawB);
    if (!wordA || !wordB) return 0;
    if (wordA === wordB) return 1;

    const a = `#${wordA.replace(/\s+/g, '_')}`;
    const b = `#${wordB.replace(/\s+/g, '_')}`;
    const pairKey = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (sameCategoryPairs.has(pairKey)) return 0.9;

    const jamoSim = computeJamoHdcSimilarity(a, b);

    let rriSim = 0;
    const rriA = rriVectors.get(a);
    const rriB = rriVectors.get(b);
    if (rriA && rriB) {
      const rawRri = bscCosineSim(rriA, rriB);
      if (rawRri >= 0.16) {
        rriSim = Math.min(0.88, Math.round((0.58 + (rawRri - 0.16) * 0.72) * 1000) / 1000);
      }
    }

    const protoSim = prototypeModel.tagDomainSimilarity(a, b);

    // BSC 3채널 합의 보너스(2개 이상 채널이 동의하면 신뢰도 보강)
    const activeChannels = [jamoSim, rriSim, protoSim].filter((v) => v > 0);
    const hdcCore =
      activeChannels.length >= 2
        ? Math.min(0.95, Math.max(...activeChannels) + 0.05)
        : activeChannels.length === 1
          ? activeChannels[0]
          : 0;

    if (mode === 'pure-hdc') {
      return hdcCore;
    }

    // Guarded Hybrid-BSC: 안전한 유의어/복합어 가드 + 선택적 Model2Vec + BSC 3채널 결합
    const synSim = guardedSynonymSimilarity ? guardedSynonymSimilarity(a, b) : 0;
    const embSim = modelVectorSimilarity ? modelVectorSimilarity(a, b) : 0;
    const baseBest = Math.max(hdcCore, synSim, embSim);
    if (hdcCore > 0 && (synSim > 0 || embSim > 0)) {
      return Math.min(0.97, Math.round((baseBest + 0.04) * 1000) / 1000);
    }
    return baseBest;
  };

  // 추정 벡터 메모리: RRI(512B) + Jamo(1024B) + Prototypes(1024B)
  const bytes =
    rriVectors.size * (HDC_WORDS_RRI * 4) +
    allTagsSet.size * (HDC_WORDS_JAMO * 4) +
    prototypeModel.prototypeCount * (HDC_WORDS_JAMO * 4);

  const telemetry: HdcSimilarityTelemetry = {
    mode,
    tagCount: allTagsSet.size,
    rriVectorCount: rriVectors.size,
    jamoVectorCount: allTagsSet.size,
    prototypeCount: prototypeModel.prototypeCount,
    estimatedMemoryKb: Math.max(1, Math.round((bytes / 1024) * 10) / 10),
    buildMs: Math.max(0, Date.now() - startedAt),
  };

  return {
    tagSimilarity,
    telemetry,
    prototypeModel,
    rriVectors,
  };
}

// ---------- 6) FHRR 복소 위상 24시간 순환 연관 메모리 골든아워 전이 (goldenHour) ----------

export const HDC_FHRR_DIM = 1024; // 복소 1024차원 (메모리 8KB, 2048비트 선형 QPSK 투영)
const FHRR_HALF_HOURS = 48; // 0.0시 ~ 23.5시 30분 단위 순환 조회 테이블
const INV_SQRT2 = 0.7071067811865476;

let cachedFhrrOmega: Float32Array | null = null;
let cachedFhrrCosLut: Float32Array[] | null = null;
let cachedFhrrSinLut: Float32Array[] | null = null;

function ensureFhrrTables(): {
  omega: Float32Array;
  cosLut: Float32Array[];
  sinLut: Float32Array[];
} {
  if (!cachedFhrrOmega || !cachedFhrrCosLut || !cachedFhrrSinLut) {
    // 24시간 주기 정수 고조파(k in {-3,-2,-1,1,2,3})를 써서 z(t+24) === z(t)와 부드러운 원형 커널을 보장해요.
    const omega = new Float32Array(HDC_FHRR_DIM);
    const harmonics = [-2, -2, -1, -1, -1, 1, 1, 1, 2, 2, -3, 3];
    let state = fnv1a32('hdc:fhrr1024:omega');
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      const step = splitmix32Next(state);
      state = step.next;
      const k = harmonics[step.value % harmonics.length];
      omega[d] = (2 * Math.PI * k) / 24;
    }

    const cosLut: Float32Array[] = [];
    const sinLut: Float32Array[] = [];
    for (let slot = 0; slot < FHRR_HALF_HOURS; slot += 1) {
      const hour = slot * 0.5;
      const cArr = new Float32Array(HDC_FHRR_DIM);
      const sArr = new Float32Array(HDC_FHRR_DIM);
      for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
        const angle = omega[d] * hour;
        cArr[d] = Math.cos(angle);
        sArr[d] = Math.sin(angle);
      }
      cosLut.push(cArr);
      sinLut.push(sArr);
    }

    cachedFhrrOmega = omega;
    cachedFhrrCosLut = cosLut;
    cachedFhrrSinLut = sinLut;
  }
  return {
    omega: cachedFhrrOmega,
    cosLut: cachedFhrrCosLut,
    sinLut: cachedFhrrSinLut,
  };
}

/**
 * 두 연속 시각(0~24, 소수 허용) 사이의 FHRR 복소 위상 순환 커널 유사도를 계산해요.
 * 24시간 주기성(`fhrrCircularHourSimilarity(23.5, 0.5) === fhrrCircularHourSimilarity(11.5, 12.5)`)을 정확히 만족해요.
 */
export function fhrrCircularHourSimilarity(hourA: number, hourB: number): number {
  const { omega } = ensureFhrrTables();
  const delta = hourA - hourB;
  let reSum = 0;
  for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
    reSum += Math.cos(omega[d] * delta);
  }
  return reSum / HDC_FHRR_DIM;
}

const fhrrTagCache = new Map<string, { re: Float32Array; im: Float32Array }>();

/**
 * 8192-bit 자모 BSC 앞 2048비트를 비파괴 선형 QPSK 위상(`{(+-1 +- i) / sqrt(2)}`)으로 투영해요.
 * XOR 폴딩과 달리 자모 유사도의 기댓값이 제곱 왜곡 없이 선형으로 보존돼요.
 */
export function encodeTagFhrr1024(rawTag: string): { re: Float32Array; im: Float32Array } {
  const core = stripSeparators(cleanCoreWord(rawTag));
  const hit = fhrrTagCache.get(core);
  if (hit) return hit;

  const jamo = encodeJamoBsc8192(core);
  const re = new Float32Array(HDC_FHRR_DIM);
  const im = new Float32Array(HDC_FHRR_DIM);
  for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
    const bitBase = d << 1;
    const wordIdx = bitBase >>> 5;
    const bitOff = bitBase & 31;
    const word = jamo[wordIdx];
    re[d] = (((word >>> bitOff) & 1) === 1 ? 1 : -1) * INV_SQRT2;
    im[d] = (((word >>> (bitOff + 1)) & 1) === 1 ? 1 : -1) * INV_SQRT2;
  }

  const encoded = { re, im };
  if (fhrrTagCache.size >= MAX_SEED_CACHE) {
    fhrrTagCache.clear();
  }
  fhrrTagCache.set(core, encoded);
  return encoded;
}

export interface HdcGoldenHourSample {
  midHour: number;
  /** 완료 1.0, 부분완료 0.5, 미완료 0.0 */
  score: number;
  recencyWeight: number;
  tags: readonly string[];
}

export interface HdcGoldenHourTransferResult {
  active: boolean;
  /** 30분 단위 최적 추천 시각 (예: 15, 15.5) */
  bestHour?: number;
  confidence: number;
  matchedTransferTags: string[];
  /** 연속 시각(0~23.9)에 대한 FHRR HDC 골든아워 점수 보정치 */
  bonusForHour: (hourKst: number) => number;
}

/**
 * 과거 수행 기록을 FHRR 복소 위상 24시간 순환 연관 메모리(`exp(i * omega * t) * TagPhasor`)에
 * 번들링하고, 대상 태그(신규/오타 태그 포함)의 켤레 복소수 언바인딩으로 30분 단위 골든아워를 전이해요.
 */
export function computeHdcGoldenHourTransfer(
  samples: readonly HdcGoldenHourSample[],
  targetTags: readonly string[],
  options?: {
    tagSimilarity?: (a: string, b: string) => number;
    mode?: HdcAlgorithmMode;
  },
): HdcGoldenHourTransferResult {
  const mode = options?.mode ?? 'hybrid';
  if (samples.length < 2 || targetTags.length === 0) {
    return {
      active: false,
      confidence: 0,
      matchedTransferTags: [],
      bonusForHour: () => 0,
    };
  }

  const { cosLut, sinLut } = ensureFhrrTables();
  const posRe = new Float32Array(HDC_FHRR_DIM);
  const posIm = new Float32Array(HDC_FHRR_DIM);
  const negRe = new Float32Array(HDC_FHRR_DIM);
  const negIm = new Float32Array(HDC_FHRR_DIM);
  const matchedTagWeights = new Map<string, number>();

  // 1) 과거 기록을 30분 단위 FHRR 순환 위상 x 태그 연관 메모리에 중첩해요.
  let effectiveMass = 0;
  for (const s of samples) {
    if (s.tags.length === 0) continue;
    const slot = ((Math.round(s.midHour * 2) % FHRR_HALF_HOURS) + FHRR_HALF_HOURS) % FHRR_HALF_HOURS;
    const ch = cosLut[slot];
    const sh = sinLut[slot];

    let bestRel = 0;
    let bestRefTag = '';
    for (const tgt of targetTags) {
      for (const ref of s.tags) {
        const sim =
          cleanCoreWord(tgt) === cleanCoreWord(ref)
            ? 1
            : Math.max(
                computeJamoHdcSimilarity(tgt, ref),
                options?.tagSimilarity ? options.tagSimilarity(tgt, ref) : 0,
              );
        if (sim > bestRel) {
          bestRel = sim;
          bestRefTag = ref;
        }
      }
    }

    const tRe = new Float32Array(HDC_FHRR_DIM);
    const tIm = new Float32Array(HDC_FHRR_DIM);
    for (const tag of s.tags) {
      const f = encodeTagFhrr1024(tag);
      for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
        tRe[d] += f.re[d];
        tIm[d] += f.im[d];
      }
    }
    const invSqrtTags = 1 / Math.sqrt(s.tags.length);
    const w = s.recencyWeight * (bestRel >= 0.55 ? 0.5 + bestRel : 0.25);
    effectiveMass += w;

    const wPos = s.score >= 0.5 ? w * s.score * invSqrtTags : 0;
    const wNeg = s.score < 1 ? w * (1 - s.score) * invSqrtTags : 0;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      const boundRe = ch[d] * tRe[d] - sh[d] * tIm[d];
      const boundIm = ch[d] * tIm[d] + sh[d] * tRe[d];
      if (wPos > 0) {
        posRe[d] += wPos * boundRe;
        posIm[d] += wPos * boundIm;
      }
      if (wNeg > 0) {
        negRe[d] += wNeg * boundRe;
        negIm[d] += wNeg * boundIm;
      }
    }

    if (bestRel >= 0.58 && bestRefTag) {
      matchedTagWeights.set(bestRefTag, (matchedTagWeights.get(bestRefTag) ?? 0) + w * bestRel);
    }
  }

  if (effectiveMass < 0.6) {
    return {
      active: false,
      confidence: 0,
      matchedTransferTags: [],
      bonusForHour: () => 0,
    };
  }

  // 2) 질의 태그(+ 유사 전이 태그) 위상 벡터로 켤레 언바인딩해 24시간 연속 시간 스펙트럼을 복원해요.
  const matchedTransferTags = [...matchedTagWeights.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
    .slice(0, 3)
    .map(([tag]) => tag);

  const qRe = new Float32Array(HDC_FHRR_DIM);
  const qIm = new Float32Array(HDC_FHRR_DIM);
  let qWeightSum = 0;
  for (const tag of targetTags) {
    const f = encodeTagFhrr1024(tag);
    qWeightSum += 1.2;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      qRe[d] += 1.2 * f.re[d];
      qIm[d] += 1.2 * f.im[d];
    }
  }
  for (const tag of matchedTransferTags) {
    const f = encodeTagFhrr1024(tag);
    qWeightSum += 0.85;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      qRe[d] += 0.85 * f.re[d];
      qIm[d] += 0.85 * f.im[d];
    }
  }
  const invQ = qWeightSum > 0 ? 1 / qWeightSum : 1;

  // 언바인딩: M * conj(Q) -> 순수 시간 위상 벡터 추출
  const hrPosRe = new Float32Array(HDC_FHRR_DIM);
  const hrPosIm = new Float32Array(HDC_FHRR_DIM);
  const hrNegRe = new Float32Array(HDC_FHRR_DIM);
  const hrNegIm = new Float32Array(HDC_FHRR_DIM);
  for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
    const qr = qRe[d] * invQ;
    const qi = qIm[d] * invQ;
    hrPosRe[d] = posRe[d] * qr + posIm[d] * qi;
    hrPosIm[d] = posIm[d] * qr - posRe[d] * qi;
    hrNegRe[d] = negRe[d] * qr + negIm[d] * qi;
    hrNegIm[d] = negIm[d] * qr - negRe[d] * qi;
  }

  // 48개 30분 슬롯(0.0~23.5시)의 순환 공명 스펙트럼을 계산해요.
  const rawBySlot = new Float32Array(FHRR_HALF_HOURS);
  let meanRaw = 0;
  for (let slot = 0; slot < FHRR_HALF_HOURS; slot += 1) {
    const ch = cosLut[slot];
    const sh = sinLut[slot];
    let dotPos = 0;
    let dotNeg = 0;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      dotPos += hrPosRe[d] * ch[d] + hrPosIm[d] * sh[d];
      dotNeg += hrNegRe[d] * ch[d] + hrNegIm[d] * sh[d];
    }
    const net = (dotPos - 0.75 * dotNeg) / (HDC_FHRR_DIM * Math.max(1, effectiveMass));
    rawBySlot[slot] = net;
    meanRaw += net;
  }
  meanRaw /= FHRR_HALF_HOURS;

  const centeredBySlot = new Float32Array(FHRR_HALF_HOURS);
  let bestSlot = 0;
  let bestVal = -Infinity;
  let maxAbs = 0;
  for (let slot = 0; slot < FHRR_HALF_HOURS; slot += 1) {
    const val = rawBySlot[slot] - meanRaw;
    centeredBySlot[slot] = val;
    if (val > bestVal) {
      bestVal = val;
      bestSlot = slot;
    }
    const abs = Math.abs(val);
    if (abs > maxAbs) maxAbs = abs;
  }

  const active = maxAbs >= 0.012;
  const confidence = Math.min(1, Math.round(maxAbs * 6.5 * 100) / 100);
  const gain = mode === 'pure-hdc' ? 12 : 5.5;
  const maxBonus = mode === 'pure-hdc' ? 12 : 5;
  const minBonus = mode === 'pure-hdc' ? -8 : -3.5;

  const bonusForHour = (hourKst: number): number => {
    if (!active) return 0;
    const clamped = ((hourKst % 24) + 24) % 24;
    const slotFloat = clamped * 2;
    const lo = Math.floor(slotFloat) % FHRR_HALF_HOURS;
    const hi = (lo + 1) % FHRR_HALF_HOURS;
    const frac = slotFloat - Math.floor(slotFloat);
    const interp = centeredBySlot[lo] * (1 - frac) + centeredBySlot[hi] * frac;
    const normalized = interp / Math.max(0.06, maxAbs);
    const delta = Math.round(normalized * gain * 10) / 10;
    return Math.max(minBonus, Math.min(maxBonus, delta));
  };

  return {
    active,
    bestHour: active ? bestSlot * 0.5 : undefined,
    confidence,
    matchedTransferTags,
    bonusForHour,
  };
}
