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

// 순수 HDC 단어 분리 모드용 한국어 조사/어미 프로토타입 8192-bit BSC
const KOREAN_PARTICLE_ENDINGS: readonly string[] = [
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
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '의',
  '에',
  '도',
  '만',
  '와',
  '과',
  '로',
];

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
]);

let cachedParticleProto2: Uint32Array | null = null;
let cachedParticleProto1: Uint32Array | null = null;

function getParticlePrototypes(): { p1: Uint32Array; p2: Uint32Array } {
  if (!cachedParticleProto1 || !cachedParticleProto2) {
    const oneChar = KOREAN_PARTICLE_ENDINGS.filter((s) => s.length === 1);
    const twoChar = KOREAN_PARTICLE_ENDINGS.filter((s) => s.length === 2);
    cachedParticleProto1 = bundleBsc(
      oneChar.map((s) => seededBsc(`suf1:${s}`, HDC_WORDS_JAMO)),
      undefined,
      'hdc:particle1',
    );
    cachedParticleProto2 = bundleBsc(
      twoChar.map((s) => seededBsc(`suf2:${s}`, HDC_WORDS_JAMO)),
      undefined,
      'hdc:particle2',
    );
  }
  return { p1: cachedParticleProto1, p2: cachedParticleProto2 };
}

/**
 * 순수 HDC 모드(`mode: 'pure-hdc'`)에서 8192-bit 조사 프로토타입 공명으로
 * 한국어 어절 끝의 조사를 분리하고 정규화된 단어 토큰 목록을 반환해요.
 */
export function splitWordsWithPureHdc(text: string): string[] {
  const { p1, p2 } = getParticlePrototypes();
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
      const sim1 = bscCosineSim(seededBsc(`suf1:${suf1}`, HDC_WORDS_JAMO), p1);
      if (sim1 >= 0.12) {
        tok = tok.slice(0, -1);
      }
    }
    if (tok.length >= 2) {
      out.push(tok);
    }
  }
  return out;
}

// ---------- 2) 2차 Reflective Random Indexing (RRI 4096-bit BSC) ----------

export interface HdcCorpusItem {
  id: string;
  title: string;
  contextText?: string;
  tags?: readonly string[];
}

/**
 * 캘린더·세션 문서 코퍼스에서 2차 RRI(Reflective Random Indexing) 4096-bit BSC
 * 문맥 하이퍼벡터를 결정적으로 구축해요 (태그당 512바이트).
 */
export function buildCorpusRriBsc4096(items: readonly HdcCorpusItem[]): Map<string, Uint32Array> {
  const itemEntries: { key: string; tags: string[] }[] = [];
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
    itemEntries.push({ key: item.id || item.title, tags: normalized });
  }
  itemEntries.sort((a, b) => a.key.localeCompare(b.key, 'ko'));

  // 1단계: 문서/일정별 원소 HV 번들링 D(item) = bundle(E(t))
  const docHvs = new Map<string, Uint32Array>();
  const docsByTag = new Map<string, string[]>();
  for (const entry of itemEntries) {
    const elemVecs = entry.tags.map((t) => seededBsc(`rri:elem:${t}`, HDC_WORDS_RRI));
    const docHv = bundleBsc(elemVecs, undefined, `rri:doc:${entry.key}`);
    docHvs.set(entry.key, docHv);
    for (const tag of entry.tags) {
      const list = docsByTag.get(tag) ?? [];
      list.push(entry.key);
      docsByTag.set(tag, list);
    }
  }

  // 2단계: 각 태그가 등장한 문서 HV를 번들링해 2-hop 문맥 HV C(tag) 생성
  const result = new Map<string, Uint32Array>();
  const sortedTags = [...docsByTag.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  for (const tag of sortedTags) {
    const keys = docsByTag.get(tag)!;
    const vecs = keys.map((k) => docHvs.get(k)!);
    result.set(tag, bundleBsc(vecs, undefined, `rri:tag:${tag}`));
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
      let trueSim = -2;
      for (const label of labels) {
        const sim = bscCosineSim(sample.vec, prototypes.get(label)!);
        if (label === sample.label) trueSim = sim;
        if (sim > bestSim) {
          bestSim = sim;
          bestLabel = label;
        }
      }
      if (bestLabel !== sample.label || bestSim - trueSim > -0.05) {
        const trueAcc = accumulators.get(sample.label)!;
        addSignedBscToAccumulator(trueAcc, sample.vec, lr * (1 - Math.max(0, trueSim)));
        if (bestLabel !== sample.label) {
          const predAcc = accumulators.get(bestLabel)!;
          addSignedBscToAccumulator(predAcc, sample.vec, -lr * (1 - Math.max(0, bestSim)));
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

// ---------- 6) 24시간 순환 HDC 연관 메모리 골든아워 전이 (goldenHour) ----------

let cachedHourVectors: Uint32Array[] | null = null;

/**
 * 0~23시 순환(Circular) 레벨-인코딩 4096-bit BSC 벡터를 생성해요.
 * 인접 시각(예: 14시와 15시, 23시와 0시)은 높은 비트를 공유하고 12시간 반대 시각은 직교에 가까워요.
 */
export function getCircularHourHvs4096(): readonly Uint32Array[] {
  if (cachedHourVectors) return cachedHourVectors;

  // 4개 직교 앵커(0시, 6시, 12시, 18시) 사이를 결정적 비트 블록으로 보간해 순환 거리를 보존해요.
  const anchors = [
    seededBsc('hdc:hour:anchor:0', HDC_WORDS_RRI),
    seededBsc('hdc:hour:anchor:6', HDC_WORDS_RRI),
    seededBsc('hdc:hour:anchor:12', HDC_WORDS_RRI),
    seededBsc('hdc:hour:anchor:18', HDC_WORDS_RRI),
  ];

  const hours: Uint32Array[] = [];
  for (let h = 0; h < 24; h += 1) {
    const q = Math.floor(h / 6);
    const step = h % 6; // 0..5
    const fromVec = anchors[q];
    const toVec = anchors[(q + 1) % 4];
    const splitWord = Math.round((step / 6) * HDC_WORDS_RRI);
    const out = new Uint32Array(HDC_WORDS_RRI);
    for (let w = 0; w < HDC_WORDS_RRI; w += 1) {
      out[w] = w < splitWord ? toVec[w] : fromVec[w];
    }
    hours.push(out);
  }

  cachedHourVectors = hours;
  return hours;
}

function encodeTag4096(rawTag: string): Uint32Array {
  const jamo8192 = encodeJamoBsc8192(rawTag);
  // 앞 128워드(4096-bit)와 뒤 128워드를 XOR 폴딩해 자모 구조를 보존한 4096-bit 벡터를 만들어요.
  const out = new Uint32Array(HDC_WORDS_RRI);
  for (let w = 0; w < HDC_WORDS_RRI; w += 1) {
    out[w] = (jamo8192[w] ^ jamo8192[w + HDC_WORDS_RRI]) >>> 0;
  }
  return out;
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
  bestHour?: number;
  confidence: number;
  matchedTransferTags: string[];
  /** 시간대(0~23.9)에 대한 HDC 골든아워 점수 보정치 */
  bonusForHour: (hourKst: number) => number;
}

/**
 * 과거 수행 기록을 `bind(HourHV[h], TagHV)` 순환 연관 메모리에 번들링하고,
 * 대상 태그(신규/오타 태그 포함)로 언바인딩 질의해 최적 시간대 보너스를 전이해요.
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

  const hourHvs = getCircularHourHvs4096();
  const posAcc = new Float32Array(HDC_DIM_RRI);
  const negAcc = new Float32Array(HDC_DIM_RRI);
  const matchedTagWeights = new Map<string, number>();

  // 1) 과거 기록을 순환 시간 x 태그 연관 메모리에 인코딩해요.
  let effectiveMass = 0;
  for (const s of samples) {
    if (s.tags.length === 0) continue;
    const hourIdx = ((Math.round(s.midHour) % 24) + 24) % 24;
    const hVec = hourHvs[hourIdx];

    // 대상 태그와의 HDC 유사도로 전이 가중치와 설명용 일치 태그를 함께 수집해요.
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

    const tagVecs = s.tags.map((t) => encodeTag4096(t));
    const tagBundle = bundleBsc(tagVecs, undefined, `gh:tags:${s.tags.join('|')}`);
    const bound = bindBsc(hVec, tagBundle);
    const w = s.recencyWeight * (bestRel >= 0.55 ? 0.5 + bestRel : 0.25);
    effectiveMass += w;

    if (s.score >= 0.5) {
      addSignedBscToAccumulator(posAcc, bound, w * s.score);
    }
    if (s.score < 1) {
      addSignedBscToAccumulator(negAcc, bound, w * (1 - s.score));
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

  const posMem = quantizeAccumulatorToBsc(posAcc, 'gh:pos');
  const negMem = quantizeAccumulatorToBsc(negAcc, 'gh:neg');

  // 2) 질의 태그 벡터 + 유사 태그 전이 벡터를 번들링해 24시간 스펙트럼을 언바인딩해요.
  const matchedTransferTags = [...matchedTagWeights.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
    .slice(0, 3)
    .map(([tag]) => tag);

  const queryVecs = [
    ...targetTags.map((t) => encodeTag4096(t)),
    ...matchedTransferTags.map((t) => encodeTag4096(t)),
  ];
  const queryWeights = [
    ...targetTags.map(() => 1.2),
    ...matchedTransferTags.map(() => 0.85),
  ];
  const queryTagHv = bundleBsc(queryVecs, queryWeights, `gh:q:${targetTags.join('|')}`);

  const rawByHour = new Float32Array(24);
  let meanRaw = 0;
  for (let h = 0; h < 24; h += 1) {
    const probe = bindBsc(hourHvs[h], queryTagHv);
    const posSim = bscCosineSim(posMem, probe);
    const negSim = bscCosineSim(negMem, probe);
    const net = posSim - negSim * 0.75;
    rawByHour[h] = net;
    meanRaw += net;
  }
  meanRaw /= 24;

  // 평균 중심화 + 순환 3시간 이동평균으로 부드러운 골든아워 스펙트럼 생성
  const smoothByHour = new Float32Array(24);
  let bestHour = 0;
  let bestVal = -Infinity;
  let maxAbs = 0;
  for (let h = 0; h < 24; h += 1) {
    const prev = rawByHour[(h + 23) % 24] - meanRaw;
    const cur = rawByHour[h] - meanRaw;
    const next = rawByHour[(h + 1) % 24] - meanRaw;
    const smoothed = prev * 0.25 + cur * 0.5 + next * 0.25;
    smoothByHour[h] = smoothed;
    if (smoothed > bestVal) {
      bestVal = smoothed;
      bestHour = h;
    }
    const abs = Math.abs(smoothed);
    if (abs > maxAbs) maxAbs = abs;
  }

  const confidence = Math.min(1, Math.round(maxAbs * 6 * 100) / 100);
  const gain = mode === 'pure-hdc' ? 12 : 5.5;
  const maxBonus = mode === 'pure-hdc' ? 12 : 5;
  const minBonus = mode === 'pure-hdc' ? -8 : -3.5;

  const bonusForHour = (hourKst: number): number => {
    if (maxAbs < 0.015) return 0;
    const clamped = ((hourKst % 24) + 24) % 24;
    const lo = Math.floor(clamped) % 24;
    const hi = (lo + 1) % 24;
    const frac = clamped - Math.floor(clamped);
    const interp = smoothByHour[lo] * (1 - frac) + smoothByHour[hi] * frac;
    const normalized = interp / Math.max(0.08, maxAbs);
    const delta = Math.round(normalized * gain * 10) / 10;
    return Math.max(minBonus, Math.min(maxBonus, delta));
  };

  return {
    active: maxAbs >= 0.015,
    bestHour: maxAbs >= 0.015 ? bestHour : undefined,
    confidence,
    matchedTransferTags,
    bonusForHour,
  };
}
