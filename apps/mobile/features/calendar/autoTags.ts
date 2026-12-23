// 자연어 일정/할 일 제목에서 #해시태그를 자동으로 추출하는 순수 알고리즘 모듈이에요.
// React Native나 Node(node --test) 양쪽에서 바로 불러올 수 있도록 런타임 외부 의존성을 두지 않아요.
import type {
  HdcAlgorithmMode,
  HdcTestConfig,
  OnlineHdcPrototypeModel,
} from './hdcEngine';

export interface HdcAutoTagRuntime {
  getActiveConfig: () => HdcTestConfig;
  canonicalizeTagWithHdc: (
    rawTag: string,
    options?: {
      knownVocab?: readonly string[];
      corpusFreq?: ReadonlyMap<string, number>;
      mode?: HdcAlgorithmMode;
    },
  ) => string;
  splitWordsWithPureHdc: (text: string) => string[];
  enhanceTagsWithHdcExtraction: (params: {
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
  }) => string[];
}

let hdcAutoTagRuntime: HdcAutoTagRuntime | null = null;

/** 앱/테스트 런타임에서 HDC 단어 분리·추출 엔진을 주입해 순수 모듈의 무의존성을 유지해요. */
export function registerHdcAutoTagRuntime(runtime: HdcAutoTagRuntime | null): void {
  hdcAutoTagRuntime = runtime;
}

export type TagExtractionLevel = 1 | 2 | 3 | 4 | 5;

export const DEFAULT_TAG_EXTRACTION_LEVEL: TagExtractionLevel = 2;

export const TAG_LEVEL_CONFIG: Record<
  TagExtractionLevel,
  { label: string; shortLabel: string; summary: string; maxTags: number; minScore: number }
> = {
  1: {
    label: '최소',
    shortLabel: '최소',
    summary: '가장 핵심인 키워드 1개만 추출해요',
    maxTags: 1,
    minScore: 1.8,
  },
  2: {
    label: '적게',
    shortLabel: '적게',
    summary: '꼭 필요한 대표 태그 최대 2개만 남겨요',
    maxTags: 2,
    minScore: 1.45,
  },
  3: {
    label: '보통',
    shortLabel: '보통',
    summary: '핵심 명사와 도메인 태그를 최대 3개 추출해요',
    maxTags: 3,
    minScore: 1.15,
  },
  4: {
    label: '풍부하게',
    shortLabel: '풍부',
    summary: '세부 주제와 도메인 태그를 최대 5개 추출해요',
    maxTags: 5,
    minScore: 0.85,
  },
  5: {
    label: '최대',
    shortLabel: '최대',
    summary: '하위 단어와 연관 분류까지 최대 7개 폭넓게 추출해요',
    maxTags: 7,
    minScore: 0.5,
  },
};

export function normalizeTagExtractionLevel(raw: unknown): TagExtractionLevel {
  const n = typeof raw === 'number' ? Math.round(raw) : Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return DEFAULT_TAG_EXTRACTION_LEVEL;
}

export interface AutoTagOptions {
  level?: TagExtractionLevel;
  maxTags?: number;
  corpusFreq?: ReadonlyMap<string, number>;
  /** 코퍼스 전체 문서 수(제공 시 BM25 포화 재출현×Smooth-IDF 허브 억제 적용). */
  corpusDocCount?: number;
  preferredTags?: readonly string[];
  hdcConfig?: HdcTestConfig;
  hdcPrototypeModel?: OnlineHdcPrototypeModel;
}

const EXPLICIT_HASHTAG_RE = /(?:^|\s)#([0-9A-Za-z가-힣_]+)/g;
const CHUNK_SPLIT_RE = /[,/·|()[\]{}!?~:\n]+/g;
const TOKEN_SPLIT_RE = /[^\p{L}\p{N}_+-]+/u;
const PURE_NUMBER_RE = /^\d+$/;
const NUMERIC_UNIT_RE =
  /^\d+(?:[.,]\d+)?(?:시|시간|분|분간|초|일|일간|주|주차|주간|개월|년|년도|월|차|회|번|명|개|건|km|m|cm|mm|kg|g|mg|ml|l|페이지|쪽|강|장|화|단계|lv|level|%|원|달러)?$/i;
const ENGLISH_WORD_RE = /^[a-z0-9_+-]+$/i;

// 1음절 조사가 어근의 일부인 단어(명사/외래어)는 어간 분리를 막아 원형을 보존해요.
const PROTECTED_WORDS = new Set([
  '회의',
  '강의',
  '논의',
  '합의',
  '문의',
  '토의',
  '정의',
  '동의',
  '예의',
  '취미',
  '준비',
  '마무리',
  '동아리',
  '스터디',
  '파티',
  '커피',
  '에세이',
  '서베이',
  '트레이',
  '플레이',
  '원데이',
  '투데이',
  '아이디',
  '카피',
  '정리',
  '글쓰기',
  '일기',
  '분기',
  '초기',
  '후기',
  '정기',
  '반기',
  '달리기',
  '걷기',
  '회고',
  '보고',
  '참고',
  '광고',
  '원고',
  '재고',
  '로고',
  '시나리오',
  '오디오',
  '비디오',
  '스튜디오',
  '인프라',
  '요가',
  '평가',
  '휴가',
  '추가',
  '증가',
  '물가',
  '단가',
  '전문가',
  '작곡가',
  '가을',
  '겨울',
  '노을',
  '하늘',
  '마을',
  '완성도',
  '중요도',
  '인지도',
  '해상도',
  '정확도',
  '속도',
  '온도',
  '제도',
  '연도',
  '년도',
  '마이크로',
  '제로',
  '히어로',
  '메트로',
  '워크플로',
  '플로우',
  '결과',
  '성과',
  '교과',
  '학과',
  '치과',
  '내과',
  '외과',
  '피부과',
  '소아과',
  '통과',
  '초과',
  '고민',
  '디자인',
  '핸들',
  '캔들',
  '번들',
  '모델',
  '미들',
  '두들',
  '허들',
  '모듈',
  '테이블',
  '채널',
  '패널',
  '터널',
  '서울',
  '경기도',
  '강원도',
  '제주도',
  '충청남도',
  '충청북도',
  '전라남도',
  '전라북도',
  '경상남도',
  '경상북도',
  '한반도',
  '독도',
  '울릉도',
  '카이로',
  '도쿄',
  '교토',
  '추출기',
  '변환기',
  '생성기',
  '분석기',
  '기기',
  '이야기',
  '분위기',
  '가게',
  '무게',
  '설계',
  '문서',
  '보고서',
  '개요',
  '바다',
  '은행',
]);

// 해시태그로 가치가 낮은 시간/수량/범용 동사성 불용어를 걸러내요.
const NOISE_WORDS = new Set([
  '오늘',
  '내일',
  '모레',
  '어제',
  '금일',
  '익일',
  '이번',
  '다음',
  '지난',
  '올해',
  '내년',
  '작년',
  '지난해',
  '이달',
  '위해',
  '통해',
  '대해',
  '또한',
  '한편',
  '있다',
  '없다',
  '특히',
  '이번주',
  '다음주',
  '주간',
  '월간',
  '일간',
  '매주',
  '매일',
  '매월',
  '매년',
  '평일',
  '주말',
  '연휴',
  '월요일',
  '화요일',
  '수요일',
  '목요일',
  '금요일',
  '토요일',
  '일요일',
  '오전',
  '오후',
  '아침',
  '저녁',
  '새벽',
  '밤',
  '시간',
  '분간',
  '일정',
  '예정',
  '관련',
  '대한',
  '위한',
  '통한',
  '관한',
  '및',
  '또는',
  '그리고',
  '혹은',
  '등',
  '등을',
  '에서',
  '까지',
  '부터',
  '작성',
  '점검',
  '확인',
  '준비',
  '정리',
  '진행',
  '완료',
  '검토',
  '추가',
  '수정',
  '삭제',
  '변경',
  '공유',
  '처리',
  '생성',
  '구현',
  '작업',
  '제출',
  '보내기',
  '마무리',
  '방문',
  '예약',
  '풀기',
  '체크',
  '범위',
  '중간',
  '하기',
  '해보기',
  '잡기',
  '보기',
  '쓰기',
  '만들기',
  '찾기',
  '고치기',
  '개선',
  '최종',
  '전체',
  '기본',
  '간단',
  '신규',
  '기존',
  '초안',
  '리스트',
  '목록',
  '내용',
  '항목',
  '부분',
  '사항',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'todo',
  'task',
  'check',
  'update',
  'fix',
  'make',
  'add',
  'list',
  'draft',
  'today',
  'tomorrow',
  '정기',
  '비정기',
  '임시',
  '수시',
  '긴급',
  '필수',
  '선택',
  '상시',
  '마감',
  '예상',
  '실제',
]);

// 중심 주제 명사 대신 수식어나 일반적인 보조 역할을 하는 단어는 낮은 추출 강도에서 우선순위를 낮춰요.
const WEAK_MODIFIER_WORDS = new Set([
  '자료',
  '기록',
  '안건',
  '단어',
  '암기',
  '식사',
  '상체',
  '하체',
  '전신',
  '유산소',
  '기초',
  '심화',
  '실전',
  '연습',
  '문제',
  '풀이',
  '요약',
  '피드백',
  '세션',
  '루틴',
  '패턴',
  '방식',
  '이슈',
  '문서',
  '파일',
  '메모',
  '노트',
  '계획',
  '목표',
  '방향',
  '상태',
  '현황',
  '관리',
  '운영',
  '지원',
  '대응',
  '안내',
  '요청',
  '리허설',
]);

const VERBAL_NOMINALIZER_SUFFIXES = [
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
  '받기',
] as const;

// 2글자 이상 한국어 용언/서술어·관형형 어미만 제한적으로 제외해 명사 오차단 없이 서술어 누수를 막아요.
const PREDICATE_ENDING_SUFFIXES = [
  '습니다',
  '했어요',
  '해요',
  '돼요',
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
  '밝혔다',
  '전했다',
  '말했다',
  '열렸다',
  '받았다',
  '보인다',
  '나온다',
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
  '나요',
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
  '지만',
  '는데',
  '니까',
  '도록',
  '면서',
  '하게',
  '되게',
  '스럽게',
  '롭게',
  '으며',
  '하며',
  '들며',
  '보며',
  '쓰며',
  '이며',
  '다는',
  '다고',
] as const;

const SAFE_HAN_NOUN_ENDINGS = [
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
  '요한',
  '방한',
  '내한',
  '극한',
  '혹한',
  '소한',
] as const;

const ONE_CHAR_BOUND_OR_NOUN = new Set([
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
  '맛',
  '씨',
  '편',
  '등',
  '측',
  '뒤',
  '앞',
  '속',
  '안',
  '밖',
  '위',
  '명',
  '개',
  '건',
  '차',
  '회',
  '번',
]);

const EXTRA_PROSE_NOISE_WORDS = new Set([
  '뽑기',
  '적기',
  '넣기',
  '나누기',
  '바꾸기',
  '고르기',
  '채우기',
  '비우기',
  '남기기',
  '읽기',
  '배우기',
  '다루기',
  '늦게',
  '빠르게',
  '쉽게',
  '짧게',
  '길게',
  '크게',
  '작게',
  '다르게',
  '함께',
  '배운',
  '남은',
  '짧은',
  '애매한',
  '잘된',
  '바꿀',
  '나눌',
  '읽을',
  '공유할',
  '연결된',
  '우리',
  '무엇',
  '먼저',
  '끝까지',
  '자동',
  '여부',
  '옆으',
  '넣어요',
  '돼요',
  '보는',
  '넘겨',
  '와서',
  '만들며',
  '참석자',
  '서지',
  '정보',
  '제목',
  '본문',
  '도입',
  '도입부',
  '서론',
  '본론',
  '결론',
]);

// 한국어 어말 조사/어미 목록이에요 (긴 접미사부터 먼저 검사해요).
const MULTI_JOSA_SUFFIXES = [
  '에서는',
  '에서도',
  '으로는',
  '으로도',
  '에게는',
  '에게도',
  '한테는',
  '한테도',
  '부터는',
  '까지는',
  '께서는',
  '께서도',
  '이라는',
  '이라고',
  '이라며',
  '이라면',
  '이지만',
  '으로서',
  '으로써',
  '이랑도',
  '에게서',
  '한테서',
  '에서의',
  '까지의',
  '부터의',
  '으로의',
  '에서',
  '으로',
  '부터',
  '까지',
  '처럼',
  '에게',
  '한테',
  '이랑',
  '하고',
  '이며',
  '에는',
  '에도',
  '보다',
  '마다',
  '과의',
  '와의',
  '로의',
  '랑도',
  '에선',
  '으론',
  '이란',
  '라는',
  '라고',
  '라며',
  '라면',
  '께서',
  '조차',
  '마저',
  '밖에',
  '만큼',
  '대로',
  '이나',
  '로서',
  '로써',
];

const SINGLE_JOSA_SUFFIXES = [
  '을',
  '를',
  '이',
  '가',
  '은',
  '는',
  '에',
  '의',
  '로',
  '와',
  '과',
  '도',
  '만',
  '랑',
];

// 자주 함께 쓰여 의미를 이루는 2단어 복합 키워드 규칙이에요.
const COMPOUND_RULES: readonly (readonly [string, string, string])[] = [
  ['react', 'native', 'react_native'],
  ['코드', '리뷰', '코드리뷰'],
  ['pr', '리뷰', '코드리뷰'],
  ['성능', '최적화', '성능최적화'],
  ['디자인', '시스템', '디자인시스템'],
  ['ui', 'ux', 'ui_ux'],
  ['ux', 'ui', 'ui_ux'],
  ['유저', '인터뷰', '유저인터뷰'],
  ['사용자', '테스트', '사용성테스트'],
  ['데이터', '분석', '데이터분석'],
  ['다크', '모드', '다크모드'],
  ['학습', '일지', '학습일지'],
  ['데모', '시나리오', '데모'],
  ['중간', '발표', '중간발표'],
  ['중간', '고사', '중간고사'],
  ['기말', '고사', '기말고사'],
  ['코딩', '테스트', '코딩테스트'],
  ['페어', '코딩', '페어코딩'],
  ['바이브', '코딩', '바이브코딩'],
  ['논문', '리뷰', '논문리뷰'],
  ['가상', '메모리', '가상메모리'],
  ['페이지', '교체', '페이지교체'],
  ['맛집', '리뷰', '맛집리뷰'],
  ['여행', '기록', '여행기록'],
  ['클린', '아키텍처', '클린아키텍처'],
  ['지식', '그래프', '지식그래프'],
  ['신경망', '그래프', '신경망그래프'],
  ['코어', '운동', '코어운동'],
  ['근력', '운동', '근력운동'],
  ['기술', '면접', '기술면접'],
  ['기말', '발표', '기말발표'],
  ['최종', '발표', '최종발표'],
  ['단위', '테스트', '단위테스트'],
  ['통합', '테스트', '통합테스트'],
  ['캡스톤', '디자인', '캡스톤디자인'],
];

// 도메인별 대표 상위 태그 추론 규칙이에요.
interface DomainFacetRule {
  tag: string;
  keywords: readonly string[];
  minScore: number;
}

const DOMAIN_FACET_RULES: readonly DomainFacetRule[] = [
  {
    tag: '학업',
    keywords: [
      '과제',
      '숙제',
      '레포트',
      '리포트',
      '보고서',
      '시험',
      '중간고사',
      '기말고사',
      '퀴즈',
      '모의고사',
      '토익',
      '토플',
      '오픽',
      '영어',
      '알고리즘',
      '데이터베이스',
      '운영체제',
      '복습',
      '예습',
      '실험',
      '강의',
      '논문',
    ],
    minScore: 1.35,
  },
  {
    tag: '개발',
    keywords: [
      'api',
      '서버',
      '구현',
      '코드',
      '코드리뷰',
      '리팩터링',
      '리팩토링',
      '디버깅',
      '버그',
      '디버그',
      '프론트',
      '프론트엔드',
      '백엔드',
      '코딩',
      'db',
      'sql',
      'expo',
      'react_native',
    ],
    minScore: 1.4,
  },
  {
    tag: '백엔드',
    keywords: [
      'api',
      '서버',
      'db',
      'sql',
      '마이그레이션',
      '쿼리',
      'supabase',
      'postgres',
      '스토리지',
      '인증',
    ],
    minScore: 1.5,
  },
  {
    tag: '배포',
    keywords: ['배포', '스테이지', '릴리즈', '빌드', '프로덕션', '런칭'],
    minScore: 1.6,
  },
  {
    tag: '디자인',
    keywords: [
      'ui',
      'ux',
      'ui_ux',
      '피그마',
      '시안',
      '컴포넌트',
      '스타일',
      '디자인시스템',
      '레이아웃',
      '스토리보드',
      '브랜딩',
    ],
    minScore: 1.5,
  },
  {
    tag: '테스트',
    keywords: ['테스트', 'qa', '체크리스트', '검증', '회귀', '버그'],
    minScore: 1.4,
  },
  {
    tag: '회의',
    keywords: ['회의', '미팅', '스탠드업', '싱크', '면담', '면접', '협의', '주간회의'],
    minScore: 1.6,
  },
  {
    tag: '기획',
    keywords: ['기획', '로드맵', '스펙', '요구사항', '제안서', '스토리보드', '제품'],
    minScore: 1.4,
  },
  {
    tag: '발표',
    keywords: [
      '발표',
      '프레젠테이션',
      '피피티',
      'ppt',
      '기말발표',
      '최종발표',
      '슬라이드',
      '데모',
      '피칭',
      '중간발표',
    ],
    minScore: 1.5,
  },
  {
    tag: '스터디',
    keywords: [
      '스터디',
      '공부',
      '학습',
      '학습일지',
      '강의',
      '세미나',
      '알고리즘',
      '코딩테스트',
      '독서',
      '논문',
    ],
    minScore: 1.5,
  },
  {
    tag: '회고',
    keywords: ['회고', '학습일지', '복기', '회고록'],
    minScore: 1.5,
  },
  {
    tag: '운동',
    keywords: [
      '운동',
      '러닝',
      '달리기',
      '헬스',
      '헬스장',
      '근력',
      '웨이트',
      '클라이밍',
      '자전거',
      '코어운동',
      '근력운동',
      '요가',
      '필라테스',
      '수영',
      '스트레칭',
      '등산',
      '산책',
      '조깅',
    ],
    minScore: 1.6,
  },
  {
    tag: '건강',
    keywords: ['건강', '운동', '러닝', '스트레칭', '요가', '병원', '치과', '검진', '영양'],
    minScore: 1.3,
  },
  {
    tag: '일상',
    keywords: [
      '장보기',
      '쇼핑',
      '청소',
      '세탁',
      '은행',
      '이사',
      '여행',
      '약속',
      '생일',
      '식사',
      '카페',
    ],
    minScore: 1.3,
  },
];

// 일정에서 핵심 주제를 대변하는 도메인 앵커 키워드는 약한 수식어보다 우선 점수를 받아요.
const DOMAIN_ANCHOR_WORDS = new Set<string>([
  ...DOMAIN_FACET_RULES.flatMap((rule) => [rule.tag, ...rule.keywords]),
  ...COMPOUND_RULES.map(([, , compound]) => compound),
  '점심',
  '브런치',
  '카페',
  '커피',
  '치과',
  '병원',
  '내과',
  '검진',
  '진료',
  '토익',
  '영어',
  '수학',
  '프로젝트',
  '캡스톤',
  '고객사',
  '도서관',
  '한강',
  '헬스장',
  '리팩터링',
  '리팩토링',
  '프레젠테이션',
  '기말고사',
  '중간고사',
  '중간발표',
]);

/** 입력 문자열을 `#소문자_태그` 형태로 정규화해요. 유효하지 않으면 빈 문자열을 돌려줘요. */
export function normalizeHashtag(raw: string): string {
  const withoutHashes = raw.trim().replace(/^#+/, '').replace(/#+$/g, '');
  if (!withoutHashes) return '';
  const cleaned = withoutHashes
    .replace(/\s+/g, '_')
    .replace(/[^0-9A-Za-z가-힣_]/g, '')
    .toLowerCase();
  if (!cleaned || cleaned.length < 2) return '';
  if (PURE_NUMBER_RE.test(cleaned)) return '';
  return `#${cleaned}`;
}

/** 제목에서 명시적인 `#해시태그` 토큰을 추출하고, 태그가 빠진 깔끔한 제목을 돌려줘요. */
export function stripInlineHashtags(title: string): { cleanTitle: string; tags: string[] } {
  const tags: string[] = [];
  const seen = new Set<string>();

  for (const match of title.matchAll(EXPLICIT_HASHTAG_RE)) {
    const normalized = normalizeHashtag(match[1]);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      tags.push(normalized);
    }
  }

  const stripped = title
    .replace(EXPLICIT_HASHTAG_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    cleanTitle: stripped || title.trim(),
    tags,
  };
}

function getHangulBatchim(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return -1;
  return (code - 0xac00) % 28;
}

function isBatchimCompatibleJosa(prevChar: string, suffix: string): boolean {
  const batchim = getHangulBatchim(prevChar);
  if (batchim < 0) return true;
  if (suffix === '을' || suffix === '은' || suffix === '이' || suffix === '과') {
    return batchim > 0;
  }
  if (suffix === '를' || suffix === '는' || suffix === '가' || suffix === '와') {
    return batchim === 0;
  }
  if (suffix === '로') {
    return batchim === 0 || batchim === 8;
  }
  return true;
}

const SAFE_HAE_NOUN_ENDINGS = [
  '지중해',
  '중국해',
  '발트해',
  '카리브해',
  '아라비아해',
  '베링해',
  '에게해',
  '재해',
  '피해',
  '침해',
  '방해',
  '이해',
  '오해',
  '손해',
  '항해',
  '견해',
  '수해',
  '심해',
  '근해',
  '연해',
] as const;

function isPredicateToken(token: string): boolean {
  if (token.length < 3 || PROTECTED_WORDS.has(token)) return false;
  for (const ending of PREDICATE_ENDING_SUFFIXES) {
    if (token.endsWith(ending)) return true;
  }
  if (/^[가-힣]+$/.test(token)) {
    // 3글자 이상 `-해` 축약 서술어(예: 비교해, 정리해, 확인해)는 명사 어말 `-해`(지중해/자연재해)를 제외하고 차단해요.
    if (
      token.endsWith('해') &&
      !SAFE_HAE_NOUN_ENDINGS.some((nounEnd) => token.endsWith(nounEnd) && !token.endsWith('해해'))
    ) {
      return true;
    }
    // 3글자 이상 관형형 `-된`, `-한`(예: 공개된, 서명한, 거부한)을 안전 명사(북한/제한/권한 등) 제외 후 차단해요.
    if (token.endsWith('된')) return true;
    if (
      token.endsWith('한') &&
      !SAFE_HAN_NOUN_ENDINGS.some((nounEnd) => token.endsWith(nounEnd))
    ) {
      return true;
    }
  }
  return false;
}

function stemKoreanToken(rawToken: string): string {
  let token = rawToken.trim().toLowerCase();
  if (!token) return '';
  if (ENGLISH_WORD_RE.test(token)) {
    return token.replace(/^[-_]+|[-_]+$/g, '');
  }

  token = token.replace(/[^0-9A-Za-z가-힣_]/g, '');
  if (!token || PROTECTED_WORDS.has(token)) return token;
  if (EXTRA_PROSE_NOISE_WORDS.has(token)) return '';

  // 2글자 이상 용언/서술어·관형형 어미를 조사 분리 전 먼저 검사해요.
  if (isPredicateToken(token)) return '';

  // 먼저 긴 복합 조사 접미사를 떼어내요. 이미 제거했으면 1음절 조사 이중 절단(예: 카이로에서 -> #카이)을 막아요.
  let strippedMultiJosa = false;
  for (const suffix of MULTI_JOSA_SUFFIXES) {
    if (token.endsWith(suffix)) {
      const stem = token.slice(0, token.length - suffix.length);
      if (stem.length >= 2 && !PROTECTED_WORDS.has(token)) {
        token = stem;
        strippedMultiJosa = true;
        break;
      }
      if (stem.length === 1 && ONE_CHAR_BOUND_OR_NOUN.has(stem)) {
        return '';
      }
    }
  }

  // 한국어 동사성 명사화 접미사(`-하기`, `-어보기` 등)를 떼어내 핵심 행위/대상을 살리고 1글자 잔여 어간은 버려요.
  if (!PROTECTED_WORDS.has(token)) {
    for (const suffix of VERBAL_NOMINALIZER_SUFFIXES) {
      if (token.endsWith(suffix)) {
        const stem = token.slice(0, token.length - suffix.length);
        if (stem.length >= 2) {
          token = stem;
          break;
        }
        return '';
      }
    }
  }

  // 2글자 `[1글자 명사/의존명사 + 조사]` 패턴(예: 앱을, 것을, 글을)은 받침 일치 여부를 확인해 걸러내요.
  if (token.length === 2 && !PROTECTED_WORDS.has(token)) {
    const first = token[0];
    const second = token[1];
    if (
      (second === '을' || second === '은' || second === '를' || second === '는') &&
      isBatchimCompatibleJosa(first, second)
    ) {
      return '';
    }
    if (
      ONE_CHAR_BOUND_OR_NOUN.has(first) &&
      SINGLE_JOSA_SUFFIXES.includes(second) &&
      isBatchimCompatibleJosa(first, second)
    ) {
      return '';
    }
  }

  // 1음절 조사를 받침 일치 조건과 함께 떼어내되, 복합 조사를 이미 떼었거나 `-주의/-대로/-도로` 명사는 보호해요.
  if (
    !strippedMultiJosa &&
    !PROTECTED_WORDS.has(token) &&
    !token.endsWith('주의') &&
    !token.endsWith('대로') &&
    !token.endsWith('도로')
  ) {
    for (const suffix of SINGLE_JOSA_SUFFIXES) {
      if (token.endsWith(suffix)) {
        const stem = token.slice(0, token.length - suffix.length);
        if (stem.length >= 2 && isBatchimCompatibleJosa(stem[stem.length - 1], suffix)) {
          token = stem;
          break;
        }
      }
    }
  }

  // 4글자 순한글 인명 호칭 `-씨`(예: 전재국씨 -> 전재국)를 정리하고 3글자 명사(엠비씨/아저씨)는 보호해요.
  if (token.length === 4 && token.endsWith('씨') && /^[가-힣]{4}$/.test(token)) {
    token = token.slice(0, 3);
  }

  // 복수 접미사 `-들`을 정리해요 (예: 팀원들 -> 팀원).
  if (token.endsWith('들') && !PROTECTED_WORDS.has(token)) {
    const stem = token.slice(0, -1);
    if (stem.length >= 2) {
      token = stem;
    }
  }

  // 조사 분리 후 드러난 서술어(예: 감원한다는 -> 감원한다)를 한 번 더 차단해요.
  if (isPredicateToken(token)) return '';
  if (EXTRA_PROSE_NOISE_WORDS.has(token)) return '';
  return token;
}

function isNoiseToken(token: string): boolean {
  if (!token || token.length < 2) return true;
  if (PURE_NUMBER_RE.test(token)) return true;
  if (NUMERIC_UNIT_RE.test(token)) return true;
  if (NOISE_WORDS.has(token) || EXTRA_PROSE_NOISE_WORDS.has(token)) return true;
  // 숫자+영문이 아닌 숫자+한글 조사 패턴(예: 12일에 -> 12일)을 추가 차단해요.
  if (/^\d+[가-힣]+$/.test(token)) return true;
  return false;
}

function hasCaseOrMixedScriptSignal(raw: string): boolean {
  const cleaned = raw.replace(/[^0-9A-Za-z가-힣]/g, '');
  if (cleaned.length < 2) return false;
  if (/[A-Z]{2,}/.test(cleaned)) return true;
  if (/[A-Z]/.test(cleaned) && /[a-z0-9]/.test(cleaned)) return true;
  if (/[A-Za-z]/.test(cleaned) && /[가-힣0-9]/.test(cleaned)) return true;
  return false;
}

function tokenizeCleanText(cleanTitle: string): {
  phrases: string[][];
  allTokens: string[];
  compounds: { tag: string; parts: [string, string] }[];
  caseSignalTokens: Set<string>;
} {
  // 접속 조사 `와`/`과`/`및`은 구(phrase) 구분자로 취급해 공동 출현 응집도를 정교하게 계산해요.
  const preSplit = cleanTitle
    .replace(CHUNK_SPLIT_RE, ' | ')
    .replace(/\s+(?:및|또는|혹은|와|과)\s+/g, ' | ');

  const rawChunks = preSplit.split('|');
  const phrases: string[][] = [];
  const allTokens: string[] = [];
  const compounds: { tag: string; parts: [string, string] }[] = [];
  const seenCompounds = new Set<string>();
  const caseSignalTokens = new Set<string>();

  for (const chunk of rawChunks) {
    const rawWords = chunk
      .trim()
      .split(/\s+/)
      .flatMap((part) => part.split(TOKEN_SPLIT_RE))
      .filter(Boolean);

    let currentPhrase: string[] = [];
    const chunkRawStemmed: string[] = [];

    for (const raw of rawWords) {
      const stemmed = stemKoreanToken(raw);
      if (stemmed) {
        chunkRawStemmed.push(stemmed);
        if (hasCaseOrMixedScriptSignal(raw)) {
          caseSignalTokens.add(stemmed);
        }
      }
      if (isNoiseToken(stemmed)) {
        if (currentPhrase.length > 0) {
          phrases.push(currentPhrase);
          currentPhrase = [];
        }
        continue;
      }
      currentPhrase.push(stemmed);
      allTokens.push(stemmed);
    }

    if (currentPhrase.length > 0) {
      phrases.push(currentPhrase);
    }

    // 불용어로 걸러지기 전 원형 어간 쌍으로도 복합 키워드(예: 중간 + 발표 -> 중간발표)를 탐지해요.
    for (let i = 0; i < chunkRawStemmed.length - 1; i += 1) {
      const first = chunkRawStemmed[i];
      const second = chunkRawStemmed[i + 1];
      for (const [left, right, compound] of COMPOUND_RULES) {
        if (first === left && second === right && !seenCompounds.has(compound)) {
          seenCompounds.add(compound);
          compounds.push({ tag: compound, parts: [left, right] });
        }
      }
    }
  }

  return { phrases, allTokens, compounds, caseSignalTokens };
}

/** 대역통과형 BM25 포화 재출현 × Smooth-IDF 점수로 중빈도 핵심 주제를 살리고 거대 허브 쏠림을 억제해요. */
function computeBm25CorpusDelta(
  df: number,
  corpusSize: number,
  corpusDocCount: number | undefined,
  scale: number,
): number {
  if (df <= 1) return 0;
  if (!corpusDocCount && corpusSize < 30) {
    return Math.min(scale * 1.75, Math.log1p(df) * (scale * 0.74));
  }
  const nDocs = Math.max(corpusDocCount ?? Math.max(corpusSize * 0.4, 10), df + 1);
  const logDf = Math.log1p(df);
  const satTf = (2.2 * logDf) / (logDf + 1.2);
  const idfDen = Math.log(1 + (nDocs + 0.5) / 0.5);
  const idfNorm =
    idfDen > 0 ? Math.log(1 + (nDocs - df + 0.5) / (df + 0.5)) / idfDen : 0.5;
  return satTf * Math.max(0.08, idfNorm) * scale;
}

/** 제목이나 태그 목록 모음에서 태그별 등장 빈도를 집계해 추천 점수 보정에 사용해요. */
export function buildCorpusFrequency(
  items: readonly (string | { title: string; tags?: readonly string[] })[],
): Map<string, number> {
  const counts = new Map<string, number>();

  const bump = (rawTag: string) => {
    const normalized = normalizeHashtag(rawTag);
    if (!normalized) return;
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  };

  for (const item of items) {
    const title = typeof item === 'string' ? item : item.title;
    const explicitTags = typeof item === 'string' ? undefined : item.tags;

    const { cleanTitle, tags } = stripInlineHashtags(title);
    for (const tag of tags) bump(tag);
    if (explicitTags) {
      for (const tag of explicitTags) bump(tag);
    }

    // 태그 없는 순수 제목에서도 핵심 명사 빈도를 함께 반영해 반복 주제를 포착해요.
    const { allTokens } = tokenizeCleanText(
      cleanTitle === title.trim() && tags.length > 0 ? '' : cleanTitle,
    );
    const seenInItem = new Set<string>();
    for (const token of allTokens) {
      const tag = normalizeHashtag(token);
      if (!tag || seenInItem.has(tag)) continue;
      seenInItem.add(tag);
      bump(tag);
    }
  }

  return counts;
}

/**
 * 자연어 일정/할 일 제목에서 내부 해시태그를 자동 추출해요.
 * 1) 명시적 `#태그` 우선 수집
 * 2) 한국어 조사 어간 분리 + 불용어/시간/수치 필터 + 복합 명사 결합
 * 3) RAKE(deg/freq) + 사용자 카테고리 선호 태그 + 코퍼스 빈도 + 도메인 패싯 보정
 * 4) 복합 태그 선택 시 중복 하위 토큰 제거
 */
export function extractAutoHashtags(title: string, options: AutoTagOptions = {}): string[] {
  const level = normalizeTagExtractionLevel(options.level ?? DEFAULT_TAG_EXTRACTION_LEVEL);
  const cfg = TAG_LEVEL_CONFIG[level];
  const maxTags = Math.max(1, options.maxTags ?? cfg.maxTags);
  const { cleanTitle, tags: explicitTags } = stripInlineHashtags(title);

  // 제목 전체가 `#태그`만으로 구성된 경우에는 명시적 태그만 돌려줘요.
  const onlyExplicit =
    explicitTags.length > 0 && cleanTitle === title.trim() && title.trim().startsWith('#');
  if (onlyExplicit) {
    return explicitTags.slice(0, maxTags);
  }

  const preferredSet = new Set<string>();
  const preferredKeywords = new Map<string, string>();
  if (options.preferredTags) {
    for (const rawPref of options.preferredTags) {
      const normalized = normalizeHashtag(rawPref);
      if (normalized) {
        preferredSet.add(normalized);
        preferredKeywords.set(normalized.slice(1), normalized);
      }
    }
  }

  const { phrases, allTokens, compounds, caseSignalTokens } = tokenizeCleanText(cleanTitle);
  const freq = new Map<string, number>();
  const maxPhraseLen = new Map<string, number>();
  const firstIndex = new Map<string, number>();

  for (let i = 0; i < allTokens.length; i += 1) {
    const token = allTokens[i];
    if (!firstIndex.has(token)) firstIndex.set(token, i);
  }

  for (const phrase of phrases) {
    const phraseLen = phrase.length;
    for (const token of phrase) {
      freq.set(token, (freq.get(token) ?? 0) + 1);
      if (phraseLen > (maxPhraseLen.get(token) ?? 0)) {
        maxPhraseLen.set(token, phraseLen);
      }
    }
  }

  const candidateScores = new Map<string, number>();
  const compoundPartsByTag = new Map<string, [string, string]>();

  const bumpScore = (rawKey: string, delta: number) => {
    const normalized = normalizeHashtag(rawKey);
    if (!normalized) return;
    const key = normalized.slice(1);
    candidateScores.set(key, (candidateScores.get(key) ?? 0) + delta);
  };

  for (const [token, tokenFreq] of freq.entries()) {
    const posIdx = firstIndex.get(token) ?? 0;
    // 무상한 RAKE 장문 역전을 막기 위해 상한 응집도 + 로그 빈도 + YAKE 로그 위치 + 대소문자/약어 신호를 결합해요.
    const cappedCohesion = 1.0 + 0.35 * Math.log2(Math.min(maxPhraseLen.get(token) ?? 1, 3));
    const tfScore = 0.75 * Math.log1p(tokenFreq);
    const posScore = 0.55 / Math.log2(posIdx + 2);
    const caseBonus = caseSignalTokens.has(token) ? 0.3 : 0;
    const morphBonus = token.length >= 3 && token.length <= 7 && /^[가-힣]+$/.test(token) ? 0.06 : 0;
    let score = cappedCohesion + tfScore + posScore + caseBonus + morphBonus;
    if (DOMAIN_ANCHOR_WORDS.has(token)) {
      score += 0.35;
    }
    if (WEAK_MODIFIER_WORDS.has(token) && !preferredSet.has(`#${token}`)) {
      const weakPenalty = level <= 2 ? 1.25 : level === 3 ? 0.65 : 0.15;
      score -= weakPenalty;
    }

    const asTag = `#${token}`;
    if (preferredSet.has(asTag)) {
      score += 2.5;
    }
    const corpusCount = options.corpusFreq?.get(asTag) ?? 0;
    if (corpusCount > 1) {
      score += computeBm25CorpusDelta(
        corpusCount,
        options.corpusFreq?.size ?? 0,
        options.corpusDocCount,
        1.15,
      );
    }

    bumpScore(token, score);
  }

  // 복합어 후보에는 높은 결합 점수를 부여해요.
  for (const compound of compounds) {
    compoundPartsByTag.set(compound.tag, compound.parts);
    const asTag = `#${compound.tag}`;
    let compoundScore = 3.2;
    if (preferredSet.has(asTag)) compoundScore += 2.0;
    const corpusCount = options.corpusFreq?.get(asTag) ?? 0;
    if (corpusCount > 1) {
      compoundScore += computeBm25CorpusDelta(
        corpusCount,
        options.corpusFreq?.size ?? 0,
        options.corpusDocCount,
        0.95,
      );
    }
    bumpScore(compound.tag, compoundScore);
  }

  // 추출 강도에 따라 도메인 패싯 추론 적용 폭을 조절해요 (1단계는 원문 키워드만 유지).
  const tokenSet = new Set([...allTokens, ...compounds.map((c) => c.tag)]);
  if (level >= 2) {
    for (const rule of DOMAIN_FACET_RULES) {
      let hits = 0;
      for (const kw of rule.keywords) {
        if (tokenSet.has(kw)) hits += 1;
      }
      const allowFacet = hits > 0 && (level === 2 ? hits >= 2 || allTokens.length <= 1 : true);
      if (allowFacet) {
        let facetScore = rule.minScore + (hits - 1) * 0.45 + (level >= 4 ? 0.35 : 0);
        const asTag = `#${rule.tag}`;
        if (preferredSet.has(asTag)) facetScore += 1.5;
        const corpusCount = options.corpusFreq?.get(asTag) ?? 0;
        if (corpusCount > 1) facetScore += Math.min(1.2, Math.log1p(corpusCount) * 0.5);
        bumpScore(rule.tag, facetScore);
      }
    }
  }

  // 사용자 선호 태그와 부분 문자열이 겹치면 가산점을 줘요.
  for (const [prefKey] of preferredKeywords.entries()) {
    for (const token of allTokens) {
      if (token !== prefKey && (token.includes(prefKey) || prefKey.includes(token))) {
        bumpScore(prefKey, 1.8);
      }
    }
  }

  const rankedEntries = [...candidateScores.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0], 'ko');
  });
  const ranked = rankedEntries.map(([key]) => key);

  const result: string[] = [];
  const usedTags = new Set<string>();
  const suppressedTokens = new Set<string>();
  const suppressSubTokens = level < 5;

  for (const explicit of explicitTags) {
    if (result.length >= maxTags) break;
    if (!usedTags.has(explicit)) {
      usedTags.add(explicit);
      result.push(explicit);
      if (suppressSubTokens) {
        const parts = compoundPartsByTag.get(explicit.slice(1));
        if (parts) {
          suppressedTokens.add(parts[0]);
          suppressedTokens.add(parts[1]);
        }
      }
    }
  }

  // 먼저 복합어 선택으로 가려질 하위 토큰 집합을 고득점 순서로 결정해요 (5단계에서는 하위 단어도 보존).
  const chosenCompoundParts = new Set<string>();
  if (suppressSubTokens) {
    for (const key of ranked) {
      if (result.length + chosenCompoundParts.size / 2 >= maxTags + 2) break;
      const parts = compoundPartsByTag.get(key);
      if (parts) {
        chosenCompoundParts.add(parts[0]);
        chosenCompoundParts.add(parts[1]);
      }
    }
  }

  for (const [key, score] of rankedEntries) {
    if (result.length >= maxTags) break;
    const tag = normalizeHashtag(key);
    if (!tag || usedTags.has(tag)) continue;

    // 이미 선택되거나 상위 복합어에 흡수된 단일 하위 토큰은 중복을 줄이기 위해 건너뛰어요.
    if (
      suppressSubTokens &&
      (suppressedTokens.has(key) || (chosenCompoundParts.has(key) && !preferredSet.has(tag)))
    ) {
      continue;
    }

    // 설정된 추출 강도 기준 점수 미만은 제외하되, 0개가 되지 않게 최상위 1개는 허용해요.
    if (score < cfg.minScore && result.length > 0) {
      continue;
    }

    usedTags.add(tag);
    result.push(tag);
    if (suppressSubTokens) {
      const parts = compoundPartsByTag.get(key);
      if (parts) {
        suppressedTokens.add(parts[0]);
        suppressedTokens.add(parts[1]);
      }
    }
  }

  const runtime = hdcAutoTagRuntime;
  if (!runtime) {
    return result;
  }
  const hdcCfg = options.hdcConfig ?? runtime.getActiveConfig();
  const useHdcWordSplit = Boolean(hdcCfg.enabled && hdcCfg.wordSplit);
  const useHdcExtract = Boolean(hdcCfg.enabled && hdcCfg.hashtagExtract);

  if (!useHdcWordSplit && !useHdcExtract) {
    return result;
  }

  let finalTags = result;

  if (useHdcWordSplit) {
    const explicitSet = new Set(explicitTags);
    const deduped: string[] = [];
    const seen = new Set<string>();
    const sourceTags =
      hdcCfg.mode === 'pure-hdc'
        ? [
            ...explicitTags,
            ...runtime
              .splitWordsWithPureHdc(cleanTitle)
              .map((w) => normalizeHashtag(w))
              .filter(Boolean),
            ...finalTags,
          ]
        : finalTags;
    for (const tag of sourceTags) {
      const next = explicitSet.has(tag)
        ? tag
        : runtime.canonicalizeTagWithHdc(tag, {
            knownVocab: options.preferredTags,
            corpusFreq: options.corpusFreq,
            mode: hdcCfg.mode,
          }) || tag;
      if (!seen.has(next)) {
        seen.add(next);
        deduped.push(next);
      }
      if (deduped.length >= maxTags) break;
    }
    finalTags = deduped;
  }

  if (useHdcExtract) {
    const pureTokens =
      useHdcWordSplit && hdcCfg.mode === 'pure-hdc'
        ? runtime.splitWordsWithPureHdc(cleanTitle)
        : [...allTokens, ...compounds.map((c) => c.tag)];
    const candidateTokens = useHdcWordSplit
      ? pureTokens.map((tok) => {
          const canon = runtime.canonicalizeTagWithHdc(`#${tok}`, {
            knownVocab: options.preferredTags,
            corpusFreq: options.corpusFreq,
            mode: hdcCfg.mode,
          });
          return canon ? canon.slice(1) : tok;
        })
      : pureTokens;

    const enhanced = runtime.enhanceTagsWithHdcExtraction({
      title: cleanTitle,
      baseTags: finalTags,
      candidateTokens,
      maxTags,
      mode: hdcCfg.mode,
      corpusFreq: options.corpusFreq,
      preferredTags: options.preferredTags,
      prototypeModel: options.hdcPrototypeModel,
    });

    // 명시적 `#태그`는 항상 맨 앞에 보존해요.
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const tag of [...explicitTags, ...enhanced]) {
      if (merged.length >= maxTags) break;
      if (!seen.has(tag)) {
        seen.add(tag);
        merged.push(tag);
      }
    }
    finalTags = merged;
  }

  return finalTags;
}

export interface DocumentTemplateHint {
  sections?: readonly { title: string }[];
  defaultContent?: string;
  tags?: readonly string[];
}

export interface ParsedDocumentForTagging {
  title: string;
  userHeadings: string[];
  bodyLines: string[];
  inlineTags: string[];
}

const TEMPLATE_PLACEHOLDER_TAGS = new Set([
  '#메인키워드',
  '#서브키워드1',
  '#서브키워드2',
  '#관련주제',
  '#지역맛집',
  '#가게이름',
  '#대표메뉴',
  '#맛집추천',
  '#제품명',
  '#직무키워드',
  '#여행지',
  '#여행코스',
  '#여행기록',
  '#여행꿀팁',
]);

// 세션 문서 템플릿에 반복되는 구조 중제목은 주제 태그에서 제외해요.
const STRUCTURAL_HEADING_SET = new Set([
  '발행 관리',
  '발행 전 체크리스트',
  '발행 후 회고',
  '키워드와 분량 점검',
  '톤앤매너',
  '고정 댓글과 스토리',
  '링크와 지도 자리',
  '한 번에 여러 곳에',
  '표지 문구 후보',
  '사진',
  '대표 사진',
  '제목',
  '작성 정보',
  '여행 정보',
  '회의 정보',
  '학습 정보',
  '서지 정보',
  '정보',
  '도입',
  '도입부',
  '서론',
  '본문',
  '본론',
  '결론',
  '마무리',
  '마무리 인사',
  '마무리 한마디',
  '짧은 글',
  '해시태그',
  '참석자',
  '결정 사항',
  '할 일',
  '남은 질문',
  '오늘 한 일',
  '오늘의 목표',
  '한 일',
  '못 한 일',
  '못 한 일과 이유',
  '이슈와 공유할 것',
  '내일 할 일',
  '한 줄 회고',
  '회고',
  '메모',
  '문제 정의',
  '방법론',
  '실험 결과',
  '인사이트',
  '초록',
  '핵심 기여',
  '한계와 의문',
  '시간 기록',
  '숫자 결산',
  '복습',
  '핵심 원칙',
  '한 줄 철학',
  '핵심 장소',
  '여행 요약과 경비',
  '일자별 코스',
  '베스트와 꿀팁',
  '여행 꿀팁',
  '장점과 아쉬운 점',
  '총평',
  'overview',
  'summary',
  'intro',
  'introduction',
  'method',
  'methods',
  'results',
  'conclusion',
  'todo',
  'notes',
]);

// 발행·체크리스트·결산처럼 실제 주제가 아니라 관리 메타만 담긴 섹션은 본문도 제외해요.
const META_ONLY_SECTION_SET = new Set([
  '발행 관리',
  '발행 전 체크리스트',
  '발행 후 회고',
  '키워드와 분량 점검',
  '톤앤매너',
  '고정 댓글과 스토리',
  '링크와 지도 자리',
  '한 번에 여러 곳에',
  '표지 문구 후보',
  '사진',
  '대표 사진',
  '마무리 인사',
  '마무리 한마디',
  '시간 기록',
  '숫자 결산',
]);

const STRUCTURAL_SLOT_HEADING_RE =
  /^(?:본론|안건|메뉴|장소|후보|원칙|차이|장점|단점|핵심\s*기능|섹션|파트|사진|카드)\s*\d*$|^\d+\s*일\s*차$/i;

const KNOWN_FIELD_KEYS = new Set([
  '제목',
  '상태',
  '발행 플랫폼',
  '발행 url',
  '작성일',
  '카테고리',
  '메인 키워드',
  '서브 키워드',
  '공개 설정',
  '참석자',
  '담당',
  '담당자',
  '마감',
  '날짜',
  '일시',
  '장소',
  '할 일',
  '못 한 일',
  '이유',
  '저자',
  '연도',
  '출판',
  '출처',
  '키워드',
  '컨디션',
  '총 시간',
  '목표',
  '1일',
  '3일',
  '7일',
  '14일',
  '30일',
  '대형 태그',
  '중형 태그',
  '소형 태그',
]);

const GUIDANCE_QUOTE_END_RE =
  /(?:적어요|써요|넣어요|알려\s*줘요|확인해요|남겨\s*주세요|부탁드려요|권해요|붙여요|뽑아\s*둬요|골라요|돼요|쌓여요|보여요)\.?$/;
const PLACEHOLDER_PAREN_RE =
  /\([^()\n]{1,42}(?:적기|입력|작성|기입|넣기|쓰기|선택|기재|표기|예시)\)/g;
const PLACEHOLDER_BRACKET_RE =
  /\[[^[\]\n]{1,42}(?:적기|입력|작성|예시|출처\s*필요)\]/g;
const HEX_COLOR_TAG_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const STUDY_DATA_FENCES = new Set(['복습', '할일']);
const STUDY_SKIP_FENCES = new Set(['시간', '결산']);

function normalizeHeadingText(raw: string): string {
  return raw
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/:+\s*$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function isStructuralHeading(
  normalized: string,
  templateHeadingSet: ReadonlySet<string>,
): boolean {
  if (!normalized) return true;
  if (templateHeadingSet.has(normalized)) return true;
  if (STRUCTURAL_HEADING_SET.has(normalized)) return true;
  if (STRUCTURAL_SLOT_HEADING_RE.test(normalized)) return true;
  return false;
}

function buildTemplateScaffolding(template?: DocumentTemplateHint): {
  exactLines: Set<string>;
  headings: Set<string>;
  fieldKeys: Set<string>;
  placeholderTags: Set<string>;
} {
  const exactLines = new Set<string>();
  const headings = new Set<string>();
  const fieldKeys = new Set<string>();
  const placeholderTags = new Set<string>(TEMPLATE_PLACEHOLDER_TAGS);

  for (const section of template?.sections ?? []) {
    const norm = normalizeHeadingText(section.title);
    if (norm) headings.add(norm);
  }

  if (template?.defaultContent) {
    for (const rawLine of template.defaultContent.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      exactLines.add(trimmed);
      if (/^#{1,6}\s+/.test(trimmed)) {
        const norm = normalizeHeadingText(trimmed);
        if (norm) headings.add(norm);
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          const left = normalizeHeadingText(trimmed.slice(0, colonIdx));
          if (left) headings.add(left);
        }
      }
      const fieldMatch = trimmed.match(/^(?:[-*+]\s+(?:\[[ xX]\]\s+)?)?([^:\n]{1,24}):/);
      if (fieldMatch) {
        fieldKeys.add(fieldMatch[1].replace(/\([^)]*\)/g, '').trim().toLowerCase());
      }
      for (const tag of stripInlineHashtags(trimmed).tags) {
        placeholderTags.add(tag);
      }
    }
  }

  return { exactLines, headings, fieldKeys, placeholderTags };
}

function stripInlineMarkdownNoise(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\bfile:[A-Za-z0-9_-]+\b/g, ' ')
    .replace(PLACEHOLDER_PAREN_RE, ' ')
    .replace(PLACEHOLDER_BRACKET_RE, ' ')
    .replace(/[*_~]/g, ' ');
}

function isValidDocumentInlineTag(tag: string, placeholderTags: ReadonlySet<string>): boolean {
  if (!tag || placeholderTags.has(tag)) return false;
  if (HEX_COLOR_TAG_RE.test(tag) && /\d/.test(tag)) return false;
  if (tag === '#include' || tag === '#define' || tag === '#pragma' || tag === '#ifdef') {
    return false;
  }
  return true;
}

/**
 * 세션 문서의 마크다운 본문에서 템플릿 중제목·안내 인용문·빈 라벨·코드블록을 제거하고
 * 제목, 사용자 커스텀 소제목, 실제 본문 줄, 유효 인라인 해시태그를 분리해 돌려줘요.
 */
export function parseDocumentForTagging(
  doc: { title: string; body: string },
  template?: DocumentTemplateHint,
): ParsedDocumentForTagging {
  const scaffold = buildTemplateScaffolding(template);
  const inlineTagSet = new Set<string>();
  const addInlineTag = (tag: string) => {
    const normalized = normalizeHashtag(tag);
    if (normalized && isValidDocumentInlineTag(normalized, scaffold.placeholderTags)) {
      inlineTagSet.add(normalized);
    }
  };

  const titleStripped = stripInlineHashtags(stripInlineMarkdownNoise(doc.title));
  for (const tag of titleStripped.tags) addInlineTag(tag);

  const userHeadings: string[] = [];
  const bodyLines: string[] = [];
  const lines = doc.body.split(/\r?\n/);

  let fenceMarker: string | null = null;
  let fenceMode: 'code' | 'study-data' | 'study-skip' = 'code';
  let skipSectionBody = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 코드 펜스 및 학습일지 전용 블록(`복습`/`할일`/`시간`/`결산`)을 인라인 태그 추출 전에 구분해요.
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*([^\s`~]*)/);
    if (fenceMatch) {
      if (fenceMarker === null) {
        fenceMarker = fenceMatch[1][0];
        const info = (fenceMatch[2] ?? '').trim().toLowerCase();
        if (STUDY_DATA_FENCES.has(info)) {
          fenceMode = 'study-data';
        } else if (STUDY_SKIP_FENCES.has(info)) {
          fenceMode = 'study-skip';
        } else {
          fenceMode = 'code';
        }
      } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
        fenceMarker = null;
        fenceMode = 'code';
      }
      continue;
    }

    if (fenceMarker !== null) {
      if (fenceMode !== 'study-data') continue;
      if (scaffold.exactLines.has(trimmed)) continue;
      const cleanedStudyLine = stripInlineMarkdownNoise(trimmed)
        .replace(/^\s*(?:\d+일|복습|할\s*일|체크)\s*:\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanedStudyLine) {
        const stripped = stripInlineHashtags(cleanedStudyLine);
        for (const tag of stripped.tags) addInlineTag(tag);
        if (stripped.cleanTitle) bodyLines.push(stripped.cleanTitle);
      }
      continue;
    }

    // 수정되지 않은 템플릿 기본 줄은 통째로 건너뛰어요.
    if (scaffold.exactLines.has(trimmed)) {
      if (/^#{1,6}\s+/.test(trimmed)) {
        skipSectionBody = META_ONLY_SECTION_SET.has(normalizeHeadingText(trimmed));
      }
      continue;
    }

    // 마크다운 제목 줄: 템플릿·구조 중제목은 제외하고, 사용자가 직접 쓴 소제목만 승격해요.
    if (/^#{1,6}\s+/.test(trimmed)) {
      const noMarker = trimmed.replace(/^#{1,6}\s+/, '').trim();
      const normFull = normalizeHeadingText(noMarker);
      if (META_ONLY_SECTION_SET.has(normFull)) {
        skipSectionBody = true;
        continue;
      }
      skipSectionBody = false;

      const colonIdx = noMarker.indexOf(':');
      if (colonIdx > 0) {
        const leftNorm = normalizeHeadingText(noMarker.slice(0, colonIdx));
        const rightRaw = stripInlineMarkdownNoise(noMarker.slice(colonIdx + 1)).trim();
        const rightNorm = normalizeHeadingText(rightRaw);
        if (isStructuralHeading(leftNorm, scaffold.headings)) {
          if (rightRaw && !isStructuralHeading(rightNorm, scaffold.headings) && rightNorm !== '소제목') {
            const stripped = stripInlineHashtags(rightRaw);
            for (const tag of stripped.tags) addInlineTag(tag);
            if (stripped.cleanTitle) userHeadings.push(stripped.cleanTitle);
          }
          continue;
        }
      }

      if (isStructuralHeading(normFull, scaffold.headings)) {
        continue;
      }

      const cleanedHeading = stripInlineMarkdownNoise(noMarker).replace(/\s+/g, ' ').trim();
      const stripped = stripInlineHashtags(cleanedHeading);
      for (const tag of stripped.tags) addInlineTag(tag);
      if (stripped.cleanTitle) userHeadings.push(stripped.cleanTitle);
      continue;
    }

    if (skipSectionBody) continue;

    // 템플릿 안내 인용문(`> ... 적어요/넣어요`)은 제외하고, 사용자가 쓴 인용문은 유지해요.
    if (trimmed.startsWith('>')) {
      const quoteBody = trimmed.replace(/^>+\s*/, '').trim();
      if (!quoteBody || GUIDANCE_QUOTE_END_RE.test(quoteBody)) continue;
      const cleaned = stripInlineMarkdownNoise(quoteBody).replace(/\s+/g, ' ').trim();
      const stripped = stripInlineHashtags(cleaned);
      for (const tag of stripped.tags) addInlineTag(tag);
      if (stripped.cleanTitle) bodyLines.push(stripped.cleanTitle);
      continue;
    }

    // 글머리·체크박스 및 `- 제목:`, `- 이유:` 같은 라벨 접두어를 벗기고 실제 값만 남겨요.
    let content = trimmed
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\d+[.)]\s+/, '')
      .trim();
    if (!content || /^[-_*]{3,}$/.test(content)) continue;

    const fieldMatch = content.match(/^([^:\n]{1,24}):\s*(.*)$/);
    if (fieldMatch) {
      const rawKey = fieldMatch[1].replace(/\([^)]*\)/g, '').trim().toLowerCase();
      const valuePart = fieldMatch[2].trim();
      if (KNOWN_FIELD_KEYS.has(rawKey) || scaffold.fieldKeys.has(rawKey) || !valuePart) {
        content = valuePart;
      }
    }
    if (!content) continue;

    const cleanedLine = stripInlineMarkdownNoise(content)
      .replace(/\|/g, ' | ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanedLine) continue;

    const stripped = stripInlineHashtags(cleanedLine);
    for (const tag of stripped.tags) addInlineTag(tag);
    if (stripped.cleanTitle) {
      bodyLines.push(stripped.cleanTitle);
    }
  }

  return {
    title: titleStripped.cleanTitle,
    userHeadings,
    bodyLines,
    inlineTags: [...inlineTagSet],
  };
}

/** 마크다운 기호, 템플릿 중제목, 안내 인용문, 코드 블록, URL과 파일 참조를 걷어내고 본문 요약 텍스트를 돌려줘요. */
export function cleanDocumentBodyExcerpt(
  body: string,
  limit = 600,
  template?: DocumentTemplateHint,
): string {
  const parsed = parseDocumentForTagging({ title: '', body }, template);
  return [...parsed.userHeadings, ...parsed.bodyLines]
    .join('\n')
    .trim()
    .slice(0, limit);
}

export interface DocumentAutoTagOptions {
  template?: DocumentTemplateHint;
  templateTags?: readonly string[];
  preferredTags?: readonly string[];
  corpusFreq?: ReadonlyMap<string, number>;
  corpusDocCount?: number;
  level?: TagExtractionLevel;
  maxTags?: number;
  hdcConfig?: HdcTestConfig;
  hdcPrototypeModel?: OnlineHdcPrototypeModel;
}

export interface DocumentAutoTagResult {
  extractedTags: string[];
  addedTags: string[];
  mergedTags: string[];
}

/**
 * 세션 문서의 제목, 사용자 소제목, 본문에서 구조 보일러플레이트를 제외한 뒤
 * 영역별 최고 가중치(제목 1.8x > 커스텀 소제목 1.3x > 본문 1.0x)와 로컬 규칙으로 해시태그를 추출해요.
 */
export function extractDocumentAutoHashtags(
  doc: { title: string; body: string; tags?: readonly string[] },
  options: DocumentAutoTagOptions = {},
): DocumentAutoTagResult {
  const level = normalizeTagExtractionLevel(options.level ?? 3);
  const cfg = TAG_LEVEL_CONFIG[level];
  const maxTags = Math.max(1, options.maxTags ?? 5);
  const parsed = parseDocumentForTagging(doc, options.template);

  const preferredSet = new Set<string>();
  for (const rawPref of options.preferredTags ?? []) {
    const normalized = normalizeHashtag(rawPref);
    if (normalized) preferredSet.add(normalized);
  }

  type ZoneEntry = { text: string; zoneWeight: number; baseBoost: number };
  const zones: ZoneEntry[] = [];
  if (parsed.title) {
    zones.push({ text: parsed.title, zoneWeight: 1.8, baseBoost: 0.9 });
  }
  for (const heading of parsed.userHeadings) {
    zones.push({ text: heading, zoneWeight: 1.3, baseBoost: 0.45 });
  }
  for (const line of parsed.bodyLines.slice(0, 60)) {
    zones.push({ text: line, zoneWeight: 1.0, baseBoost: 0 });
  }

  const tokenStats = new Map<
    string,
    {
      freq: number;
      maxRake: number;
      maxZoneWeight: number;
      maxBaseBoost: number;
      firstOrder: number;
    }
  >();
  const compoundStats = new Map<
    string,
    { parts: [string, string]; maxZoneWeight: number; maxBaseBoost: number }
  >();
  const allTokenSet = new Set<string>();
  let orderCounter = 0;

  for (const zone of zones) {
    const { phrases, allTokens, compounds } = tokenizeCleanText(zone.text);
    for (const token of allTokens) allTokenSet.add(token);

    for (const phrase of phrases) {
      const cappedRake = 1 + Math.log2(Math.min(phrase.length, 3)) * 0.65;
      for (const token of phrase) {
        const cur = tokenStats.get(token);
        if (!cur) {
          tokenStats.set(token, {
            freq: 1,
            maxRake: cappedRake,
            maxZoneWeight: zone.zoneWeight,
            maxBaseBoost: zone.baseBoost,
            firstOrder: orderCounter++,
          });
        } else {
          cur.freq += 1;
          if (cappedRake > cur.maxRake) cur.maxRake = cappedRake;
          if (zone.zoneWeight > cur.maxZoneWeight) cur.maxZoneWeight = zone.zoneWeight;
          if (zone.baseBoost > cur.maxBaseBoost) cur.maxBaseBoost = zone.baseBoost;
        }
      }
    }

    for (const compound of compounds) {
      allTokenSet.add(compound.tag);
      const prev = compoundStats.get(compound.tag);
      if (!prev) {
        compoundStats.set(compound.tag, {
          parts: compound.parts,
          maxZoneWeight: zone.zoneWeight,
          maxBaseBoost: zone.baseBoost,
        });
      } else {
        if (zone.zoneWeight > prev.maxZoneWeight) prev.maxZoneWeight = zone.zoneWeight;
        if (zone.baseBoost > prev.maxBaseBoost) prev.maxBaseBoost = zone.baseBoost;
      }
    }
  }

  const candidateScores = new Map<string, number>();
  const compoundPartsByTag = new Map<string, [string, string]>();

  const setMaxScore = (rawKey: string, score: number) => {
    const normalized = normalizeHashtag(rawKey);
    if (!normalized) return;
    const key = normalized.slice(1);
    const prev = candidateScores.get(key);
    if (prev === undefined || score > prev) {
      candidateScores.set(key, score);
    }
  };

  for (const [token, stat] of tokenStats.entries()) {
    // 같은 단어가 소제목·본문에 반복돼도 영역 가중치는 최댓값 1개만 반영해 소제목 독점을 막아요.
    const repeatBonus = Math.min(0.95, Math.log1p(stat.freq - 1) * 0.55);
    const posBonus = 0.35 / Math.log2(stat.firstOrder + 2);
    let score = (stat.maxRake + repeatBonus) * stat.maxZoneWeight + stat.maxBaseBoost + posBonus;
    if (DOMAIN_ANCHOR_WORDS.has(token)) {
      score += 0.35;
    }
    if (WEAK_MODIFIER_WORDS.has(token) && !preferredSet.has(`#${token}`)) {
      score -= level <= 2 ? 1.35 : 0.85;
    }
    const asTag = `#${token}`;
    if (preferredSet.has(asTag)) score += 2.2;
    const corpusCount = options.corpusFreq?.get(asTag) ?? 0;
    if (corpusCount > 1) {
      score += computeBm25CorpusDelta(
        corpusCount,
        options.corpusFreq?.size ?? 0,
        options.corpusDocCount,
        0.65,
      );
    }
    setMaxScore(token, score);
  }

  for (const [tag, stat] of compoundStats.entries()) {
    compoundPartsByTag.set(tag, stat.parts);
    const asTag = `#${tag}`;
    let score = 3.2 * stat.maxZoneWeight + stat.maxBaseBoost;
    if (preferredSet.has(asTag)) score += 1.8;
    const corpusCount = options.corpusFreq?.get(asTag) ?? 0;
    if (corpusCount > 1) {
      score += computeBm25CorpusDelta(
        corpusCount,
        options.corpusFreq?.size ?? 0,
        options.corpusDocCount,
        0.55,
      );
    }
    setMaxScore(tag, score);
  }

  // 도메인 패싯은 실제 내용 토큰이 충분히 있을 때만 보조 추론해요.
  if (level >= 2 && allTokenSet.size >= 2) {
    for (const rule of DOMAIN_FACET_RULES) {
      let hits = 0;
      for (const kw of rule.keywords) {
        if (allTokenSet.has(kw)) hits += 1;
      }
      if (hits >= 2) {
        let facetScore = rule.minScore + (hits - 1) * 0.45;
        const asTag = `#${rule.tag}`;
        if (preferredSet.has(asTag)) facetScore += 1.2;
        setMaxScore(rule.tag, facetScore);
      }
    }
  }

  const ranked = [...candidateScores.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0], 'ko');
  });

  const candidatePool: string[] = [];
  const candidateSeen = new Set<string>();
  const suppressedSubTokens = new Set<string>();

  const pushCandidate = (rawTag: string) => {
    const normalized = normalizeHashtag(rawTag);
    if (!normalized || candidateSeen.has(normalized)) return;
    candidateSeen.add(normalized);
    candidatePool.push(normalized);
  };

  for (const tag of parsed.inlineTags) {
    if (candidatePool.length >= maxTags) break;
    pushCandidate(tag);
  }

  const docMinScore = Math.max(cfg.minScore, 1.45);
  for (const [key, score] of ranked) {
    if (candidatePool.length >= maxTags) break;
    if (suppressedSubTokens.has(key)) continue;
    if (score < docMinScore) continue;
    const tag = normalizeHashtag(key);
    if (!tag || candidateSeen.has(tag)) continue;
    candidateSeen.add(tag);
    candidatePool.push(tag);
    const parts = compoundPartsByTag.get(key);
    if (parts) {
      suppressedSubTokens.add(parts[0]);
      suppressedSubTokens.add(parts[1]);
    }
  }

  // 빈 양식 문서에는 양식 기본 태그를 억지로 채우지 않고, 실제 내용이 있을 때만 2개 미만 보조로 사용해요.
  const hasSubstantiveContent = parsed.inlineTags.length > 0 || allTokenSet.size >= 2;
  const fallbackTemplateTags = options.templateTags ?? options.template?.tags;
  if (hasSubstantiveContent && candidatePool.length < 2 && fallbackTemplateTags?.length) {
    for (const tag of fallbackTemplateTags) {
      if (candidatePool.length >= maxTags) break;
      pushCandidate(tag);
    }
  }

  let extractedTags = candidatePool.slice(0, maxTags);
  const runtime = hdcAutoTagRuntime;
  const hdcCfg = runtime ? (options.hdcConfig ?? runtime.getActiveConfig()) : undefined;
  const useHdcWordSplit = Boolean(runtime && hdcCfg?.enabled && hdcCfg.wordSplit);
  const useHdcExtract = Boolean(runtime && hdcCfg?.enabled && hdcCfg.hashtagExtract);

  if (runtime && hdcCfg && (useHdcWordSplit || useHdcExtract)) {
    const inlineSet = new Set(parsed.inlineTags);
    const bodyJoined = parsed.bodyLines.slice(0, 60).join(' ');
    if (useHdcWordSplit) {
      const sourceTags =
        hdcCfg.mode === 'pure-hdc'
          ? [
              ...parsed.inlineTags,
              ...runtime
                .splitWordsWithPureHdc(`${parsed.title} ${parsed.userHeadings.join(' ')} ${bodyJoined}`)
                .map((w) => normalizeHashtag(w))
                .filter(Boolean),
              ...extractedTags,
            ]
          : extractedTags;
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const tag of sourceTags) {
        const next = inlineSet.has(tag)
          ? tag
          : runtime.canonicalizeTagWithHdc(tag, {
              knownVocab: options.preferredTags,
              corpusFreq: options.corpusFreq,
              mode: hdcCfg.mode,
            }) || tag;
        if (!seen.has(next)) {
          seen.add(next);
          deduped.push(next);
        }
        if (deduped.length >= maxTags) break;
      }
      extractedTags = deduped;
    }

    if (useHdcExtract && hasSubstantiveContent) {
      const rawCandidateTokens =
        useHdcWordSplit && hdcCfg.mode === 'pure-hdc'
          ? runtime.splitWordsWithPureHdc(
              `${parsed.title} ${parsed.userHeadings.join(' ')} ${bodyJoined}`,
            )
          : [...allTokenSet];
      const candidateTokens = useHdcWordSplit
        ? rawCandidateTokens.map((tok) => {
            const canon = runtime.canonicalizeTagWithHdc(`#${tok}`, {
              knownVocab: options.preferredTags,
              corpusFreq: options.corpusFreq,
              mode: hdcCfg.mode,
            });
            return canon ? canon.slice(1) : tok;
          })
        : rawCandidateTokens;

      const enhanced = runtime.enhanceTagsWithHdcExtraction({
        title: parsed.title,
        userHeadings: parsed.userHeadings,
        bodyText: bodyJoined,
        baseTags: extractedTags,
        candidateTokens,
        maxTags,
        mode: hdcCfg.mode,
        corpusFreq: options.corpusFreq,
        preferredTags: options.preferredTags,
        prototypeModel: options.hdcPrototypeModel,
      });

      const mergedExtracted: string[] = [];
      const seen = new Set<string>();
      for (const tag of [...parsed.inlineTags, ...enhanced]) {
        if (mergedExtracted.length >= maxTags) break;
        if (!seen.has(tag)) {
          seen.add(tag);
          mergedExtracted.push(tag);
        }
      }
      extractedTags = mergedExtracted;
    }
  }
  const mergedTags: string[] = [];
  const mergedKeys = new Set<string>();
  const dedupKey = (tag: string) => normalizeHashtag(tag) || tag.trim().toLowerCase();

  for (const raw of doc.tags ?? []) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const formatted = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    const key = dedupKey(formatted);
    if (!mergedKeys.has(key)) {
      mergedKeys.add(key);
      mergedTags.push(formatted);
    }
  }

  const addedTags: string[] = [];
  for (const tag of extractedTags) {
    const key = dedupKey(tag);
    if (!mergedKeys.has(key)) {
      mergedKeys.add(key);
      mergedTags.push(tag);
      addedTags.push(tag);
    }
  }

  return { extractedTags, addedTags, mergedTags };
}
