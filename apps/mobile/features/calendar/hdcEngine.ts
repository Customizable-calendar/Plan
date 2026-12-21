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

// ---------- 1) 고정 원자 아이템 메모리 + 순열-바인딩 자모 8192-bit VSA 인코더 (wordSplit) ----------

// HDChinese/Najafabadi 원리: 수만 어휘 테이블 대신 ~106개 고정 원자(초성·중성·종성·영숫자·경계)만 유지해요.
const atomicSymbolMemory = new Map<string, Uint32Array>();
const jamoBscCache = new Map<string, Uint32Array>();

function getAtomicSymbolBsc8192(symbol: string): Uint32Array {
  let vec = atomicSymbolMemory.get(symbol);
  if (!vec) {
    vec = seededBsc(`vsa:atom:${symbol}`, HDC_WORDS_JAMO);
    atomicSymbolMemory.set(symbol, vec);
  }
  return vec;
}

/** 현재 고정 원자 아이템 메모리에 적재된 기호 수(한글 자모·영숫자·경계 기호)를 반환해요. */
export function getAtomicItemMemorySize(): number {
  return atomicSymbolMemory.size;
}

function encodeSyllableFromJamoAtoms(ch: string): Uint32Array {
  const decomposed = ch.normalize('NFD');
  let acc = getAtomicSymbolBsc8192(decomposed[0]);
  for (let k = 1; k < decomposed.length; k += 1) {
    acc = bindBsc(acc, permuteBsc(getAtomicSymbolBsc8192(decomposed[k]), k * 5));
  }
  return acc;
}

/**
 * 소규모 고정 자모 원자 아이템 메모리와 진짜 VSA 순열-바인딩(`E(c0) ⊗ ρ¹(E(c1)) ⊗ ρ²(E(c2))`)으로
 * 단어/태그를 8192-bit BSC 하이퍼벡터로 합성해요.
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

  // 자모 3·4-gram 순열-바인딩: 순서가 다른 문자열을 준직교로 분리하면서 오타 1~2자는 높은 유사도를 보존해요.
  for (let i = 0; i <= nfd.length - 3; i += 1) {
    const tri = bindBsc(
      bindBsc(
        getAtomicSymbolBsc8192(nfd[i]),
        permuteBsc(getAtomicSymbolBsc8192(nfd[i + 1]), 1),
      ),
      permuteBsc(getAtomicSymbolBsc8192(nfd[i + 2]), 2),
    );
    vecs.push(tri);
    weights.push(1.0);
    if (i <= nfd.length - 4) {
      vecs.push(bindBsc(tri, permuteBsc(getAtomicSymbolBsc8192(nfd[i + 3]), 3)));
      weights.push(1.35);
    }
  }

  // 음절 바이그램도 별도 음절 사전 없이 자모 원자를 합성해 바인딩해요.
  const charHvs = [...nfc].map(encodeSyllableFromJamoAtoms);
  for (let i = 0; i <= charHvs.length - 2; i += 1) {
    vecs.push(bindBsc(charHvs[i], permuteBsc(charHvs[i + 1], 19)));
    weights.push(1.65);
  }
  if (vecs.length === 0) {
    vecs.push(getAtomicSymbolBsc8192(core[0]));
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
 * 8192-bit 자모 VSA 유사도를 계산하고, 2글자 짧은 단어 간 우연한 자모 겹침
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
  const floor = minLen <= 2 ? 0.42 : 0.25;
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

// ---------- 2) IDF 가중 RRI, DotHash 집합 초벡터, LSH 리프트, 다중 태그 번들 ----------

export interface HdcCorpusItem {
  id: string;
  title: string;
  contextText?: string;
  tags?: readonly string[];
  /** 시간 감쇠(Recency Decay) 계산용 ISO 시각 (`startAt` 또는 `updatedAt`) */
  timestamp?: string;
  /** 사용자가 수동으로 제외·교체한 부정 태그(대조 프로토타입 `p-` 반영용) */
  rejectedTags?: readonly string[];
}

function computeRecencyDecayWeight(
  timestamp: string | undefined,
  nowMs: number,
  halfLifeDays = 30,
): number {
  if (!timestamp) return 1;
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return 1;
  const ageDays = Math.max(0, (nowMs - ms) / 86400000);
  return Math.max(0.2, Math.min(1, Math.pow(0.5, ageDays / Math.max(7, halfLifeDays))));
}

/**
 * 동결된 신경망 밀집 벡터(예: Model2Vec 256d FP32)를 결정적 희소 Rademacher 랜덤 투영(`φ(x) = sign(Φx)`)으로
 * 512바이트 4096-bit 이진 초벡터(BSC) 공간에 리프트해요. 코사인 사잇각 순서를 단조 보존해요.
 */
export function projectFloatVectorToBsc4096(vec: Float32Array): Uint32Array {
  const dim = vec.length;
  const out = new Uint32Array(HDC_WORDS_RRI);
  if (dim === 0) return out;
  const nonZeros = Math.min(dim, 24);
  for (let w = 0; w < HDC_WORDS_RRI; w += 1) {
    let packed = 0;
    for (let b = 0; b < 32; b += 1) {
      let state = fnv1a32(`lsh4096:${dim}:${(w << 5) + b}`);
      let acc = 0;
      for (let k = 0; k < nonZeros; k += 1) {
        const step = splitmix32Next(state);
        state = step.next;
        const idx = (step.value >>> 1) % dim;
        acc += (step.value & 1) === 1 ? vec[idx] : -vec[idx];
      }
      if (acc >= 0) packed |= 1 << b;
    }
    out[w] = packed >>> 0;
  }
  return out;
}

/** SimHash LSH 4096-bit 이진 코사인(`1 - 2θ/π`)을 원본 코사인 추정치(`cos(θ)`)로 역변환해요. */
export function lshBscToEstimatedCosine(bscCos: number): number {
  const clamped = Math.max(-1, Math.min(1, bscCos));
  return Math.cos((Math.PI * (1 - clamped)) / 2);
}

/**
 * 단일 512바이트(4096-bit) 이진 초벡터에 여러 해시태그를 중첩(Superposition) 압축해요.
 * 정리 2(`s = O(√(D/ln M))`)에 따라 수십 개 태그도 높은 복원율로 압축 저장할 수 있어요.
 */
export function encodeSuperposedTagSetBsc4096(tags: readonly string[]): Uint32Array {
  const normalized = [
    ...new Set(
      tags
        .map((t) => {
          const c = cleanCoreWord(t);
          return c ? `#${c.replace(/\s+/g, '_')}` : '';
        })
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, 'ko'));
  if (normalized.length === 0) return new Uint32Array(HDC_WORDS_RRI);
  const vecs = normalized.map((t) => seededBsc(`bundle4096:${t}`, HDC_WORDS_RRI));
  return bundleBsc(vecs, undefined, `bundle4096:set:${normalized.join('|')}`);
}

/** 단일 4096-bit 중첩 번들 초벡터에 특정 해시태그가 포함되어 있는지 O(1) 해밍 공명으로 측정해요. */
export function testTagInBundleBsc4096(bundleHv: Uint32Array, rawTag: string): number {
  const c = cleanCoreWord(rawTag);
  if (!c) return 0;
  const tag = `#${c.replace(/\s+/g, '_')}`;
  return bscCosineSim(bundleHv, seededBsc(`bundle4096:${tag}`, HDC_WORDS_RRI));
}

/** 클린업 코드북을 이용해 512바이트 중첩 번들 초벡터에서 원래 해시태그 목록을 복원해요. */
export function decodeSuperposedTagSetBsc4096(
  bundleHv: Uint32Array,
  codebookTags: readonly string[],
  options?: { topK?: number; minResonance?: number },
): { tag: string; resonance: number }[] {
  const topK = Math.max(1, options?.topK ?? 12);
  const minResonance = options?.minResonance ?? 0.1;
  const seen = new Set<string>();
  const scored: { tag: string; resonance: number }[] = [];
  for (const raw of codebookTags) {
    const c = cleanCoreWord(raw);
    if (!c) continue;
    const tag = `#${c.replace(/\s+/g, '_')}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    const resonance = testTagInBundleBsc4096(bundleHv, tag);
    if (resonance >= minResonance) {
      scored.push({ tag, resonance: Math.round(resonance * 1000) / 1000 });
    }
  }
  scored.sort((a, b) => b.resonance - a.resonance || a.tag.localeCompare(b.tag, 'ko'));
  return scored.slice(0, topK);
}

/**
 * IDF 가중 `DotHash` 집합 초벡터(4096-bit BSC)로 태그가 1개뿐인 항목까지 포함해
 * 일정·세션 문서의 문맥 집합 유사도를 계산할 수 있는 태그별 문맥 벡터를 구축해요.
 */
export function buildCorpusDotHashBsc4096(
  items: readonly HdcCorpusItem[],
  options?: { nowMs?: number; halfLifeDays?: number },
): Map<string, Uint32Array> {
  const nowMs = options?.nowMs ?? Date.now();
  const halfLifeDays = options?.halfLifeDays ?? 30;
  const termDf = new Map<string, number>();
  const prepared: { key: string; tags: string[]; terms: string[]; recency: number }[] = [];

  for (const item of items) {
    const tags = [
      ...new Set(
        (item.tags ?? [])
          .map((t) => {
            const c = cleanCoreWord(t);
            return c ? `#${c.replace(/\s+/g, '_')}` : '';
          })
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b, 'ko'));
    if (tags.length === 0) continue;

    const rawText = (item.contextText ?? item.title).trim();
    const terms = [
      ...new Set(
        rawText
          .normalize('NFKC')
          .toLowerCase()
          .split(/[^\p{L}\p{N}_-]+/u)
          .map((t) => t.replace(/^#+/, '').trim())
          .filter((t) => t.length >= 2 && !/^\d+$/.test(t)),
      ),
    ]
      .slice(0, 24)
      .sort((a, b) => a.localeCompare(b, 'ko'));
    if (terms.length < 2) continue;

    for (const term of terms) {
      termDf.set(term, (termDf.get(term) ?? 0) + 1);
    }
    prepared.push({
      key: item.id || item.title,
      tags,
      terms,
      recency: computeRecencyDecayWeight(item.timestamp, nowMs, halfLifeDays),
    });
  }

  if (prepared.length < 2) return new Map();
  prepared.sort((a, b) => a.key.localeCompare(b.key, 'ko'));
  const totalDocs = prepared.length;

  const accByTag = new Map<string, Float32Array>();
  for (const entry of prepared) {
    const termVecs = entry.terms.map((w) => seededBsc(`dothash:w:${w}`, HDC_WORDS_RRI));
    const termIdfs = entry.terms.map(
      (w) => Math.log((totalDocs + 1) / ((termDf.get(w) ?? 1) + 0.5)) + 0.2,
    );
    const itemHv = bundleBsc(termVecs, termIdfs, `dothash:item:${entry.key}`);
    for (const tag of entry.tags) {
      let acc = accByTag.get(tag);
      if (!acc) {
        acc = new Float32Array(HDC_DIM_RRI);
        accByTag.set(tag, acc);
      }
      addSignedBscToAccumulator(acc, itemHv, entry.recency);
    }
  }

  const out = new Map<string, Uint32Array>();
  const sortedTags = [...accByTag.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  for (const tag of sortedTags) {
    out.set(tag, quantizeAccumulatorToBsc(accByTag.get(tag)!, `dothash:tag:${tag}`));
  }
  return out;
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
  negativePrototypes: Map<string, Uint32Array>;
  supportCounts: Map<string, number>;
  prototypeCount: number;
  trainMs: number;
  predictTags: (
    text: string,
    options?: { excludeTags?: ReadonlySet<string>; topK?: number; minSimilarity?: number },
  ) => { tag: string; similarity: number }[];
  tagDomainSimilarity: (tagA: string, tagB: string) => number;
  /** 역전파 없이 O(1) 단일 패스 번들링으로 신규/기존 태그 프로토타입을 즉시 온라인 갱신해요. */
  updateOnline: (
    rawTag: string,
    text: string,
    options?: { positive?: boolean; weight?: number },
  ) => void;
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
 * OnlineHD / QuantHD 반복 오분류 마진 학습 + `ConfCentrMul` 신뢰도 가중 +
 * 시간 감쇠(Recency Decay) + 긍정/부정(`p+ - λ·p-`) 대조 프로토타입을 온디바이스에서 학습해요.
 */
export function trainOnlineHdcTagPrototypes(
  items: readonly HdcCorpusItem[],
  categories?: readonly Pick<TagCategory, 'name' | 'tags'>[],
  options?: { epochs?: number; maxPrototypes?: number; nowMs?: number; halfLifeDays?: number },
): OnlineHdcPrototypeModel {
  const startedAt = Date.now();
  const epochs = Math.max(1, Math.min(10, options?.epochs ?? 6));
  const maxPrototypes = Math.max(8, options?.maxPrototypes ?? 36);
  const nowMs = options?.nowMs ?? startedAt;
  const halfLifeDays = options?.halfLifeDays ?? 30;

  type TrainSample = { label: string; vec: Uint32Array; weight: number };
  const samples: TrainSample[] = [];
  const negativeSamples: TrainSample[] = [];
  const labelCounts = new Map<string, number>();

  // 1) 기본 도메인 시드 학습 표본 (초기 콜드스타트 보강)
  for (const seed of DOMAIN_SEED_PROTOTYPES) {
    for (const w of seed.words) {
      samples.push({ label: seed.tag, vec: encodeJamoBsc8192(w), weight: 0.9 });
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
      samples.push({ label: catLabel, vec: encodeJamoBsc8192(t), weight: 1.15 });
      labelCounts.set(catLabel, (labelCounts.get(catLabel) ?? 0) + 1);
    }
  }

  // 3) 사용자 캘린더·세션 항목 표본 (시간 감쇠 가중치 + 부정 피드백 수집)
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
    const recencyW = computeRecencyDecayWeight(item.timestamp, nowMs, halfLifeDays);
    for (const raw of item.tags ?? []) {
      const c = cleanCoreWord(raw);
      if (!c) continue;
      const tag = `#${c.replace(/\s+/g, '_')}`;
      if (!activeUserLabels.has(tag)) continue;
      samples.push({ label: tag, vec: docVec, weight: recencyW });
      labelCounts.set(tag, (labelCounts.get(tag) ?? 0) + 1);
    }
    for (const rawNeg of item.rejectedTags ?? []) {
      const c = cleanCoreWord(rawNeg);
      if (!c) continue;
      const tag = `#${c.replace(/\s+/g, '_')}`;
      negativeSamples.push({ label: tag, vec: docVec, weight: recencyW });
    }
  }

  const labels = [...labelCounts.keys()]
    .sort((a, b) => (labelCounts.get(b) ?? 0) - (labelCounts.get(a) ?? 0) || a.localeCompare(b, 'ko'))
    .slice(0, maxPrototypes);
  const labelSet = new Set(labels);
  const filteredSamples = samples.filter((s) => labelSet.has(s.label));

  // 긍정 누적기(p+) + 부정 대조 누적기(p-) 초기화
  const accumulators = new Map<string, Float32Array>();
  const negAccumulators = new Map<string, Float32Array>();
  const supportCounts = new Map<string, number>();
  for (const label of labels) {
    accumulators.set(label, new Float32Array(HDC_DIM_JAMO));
    supportCounts.set(label, 0);
  }
  for (const sample of filteredSamples) {
    addSignedBscToAccumulator(accumulators.get(sample.label)!, sample.vec, sample.weight);
    supportCounts.set(sample.label, (supportCounts.get(sample.label) ?? 0) + 1);
  }
  for (const neg of negativeSamples) {
    if (!labelSet.has(neg.label)) continue;
    let nAcc = negAccumulators.get(neg.label);
    if (!nAcc) {
      nAcc = new Float32Array(HDC_DIM_JAMO);
      negAccumulators.set(neg.label, nAcc);
    }
    addSignedBscToAccumulator(nAcc, neg.vec, neg.weight);
  }

  // QuantHD / OnlineHD 반복 오분류 마진 업데이트
  let prototypes = new Map<string, Uint32Array>();
  const negativePrototypes = new Map<string, Uint32Array>();
  const requantize = () => {
    const next = new Map<string, Uint32Array>();
    for (const label of accumulators.keys()) {
      next.set(label, quantizeAccumulatorToBsc(accumulators.get(label)!, `ohd:${label}`));
    }
    prototypes = next;
    negativePrototypes.clear();
    for (const [label, nAcc] of negAccumulators.entries()) {
      negativePrototypes.set(label, quantizeAccumulatorToBsc(nAcc, `ohd:neg:${label}`));
    }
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
        addSignedBscToAccumulator(
          trueAcc,
          sample.vec,
          lr * sample.weight * Math.max(0.05, 1 - Math.max(0, trueSim)),
        );
        if (rivalLabel) {
          const rivalAcc = accumulators.get(rivalLabel)!;
          addSignedBscToAccumulator(
            rivalAcc,
            sample.vec,
            -lr * sample.weight * Math.max(0.05, 1 - Math.max(0, rivalSim)),
          );
        }
        updates += 1;
      }
    }
    requantize();
    if (updates === 0) break;
  }

  let maxSupport = Math.max(1, ...supportCounts.values());
  const protoCacheByTag = new Map<string, { label: string; sim: number } | null>();

  // ConfCentrMul 신뢰도 가중 + 긍정/부정 대조 점수: score = (sim(x, p+) - 0.35*sim(x, p-)) * (0.65 + 0.35*conf)
  const scoreAgainstPrototype = (vec: Uint32Array, label: string, proto: Uint32Array): number => {
    const posSim = bscCosineSim(vec, proto);
    const negProto = negativePrototypes.get(label);
    const negPenalty = negProto ? 0.35 * Math.max(0, bscCosineSim(vec, negProto)) : 0;
    const raw = posSim - negPenalty;
    if (raw <= 0) return raw;
    const support = supportCounts.get(label) ?? 1;
    const conf =
      maxSupport > 1 ? Math.log(1 + support) / Math.log(1 + maxSupport) : 1;
    return raw * (0.65 + 0.35 * conf);
  };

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
      const sim = scoreAgainstPrototype(docVec, label, proto);
      if (sim >= minSim) {
        scored.push({ tag: label, similarity: Math.round(sim * 1000) / 1000 });
      }
    }
    scored.sort((a, b) => b.similarity - a.similarity || a.tag.localeCompare(b.tag, 'ko'));
    return scored.slice(0, topK);
  };

  // 두 태그가 동일한 학습 도메인 프로토타입에 함께 강하게 공명하면 도메인 유사도를 돌려줘요.
  const topPrototypeForTag = (rawTag: string): { label: string; sim: number } | null => {
    const key = cleanCoreWord(rawTag);
    if (!key) return null;
    if (protoCacheByTag.has(key)) return protoCacheByTag.get(key)!;
    const vec = encodeJamoBsc8192(key);
    let bestLabel = '';
    let bestSim = 0;
    for (const [label, proto] of prototypes.entries()) {
      const sim = scoreAgainstPrototype(vec, label, proto);
      if (sim > bestSim) {
        bestSim = sim;
        bestLabel = label;
      }
    }
    const resolved = bestSim >= 0.15 ? { label: bestLabel, sim: bestSim } : null;
    protoCacheByTag.set(key, resolved);
    return resolved;
  };

  const tagDomainSimilarity = (tagA: string, tagB: string): number => {
    const pA = topPrototypeForTag(tagA);
    const pB = topPrototypeForTag(tagB);
    if (!pA || !pB || pA.label !== pB.label) return 0;
    const minConf = Math.min(pA.sim, pB.sim);
    if (minConf < 0.15) return 0;
    return Math.min(0.84, Math.round((0.62 + (minConf - 0.15) * 0.9) * 1000) / 1000);
  };

  // O(1) 단일 패스 온라인 신조어·피드백 즉시 등록 (재학습 없이 누적기 + 이진 양자화만 갱신)
  const updateOnline = (
    rawTag: string,
    text: string,
    updOptions?: { positive?: boolean; weight?: number },
  ): void => {
    const c = cleanCoreWord(rawTag);
    if (!c) return;
    const label = `#${c.replace(/\s+/g, '_')}`;
    const docVec = encodeTextTokensToBsc8192(text);
    if (!docVec) return;
    const w = updOptions?.weight ?? 1.0;
    if (updOptions?.positive === false) {
      let nAcc = negAccumulators.get(label);
      if (!nAcc) {
        nAcc = new Float32Array(HDC_DIM_JAMO);
        negAccumulators.set(label, nAcc);
      }
      addSignedBscToAccumulator(nAcc, docVec, w);
      negativePrototypes.set(label, quantizeAccumulatorToBsc(nAcc, `ohd:neg:${label}`));
    } else {
      let acc = accumulators.get(label);
      if (!acc) {
        acc = new Float32Array(HDC_DIM_JAMO);
        accumulators.set(label, acc);
      }
      addSignedBscToAccumulator(acc, docVec, w);
      const nextCount = (supportCounts.get(label) ?? 0) + 1;
      supportCounts.set(label, nextCount);
      if (nextCount > maxSupport) maxSupport = nextCount;
      prototypes.set(label, quantizeAccumulatorToBsc(acc, `ohd:${label}`));
    }
    protoCacheByTag.clear();
  };

  return {
    prototypes,
    negativePrototypes,
    supportCounts,
    get prototypeCount() {
      return prototypes.size;
    },
    trainMs: Math.max(0, Date.now() - startedAt),
    predictTags,
    tagDomainSimilarity,
    updateOnline,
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

// ---------- 5) 뉴로심볼릭 Hybrid-BSC(LSH + HD-RAG + DotHash + RRI) & 순수 HDC 유사도 엔진 ----------

export interface HdcSimilarityTelemetry {
  mode: HdcAlgorithmMode;
  tagCount: number;
  atomicItemCount: number;
  rriVectorCount: number;
  dotHashCount: number;
  jamoVectorCount: number;
  lshVectorCount: number;
  prototypeCount: number;
  bundleBytes: number;
  estimatedMemoryKb: number;
  buildMs: number;
}

export interface HdcTagSimilarityBundle {
  tagSimilarity: (tagA: string, tagB: string) => number;
  telemetry: HdcSimilarityTelemetry;
  prototypeModel: OnlineHdcPrototypeModel;
  rriVectors: Map<string, Uint32Array>;
  dotHashVectors: Map<string, Uint32Array>;
  lshVectors: Map<string, Uint32Array>;
}

/**
 * 고정 원자 자모 VSA(8192-bit) + IDF RRI(4096-bit) + DotHash(4096-bit) + ConfCentr OnlineHD +
 * 선택적 동결 신경망 LSH 리프트(`φ(x)=sign(Φx)`) 및 HD-RAG 가중 융합(0.75/0.25)을 통합한 유사도 엔진이에요.
 */
export function createHdcTagSimilarity(options: {
  items: readonly HdcCorpusItem[];
  categories?: readonly Pick<TagCategory, 'name' | 'tags'>[];
  mode: HdcAlgorithmMode;
  guardedSynonymSimilarity?: (tagA: string, tagB: string) => number;
  modelVectorSimilarity?: (tagA: string, tagB: string) => number;
  modelVectors?: ReadonlyMap<string, Float32Array> | null;
  nowMs?: number;
}): HdcTagSimilarityBundle {
  const startedAt = Date.now();
  const {
    items,
    categories,
    mode,
    guardedSynonymSimilarity,
    modelVectorSimilarity,
    modelVectors,
    nowMs = startedAt,
  } = options;

  const rriVectors = buildCorpusRriBsc4096(items);
  const dotHashVectors = buildCorpusDotHashBsc4096(items, { nowMs });
  const prototypeModel = trainOnlineHdcTagPrototypes(items, categories, { epochs: 5, nowMs });

  // 뉴로심볼릭 하이브리드: 동결된 신경망 임베딩(Model2Vec)을 512B 4096-bit 이진 LSH 초벡터로 리프트해요.
  const lshVectors = new Map<string, Uint32Array>();
  if (mode === 'hybrid' && modelVectors && modelVectors.size > 0) {
    for (const [rawTag, vec] of modelVectors.entries()) {
      const c = cleanCoreWord(rawTag);
      if (!c) continue;
      lshVectors.set(`#${c.replace(/\s+/g, '_')}`, projectFloatVectorToBsc4096(vec));
    }
  }

  // 카테고리 쌍 캐시
  const sameCategoryPairs = new Set<string>();
  const allTagsSet = new Set<string>([...rriVectors.keys(), ...dotHashVectors.keys()]);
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

  // 자모 VSA 벡터 미리 인코딩(원자 메모리 및 빌드 시간 계측 정확도 보장)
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

    let dotHashSim = 0;
    const dhA = dotHashVectors.get(a);
    const dhB = dotHashVectors.get(b);
    if (dhA && dhB) {
      const rawDh = bscCosineSim(dhA, dhB);
      if (rawDh >= 0.2) {
        dotHashSim = Math.min(0.86, Math.round((0.58 + (rawDh - 0.2) * 0.65) * 1000) / 1000);
      }
    }

    const protoSim = prototypeModel.tagDomainSimilarity(a, b);

    // BSC 4채널 합의 보너스(2개 이상 채널이 동의하면 신뢰도 보강)
    const activeChannels = [jamoSim, rriSim, dotHashSim, protoSim].filter((v) => v > 0);
    const hdcCore =
      activeChannels.length >= 2
        ? Math.min(0.95, Math.max(...activeChannels) + 0.05)
        : activeChannels.length === 1
          ? activeChannels[0]
          : 0;

    if (mode === 'pure-hdc') {
      return hdcCore;
    }

    // 뉴로심볼릭 하이브리드: 유의어 가드 + LSH 이진 신경망 + HD-RAG 가중 융합(0.75 HDC + 0.25 Neural)
    const synSim = guardedSynonymSimilarity ? guardedSynonymSimilarity(a, b) : 0;
    let neuralSim = modelVectorSimilarity ? modelVectorSimilarity(a, b) : 0;
    if (neuralSim === 0 && lshVectors.size > 0) {
      const lshA = lshVectors.get(a);
      const lshB = lshVectors.get(b);
      if (lshA && lshB) {
        const estCos = lshBscToEstimatedCosine(bscCosineSim(lshA, lshB));
        if (estCos >= 0.22) {
          neuralSim = Math.min(0.95, Math.round((0.55 + ((estCos - 0.22) / 0.5) * 0.4) * 1000) / 1000);
        }
      }
    }

    const symbolicBest = Math.max(hdcCore, synSim);
    if (symbolicBest > 0 && neuralSim > 0) {
      // HD-RAG 이중 융합(보고서 최적 HDC 가중치 0.75 + 신경망 0.25)으로 오타·노이즈 안정성과 의미력을 양립해요.
      const hdRagFused = Math.min(0.97, 0.75 * symbolicBest + 0.25 * neuralSim + 0.04);
      return Math.round(Math.max(symbolicBest, hdRagFused) * 1000) / 1000;
    }
    return Math.max(symbolicBest, neuralSim);
  };

  // 추정 벡터 메모리: 원자(1KB) + RRI(512B) + DotHash(512B) + LSH(512B) + Prototypes(1KB)
  const bytes =
    atomicSymbolMemory.size * (HDC_WORDS_JAMO * 4) +
    rriVectors.size * (HDC_WORDS_RRI * 4) +
    dotHashVectors.size * (HDC_WORDS_RRI * 4) +
    lshVectors.size * (HDC_WORDS_RRI * 4) +
    prototypeModel.prototypeCount * (HDC_WORDS_JAMO * 4);

  const telemetry: HdcSimilarityTelemetry = {
    mode,
    tagCount: allTagsSet.size,
    atomicItemCount: atomicSymbolMemory.size,
    rriVectorCount: rriVectors.size,
    dotHashCount: dotHashVectors.size,
    jamoVectorCount: allTagsSet.size,
    lshVectorCount: lshVectors.size,
    prototypeCount: prototypeModel.prototypeCount,
    bundleBytes: HDC_WORDS_RRI * 4,
    estimatedMemoryKb: Math.max(1, Math.round((bytes / 1024) * 10) / 10),
    buildMs: Math.max(0, Date.now() - startedAt),
  };

  return {
    tagSimilarity,
    telemetry,
    prototypeModel,
    rriVectors,
    dotHashVectors,
    lshVectors,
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

function bscToQpskPhasor(vec: Uint32Array): { re: Float32Array; im: Float32Array } {
  const re = new Float32Array(HDC_FHRR_DIM);
  const im = new Float32Array(HDC_FHRR_DIM);
  for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
    const bitBase = d << 1;
    const wordIdx = bitBase >>> 5;
    const bitOff = bitBase & 31;
    const word = vec[wordIdx];
    re[d] = (((word >>> bitOff) & 1) === 1 ? 1 : -1) * INV_SQRT2;
    im[d] = (((word >>> (bitOff + 1)) & 1) === 1 ? 1 : -1) * INV_SQRT2;
  }
  return { re, im };
}

let cachedDayTypePhasors: {
  weekday: { re: Float32Array; im: Float32Array };
  weekend: { re: Float32Array; im: Float32Array };
} | null = null;

function getDayTypePhasors() {
  if (!cachedDayTypePhasors) {
    cachedDayTypePhasors = {
      weekday: bscToQpskPhasor(seededBsc('hdc:fhrr:daytype:weekday', HDC_WORDS_JAMO)),
      weekend: bscToQpskPhasor(seededBsc('hdc:fhrr:daytype:weekend', HDC_WORDS_JAMO)),
    };
  }
  return cachedDayTypePhasors;
}

export type HdcDayType = 'weekday' | 'weekend';

export interface HdcGoldenHourSample {
  midHour: number;
  /** 완료 1.0, 부분완료 0.5, 미완료 0.0 */
  score: number;
  recencyWeight: number;
  tags: readonly string[];
  /** 조건부 비선형 교차항 바인딩(`Hour ⊗ DayType ⊗ Tag`)용 요일 유형 */
  dayType?: HdcDayType;
}

export interface HdcGoldenHourTransferResult {
  active: boolean;
  /** 전체 기준 30분 단위 최적 추천 시각 (예: 15, 15.5) */
  bestHour?: number;
  bestWeekdayHour?: number;
  bestWeekendHour?: number;
  confidence: number;
  matchedTransferTags: string[];
  /** 요일 유형별 조건부 역바인딩 최적 시각을 반환해요. */
  bestHourForDayType: (dayType?: HdcDayType) => number | undefined;
  /** 연속 시각(0~23.9)과 요일 유형에 대한 FHRR HDC 골든아워 점수 보정치 */
  bonusForHour: (hourKst: number, dayType?: HdcDayType) => number;
}

/**
 * 과거 수행 기록을 단일 8KB FHRR 복소 위상 연관 메모리에 일반 항(`Hour ⊗ Tag`)과
 * 조건부 비선형 교차항(`Hour ⊗ DayType ⊗ Tag`)으로 함께 중첩하고,
 * 켤레 역바인딩으로 평일·주말별 서로 다른 30분 단위 골든아워를 분리 복원해요.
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
      bestHourForDayType: () => undefined,
      bonusForHour: () => 0,
    };
  }

  const { cosLut, sinLut } = ensureFhrrTables();
  const dayPhasors = getDayTypePhasors();
  const posRe = new Float32Array(HDC_FHRR_DIM);
  const posIm = new Float32Array(HDC_FHRR_DIM);
  const negRe = new Float32Array(HDC_FHRR_DIM);
  const negIm = new Float32Array(HDC_FHRR_DIM);
  const matchedTagWeights = new Map<string, number>();

  let effectiveMass = 0;
  let weekdaySamples = 0;
  let weekendSamples = 0;

  // 1) 단일 FHRR 메모리에 일반 항(Hour ⊗ Tag) + 조건부 교차항(Hour ⊗ DayType ⊗ Tag) 동시 중첩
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
    if (s.dayType === 'weekday') weekdaySamples += 1;
    else if (s.dayType === 'weekend') weekendSamples += 1;

    const dP = s.dayType ? dayPhasors[s.dayType] : null;
    const wPos = s.score >= 0.5 ? w * s.score * invSqrtTags : 0;
    const wNeg = s.score < 1 ? w * (1 - s.score) * invSqrtTags : 0;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      let keyRe = tRe[d];
      let keyIm = tIm[d];
      if (dP) {
        // 일반 키(0.45) + 요일×태그 비선형 교차 바인딩 키(0.85) 중첩
        const condRe = dP.re[d] * tRe[d] - dP.im[d] * tIm[d];
        const condIm = dP.re[d] * tIm[d] + dP.im[d] * tRe[d];
        keyRe = 0.45 * tRe[d] + 0.85 * condRe;
        keyIm = 0.45 * tIm[d] + 0.85 * condIm;
      }
      const boundRe = ch[d] * keyRe - sh[d] * keyIm;
      const boundIm = ch[d] * keyIm + sh[d] * keyRe;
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
      bestHourForDayType: () => undefined,
      bonusForHour: () => 0,
    };
  }

  const matchedTransferTags = [...matchedTagWeights.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
    .slice(0, 3)
    .map(([tag]) => tag);

  const qTagRe = new Float32Array(HDC_FHRR_DIM);
  const qTagIm = new Float32Array(HDC_FHRR_DIM);
  let qWeightSum = 0;
  for (const tag of targetTags) {
    const f = encodeTagFhrr1024(tag);
    qWeightSum += 1.2;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      qTagRe[d] += 1.2 * f.re[d];
      qTagIm[d] += 1.2 * f.im[d];
    }
  }
  for (const tag of matchedTransferTags) {
    const f = encodeTagFhrr1024(tag);
    qWeightSum += 0.85;
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      qTagRe[d] += 0.85 * f.re[d];
      qTagIm[d] += 0.85 * f.im[d];
    }
  }
  const invQ = qWeightSum > 0 ? 1 / qWeightSum : 1;
  for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
    qTagRe[d] *= invQ;
    qTagIm[d] *= invQ;
  }

  const gain = mode === 'pure-hdc' ? 12 : 5.5;
  const maxBonus = mode === 'pure-hdc' ? 12 : 5;
  const minBonus = mode === 'pure-hdc' ? -8 : -3.5;

  // 주어진 요일 유형(없으면 일반)에 대해 단일 8KB FHRR 메모리에서 켤레 역바인딩 스펙트럼을 복원해요.
  const decodeSpectrum = (dayType?: HdcDayType) => {
    const dP = dayType ? dayPhasors[dayType] : null;
    const hrPosRe = new Float32Array(HDC_FHRR_DIM);
    const hrPosIm = new Float32Array(HDC_FHRR_DIM);
    const hrNegRe = new Float32Array(HDC_FHRR_DIM);
    const hrNegIm = new Float32Array(HDC_FHRR_DIM);
    for (let d = 0; d < HDC_FHRR_DIM; d += 1) {
      let qr = qTagRe[d];
      let qi = qTagIm[d];
      if (dP) {
        const condRe = dP.re[d] * qTagRe[d] - dP.im[d] * qTagIm[d];
        const condIm = dP.re[d] * qTagIm[d] + dP.im[d] * qTagRe[d];
        qr = 0.35 * qTagRe[d] + 0.85 * condRe;
        qi = 0.35 * qTagIm[d] + 0.85 * condIm;
      }
      hrPosRe[d] = posRe[d] * qr + posIm[d] * qi;
      hrPosIm[d] = posIm[d] * qr - posRe[d] * qi;
      hrNegRe[d] = negRe[d] * qr + negIm[d] * qi;
      hrNegIm[d] = negIm[d] * qr - negRe[d] * qi;
    }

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

    const centered = new Float32Array(FHRR_HALF_HOURS);
    let bestSlot = 0;
    let bestVal = -Infinity;
    let maxAbs = 0;
    for (let slot = 0; slot < FHRR_HALF_HOURS; slot += 1) {
      const val = rawBySlot[slot] - meanRaw;
      centered[slot] = val;
      if (val > bestVal) {
        bestVal = val;
        bestSlot = slot;
      }
      const abs = Math.abs(val);
      if (abs > maxAbs) maxAbs = abs;
    }
    return {
      centered,
      bestHour: maxAbs >= 0.01 ? bestSlot * 0.5 : undefined,
      maxAbs,
      active: maxAbs >= 0.01,
    };
  };

  const generalSpec = decodeSpectrum(undefined);
  const weekdaySpec = weekdaySamples >= 1 ? decodeSpectrum('weekday') : generalSpec;
  const weekendSpec = weekendSamples >= 1 ? decodeSpectrum('weekend') : generalSpec;
  const active = generalSpec.active || weekdaySpec.active || weekendSpec.active;
  const peakSignal = Math.max(generalSpec.maxAbs, weekdaySpec.maxAbs, weekendSpec.maxAbs);
  const confidence = Math.min(1, Math.round(peakSignal * 6.5 * 100) / 100);

  const pickSpec = (dayType?: HdcDayType) => {
    if (dayType === 'weekday' && weekdaySpec.active) return weekdaySpec;
    if (dayType === 'weekend' && weekendSpec.active) return weekendSpec;
    return generalSpec;
  };

  const bonusForHour = (hourKst: number, dayType?: HdcDayType): number => {
    const spec = pickSpec(dayType);
    if (!spec.active) return 0;
    const clamped = ((hourKst % 24) + 24) % 24;
    const slotFloat = clamped * 2;
    const lo = Math.floor(slotFloat) % FHRR_HALF_HOURS;
    const hi = (lo + 1) % FHRR_HALF_HOURS;
    const frac = slotFloat - Math.floor(slotFloat);
    const interp = spec.centered[lo] * (1 - frac) + spec.centered[hi] * frac;
    const normalized = interp / Math.max(0.06, spec.maxAbs);
    const delta = Math.round(normalized * gain * 10) / 10;
    return Math.max(minBonus, Math.min(maxBonus, delta));
  };

  return {
    active,
    bestHour: generalSpec.bestHour ?? weekdaySpec.bestHour ?? weekendSpec.bestHour,
    bestWeekdayHour: weekdaySamples >= 1 ? weekdaySpec.bestHour : undefined,
    bestWeekendHour: weekendSamples >= 1 ? weekendSpec.bestHour : undefined,
    confidence,
    matchedTransferTags,
    bestHourForDayType: (dayType?: HdcDayType) => pickSpec(dayType).bestHour,
    bonusForHour,
  };
}
