// 비-해시태그 긴 글(세션 문서) 군집화 엔진이에요.
// 5-에이전트 실제 오픈소스 장문 코퍼스(7,956건) 교차 검증에서 우승한 파이프라인을 순수 TypeScript로 구현했어요:
// - Tier-0 (0 MB): 언어 적응 3-구역(제목 2.0x / 도입부 1.3x / 본문 1.0x) BM25 + CSLS + Queue Leiden
// - Tier-1 (로컬 Model2Vec 설치 시): 스트리밍 O(Nk) DualView RRF (BM25 Mutual-kNN + Dense Mean-Centered CSLS Mutual-kNN) + Leiden
// - 라이브 UX 안정성: Frozen Incremental Assign으로 신규 문서 추가 시 기존 군집 흔들림 0.0% 유지
// React Native / Expo / Node(node --test) 양쪽에서 바로 불러올 수 있도록 런타임 외부 의존성을 두지 않아요.
import type { DocumentTemplateHint } from './autoTags';

export type DocumentClusterMode = 'dual_view_rrf' | 'bm25_csls';

export type DocumentClusterInput = {
  id: string;
  title: string;
  body: string;
  template?: DocumentTemplateHint;
  updatedAt?: string;
  subtitle?: string;
};

export type DocumentClusterGroup = {
  id: string;
  label: string;
  keywords: string[];
  medoidDocId: string;
  medoidTitle: string;
  docIds: string[];
  standalone: boolean;
};

export type FrozenClusterCentroid = {
  id: string;
  label: string;
  keywords: string[];
  medoidDocId: string;
  medoidTitle: string;
  standalone: boolean;
  docIds: string[];
  sparseTerms: { term: string; weight: number }[];
  denseVec?: number[];
};

export type DocumentClusterSnapshot = {
  version: 1;
  mode: DocumentClusterMode;
  createdAt: string;
  docAssignments: Record<string, string>;
  centroids: FrozenClusterCentroid[];
  customLabels: Record<string, string>;
};

export type DocumentClusterResult = {
  mode: DocumentClusterMode;
  clusters: DocumentClusterGroup[];
  standaloneDocs: DocumentClusterGroup[];
  snapshot: DocumentClusterSnapshot;
  incrementalAddedCount: number;
};

export type ClusterNamingPayloadItem = {
  clusterId: string;
  docCount: number;
  keywords: string[];
  medoidTitle: string;
};

export type ClusterDocumentsOptions = {
  denseVectors?: ReadonlyMap<string, Float32Array> | null;
  previousSnapshot?: DocumentClusterSnapshot | null;
  forceRecluster?: boolean;
  nowIso?: string;
};

// 한글 n-gram 내부 피처 접두사(표시용 c-TF-IDF 키워드에서는 자동 제외해요)
const SUBWORD_PREFIX = '\u0001';
const WORD_TOKEN_RE = /[가-힣]{2,}|[a-zA-Z][a-zA-Z0-9_-]{1,}|[0-9]{2,}[가-힣a-zA-Z]+/g;
const HANGUL_WORD_RE = /^[가-힣]+$/;

const KO_PARTICLES = [
  '에서는',
  '에서의',
  '에서도',
  '으로는',
  '으로도',
  '에게서',
  '로부터',
  '까지는',
  '부터는',
  '처럼은',
  '이라고',
  '에서는',
  '에서',
  '으로',
  '에게',
  '까지',
  '부터',
  '처럼',
  '하고',
  '보다',
  '이나',
  '에는',
  '에도',
  '과의',
  '와의',
  '들은',
  '들이',
  '들을',
  '들의',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '의',
  '에',
  '로',
  '와',
  '과',
  '도',
  '만',
  '들',
];

const DOC_STOPWORDS = new Set([
  // 한국어 범용 기능어·서술어
  '그리고',
  '그러나',
  '하지만',
  '또한',
  '때문',
  '통해',
  '대해',
  '대한',
  '관련',
  '경우',
  '정도',
  '이상',
  '이하',
  '이후',
  '이전',
  '현재',
  '최근',
  '이번',
  '지난',
  '다음',
  '오늘',
  '내일',
  '어제',
  '위해',
  '위한',
  '있다',
  '없다',
  '된다',
  '한다',
  '했다',
  '하는',
  '있는',
  '없는',
  '되는',
  '하고',
  '하며',
  '해서',
  '하여',
  '합니다',
  '입니다',
  '습니다',
  '있어',
  '없어',
  '같다',
  '같은',
  '많은',
  '모든',
  '다른',
  '새로운',
  '주요',
  '가장',
  '매우',
  '다시',
  '계속',
  '함께',
  '직접',
  '먼저',
  '이미',
  '아직',
  '정말',
  '진짜',
  '그냥',
  '것을',
  '것이',
  '것은',
  '수도',
  '것으',
  '것으로',
  '것이다',
  '것이라',
  '따른',
  '따라',
  '통한',
  '말했',
  '밝혔',
  '전했',
  '보였',
  '됐다',
  '했다',
  '있다',
  '있는지',
  '무엇',
  '어떻게',
  '제목',
  '본문',
  '도입',
  '도입부',
  '서론',
  '본론',
  '결론',
  '마무리',
  '보내기',
  '뽑기',
  '적기',
  '넣기',
  '빼기',
  '열기',
  '닫기',
  '풀기',
  '묶기',
  '나누기',
  '바꾸기',
  '고르기',
  '채우기',
  '비우기',
  '남기기',
  '읽기',
  '쓰기',
  '보기',
  '찾기',
  '배우기',
  '다루기',
  '만들기',
  '하기',
  '해보기',
  '맛보기',
  '배운',
  '남은',
  '만든',
  '받은',
  '보낸',
  '찾은',
  '읽은',
  '적은',
  '나눌',
  '바꿀',
  '읽을',
  '만들',
  '적을',
  '넣을',
  '고를',
  '공유할',
  '연결된',
  '잘된',
  '짧은',
  '긴',
  '새로운',
  '다양한',
  '중요한',
  '필요한',
  '가능한',
  '적절한',
  '충분한',
  '복잡한',
  '간단한',
  '명확한',
  '애매한',
  '늦게',
  '빠르게',
  '쉽게',
  '짧게',
  '길게',
  '크게',
  '작게',
  '다르게',
  '좋게',
  '나쁘게',
  '높게',
  '낮게',
  '많게',
  '적게',
  '와서',
  '넘겨',
  '누구나',
  '모처럼',
  '우리',
  '내용',
  '정리',
  '기록',
  '메모',
  '문서',
  '세션',
  '항목',
  '부분',
  '예정',
  '진행',
  '확인',
  '필요',
  '가능',
  '사용',
  '기준',
  '결과',
  '방법',
  '문제',
  // 영어 불용어 (2글자 기능어 포함)
  'to',
  'in',
  'of',
  'on',
  'at',
  'is',
  'it',
  'as',
  'by',
  'be',
  'or',
  'an',
  'we',
  'he',
  'my',
  'so',
  'no',
  'up',
  'do',
  'if',
  'me',
  'us',
  'am',
  're',
  've',
  'll',
  'its',
  'but',
  'not',
  'out',
  'all',
  'one',
  'two',
  'can',
  'who',
  'how',
  'now',
  'may',
  'get',
  'set',
  'use',
  'new',
  'his',
  'her',
  'she',
  'him',
  'our',
  'you',
  'way',
  'day',
  'too',
  'any',
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'has',
  'had',
  'were',
  'was',
  'are',
  'been',
  'will',
  'would',
  'could',
  'should',
  'their',
  'there',
  'about',
  'which',
  'when',
  'what',
  'where',
  'while',
  'also',
  'more',
  'most',
  'some',
  'such',
  'into',
  'over',
  'after',
  'before',
  'between',
  'under',
  'other',
  'than',
  'then',
  'them',
  'they',
  'these',
  'those',
  'your',
  'ours',
  'very',
  'just',
  'only',
  'like',
  'make',
  'made',
  'said',
  'says',
  'year',
  'years',
  'time',
  'people',
  'first',
  'last',
  'being',
  'because',
  'through',
  'during',
  'against',
  'within',
  'without',
  'including',
  'still',
  'well',
  'much',
  'many',
  'each',
  'both',
  'here',
  'does',
  'did',
  'done',
  'cant',
  'dont',
  'http',
  'https',
]);

const DOC_SAFE_DO_OR_NOUN = new Set([
  '서울',
  '여의도',
  '제주도',
  '경기도',
  '강원도',
  '독도',
  '울릉도',
  '거제도',
  '강화도',
  '영종도',
  '한반도',
  '난이도',
  '만족도',
  '완성도',
  '신뢰도',
  '유사도',
  '중요도',
  '참여도',
  '인지도',
  '기여도',
  '정확도',
  '정밀도',
  '효율도',
  '위험도',
  '밀집도',
  '선호도',
  '편의도',
  '자유도',
  '집중도',
  '이해도',
  '활용도',
  '성취도',
  '해상도',
  '속도',
  '온도',
  '밀도',
  '강도',
  '지도',
  '제도',
  '태도',
  '도로',
  '사이다',
  '라이다',
  '레이다',
  '보고',
  '참고',
  '창고',
  '재고',
  '회고',
  '광고',
  '사고',
  '공고',
  '경고',
  '권고',
  '원고',
  '잔고',
  '금고',
  '냉장고',
  '중고',
  '비고',
  '추출기',
  '변환기',
  '생성기',
  '분석기',
]);

const DOC_SAFE_HAN_ENDINGS = [
  '북한',
  '남한',
  '대한',
  '제한',
  '권한',
  '기한',
  '시한',
  '상한',
  '하한',
  '무한',
  '유한',
  '방한',
  '극한',
];

const DOC_ONE_CHAR_NOUNS = new Set([
  '것',
  '수',
  '때',
  '점',
  '곳',
  '쪽',
  '중',
  '전',
  '후',
  '일',
  '말',
  '앱',
  '웹',
  '글',
  '책',
  '팀',
  '집',
  '폰',
  '툴',
  '편',
  '등',
]);

const DOC_PREDICATE_ENDINGS = [
  '습니다',
  '입니다',
  'ㅂ니다',
  '했어요',
  '해요',
  '돼요',
  '예요',
  '이에요',
  '네요',
  '군요',
  '구나',
  '했다',
  '한다',
  '된다',
  '었다',
  '았다',
  '였다',
  '겠다',
  '있다',
  '없다',
  '있는',
  '없는',
  '했던',
  '하는',
  '되는',
  '적인',
  '됐다',
  '갔다',
  '왔다',
  '냈다',
  '봤다',
  '줬다',
  '않은',
  '않다',
  '않고',
  '못한',
  '못해',
  '듯한',
  '같은',
  '싶은',
  '싶다',
  '을까',
  '할까',
  '어요',
  '아요',
  '아서',
  '어서',
  '해서',
  '와서',
  '줘서',
  '으면',
  '하면',
  '다면',
  '라면',
  '지만',
  '는데',
  '은데',
  '던데',
  '니까',
  '더니',
  '도록',
  '려고',
  '거나',
  '든지',
  '는지',
  '은지',
  '면서',
  '하게',
  '되게',
  '스럽게',
  '롭게',
  '스러운',
  '로운',
  '거운',
  '려운',
  '가운',
  '까운',
  '다운',
  '쉬운',
  '어려운',
  '다는',
  '다고',
  '라고',
  '자고',
  '냐고',
  '하고',
  '했고',
  '되고',
  '됐고',
  '주고',
  '받고',
  '잡고',
  '쓰고',
  '찾고',
  '알고',
  '열고',
  '들고',
  '가고',
  '오고',
  '나고',
  '타고',
  '놓고',
  '넣고',
  '빼고',
  '읽고',
  '짓고',
  '풀고',
  '묶고',
  '뽑고',
  '해보기',
  '해두기',
  '어보기',
  '아보기',
  '여보기',
  '어두기',
  '아두기',
  '여두기',
  '시키기',
  '하기',
  '되기',
  '처럼',
];

function isDocPredicateOrNoise(word: string): boolean {
  if (!word || DOC_SAFE_DO_OR_NOUN.has(word)) return false;
  if (DOC_STOPWORDS.has(word)) return true;
  if (word.length === 2 && HANGUL_WORD_RE.test(word)) {
    // 2글자 [1글자 명사 + 조사] 누수(앱을, 것을, 글을 등)를 걸러내요.
    if (DOC_ONE_CHAR_NOUNS.has(word[0]) && '을를은는이가의로와과도만'.includes(word[1])) {
      return true;
    }
  }
  if (word.length < 3 || !HANGUL_WORD_RE.test(word)) return false;
  if (word.endsWith('며') || word.endsWith('이다') || word.endsWith('뿐') || word.endsWith('된')) {
    return true;
  }
  if (word.endsWith('한') && !DOC_SAFE_HAN_ENDINGS.some((s) => word.endsWith(s))) {
    return true;
  }
  for (const end of DOC_PREDICATE_ENDINGS) {
    if (word.endsWith(end)) return true;
  }
  return false;
}

function stripKoreanParticle(word: string): string {
  if (!HANGUL_WORD_RE.test(word) || word.length < 3 || DOC_SAFE_DO_OR_NOUN.has(word)) return word;
  for (const suffix of KO_PARTICLES) {
    // '것으로'에서 '로'만 잘라 '것으'가 남는 오절단을 차단해요.
    if (suffix === '로' && word.endsWith('으로')) continue;
    if (word.length - suffix.length >= 2 && word.endsWith(suffix)) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

function normalizeDisplayWord(raw: string): string {
  const lower = raw.toLowerCase().replace(/^[_-]+|[_-]+$/g, '');
  if (lower.length < 2) return '';
  if (/^\d+$/.test(lower)) return '';
  if (isDocPredicateOrNoise(lower)) return '';
  const stemmed = HANGUL_WORD_RE.test(lower) ? stripKoreanParticle(lower) : lower;
  if (stemmed.length < 2 || isDocPredicateOrNoise(stemmed)) return '';
  return stemmed;
}

interface ExtractedDocFeatures {
  /** BM25용 가중 피처(표시 단어 + 한글 전용 2/3-gram) */
  bm25Weights: Map<string, number>;
  /** c-TF-IDF 클러스터 키워드 표시용 순수 단어(제목 가중 반영) */
  displayWords: Map<string, number>;
  /** BM25 문서 길이 계산용 가중 토큰 합 */
  docLen: number;
}

const CODE_FENCE_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`]+`/g;
const URL_RE = /https?:\/\/\S+/g;
const HEADING_PREFIX_RE = /^\s{0,3}#{1,6}\s+/;
const LIST_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const QUOTE_PREFIX_RE = /^\s*>\s*/;
const TEMPLATE_BOILERPLATE_RE =
  /^(?:제목|날짜|일시|작성자|참석자|오늘 한 일|못 한 일|내일 할 일|메모|서지 정보|문제 정의|방법론|실험 결과|인사이트|도입|본문|마무리|결정 사항|할 일|남은 질문)\s*[:：]?$/i;

function cleanBodyForClustering(body: string, template?: DocumentTemplateHint): string {
  if (!body) return '';
  const templateHeadings = new Set<string>();
  for (const sec of template?.sections ?? []) {
    const trimmed = sec.title.trim().toLowerCase();
    if (trimmed) templateHeadings.add(trimmed);
  }
  for (const raw of template?.defaultContent?.split('\n') ?? []) {
    const trimmed = raw.replace(HEADING_PREFIX_RE, '').trim().toLowerCase();
    if (trimmed) templateHeadings.add(trimmed);
  }
  const stripped = body.normalize('NFKC').replace(CODE_FENCE_RE, ' ').replace(URL_RE, ' ');
  const keptLines: string[] = [];
  for (const rawLine of stripped.split('\n')) {
    const line = rawLine
      .replace(QUOTE_PREFIX_RE, '')
      .replace(HEADING_PREFIX_RE, '')
      .replace(LIST_PREFIX_RE, '')
      .replace(INLINE_CODE_RE, ' ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_~]/g, ' ')
      .trim();
    if (!line || line.length < 2) continue;
    if (TEMPLATE_BOILERPLATE_RE.test(line)) continue;
    if (templateHeadings.has(line.toLowerCase())) continue;
    keptLines.push(line);
  }
  return keptLines.join(' ').slice(0, 2400);
}

/** 긴 문서 임베딩 전용 평균 중심화(`k_pcs = 0`, ABTT Top-2 비활성화) + L2 정규화예요. */
function centerDocDenseVectors(
  vectors: ReadonlyMap<string, Float32Array>,
  minCount = 4,
): Map<string, Float32Array> {
  if (vectors.size < minCount) return new Map(vectors);
  let dim = 0;
  for (const v of vectors.values()) {
    if (v.length > 0) {
      dim = v.length;
      break;
    }
  }
  if (dim === 0) return new Map(vectors);
  const valid: [string, Float32Array][] = [];
  for (const [k, v] of vectors.entries()) {
    if (v.length === dim) valid.push([k, v]);
  }
  if (valid.length < minCount) return new Map(vectors);

  const mean = new Float32Array(dim);
  for (const [, v] of valid) {
    for (let d = 0; d < dim; d += 1) mean[d] += v[d];
  }
  const inv = 1 / valid.length;
  for (let d = 0; d < dim; d += 1) mean[d] *= inv;

  const out = new Map<string, Float32Array>();
  for (const [k, v] of valid) {
    const centered = new Float32Array(dim);
    let normSq = 0;
    for (let d = 0; d < dim; d += 1) {
      const val = v[d] - mean[d];
      centered[d] = val;
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 1e-6) {
      for (let d = 0; d < dim; d += 1) centered[d] /= norm;
      out.set(k, centered);
    } else {
      out.set(k, v);
    }
  }
  return out;
}

/**
 * 언어 적응형 3-구역(제목 2.0x / 도입부 1.3x / 본문 1.0x) 토크나이저예요.
 * Agent E 레드팀 검증 결과에 따라 한글 토큰에만 문자 2/3-gram을 추가하고 영어는 어절 단독으로 처리해요.
 */
export function extractDocumentZoneFeatures(doc: DocumentClusterInput): ExtractedDocFeatures {
  const bm25Weights = new Map<string, number>();
  const displayWords = new Map<string, number>();
  let docLen = 0;

  const titleClean = doc.title.normalize('NFKC').trim();
  const bodyClean = cleanBodyForClustering(doc.body, doc.template);
  const leadClean = bodyClean.slice(0, 240);
  const restClean = bodyClean.slice(240);

  const addZone = (text: string, zoneWeight: number, titleBoost: number) => {
    if (!text) return;
    const matches = text.match(WORD_TOKEN_RE);
    if (!matches) return;
    for (const raw of matches) {
      const word = normalizeDisplayWord(raw);
      if (!word) continue;
      bm25Weights.set(word, (bm25Weights.get(word) ?? 0) + zoneWeight);
      displayWords.set(word, (displayWords.get(word) ?? 0) + zoneWeight * titleBoost);
      docLen += zoneWeight;

      // 한글 3글자 이상 복합어에만 문자 2/3-gram을 추가해 교착어·복합명사 재현율을 높여요.
      if (HANGUL_WORD_RE.test(word) && word.length >= 3) {
        const w2 = zoneWeight * 0.45;
        for (let i = 0; i <= word.length - 2; i += 1) {
          const g2 = `${SUBWORD_PREFIX}2:${word.slice(i, i + 2)}`;
          bm25Weights.set(g2, (bm25Weights.get(g2) ?? 0) + w2);
        }
        if (word.length >= 4) {
          const w3 = zoneWeight * 0.55;
          for (let i = 0; i <= word.length - 3; i += 1) {
            const g3 = `${SUBWORD_PREFIX}3:${word.slice(i, i + 3)}`;
            bm25Weights.set(g3, (bm25Weights.get(g3) ?? 0) + w3);
          }
        }
      }
    }
  };

  addZone(titleClean, 2.0, 1.35);
  addZone(leadClean, 1.3, 1.05);
  addZone(restClean, 1.0, 1.0);

  return { bm25Weights, displayWords, docLen: Math.max(1, docLen) };
}

interface SparseDocVector {
  termIds: Int32Array;
  weights: Float32Array;
}

interface SparseBm25Index {
  termStrings: string[];
  termToId: Map<string, number>;
  idf: Float64Array;
  docs: SparseDocVector[];
  postings: { docIdx: number; weight: number }[][];
}

function buildSparseBm25Index(features: readonly ExtractedDocFeatures[]): SparseBm25Index {
  const n = features.length;
  const df = new Map<string, number>();
  let totalLen = 0;

  for (const f of features) {
    totalLen += f.docLen;
    for (const term of f.bm25Weights.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  const avgDl = Math.max(1, totalLen / Math.max(1, n));
  const maxDf = n >= 8 ? Math.max(3, Math.floor(n * 0.48)) : n;

  const termStrings: string[] = [];
  const termToId = new Map<string, number>();
  const idfList: number[] = [];

  for (const [term, count] of df.entries()) {
    const isSubword = term.startsWith(SUBWORD_PREFIX);
    // 대량 코퍼스에서는 고빈도 범용어와 단건 n-gram 노이즈를 제거해요.
    if (n >= 8 && count > maxDf) continue;
    if (isSubword && n >= 6 && count < 2) continue;
    if (!isSubword && n >= 16 && count < 2) continue;

    const id = termStrings.length;
    termStrings.push(term);
    termToId.set(term, id);
    idfList.push(Math.log((n - count + 0.5) / (count + 0.5) + 1));
  }

  const idf = Float64Array.from(idfList);
  const k1 = 1.5;
  const b = 0.75;
  const postings: { docIdx: number; weight: number }[][] = Array.from(
    { length: termStrings.length },
    () => [],
  );

  const docs: SparseDocVector[] = features.map((f, docIdx) => {
    const ids: number[] = [];
    const vals: number[] = [];
    const lenNorm = 1 - b + b * (f.docLen / avgDl);
    let normSq = 0;

    for (const [term, rawTf] of f.bm25Weights.entries()) {
      const tid = termToId.get(term);
      if (tid === undefined) continue;
      // sublinear TF dampening + Okapi BM25 saturation
      const tf = 1 + Math.log(rawTf);
      const w = idf[tid] * ((tf * (k1 + 1)) / (tf + k1 * lenNorm));
      if (w > 1e-6) {
        ids.push(tid);
        vals.push(w);
        normSq += w * w;
      }
    }

    const norm = Math.sqrt(normSq);
    const termIds = new Int32Array(ids.length);
    const weights = new Float32Array(vals.length);
    if (norm > 1e-8) {
      for (let k = 0; k < ids.length; k += 1) {
        const nw = vals[k] / norm;
        termIds[k] = ids[k];
        weights[k] = nw;
        postings[ids[k]].push({ docIdx, weight: nw });
      }
    }
    return { termIds, weights };
  });

  return { termStrings, termToId, idf, docs, postings };
}

interface TopKResult {
  k: number;
  indices: Int32Array; // length N * k, -1 if unused
  rawSims: Float32Array;
  cslsSims: Float32Array;
}

/**
 * 상위 k개 원소를 정렬 유지하는 소형 삽입 버퍼예요 (N x N 행렬 할당 없음).
 */
function insertTopK(
  bufIdx: Int32Array,
  bufScore: Float32Array,
  bufRaw: Float32Array,
  count: number,
  k: number,
  candIdx: number,
  candScore: number,
  candRaw: number,
): number {
  if (count === k && candScore <= bufScore[k - 1]) return count;
  let pos = count < k ? count : k - 1;
  while (pos > 0 && candScore > bufScore[pos - 1]) {
    if (pos < k) {
      bufIdx[pos] = bufIdx[pos - 1];
      bufScore[pos] = bufScore[pos - 1];
      bufRaw[pos] = bufRaw[pos - 1];
    }
    pos -= 1;
  }
  bufIdx[pos] = candIdx;
  bufScore[pos] = candScore;
  bufRaw[pos] = candRaw;
  return count < k ? count + 1 : k;
}

/**
 * 스트리밍 O(Nk) 2-패스로 Sparse BM25 CSLS Top-k 이웃을 추출해요.
 * N x N 밀집 행렬을 만들지 않아 N=2,000 문서에서도 워킹 RAM이 수백 KB에 머물러요.
 */
function computeSparseBm25CslsTopK(
  index: SparseBm25Index,
  k: number,
  kCsls: number,
): TopKResult {
  const n = index.docs.length;
  const rowScratch = new Float32Array(n);
  const touched = new Int32Array(n);
  const rk = new Float32Array(n);

  const tmpIdx = new Int32Array(Math.max(1, k));
  const tmpScore = new Float32Array(Math.max(1, k));
  const tmpRaw = new Float32Array(Math.max(1, k));

  const fillRow = (i: number): number => {
    const doc = index.docs[i];
    let touchedCount = 0;
    for (let t = 0; t < doc.termIds.length; t += 1) {
      const tid = doc.termIds[t];
      const wA = doc.weights[t];
      const list = index.postings[tid];
      for (let p = 0; p < list.length; p += 1) {
        const { docIdx: j, weight: wB } = list[p];
        if (j === i) continue;
        if (rowScratch[j] === 0) {
          touched[touchedCount++] = j;
        }
        rowScratch[j] += wA * wB;
      }
    }
    return touchedCount;
  };

  // Pass 1: 로컬 허브 스케일링 r_k(i) 계산
  for (let i = 0; i < n; i += 1) {
    const touchedCount = fillRow(i);
    let topCount = 0;
    for (let t = 0; t < touchedCount; t += 1) {
      const j = touched[t];
      const sim = rowScratch[j];
      rowScratch[j] = 0;
      if (sim > 1e-6) {
        topCount = insertTopK(tmpIdx, tmpScore, tmpRaw, topCount, kCsls, j, sim, sim);
      }
    }
    if (topCount > 0) {
      let sum = 0;
      for (let m = 0; m < topCount; m += 1) sum += tmpScore[m];
      rk[i] = sum / topCount;
    }
  }

  // Pass 2: CSLS(i, j) = 2 * sim(i, j) - r_k(i) - r_k(j) 기준 Top-k 랭크 추출
  const indices = new Int32Array(n * k).fill(-1);
  const rawSims = new Float32Array(n * k);
  const cslsSims = new Float32Array(n * k);

  for (let i = 0; i < n; i += 1) {
    const touchedCount = fillRow(i);
    let topCount = 0;
    const ri = rk[i];
    for (let t = 0; t < touchedCount; t += 1) {
      const j = touched[t];
      const sim = rowScratch[j];
      rowScratch[j] = 0;
      if (sim > 1e-6) {
        const csls = 2 * sim - ri - rk[j];
        topCount = insertTopK(tmpIdx, tmpScore, tmpRaw, topCount, k, j, csls, sim);
      }
    }
    const base = i * k;
    for (let m = 0; m < topCount; m += 1) {
      indices[base + m] = tmpIdx[m];
      cslsSims[base + m] = tmpScore[m];
      rawSims[base + m] = tmpRaw[m];
    }
  }

  return { k, indices, rawSims, cslsSims };
}

/**
 * 스트리밍 O(Nk) 2-패스로 Dense Mean-Centered(k_pcs=0) CSLS Top-k 이웃을 추출해요.
 */
function computeDenseCslsTopK(
  vecs: readonly (Float32Array | null)[],
  k: number,
  kCsls: number,
): TopKResult {
  const n = vecs.length;
  const rk = new Float32Array(n);
  const rowScratch = new Float32Array(n);

  const tmpIdx = new Int32Array(Math.max(1, k));
  const tmpScore = new Float32Array(Math.max(1, k));
  const tmpRaw = new Float32Array(Math.max(1, k));

  const dotUnit = (a: Float32Array, b: Float32Array): number => {
    const dim = Math.min(a.length, b.length);
    let dot = 0;
    for (let d = 0; d < dim; d += 1) dot += a[d] * b[d];
    return dot;
  };

  // Pass 1: r_k(i)
  for (let i = 0; i < n; i += 1) {
    const vi = vecs[i];
    if (!vi) continue;
    let topCount = 0;
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      const vj = vecs[j];
      if (!vj) continue;
      const sim = dotUnit(vi, vj);
      topCount = insertTopK(tmpIdx, tmpScore, tmpRaw, topCount, kCsls, j, sim, sim);
    }
    if (topCount > 0) {
      let sum = 0;
      for (let m = 0; m < topCount; m += 1) sum += tmpScore[m];
      rk[i] = sum / topCount;
    }
  }

  // Pass 2: CSLS Top-k
  const indices = new Int32Array(n * k).fill(-1);
  const rawSims = new Float32Array(n * k);
  const cslsSims = new Float32Array(n * k);

  for (let i = 0; i < n; i += 1) {
    const vi = vecs[i];
    if (!vi) continue;
    const ri = rk[i];
    let topCount = 0;
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      const vj = vecs[j];
      if (!vj) continue;
      const sim = dotUnit(vi, vj);
      rowScratch[j] = sim;
      if (sim > 0.05) {
        const csls = 2 * sim - ri - rk[j];
        topCount = insertTopK(tmpIdx, tmpScore, tmpRaw, topCount, k, j, csls, sim);
      }
    }
    const base = i * k;
    for (let m = 0; m < topCount; m += 1) {
      indices[base + m] = tmpIdx[m];
      cslsSims[base + m] = tmpScore[m];
      rawSims[base + m] = tmpRaw[m];
    }
  }

  return { k, indices, rawSims, cslsSims };
}

function findRankInTopK(topK: TopKResult, row: number, target: number): number {
  const base = row * topK.k;
  for (let r = 0; r < topK.k; r += 1) {
    const nb = topK.indices[base + r];
    if (nb === -1) break;
    if (nb === target) return r + 1; // 1-indexed rank
  }
  return 0;
}

interface AdjEdge {
  to: number;
  w: number;
}

/**
 * Dual-View RRF Mutual-kNN 그래프(Tier-1) 또는 Sparse BM25 CSLS 그래프(Tier-0)를 조립하고
 * degree-0 고립 문서 중 최소 노이즈 바닥을 넘는 경우에만 약한 1-NN 고아 구조를 적용해요.
 */
function buildDocumentSimilarityGraph(
  n: number,
  sparseTopK: TopKResult,
  denseTopK: TopKResult | null,
): AdjEdge[][] {
  const kappa = 10;
  const betaSparse = 0.65;
  const edgeMap = new Map<number, number>(); // key = min(i,j) * n + max(i,j)

  const addEdgeWeight = (u: number, v: number, delta: number) => {
    if (u === v || delta <= 1e-9) return;
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * n + b;
    edgeMap.set(key, (edgeMap.get(key) ?? 0) + delta);
  };

  // 작은 개인 자료함(N <= 24)에서는 상호-kNN 교집합이 지나치게 희소해지는 것을 막기 위해
  // 단방향 강연결에도 완만한 가중치(0.45x)를 허용하고, N > 24에서는 엄격한 상호-kNN을 적용해요.
  const strictMutual = n > 24;
  const minSparseRaw = n <= 24 ? 0.09 : 0.06;
  const minDenseRaw = 0.22;

  if (denseTopK) {
    // Tier-1: DualView RRF (Sparse BM25 Mutual-kNN + Dense Mean-Centered CSLS Mutual-kNN)
    for (let i = 0; i < n; i += 1) {
      const sBase = i * sparseTopK.k;
      for (let r = 0; r < sparseTopK.k; r += 1) {
        const j = sparseTopK.indices[sBase + r];
        if (j === -1) break;
        if (sparseTopK.rawSims[sBase + r] < minSparseRaw) continue;
        const revRank = findRankInTopK(sparseTopK, j, i);
        if (revRank > 0) {
          if (i < j) {
            const w = betaSparse * (1 / (kappa + r + 1) + 1 / (kappa + revRank));
            addEdgeWeight(i, j, w);
          }
        } else if (!strictMutual && sparseTopK.rawSims[sBase + r] >= 0.18) {
          addEdgeWeight(i, j, betaSparse * 0.45 * (1 / (kappa + r + 1)));
        }
      }

      const dBase = i * denseTopK.k;
      for (let r = 0; r < denseTopK.k; r += 1) {
        const j = denseTopK.indices[dBase + r];
        if (j === -1) break;
        if (denseTopK.rawSims[dBase + r] < minDenseRaw) continue;
        const revRank = findRankInTopK(denseTopK, j, i);
        if (revRank > 0) {
          if (i < j) {
            const w = (1 - betaSparse) * (1 / (kappa + r + 1) + 1 / (kappa + revRank));
            addEdgeWeight(i, j, w);
          }
        } else if (!strictMutual && denseTopK.rawSims[dBase + r] >= 0.36) {
          addEdgeWeight(i, j, (1 - betaSparse) * 0.45 * (1 / (kappa + r + 1)));
        }
      }
    }
  } else {
    // Tier-0 (0 MB): Sparse BM25 CSLS Mutual-kNN + RRF 가중치
    for (let i = 0; i < n; i += 1) {
      const sBase = i * sparseTopK.k;
      for (let r = 0; r < sparseTopK.k; r += 1) {
        const j = sparseTopK.indices[sBase + r];
        if (j === -1) break;
        const raw = sparseTopK.rawSims[sBase + r];
        if (raw < minSparseRaw) continue;
        const revRank = findRankInTopK(sparseTopK, j, i);
        if (revRank > 0) {
          if (i < j) {
            const w = (1 / (kappa + r + 1) + 1 / (kappa + revRank)) * (0.7 + raw);
            addEdgeWeight(i, j, w);
          }
        } else if (!strictMutual && raw >= 0.18) {
          addEdgeWeight(i, j, 0.5 * (1 / (kappa + r + 1)) * (0.7 + raw));
        }
      }
    }
  }

  // 차수 0 고립 문서 중 진짜 이웃이 존재하는 경우에만 약한 1-NN 고아 구조 링크를 연결해요.
  const degCount = new Int32Array(n);
  for (const key of edgeMap.keys()) {
    const a = Math.floor(key / n);
    const b = key - a * n;
    degCount[a] += 1;
    degCount[b] += 1;
  }

  const maxRrf1NN = 2 / (kappa + 1);
  for (let i = 0; i < n; i += 1) {
    if (degCount[i] > 0) continue;
    const sTop = sparseTopK.indices[i * sparseTopK.k];
    const sRaw = sTop >= 0 ? sparseTopK.rawSims[i * sparseTopK.k] : 0;
    const dTop = denseTopK ? denseTopK.indices[i * denseTopK.k] : -1;
    const dRaw = dTop >= 0 && denseTopK ? denseTopK.rawSims[i * denseTopK.k] : 0;

    if (dTop >= 0 && dRaw >= 0.3 && dRaw >= sRaw) {
      addEdgeWeight(i, dTop, 0.25 * maxRrf1NN);
    } else if (sTop >= 0 && sRaw >= 0.1) {
      addEdgeWeight(i, sTop, 0.25 * maxRrf1NN);
    }
  }

  const adj: AdjEdge[][] = Array.from({ length: n }, () => []);
  for (const [key, w] of edgeMap.entries()) {
    const a = Math.floor(key / n);
    const b = key - a * n;
    adj[a].push({ to: b, w });
    adj[b].push({ to: a, w });
  }
  return adj;
}

/** BFS로 군집 내 단절 컴포넌트를 자동 분리해 100% 연결된 커뮤니티만 보장해요. */
function splitDisconnectedCommunities(
  n: number,
  adj: readonly AdjEdge[][],
  comm: Int32Array,
): Int32Array {
  const membersByComm = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const c = comm[i];
    let list = membersByComm.get(c);
    if (!list) {
      list = [];
      membersByComm.set(c, list);
    }
    list.push(i);
  }

  const next = new Int32Array(n);
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let nextId = 0;

  for (const members of membersByComm.values()) {
    const memberSet = new Set(members);
    for (const start of members) {
      if (visited[start]) continue;
      const cid = nextId++;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      while (head < tail) {
        const u = queue[head++];
        next[u] = cid;
        const edges = adj[u];
        for (let e = 0; e < edges.length; e += 1) {
          const v = edges[e].to;
          if (!visited[v] && memberSet.has(v)) {
            visited[v] = 1;
            queue[tail++] = v;
          }
        }
      }
    }
  }
  return next;
}

/**
 * 다단계 순환 큐 기반 Leiden(Fast Local Moving + 100% 연결성 정제) 모듈성 최적화예요.
 */
function runQueueLeiden(n: number, adj: readonly AdjEdge[][], gamma: number): Int32Array {
  const nodeToSuper = new Int32Array(n);
  for (let i = 0; i < n; i += 1) nodeToSuper[i] = i;

  let twoM = 0;
  const origDeg = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    for (const e of adj[i]) {
      origDeg[i] += e.w;
      twoM += e.w;
    }
  }
  if (twoM <= 1e-9) return nodeToSuper;

  let curN = n;
  let curAdj = adj;
  let curDeg = origDeg;

  for (let level = 0; level < 6; level += 1) {
    const comm = new Int32Array(curN);
    const commTot = new Float64Array(curN);
    for (let u = 0; u < curN; u += 1) {
      comm[u] = u;
      commTot[u] = curDeg[u];
    }

    // 순환 큐(circular queue)로 활성 노드만 방문하는 O(|E|) 빠른 로컬 이동
    const queue = new Int32Array(curN + 1);
    const inQueue = new Uint8Array(curN);
    let qHead = 0;
    let qTail = 0;
    const qMod = curN + 1;
    for (let u = 0; u < curN; u += 1) {
      if (curDeg[u] > 0) {
        queue[qTail] = u;
        qTail = (qTail + 1) % qMod;
        inQueue[u] = 1;
      }
    }

    let movedAny = false;
    let steps = 0;
    const maxSteps = Math.max(curN * 12, 200);
    const nbWeightByComm = new Map<number, number>();

    while (qHead !== qTail && steps < maxSteps) {
      const u = queue[qHead];
      qHead = (qHead + 1) % qMod;
      inQueue[u] = 0;
      steps += 1;

      const ku = curDeg[u];
      if (ku <= 0) continue;
      const origComm = comm[u];
      nbWeightByComm.clear();

      const edges = curAdj[u];
      for (let e = 0; e < edges.length; e += 1) {
        const nbComm = comm[edges[e].to];
        nbWeightByComm.set(nbComm, (nbWeightByComm.get(nbComm) ?? 0) + edges[e].w);
      }

      commTot[origComm] -= ku;
      const kiOrig = nbWeightByComm.get(origComm) ?? 0;
      const baseScore = kiOrig - gamma * ((ku * commTot[origComm]) / twoM);

      let bestComm = origComm;
      let bestGain = 1e-9;

      for (const [candComm, kIn] of nbWeightByComm.entries()) {
        if (candComm === origComm) continue;
        const gain = kIn - gamma * ((ku * commTot[candComm]) / twoM) - baseScore;
        if (
          gain > bestGain + 1e-12 ||
          (Math.abs(gain - bestGain) <= 1e-12 && candComm < bestComm && gain > 1e-9)
        ) {
          bestGain = gain;
          bestComm = candComm;
        }
      }

      comm[u] = bestComm;
      commTot[bestComm] += ku;

      if (bestComm !== origComm) {
        movedAny = true;
        for (let e = 0; e < edges.length; e += 1) {
          const v = edges[e].to;
          if (comm[v] !== bestComm && !inQueue[v]) {
            queue[qTail] = v;
            qTail = (qTail + 1) % qMod;
            inQueue[v] = 1;
          }
        }
      }
    }

    const refined = splitDisconnectedCommunities(curN, curAdj, comm);
    const unique = new Map<number, number>();
    let superCount = 0;
    for (let u = 0; u < curN; u += 1) {
      const c = refined[u];
      if (!unique.has(c)) unique.set(c, superCount++);
    }
    for (let orig = 0; orig < n; orig += 1) {
      nodeToSuper[orig] = unique.get(refined[nodeToSuper[orig]])!;
    }
    if (!movedAny || superCount >= curN) break;

    const nextDeg = new Float64Array(superCount);
    const superMaps: Map<number, number>[] = Array.from({ length: superCount }, () => new Map());
    for (let u = 0; u < curN; u += 1) {
      const su = unique.get(refined[u])!;
      nextDeg[su] += curDeg[u];
      for (const e of curAdj[u]) {
        const sv = unique.get(refined[e.to])!;
        if (su === sv) continue;
        superMaps[su].set(sv, (superMaps[su].get(sv) ?? 0) + e.w);
      }
    }
    curN = superCount;
    curDeg = nextDeg;
    curAdj = superMaps.map((m) => [...m.entries()].map(([to, w]) => ({ to, w })));
  }

  return splitDisconnectedCommunities(n, adj, nodeToSuper);
}

/**
 * 군집별 상위 5개 c-TF-IDF 특징어와 대표(메도이드) 문서를 추출해요.
 */
function summarizeClusterGroup(
  clusterId: string,
  memberIndices: readonly number[],
  docs: readonly DocumentClusterInput[],
  features: readonly ExtractedDocFeatures[],
  sparseIndex: SparseBm25Index,
  centeredDense: readonly (Float32Array | null)[] | null,
  globalWordTf: ReadonlyMap<string, number>,
  avgWordsPerCluster: number,
  customLabel?: string,
): { group: DocumentClusterGroup; centroid: FrozenClusterCentroid } {
  // 1) 메도이드(군집 내 평균 유사도가 가장 높은 대표 문서) 선택
  let medoidIdx = memberIndices[0];
  let bestAvgSim = -Infinity;

  if (memberIndices.length > 1) {
    const sparseDot = (aIdx: number, bIdx: number): number => {
      const a = sparseIndex.docs[aIdx];
      const b = sparseIndex.docs[bIdx];
      let ia = 0;
      let ib = 0;
      let sum = 0;
      while (ia < a.termIds.length && ib < b.termIds.length) {
        const ta = a.termIds[ia];
        const tb = b.termIds[ib];
        if (ta === tb) {
          sum += a.weights[ia] * b.weights[ib];
          ia += 1;
          ib += 1;
        } else if (ta < tb) {
          ia += 1;
        } else {
          ib += 1;
        }
      }
      return sum;
    };

    for (const i of memberIndices) {
      let simSum = 0;
      const vi = centeredDense?.[i] ?? null;
      for (const j of memberIndices) {
        if (i === j) continue;
        const sSim = sparseDot(i, j);
        let dSim = 0;
        const vj = centeredDense?.[j] ?? null;
        if (vi && vj) {
          for (let d = 0; d < vi.length; d += 1) dSim += vi[d] * vj[d];
        }
        simSum += vi && vj ? 0.55 * dSim + 0.45 * sSim : sSim;
      }
      const avg = simSum / (memberIndices.length - 1);
      if (avg > bestAvgSim) {
        bestAvgSim = avg;
        medoidIdx = i;
      }
    }
  }

  // 2) c-TF-IDF 상위 5개 표시 키워드 추출
  const clusterWordTf = new Map<string, number>();
  const clusterWordDf = new Map<string, number>();
  for (const idx of memberIndices) {
    for (const [w, tf] of features[idx].displayWords.entries()) {
      clusterWordTf.set(w, (clusterWordTf.get(w) ?? 0) + tf);
      clusterWordDf.set(w, (clusterWordDf.get(w) ?? 0) + 1);
    }
  }

  const scoredWords: { word: string; score: number }[] = [];
  for (const [word, cTf] of clusterWordTf.entries()) {
    const gTf = Math.max(cTf, globalWordTf.get(word) ?? cTf);
    const idf = Math.log(1 + avgWordsPerCluster / Math.max(0.5, gTf));
    // 군집 내 여러 문서에 공통 등장한 단어에 소폭 가산을 줘 대표성을 높여요.
    const coverageBoost = memberIndices.length > 1 ? 1 + 0.25 * ((clusterWordDf.get(word) ?? 1) / memberIndices.length) : 1;
    scoredWords.push({ word, score: cTf * idf * coverageBoost });
  }
  scoredWords.sort((a, b) => b.score - a.score || a.word.localeCompare(b.word, 'ko'));

  const keywords: string[] = [];
  for (const cand of scoredWords) {
    if (keywords.length >= 5) break;
    // 중복 포함어(예: '재건축'과 '재건축단지')가 나란히 뽑히지 않게 정리해요.
    const redundant = keywords.some(
      (k) => (k.length >= 2 && cand.word.includes(k)) || (cand.word.length >= 2 && k.includes(cand.word)),
    );
    if (!redundant) keywords.push(cand.word);
  }

  // 3) Frozen Incremental Assign용 희소(상위 64어) + 밀집(256d) 중심 벡터 생성
  const sparseAcc = new Map<string, number>();
  for (const idx of memberIndices) {
    const vec = sparseIndex.docs[idx];
    for (let t = 0; t < vec.termIds.length; t += 1) {
      const term = sparseIndex.termStrings[vec.termIds[t]];
      sparseAcc.set(term, (sparseAcc.get(term) ?? 0) + vec.weights[t]);
    }
  }
  const topSparse = [...sparseAcc.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 64);
  let sparseNormSq = 0;
  for (const [, w] of topSparse) sparseNormSq += w * w;
  const sparseNorm = Math.sqrt(sparseNormSq);
  const sparseTerms =
    sparseNorm > 1e-8
      ? topSparse.map(([term, w]) => ({ term, weight: Number((w / sparseNorm).toFixed(5)) }))
      : [];

  let denseVec: number[] | undefined;
  if (centeredDense) {
    let dim = 0;
    for (const idx of memberIndices) {
      const v = centeredDense[idx];
      if (v) {
        dim = v.length;
        break;
      }
    }
    if (dim > 0) {
      const sum = new Float32Array(dim);
      let count = 0;
      for (const idx of memberIndices) {
        const v = centeredDense[idx];
        if (!v) continue;
        count += 1;
        for (let d = 0; d < dim; d += 1) sum[d] += v[d];
      }
      if (count > 0) {
        let nSq = 0;
        for (let d = 0; d < dim; d += 1) nSq += sum[d] * sum[d];
        const norm = Math.sqrt(nSq);
        if (norm > 1e-8) {
          denseVec = Array.from(sum, (v) => Number((v / norm).toFixed(5)));
        }
      }
    }
  }

  const orderedMembers = [...memberIndices].sort((a, b) => {
    if (a === medoidIdx) return -1;
    if (b === medoidIdx) return 1;
    const ua = docs[a].updatedAt ?? '';
    const ub = docs[b].updatedAt ?? '';
    return ub.localeCompare(ua) || docs[a].title.localeCompare(docs[b].title, 'ko');
  });

  const medoidDoc = docs[medoidIdx];
  const standalone = memberIndices.length <= 1;
  const defaultLabel = standalone
    ? medoidDoc.title.slice(0, 20) || '개별 문서'
    : keywords.length >= 2
      ? `${keywords[0]}, ${keywords[1]}`
      : keywords[0] ?? (medoidDoc.title.slice(0, 18) || '주제 묶음');
  const label = customLabel?.trim() || defaultLabel;

  const docIds = orderedMembers.map((i) => docs[i].id);
  const group: DocumentClusterGroup = {
    id: clusterId,
    label,
    keywords,
    medoidDocId: medoidDoc.id,
    medoidTitle: medoidDoc.title,
    docIds,
    standalone,
  };
  const centroid: FrozenClusterCentroid = {
    ...group,
    sparseTerms,
    ...(denseVec ? { denseVec } : {}),
  };
  return { group, centroid };
}

function buildResultFromAssignment(
  docs: readonly DocumentClusterInput[],
  features: readonly ExtractedDocFeatures[],
  sparseIndex: SparseBm25Index,
  centeredDense: readonly (Float32Array | null)[] | null,
  mode: DocumentClusterMode,
  clusterIdByDocIdx: readonly string[],
  customLabels: Record<string, string>,
  incrementalAddedCount: number,
  nowIso: string,
): DocumentClusterResult {
  const membersById = new Map<string, number[]>();
  for (let i = 0; i < docs.length; i += 1) {
    const cid = clusterIdByDocIdx[i];
    let list = membersById.get(cid);
    if (!list) {
      list = [];
      membersById.set(cid, list);
    }
    list.push(i);
  }

  const globalWordTf = new Map<string, number>();
  let totalWords = 0;
  for (const f of features) {
    for (const [w, tf] of f.displayWords.entries()) {
      globalWordTf.set(w, (globalWordTf.get(w) ?? 0) + tf);
      totalWords += tf;
    }
  }
  const avgWordsPerCluster = Math.max(1, totalWords / Math.max(1, membersById.size));

  const clusters: DocumentClusterGroup[] = [];
  const standaloneDocs: DocumentClusterGroup[] = [];
  const centroids: FrozenClusterCentroid[] = [];
  const docAssignments: Record<string, string> = {};

  const orderedEntries = [...membersById.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );

  for (const [cid, members] of orderedEntries) {
    const { group, centroid } = summarizeClusterGroup(
      cid,
      members,
      docs,
      features,
      sparseIndex,
      centeredDense,
      globalWordTf,
      avgWordsPerCluster,
      customLabels[cid],
    );
    for (const idx of members) {
      docAssignments[docs[idx].id] = cid;
    }
    centroids.push(centroid);
    if (group.standalone) standaloneDocs.push(group);
    else clusters.push(group);
  }

  const preservedLabels: Record<string, string> = {};
  for (const c of centroids) {
    if (customLabels[c.id]) preservedLabels[c.id] = customLabels[c.id];
  }

  return {
    mode,
    clusters,
    standaloneDocs,
    snapshot: {
      version: 1,
      mode,
      createdAt: nowIso,
      docAssignments,
      centroids,
      customLabels: preservedLabels,
    },
    incrementalAddedCount,
  };
}

/**
 * 긴 세션 문서 목록을 해시태그 없이 본문 내용으로 자동 군집화해요.
 * - 로컬 Model2Vec 벡터가 전달되면 Tier-1 `DualView_RRF_Leiden`으로 자동 업그레이드해요(문서 전용 `k_pcs = 0` 평균 중심화).
 * - 모델이 없어도 Tier-0 `BM25_WordChar_CSLS_Leiden`으로 0 MB 즉시 동작해요.
 * - `previousSnapshot`이 있으면 기존 문서 배정을 고정한 채 새 문서만 증분 배정해 UI 흔들림 0.0%를 유지해요.
 */
export function clusterDocuments(
  docs: readonly DocumentClusterInput[],
  options: ClusterDocumentsOptions = {},
): DocumentClusterResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const n = docs.length;

  if (n === 0) {
    return {
      mode: 'bm25_csls',
      clusters: [],
      standaloneDocs: [],
      snapshot: {
        version: 1,
        mode: 'bm25_csls',
        createdAt: nowIso,
        docAssignments: {},
        centroids: [],
        customLabels: options.previousSnapshot?.customLabels ?? {},
      },
      incrementalAddedCount: 0,
    };
  }

  const features = docs.map((d) => extractDocumentZoneFeatures(d));
  const sparseIndex = buildSparseBm25Index(features);

  // 로컬 임베딩이 2건 이상 있으면 문서 전용 평균 중심화(ABTT Top-2 비활성화, k_pcs=0) 적용
  const rawDense = options.denseVectors ?? null;
  let centeredDense: (Float32Array | null)[] | null = null;
  let denseHitCount = 0;
  if (rawDense && rawDense.size >= 2) {
    const present = new Map<string, Float32Array>();
    for (const d of docs) {
      const v = rawDense.get(d.id);
      if (v && v.length > 0) present.set(d.id, v);
    }
    if (present.size >= 2) {
      const centeredMap = centerDocDenseVectors(present, 4);
      centeredDense = docs.map((d) => centeredMap.get(d.id) ?? null);
      denseHitCount = present.size;
    }
  }
  const mode: DocumentClusterMode =
    centeredDense && denseHitCount >= Math.max(2, Math.floor(n * 0.5))
      ? 'dual_view_rrf'
      : 'bm25_csls';

  const prev = options.forceRecluster ? null : (options.previousSnapshot ?? null);

  // 문서 ID 집합과 모드가 직전 스냅샷과 100% 동일하면 O(N)으로 즉시 복원해요.
  if (prev && prev.mode === mode && prev.centroids.length > 0) {
    const prevAssignedIds = Object.keys(prev.docAssignments);
    if (prevAssignedIds.length === n && docs.every((d) => Boolean(prev.docAssignments[d.id]))) {
      const clusters: DocumentClusterGroup[] = [];
      const standaloneDocs: DocumentClusterGroup[] = [];
      for (const c of prev.centroids) {
        const label = prev.customLabels[c.id]?.trim() || c.label;
        const group: DocumentClusterGroup = {
          id: c.id,
          label,
          keywords: c.keywords,
          medoidDocId: c.medoidDocId,
          medoidTitle: c.medoidTitle,
          docIds: c.docIds,
          standalone: c.standalone,
        };
        if (group.standalone) standaloneDocs.push(group);
        else clusters.push(group);
      }
      return {
        mode,
        clusters,
        standaloneDocs,
        snapshot: prev,
        incrementalAddedCount: 0,
      };
    }
  }

  // Frozen Incremental Assign 경로: 기존 문서의 60% 이상이 스냅샷에 존재하고 모드가 일치하면 0.0% UI 흔들림 유지
  if (prev && prev.mode === mode && prev.centroids.length > 0 && n >= 2) {
    let knownCount = 0;
    for (const d of docs) {
      if (prev.docAssignments[d.id]) knownCount += 1;
    }
    const newCount = n - knownCount;
    if (knownCount >= 2 && newCount / n <= 0.4) {
      const clusterIdByDocIdx: string[] = new Array(n);
      let nextNewId = prev.centroids.length;
      const existingIds = new Set(prev.centroids.map((c) => c.id));
      const allocId = () => {
        while (existingIds.has(`cluster-${nextNewId}`)) nextNewId += 1;
        const id = `cluster-${nextNewId++}`;
        existingIds.add(id);
        return id;
      };

      const activeCentroids = prev.centroids.filter((c) =>
        c.docIds.some((id) => docs.some((d) => d.id === id)),
      );

      for (let i = 0; i < n; i += 1) {
        const doc = docs[i];
        const frozenCid = prev.docAssignments[doc.id];
        if (frozenCid) {
          clusterIdByDocIdx[i] = frozenCid;
          continue;
        }
        // 신규 문서만 기존 고정 중심 벡터와 비교해 가장 가까운 군집에 즉시 배정해요.
        const docSparse = new Map<string, number>();
        const sVec = sparseIndex.docs[i];
        for (let t = 0; t < sVec.termIds.length; t += 1) {
          docSparse.set(sparseIndex.termStrings[sVec.termIds[t]], sVec.weights[t]);
        }
        const docDense = centeredDense?.[i] ?? null;

        let bestCid: string | null = null;
        let bestScore = -1;

        for (const c of activeCentroids) {
          let sSim = 0;
          for (const { term, weight } of c.sparseTerms) {
            const dw = docSparse.get(term);
            if (dw) sSim += dw * weight;
          }
          let dSim = 0;
          if (docDense && c.denseVec && c.denseVec.length === docDense.length) {
            for (let d = 0; d < docDense.length; d += 1) dSim += docDense[d] * c.denseVec[d];
          }
          const score = docDense && c.denseVec ? 0.6 * dSim + 0.4 * sSim : sSim;
          if (score > bestScore) {
            bestScore = score;
            bestCid = c.id;
          }
        }

        const minAttach = mode === 'dual_view_rrf' ? 0.24 : 0.1;
        clusterIdByDocIdx[i] = bestCid && bestScore >= minAttach ? bestCid : allocId();
      }

      return buildResultFromAssignment(
        docs,
        features,
        sparseIndex,
        centeredDense,
        mode,
        clusterIdByDocIdx,
        prev.customLabels,
        newCount,
        nowIso,
      );
    }
  }

  // 전체 군집화 경로 (최초 실행, 모드 업그레이드, 또는 사용자가 '전체 다시 묶기' 클릭 시)
  if (n === 1) {
    return buildResultFromAssignment(
      docs,
      features,
      sparseIndex,
      centeredDense,
      mode,
      ['cluster-0'],
      options.previousSnapshot?.customLabels ?? {},
      0,
      nowIso,
    );
  }

  const k = Math.min(n - 1, Math.max(3, Math.min(40, Math.ceil(0.9 * Math.sqrt(n)))));
  const kCsls = Math.min(k, Math.max(2, Math.min(15, Math.ceil(0.6 * Math.sqrt(n)))));
  const gamma = n <= 150 ? 0.65 : n <= 500 ? 0.85 : 1.25;

  const sparseTopK = computeSparseBm25CslsTopK(sparseIndex, k, kCsls);
  const denseTopK =
    mode === 'dual_view_rrf' && centeredDense ? computeDenseCslsTopK(centeredDense, k, kCsls) : null;
  const adj = buildDocumentSimilarityGraph(n, sparseTopK, denseTopK);
  const comm = runQueueLeiden(n, adj, gamma);

  // 크기순 결정적 군집 ID 부여 (cluster-0, cluster-1, ...)
  const rawGroups = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const c = comm[i];
    let list = rawGroups.get(c);
    if (!list) {
      list = [];
      rawGroups.set(c, list);
    }
    list.push(i);
  }
  const sortedGroups = [...rawGroups.values()].sort(
    (a, b) => b.length - a.length || a[0] - b[0],
  );
  const clusterIdByDocIdx: string[] = new Array(n);
  sortedGroups.forEach((members, idx) => {
    const cid = `cluster-${idx}`;
    for (const m of members) clusterIdByDocIdx[m] = cid;
  });

  return buildResultFromAssignment(
    docs,
    features,
    sparseIndex,
    centeredDense,
    mode,
    clusterIdByDocIdx,
    {},
    0,
    nowIso,
  );
}

const FORBIDDEN_LABEL_CHARS_RE = /[·—–→←↔#]/g;

/** AI·사용자 군집 이름에서 앱 UI 금지 기호(가운뎃점, 줄표, 화살표, #)와 과도한 공백을 정리해요. */
export function sanitizeClusterLabel(raw: string): string {
  return raw
    .replace(FORBIDDEN_LABEL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
}

/**
 * Tier-2 선택적 AI 네이밍(ClusterLLM 방식)용 초경량 페이로드를 만들어요.
 * 문서 본문은 절대 포함하지 않고 군집당 상위 5개 c-TF-IDF 키워드와 대표 제목 1개(<=100토큰)만 담아요.
 */
export function buildClusterNamingPayload(
  clusters: readonly DocumentClusterGroup[],
  maxClusters = 20,
): ClusterNamingPayloadItem[] {
  return clusters
    .filter((c) => !c.standalone && c.docIds.length >= 2)
    .slice(0, maxClusters)
    .map((c) => ({
      clusterId: c.id,
      docCount: c.docIds.length,
      keywords: c.keywords.slice(0, 5),
      medoidTitle: c.medoidTitle.trim().slice(0, 80),
    }));
}
