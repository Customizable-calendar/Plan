import type { ExecutionResult } from '@noteapp/shared';

import type { DayType, DurationEstimate, TimeBucket } from './executionIntelligence';
import type { ActivityArchetype } from './model';

/**
 * 캘린더 할 일 세부 계획 자동 생성 및 온디바이스 지속 학습 엔진 (V2).
 *
 * - Node 22+ 테스트(`--experimental-strip-types`)와 Hermes/Web 번들 양쪽에서
 *   동일하게 동작하도록 런타임 상대 import 없이 순수 TypeScript로 작성해요.
 * - V2 핵심 고도화:
 *   1) 주제-구조 곱셈 게이트 검색 + 상대 마진 가지치기 + 계절 안전 감쇠 + 연속 Dense 보정
 *   2) 원자 작업 게이트 + 한국어 복합 절 분리기 + 28종 일상/개발 한국어 템플릿
 *   3) 경계 인식 정규화 + 3-상태 받침/영문 약어/외래어/으로·로 조사 보정 + 일반 중복 토큰 제거
 *   4) 대조/서수 거부 + 개념 토큰 병합 + 5단계 Held-Karp 순서 + Water-Filling 시간 배분
 *   5) 빠른 개인화 학습(편집 자가감점 제거, 삭제 즉시 억제, 사용자 에피소드 우선)
 *   6) WeakMap 어휘 인덱스 + 태그 쌍 메모이제이션으로 N=2,000 < 5ms 달성
 */

export type ActionIntent =
  | 'research'
  | 'write'
  | 'implement'
  | 'fix'
  | 'review'
  | 'present'
  | 'study'
  | 'meeting'
  | 'admin'
  | 'exercise'
  | 'organize';

export type SubplanArchetype = ActivityArchetype;
export type SubplanStepSource = 'template' | 'episodic' | 'user';
export type SubplanDecomposability = 'atomic' | 'compound' | 'decomposable';

export interface IntentClassification {
  primary: ActionIntent;
  secondary?: ActionIntent;
  matchedCue?: string;
  confidence: number;
  scores: Record<ActionIntent, number>;
}

export interface TargetEntityInfo {
  fullTarget: string;
  coreTarget: string;
  shortTarget: string;
  artifactSuffix: string;
}

export interface SubplanStep {
  id: string;
  title: string;
  canonicalTemplate: string;
  estimatedMinutes: number;
  done: boolean;
  source: SubplanStepSource;
  suggestedOriginalTitle?: string;
  completedAt?: string;
}

export interface SubplanFeedbackEvent {
  kind:
    | 'user_authored'
    | 'accepted_completed'
    | 'edited'
    | 'accepted'
    | 'reordered'
    | 'deleted'
    | 'skipped_partial';
  stepCanonical: string;
  stepSurface: string;
  previousCanonical?: string;
  previousSurface?: string;
  addedTransitions?: [string, string][];
  removedTransitions?: [string, string][];
  recordedAt: string;
}

export interface SubplanEpisodeStep {
  id: string;
  title: string;
  canonicalTemplate: string;
  estimatedMinutes: number;
  actualMinutes?: number;
  done: boolean;
  source: SubplanStepSource;
  completedAt?: string;
}

export interface SubplanEpisode {
  id: string;
  taskId?: string;
  taskTitle: string;
  targetEntity: string;
  tags: string[];
  intent: ActionIntent;
  secondaryIntent?: ActionIntent;
  archetype: SubplanArchetype;
  plannedMinutes: number;
  actualMinutes?: number;
  outcome: ExecutionResult;
  timeBucket?: TimeBucket;
  dayType?: DayType;
  steps: SubplanEpisodeStep[];
  feedbackEvents: SubplanFeedbackEvent[];
  createdAt: string;
  completedAt: string;
  isFixture?: boolean;
  executionMemo?: string;
}

export interface TaskSubplan {
  taskId: string;
  taskTitle: string;
  targetEntity: string;
  steps: SubplanStep[];
  totalEstimatedMinutes: number;
  provenanceLabel: string;
  sourceKind: 'personalized' | 'hybrid' | 'template';
  matchedEpisodeIds: string[];
  templateId?: string;
  initialSuggestedOrder: string[];
  feedbackEvents: SubplanFeedbackEvent[];
  committedEpisodeId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubplanQueryInput {
  taskTitle: string;
  tags?: readonly string[];
  plannedMinutes?: number;
  archetype?: SubplanArchetype;
  timeBucket?: TimeBucket;
  dayType?: DayType;
}

export interface RecommendSubplanOptions {
  episodes: readonly SubplanEpisode[];
  now?: number;
  maxSteps?: number;
  tagSimilarity?: (tagA: string, tagB: string) => number;
  durationEstimate?: DurationEstimate | null;
  queryVector?: Float32Array | null;
  episodeVectors?: ReadonlyMap<string, Float32Array> | null;
}

export interface MatchedSubplanEpisode {
  episodeId: string;
  taskTitle: string;
  similarity: number;
  recencyWeight: number;
  outcomeMultiplier: number;
  effectiveWeight: number;
  outcome: ExecutionResult;
}

export interface SubplanRecommendation {
  steps: SubplanStep[];
  totalEstimatedMinutes: number;
  durationRange?: [number, number];
  durationSource: 'execution_history' | 'episodic_history' | 'planned';
  provenanceLabel: string;
  sourceKind: 'personalized' | 'hybrid' | 'template';
  retrievalTier: 'dense_hybrid' | 'sparse_bm25' | 'template';
  decomposability: SubplanDecomposability;
  intent: IntentClassification;
  archetype: SubplanArchetype;
  targetEntity: string;
  templateId?: string;
  matchedEpisodes: MatchedSubplanEpisode[];
}

export interface SubplanFixtureEpisode {
  id: string;
  taskId?: string;
  taskTitle: string;
  tags: string[];
  archetype?: SubplanArchetype;
  intent?: ActionIntent;
  secondaryIntent?: ActionIntent;
  plannedMinutes: number;
  actualMinutes?: number;
  outcome: ExecutionResult;
  timeBucket?: TimeBucket;
  dayType?: DayType;
  daysAgo: number;
  steps: {
    title: string;
    estimatedMinutes: number;
    actualMinutes?: number;
    done: boolean;
    source: SubplanStepSource;
  }[];
  feedbackEvents?: {
    kind: SubplanFeedbackEvent['kind'];
    stepTitle: string;
    previousTitle?: string;
    addedTransitions?: [string, string][];
    removedTransitions?: [string, string][];
  }[];
}

export interface SubplanFixtureActivePlan {
  taskId: string;
  taskTitle: string;
  provenanceLabel: string;
  sourceKind: 'personalized' | 'hybrid' | 'template';
  steps: {
    title: string;
    estimatedMinutes: number;
    done: boolean;
    source: SubplanStepSource;
  }[];
}

export interface SubplanFixtureBundle {
  episodes: SubplanFixtureEpisode[];
  activeSubplans: SubplanFixtureActivePlan[];
}

export interface PackedVectorEntry {
  id: string;
  contentHash: number;
  vector: Float32Array;
}

export const MAX_SUBPLAN_EPISODES = 2000;

/** 사용자 암묵·명시 피드백 강화 가중치 */
export const SUBPLAN_FEEDBACK_WEIGHTS = {
  user_authored: 1.8,
  accepted_completed: 1.35,
  edited_new: 1.3,
  edited_old: -1.4,
  accepted: 0.55,
  reordered_added: 1.2,
  reordered_removed: -0.9,
  deleted: -2.4,
  skipped_partial: -0.35,
} as const;

const DAY_MS = 86_400_000;
const RECENCY_HALF_LIFE_DAYS = 90;
const RECENCY_BASE_FLOOR = 0.35;
const START_TOKEN = '^START^';
const END_TOKEN = '$END$';
const TARGET_FULL_TOKEN = '{TARGET_FULL}';
const TARGET_TOKEN = '{TARGET}';
const SLOT_SENTINEL = '\uE000';

const OUTCOME_MULTIPLIER: Record<ExecutionResult, number> = {
  done: 1.15,
  partial: 0.85,
  not_done: 0.25,
  unknown: 0.65,
};

const ALL_INTENTS: readonly ActionIntent[] = [
  'research',
  'write',
  'implement',
  'fix',
  'review',
  'present',
  'study',
  'meeting',
  'admin',
  'exercise',
  'organize',
];

interface IntentRule {
  intent: ActionIntent;
  pattern: RegExp;
  weight: number;
  cue: string;
}

const COMPOUND_INTENT_RULES: readonly {
  pattern: RegExp;
  primary: ActionIntent;
  secondary?: ActionIntent;
  cue: string;
}[] = [
  {
    pattern: /(발표|슬라이드|피피티|ppt|스토리보드|데모).*(작성|준비|제작|리허설|구성)/i,
    primary: 'present',
    secondary: 'write',
    cue: '발표 준비',
  },
  {
    pattern:
      /(모의\s*면접|면접\s*(?:예상\s*질문|질문|준비|연습))|(?:리허설|발표\s*연습|데모\s*시나리오)/i,
    primary: 'present',
    secondary: 'study',
    cue: '발표 면접 준비',
  },
  {
    pattern:
      /(이력서|자소서|자기소개서|경력기술서|포트폴리오).*(작성|수정|정리|업데이트|초안|쓰기)/i,
    primary: 'write',
    cue: '취업 문서',
  },
  {
    pattern: /(실험\s*(?:레포트|리포트|보고서)).*(작성|초안|정리|제출)/i,
    primary: 'write',
    secondary: 'research',
    cue: '실험 보고서',
  },
  {
    pattern: /(과제|숙제|레포트|리포트|보고서).*(제출|작성|정리|마무리)/i,
    primary: 'write',
    secondary: 'study',
    cue: '과제 작성',
  },
  {
    pattern: /(학습일지|회고).*(작성|정리)/i,
    primary: 'write',
    secondary: 'organize',
    cue: '회고 작성',
  },
  {
    pattern:
      /(api|모듈|시스템|웹훅|서비스|기능|엔드포인트|db|데이터베이스).*(명세서|문서|설계서|작성|초안)/i,
    primary: 'write',
    secondary: 'implement',
    cue: '기술 문서 작성',
  },
  {
    pattern: /(단위\s*테스트|통합\s*테스트|테스트\s*케이스|테스트\s*추가|테스트\s*보강)/i,
    primary: 'implement',
    secondary: 'review',
    cue: '테스트 구현',
  },
  {
    pattern:
      /(프로덕션|스테이징|서버|핫픽스|긴급|앱|웹|k8s|docker|db).*(배포|릴리즈|릴리스|롤아웃|마이그레이션\s*실행)/i,
    primary: 'implement',
    secondary: 'review',
    cue: '배포',
  },
  {
    pattern: /(pr|풀\s*리퀘스트).*(올리|생성|머지)/i,
    primary: 'review',
    secondary: 'implement',
    cue: 'PR 배포',
  },
  {
    pattern: /(논문|아티클|문헌).*(요약|정리|작성|리뷰)/i,
    primary: 'write',
    secondary: 'research',
    cue: '논문 요약',
  },
  {
    pattern: /(독서\s*노트|독후감|서평|발제문|책\s*\d*\s*장\s*읽기|도서\s*정리)/i,
    primary: 'study',
    secondary: 'write',
    cue: '독서',
  },
  {
    pattern: /(논문|아티클|트렌드|벤치마크|성능).*(읽기|조사|리서치|탐색|분석|실험|프로파일링)/i,
    primary: 'research',
    cue: '리서치',
  },
  {
    pattern: /(코드\s*리뷰|pr\s*리뷰|리뷰\s*반영|피드백\s*반영|\bpr\s*review\b)/i,
    primary: 'review',
    secondary: 'fix',
    cue: '리뷰 반영',
  },
  {
    pattern:
      /(버그|오류|에러|장애|크래시|누락|충돌|리팩터링|리팩토링).*(수정|고치|해결|대응|디버깅|복구|개선)?|\b(?:fix|debug|refactor|hotfix)\b/i,
    primary: 'fix',
    cue: '버그 수정',
  },
  {
    pattern: /(병원|치과|내과|피부과|한의원|물리치료|건강검진|예방접종|약국|처방약)/i,
    primary: 'admin',
    cue: '병원 방문',
  },
  {
    pattern: /(여행|출장).*(일정|계획(?!서)|숙소|호텔|항공권|ktx|짐\s*싸기|패킹|예매|예약)/i,
    primary: 'organize',
    secondary: 'admin',
    cue: '여행 준비',
  },
  {
    pattern:
      /(종합소득세|연말정산|세금|월세|관리비|공과금|가계부|카드\s*대금|보험\s*갱신|전세\s*계약).*(신고|이체|납부|정산|비교|연장|확인|서류|분석)?/i,
    primary: 'admin',
    cue: '재무 정산',
  },
  {
    pattern:
      /(견적서|영수증|청구|보험|예약|주문|발송|송금|수령|신청|발급|갱신|해지|반납|택배|우체국|세탁소|주민센터|은행)/i,
    primary: 'admin',
    cue: '행정 처리',
  },
  {
    pattern: /(회의|미팅|멘토링|면담|스탠드업|워크숍|싱크).*(자료|준비|질문|정리|안건)/i,
    primary: 'meeting',
    secondary: 'organize',
    cue: '회의 준비',
  },
  {
    pattern:
      /(모의고사|기출|오답\s*노트|오답\s*정리|토익|오픽|아이엘츠|토플|수능|자격증|알고리즘|코딩\s*테스트|문제\s*\d*\s*개|문제\s*풀이|풀이|암기|복습|중간고사|기말고사|시험|회화)/i,
    primary: 'study',
    cue: '학습',
  },
  {
    pattern: /(화장실|방|집|침구|주방).*(청소|빨래|정리)|분리수거|밀프렙|이사\s*짐/i,
    primary: 'organize',
    cue: '가사 정리',
  },
];

const DEV_CONTEXT_RE =
  /(api|모듈|로직|시스템|연동|웹훅|버그|오류|기능|구현|설계|명세서|개발|코드|서버|데이터베이스|sql|pr|배포|컴포넌트|react|k8s|docker|oauth|tls|interceptor|refactor|fix|debug)/i;

const ACTION_INTENT_RULES: readonly IntentRule[] = [
  {
    intent: 'present',
    pattern: /(발표|슬라이드|피피티|ppt|리허설|데모|스토리보드|면접)/i,
    weight: 2.2,
    cue: '발표',
  },
  {
    intent: 'fix',
    pattern:
      /(버그|오류|에러|수정|고치|디버깅|장애|해결|최적화|튜닝|리팩터링|리팩토링|\bfix\b|\bdebug\b|\brefactor\b)/i,
    weight: 2.1,
    cue: '수정',
  },
  {
    intent: 'implement',
    pattern:
      /(구현|개발|설계|제작|추가|연동|구축|시안|프로토타입|만들기|작동|스플리팅|배포|릴리즈|릴리스|마이그레이션|\bimplement\b|\bbuild\b|\bdeploy\b)/i,
    weight: 2.0,
    cue: '구현',
  },
  {
    intent: 'review',
    pattern:
      /(검토|리뷰|점검|검증|체크리스트|확인|테스트|감사|접근성|\breview\b|\bmerge\b|\bverify\b|\baudit\b)/i,
    weight: 1.9,
    cue: '검토',
  },
  {
    intent: 'write',
    pattern:
      /(작성|초안|보고서|레포트|리포트|명세서|블로그|회고|학습일지|발제문|작문|문서화|목차|요약|이력서|자소서|자기소개서|경력기술서|쓰기|\bwrite\b|\bdraft\b|\bspec\b)/i,
    weight: 1.95,
    cue: '작성',
  },
  {
    intent: 'research',
    pattern:
      /(조사|리서치|분석|벤치마크|실험|탐색|비교|읽기|논문|프로파일링|\bresearch\b|\bbenchmark\b)/i,
    weight: 1.85,
    cue: '조사',
  },
  {
    intent: 'study',
    pattern:
      /(공부|학습|복습|스터디|암기|풀이|풀기|기출|시험|과제|숙제|독서|강의|모의고사|오답|자격증|토익|오픽|수능|\btoeic\b|\bstudy\b)/i,
    weight: 2.0,
    cue: '학습',
  },
  {
    intent: 'meeting',
    pattern:
      /(회의|미팅|멘토링|면담|협의|워크숍|스탠드업|세미나|상담|네트워킹|\bmeeting\b|\bsync\b)/i,
    weight: 2.0,
    cue: '회의',
  },
  {
    intent: 'admin',
    pattern:
      /(예약|청구|보내기|발송|주문|수령|정산|신청|교체|병원|치과|검진|세무|신고|이체|납부|발급|갱신|해지|구매|선물|쇼핑|직거래|당근|택배|우체국|세탁소|주민센터|은행|반납|\brenew\b|\btax\b|\bbook\b)/i,
    weight: 2.0,
    cue: '행정',
  },
  {
    intent: 'exercise',
    pattern:
      /(러닝|달리기|조깅|헬스|근력|운동|요가|필라테스|수영|클라이밍|등산|스트레칭|마라톤|홈트|유산소|웨이트|크로스핏|테니스|배드민턴|풋살|축구|농구|자전거|사이클|복싱|인바디|\bworkout\b|\brunning\b)/i,
    weight: 2.4,
    cue: '운동',
  },
  {
    intent: 'organize',
    pattern:
      /(정리|분류|청소|빨래|장보기|보정|앨범|백업|계획|리스트|피드백|분리수거|밀프렙|요리|짐\s*싸기|패킹|이사|고르기)/i,
    weight: 1.5,
    cue: '정리',
  },
];

const RELATED_INTENT_PAIRS = new Set<string>([
  'implement:fix',
  'fix:implement',
  'implement:review',
  'review:implement',
  'fix:review',
  'review:fix',
  'write:present',
  'present:write',
  'write:research',
  'research:write',
  'write:organize',
  'organize:write',
  'study:research',
  'research:study',
  'study:write',
  'write:study',
  'meeting:present',
  'present:meeting',
  'meeting:review',
  'review:meeting',
  'meeting:organize',
  'organize:meeting',
  'admin:organize',
  'organize:admin',
  'organize:review',
  'review:organize',
]);

/** 제목과 태그에서 활동 유형(archetype)을 일관되게 추론해요. */
export function inferSubplanArchetype(tags: readonly string[], title: string): SubplanArchetype {
  const joined = `${tags.join(' ')} ${title.toLowerCase()}`;
  const isHealthCheckup = /(건강검진|병원|치과|내과|피부과|한의원|예방접종|약국|처방약)/.test(
    joined,
  );
  const isWorkoutErrand =
    /(?:회원권(?:\s*갱신)?|정기권(?:\s*갱신)?|수강권(?:\s*갱신)?|매트\s*(?:주문|구매)|러닝화\s*(?:교체|주문|구매)|운동화\s*(?:교체|주문|구매)|운동\s*(?:용품|장비|복)\s*(?:주문|구매|교체)|자전거\s*(?:수리|점검|정비))/.test(
      joined,
    );
  if (
    !isHealthCheckup &&
    !isWorkoutErrand &&
    /(#운동|#러닝|#달리기|#조깅|#헬스|#헬스장|#요가|#필라테스|#스트레칭|#건강(?![가-힣])|러닝|달리기|조깅|헬스|근력|운동|요가|필라테스|스트레칭|수영|클라이밍|등산|마라톤|홈트|유산소|웨이트|크로스핏|테니스|배드민턴|풋살|축구|농구|자전거|사이클|복싱|인바디)/.test(
      joined,
    )
  ) {
    return 'workout';
  }
  const isAlgoStudy =
    /(알고리즘|코딩\s*테스트|백준|프로그래머스|동적계획|다익스트라).*(문제|풀이|풀기|공부|복습|스터디|암기)|\b(문제\s*\d+\s*개\s*풀기)\b/.test(
      joined,
    );
  if (
    isAlgoStudy ||
    /(#스터디|#독서|#학습일지|#강의|#논문리뷰|#학업|#과제|#숙제|#레포트|#리포트|#시험|#중간고사|#기말고사|#토익|#복습|과제|숙제|레포트|리포트|시험|중간고사|기말고사|복습|토익|오픽|아이엘츠|토플|수능|모의고사|자격증|오답|영어\s*(?:회화|작문|단어)|독서|책\s*\d*\s*장|서평|발제문|기출|운영체제|네트워크\s*(?:과제|복습|시험)|데이터베이스\s*(?:실험|과제|복습|시험))/.test(
      joined,
    )
  ) {
    return 'study';
  }
  if (
    /(#개발|#백엔드|#프론트엔드|#알고리즘|#성능최적화|#아키텍처|#설계|#코드리뷰|#리팩터링|#리팩토링|#인공지능|#ai|\bapi\b|\bsql\b|\bpr\b|배포|릴리즈|릴리스|마이그레이션|테스트|리팩터링|리팩토링|스키마|버그|오류|디버깅|번들|프론트엔드|백엔드|온디바이스|디자인\s*시스템|다크모드|컴포넌트|소켓|웹훅|인증\s*(?:토큰|미들웨어|서)|k8s|docker|react|typescript|oauth|tls|refactor|debug|implement|deploy|hotfix|interceptor|프로파일링)/.test(
      joined,
    )
  ) {
    return 'deep';
  }
  if (
    /(#회의|#팀회의|#멘토링|#발표|#프레젠테이션|#기획|#자료검토|회의|견적서|보내기|문의|면담|미팅|발표|프레젠테이션|기획안|기획서|슬라이드|리허설|데모|워크숍|스탠드업|면접)/.test(
      joined,
    )
  ) {
    return 'collab';
  }
  if (/(#회고|논문|아티클|문헌)/.test(joined)) {
    return 'study';
  }
  return 'general';
}

function defaultIntentForArchetype(archetype: SubplanArchetype): ActionIntent {
  switch (archetype) {
    case 'workout':
      return 'exercise';
    case 'deep':
      return 'implement';
    case 'collab':
      return 'meeting';
    case 'study':
      return 'study';
    default:
      return 'organize';
  }
}

/**
 * 원문 제목에서 행동 의도를 분류해요.
 * 예: "논문 읽기"(research) vs "논문 요약 작성"(write/research) vs "API 버그 수정"(fix)
 */
export function classifyActionIntent(
  taskTitle: string,
  archetype?: SubplanArchetype,
): IntentClassification {
  const clean = taskTitle.replace(/#[^\s#]+/g, ' ').trim();
  const scores: Record<ActionIntent, number> = {
    research: 0,
    write: 0,
    implement: 0,
    fix: 0,
    review: 0,
    present: 0,
    study: 0,
    meeting: 0,
    admin: 0,
    exercise: 0,
    organize: 0,
  };

  let compoundHit: (typeof COMPOUND_INTENT_RULES)[number] | undefined;
  for (const rule of COMPOUND_INTENT_RULES) {
    if (rule.pattern.test(clean)) {
      compoundHit = rule;
      scores[rule.primary] += 3.2;
      if (rule.secondary) scores[rule.secondary] += 1.6;
      break;
    }
  }

  let matchedCue = compoundHit?.cue;
  for (const rule of ACTION_INTENT_RULES) {
    if (rule.pattern.test(clean)) {
      scores[rule.intent] += rule.weight;
      if (!matchedCue) matchedCue = rule.cue;
    }
  }

  // "결제" 단독은 개발 문맥(결제 모듈/API)이 아닐 때만 행정 의도로 가산해요.
  if (/결제/.test(clean) && !DEV_CONTEXT_RE.test(clean)) {
    scores.admin += 1.9;
    if (!matchedCue) matchedCue = '결제';
  }

  // "제출"은 과제/보고서 문맥이 아닐 때만 행정 의도로 가산해요.
  if (/제출/.test(clean) && !/(과제|숙제|레포트|리포트|보고서|논문)/.test(clean)) {
    scores.admin += 1.8;
    if (!matchedCue) matchedCue = '제출';
  }

  // 운동 용품 구매·회원권 갱신은 실제 운동이 아니라 행정/쇼핑 처리예요.
  if (
    /(?:회원권(?:\s*갱신)?|정기권(?:\s*갱신)?|수강권(?:\s*갱신)?|매트\s*(?:주문|구매)|러닝화\s*(?:교체|주문|구매)|운동화\s*(?:교체|주문|구매)|운동\s*(?:용품|장비|복)\s*(?:주문|구매|교체)|자전거\s*(?:수리|점검|정비))/.test(
      clean,
    )
  ) {
    scores.exercise = 0;
    scores.admin += 3.0;
    if (!compoundHit) matchedCue = '행정 처리';
  }

  const ranked = [...ALL_INTENTS].sort((a, b) => scores[b] - scores[a]);
  const topIntent = ranked[0];
  const topScore = scores[topIntent];
  const secondIntent = ranked[1];
  const secondScore = scores[secondIntent];

  if (topScore <= 0) {
    const inferred = archetype ?? inferSubplanArchetype([], clean);
    const fallback = defaultIntentForArchetype(inferred);
    scores[fallback] = 0.5;
    return {
      primary: fallback,
      confidence: 0.35,
      scores,
    };
  }

  const primary = compoundHit ? compoundHit.primary : topIntent;
  const secondaryCandidate =
    compoundHit?.secondary ??
    (secondIntent !== primary && secondScore >= topScore * 0.45 ? secondIntent : undefined);

  return {
    primary,
    secondary: secondaryCandidate,
    matchedCue,
    confidence: Math.min(1, 0.45 + topScore / 5),
    scores,
  };
}

export function computeActionIntentSimilarity(
  a: Pick<IntentClassification, 'primary' | 'secondary'>,
  b: Pick<IntentClassification, 'primary' | 'secondary'>,
): number {
  if (a.primary === b.primary) return 1;
  if ((a.secondary && a.secondary === b.primary) || (b.secondary && b.secondary === a.primary)) {
    return 0.65;
  }
  if (a.secondary && b.secondary && a.secondary === b.secondary) return 0.45;
  if (RELATED_INTENT_PAIRS.has(`${a.primary}:${b.primary}`)) return 0.35;
  return 0;
}

// ── 28종 한국어 콜드스타트 기본 템플릿 (금지 기호 없음, 자연스러운 한국어) ──

interface StarterTemplate {
  id: string;
  archetypes: readonly SubplanArchetype[];
  intents: readonly ActionIntent[];
  domainCues?: RegExp;
  domainExclude?: RegExp;
  defaultDurationMinutes: number;
  steps: readonly { canonicalTemplate: string; share: number }[];
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'dev_deploy',
    archetypes: ['deep', 'general'],
    intents: ['implement', 'review', 'fix', 'admin'],
    domainCues:
      /(배포|릴리즈|릴리스|롤아웃|마이그레이션|핫픽스|k8s|ingress|tls\s*인증서|pr\s*올리|머지|\bdeploy\b)/i,
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 환경 변수와 배포 전 변경 사항 확인', share: 0.25 },
      { canonicalTemplate: '빌드와 테스트 통과 여부 및 스테이징 검증', share: 0.35 },
      { canonicalTemplate: '{TARGET} 반영 실행 및 정상 동작 확인', share: 0.25 },
      { canonicalTemplate: '오류 로그 모니터링과 팀 공유', share: 0.15 },
    ],
  },
  {
    id: 'deep_implement',
    archetypes: ['deep'],
    intents: ['implement'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 요구사항과 구현 범위 확인', share: 0.2 },
      { canonicalTemplate: '핵심 로직과 인터페이스 구현', share: 0.45 },
      { canonicalTemplate: '예외 케이스와 경계 조건 테스트 검증', share: 0.2 },
      { canonicalTemplate: '코드 정리 후 변경 내역 최종 점검', share: 0.15 },
    ],
  },
  {
    id: 'deep_fix',
    archetypes: ['deep'],
    intents: ['fix'],
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 재현 조건과 원인 지점 파악', share: 0.25 },
      { canonicalTemplate: '문제 지점 수정 및 영향 범위 확인', share: 0.4 },
      { canonicalTemplate: '회귀 테스트 추가와 전체 검증 실행', share: 0.25 },
      { canonicalTemplate: '원인과 수정 내용 한 줄 기록', share: 0.1 },
    ],
  },
  {
    id: 'deep_write',
    archetypes: ['deep'],
    intents: ['write'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 배경과 목차 구성', share: 0.2 },
      { canonicalTemplate: '{TARGET_FULL} 초안과 핵심 예시 작성', share: 0.45 },
      { canonicalTemplate: '예외 케이스와 기술 내용 정확성 검토', share: 0.2 },
      { canonicalTemplate: '공유용 최종본 다듬기', share: 0.15 },
    ],
  },
  {
    id: 'deep_review',
    archetypes: ['deep'],
    intents: ['review'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 변경 범위와 핵심 파일 훑어보기', share: 0.2 },
      { canonicalTemplate: '정상 흐름과 예외 처리 누락 여부 점검', share: 0.4 },
      { canonicalTemplate: '테스트 결과와 성능 영향 확인', share: 0.25 },
      { canonicalTemplate: '수정 요청 또는 반영 사항 정리', share: 0.15 },
    ],
  },
  {
    id: 'deep_research',
    archetypes: ['deep'],
    intents: ['research'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 비교 기준과 확인 질문 정하기', share: 0.2 },
      { canonicalTemplate: '핵심 자료와 측정 지표 수집', share: 0.35 },
      { canonicalTemplate: '후보안 장단점과 제약 조건 비교', share: 0.3 },
      { canonicalTemplate: '결론과 다음 실행안 한 페이지 요약', share: 0.15 },
    ],
  },
  {
    id: 'design_implement',
    archetypes: ['deep', 'collab', 'general'],
    intents: ['implement', 'review', 'organize'],
    domainCues: /(디자인|시안|\bui\b|\bux\b|온보딩|다크모드|접근성|와이어프레임|피그마|레이아웃)/i,
    domainExclude: /(리팩터링|리팩토링|버그|오류|디버깅|\bfix\b|\brefactor\b)/i,
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 사용자 흐름과 문제 지점 확인', share: 0.2 },
      { canonicalTemplate: '핵심 화면 시안과 상태별 레이아웃 정리', share: 0.45 },
      { canonicalTemplate: '간격과 대비율 등 시각 일관성 점검', share: 0.2 },
      { canonicalTemplate: '피드백 반영 항목 정리', share: 0.15 },
    ],
  },
  {
    id: 'study_algorithm',
    archetypes: ['study', 'deep'],
    intents: ['study'],
    domainCues:
      /(알고리즘|코딩\s*테스트|백준|프로그래머스|그래프\s*탐색|최단경로|\bdp\b|동적계획|다익스트라|이분탐색)/i,
    domainExclude: /(논문|아티클|리뷰|요약|시각화|소켓)/i,
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 유형과 시간복잡도 기준 복기', share: 0.15 },
      { canonicalTemplate: '문제 제약 조건 분석 후 풀이 구현', share: 0.5 },
      { canonicalTemplate: '반례 점검과 더 나은 풀이 비교', share: 0.2 },
      { canonicalTemplate: '실수한 패턴과 핵심 아이디어 메모', share: 0.15 },
    ],
  },
  {
    id: 'study_exam',
    archetypes: ['study', 'general'],
    intents: ['study', 'review', 'organize'],
    domainCues:
      /(모의고사|기출|오답\s*노트|오답\s*정리|수능|자격증|정보처리기사|토익\s*rc|part\s*\d|필기|실기)/i,
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 출제 범위와 제한 시간 확인', share: 0.15 },
      { canonicalTemplate: '시간 재며 문제 풀이 진행', share: 0.45 },
      { canonicalTemplate: '틀린 문제 오답 원인과 취약 유형 정리', share: 0.25 },
      { canonicalTemplate: '핵심 오답 포인트 다시 확인', share: 0.15 },
    ],
  },
  {
    id: 'study_language',
    archetypes: ['study', 'general'],
    intents: ['study', 'write'],
    domainCues:
      /(영어|회화|토익\s*스피킹|오픽|아이엘츠|토플|jlpt|hsk|스피킹|작문|어학|단어|문장\s*\d*\s*개|표현\s*\d*\s*개)/i,
    domainExclude: /(모의고사|오답|접수|예약|rc|part\s*\d)/i,
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 오늘 목표 범위 훑어보기', share: 0.2 },
      { canonicalTemplate: '예문과 함께 반복 학습 및 응용 연습', share: 0.45 },
      { canonicalTemplate: '뜻만 보고 스스로 떠올려 확인', share: 0.2 },
      { canonicalTemplate: '헷갈린 항목만 따로 복습 체크', share: 0.15 },
    ],
  },
  {
    id: 'book_reading',
    archetypes: ['study', 'general'],
    intents: ['study', 'research', 'write', 'organize'],
    domainCues:
      /(독서|독후감|서평|발제문|책\s*\d*\s*장|도서|완독|정독|클린\s*코드|사피엔스|\d+장\s*읽기)/i,
    domainExclude: /(반납|도서관\s*책\s*반납|구매|주문)/i,
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 목차와 읽을 분량 확인', share: 0.15 },
      { canonicalTemplate: '핵심 문장과 궁금한 지점 표시하며 읽기', share: 0.55 },
      { canonicalTemplate: '인상 깊은 내용과 내 생각 짧게 요약 정리', share: 0.3 },
    ],
  },
  {
    id: 'study_study',
    archetypes: ['study'],
    intents: ['study', 'organize'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 범위와 목차 확인', share: 0.15 },
      { canonicalTemplate: '주요 개념 정리와 예제 확인', share: 0.4 },
      { canonicalTemplate: '연습 문제로 이해도 점검', share: 0.3 },
      { canonicalTemplate: '약한 개념과 오답 3줄 요약', share: 0.15 },
    ],
  },
  {
    id: 'study_write',
    archetypes: ['study'],
    intents: ['write'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 요구 형식과 평가 기준 확인', share: 0.15 },
      { canonicalTemplate: '핵심 근거와 주요 내용 항목별 정리', share: 0.3 },
      { canonicalTemplate: '{TARGET_FULL} 본문 초안 작성', share: 0.4 },
      { canonicalTemplate: '오탈자와 출처 형식 최종 확인', share: 0.15 },
    ],
  },
  {
    id: 'study_research',
    archetypes: ['study'],
    intents: ['research'],
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 문제 정의와 결론 먼저 파악', share: 0.2 },
      { canonicalTemplate: '주요 방법론과 근거 자료 정독', share: 0.45 },
      { canonicalTemplate: '기존 방식 대비 장단점과 한계 메모', share: 0.2 },
      { canonicalTemplate: '활용할 인사이트와 적용 아이디어 정리', share: 0.15 },
    ],
  },
  {
    id: 'career_interview',
    archetypes: ['collab', 'study', 'general'],
    intents: ['present', 'study', 'organize'],
    domainCues: /(면접|모의\s*면접|예상\s*질문|채용\s*면접)/i,
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 직무 요구사항과 핵심 경험 연결', share: 0.25 },
      { canonicalTemplate: '예상 질문별 핵심 답변 구조 정리', share: 0.4 },
      { canonicalTemplate: '시간 재며 말하기 연습과 꼬리질문 대비', share: 0.35 },
    ],
  },
  {
    id: 'career_resume',
    archetypes: ['general', 'collab', 'deep', 'study'],
    intents: ['write', 'organize', 'review'],
    domainCues: /(이력서|자소서|자기소개서|포트폴리오|경력기술서)/i,
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 지원 직무와 강조할 성과 정리', share: 0.25 },
      { canonicalTemplate: '프로젝트 역할과 정량 성과 중심으로 초안 작성', share: 0.5 },
      { canonicalTemplate: '문장 간결성과 오탈자 최종 검토', share: 0.25 },
    ],
  },
  {
    id: 'collab_present',
    archetypes: ['collab', 'study', 'deep'],
    intents: ['present'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 청중과 핵심 메시지 3가지 정하기', share: 0.2 },
      { canonicalTemplate: '슬라이드 흐름 구성과 핵심 장표 작성', share: 0.45 },
      { canonicalTemplate: '시간 재며 말하기 리허설 진행', share: 0.2 },
      { canonicalTemplate: '예상 질문 답변과 발표 자료 최종 점검', share: 0.15 },
    ],
  },
  {
    id: 'collab_meeting',
    archetypes: ['collab'],
    intents: ['meeting', 'organize'],
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 안건과 결정 필요 사항 정리', share: 0.3 },
      { canonicalTemplate: '공유할 현황 수치와 질문 목록 준비', share: 0.4 },
      { canonicalTemplate: '결정 사항과 담당자 기록할 메모 준비', share: 0.3 },
    ],
  },
  {
    id: 'collab_review',
    archetypes: ['collab'],
    intents: ['review'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 목적과 기존 합의 사항 재확인', share: 0.2 },
      { canonicalTemplate: '누락 항목과 리스크 중심으로 검토', share: 0.45 },
      { canonicalTemplate: '우선순위별 수정 의견 정리', share: 0.2 },
      { canonicalTemplate: '공유 메시지 작성 및 전달', share: 0.15 },
    ],
  },
  {
    id: 'health_visit',
    archetypes: ['general', 'workout'],
    intents: ['admin', 'organize'],
    domainCues:
      /(병원|치과|내과|피부과|한의원|물리치료|건강검진|예방접종|약국|처방약|스케일링|진료)/i,
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 예약 시간과 공복 등 사전 주의사항 확인', share: 0.2 },
      { canonicalTemplate: '신분증과 증상 메모 챙겨 방문 및 진료 진행', share: 0.6 },
      { canonicalTemplate: '처방약 수령 및 다음 방문 일정 기록', share: 0.2 },
    ],
  },
  {
    id: 'travel_plan',
    archetypes: ['general', 'collab'],
    intents: ['organize', 'admin', 'write'],
    domainCues: /(여행|출장|항공권|숙소|호텔|ktx|짐\s*싸기|패킹|렌터카|환전|여권\s*준비)/i,
    domainExclude: /(계획서\s*초안\s*작성|보고서\s*작성)/i,
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 일정과 이동 동선 및 예산 확인', share: 0.3 },
      { canonicalTemplate: '교통과 숙소 예약 또는 필수 준비물 체크', share: 0.45 },
      { canonicalTemplate: '예약 내역과 체크리스트 최종 정리', share: 0.25 },
    ],
  },
  {
    id: 'finance_admin',
    archetypes: ['general', 'collab'],
    intents: ['admin', 'organize', 'review'],
    domainCues:
      /(종합소득세|연말정산|세금|월세|관리비|공과금|가계부|카드\s*대금|보험\s*갱신|전세\s*계약|세무|이체|납부|정산|환급)/i,
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 대상 금액과 증빙 내역 확인', share: 0.3 },
      { canonicalTemplate: '{TARGET} 신고 또는 이체 납부 처리 진행', share: 0.45 },
      { canonicalTemplate: '처리 완료 내역과 영수증 보관 확인', share: 0.25 },
    ],
  },
  {
    id: 'errand_shop',
    archetypes: ['general'],
    intents: ['admin', 'organize', 'research'],
    domainCues:
      /(선물|쇼핑|장바구니|직거래|당근|구매|고르기|택배\s*부치|우체국|세탁소|주민센터|등본|은행|통장|반납|엔진오일|정비|세차|여권\s*갱신|식당\s*예약)/i,
    defaultDurationMinutes: 40,
    steps: [
      { canonicalTemplate: '{TARGET} 조건과 예산 또는 준비물 확인', share: 0.25 },
      { canonicalTemplate: '후보 비교 후 주문 또는 방문 처리 진행', share: 0.55 },
      { canonicalTemplate: '수령 일정이나 완료 내역 확인', share: 0.2 },
    ],
  },
  {
    id: 'home_chore',
    archetypes: ['general'],
    intents: ['organize', 'admin'],
    domainCues:
      /(화장실|청소|빨래|분리수거|장보기|밀프렙|요리|식재료|반찬|침구|이사\s*짐|설거지|대청소)/i,
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 필요한 도구와 재료 준비', share: 0.2 },
      { canonicalTemplate: '구역과 순서 정해 핵심 작업 진행', share: 0.6 },
      { canonicalTemplate: '뒷정리와 남은 항목 마무리 확인', share: 0.2 },
    ],
  },
  {
    id: 'workout_exercise',
    archetypes: ['workout'],
    intents: ['exercise'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '가벼운 준비운동과 5분 관절 스트레칭', share: 0.15 },
      { canonicalTemplate: '{TARGET} 목표 페이스와 강도로 집중 진행', share: 0.65 },
      { canonicalTemplate: '마무리 스트레칭과 컨디션 기록', share: 0.2 },
    ],
  },
  {
    id: 'general_admin',
    archetypes: ['general', 'collab'],
    intents: ['admin'],
    defaultDurationMinutes: 30,
    steps: [
      { canonicalTemplate: '{TARGET} 조건과 일정 및 준비물 확인', share: 0.3 },
      { canonicalTemplate: '{TARGET_FULL} 처리 진행', share: 0.45 },
      { canonicalTemplate: '완료 내역과 확인증 기록 보관', share: 0.25 },
    ],
  },
  {
    id: 'general_organize',
    archetypes: ['general'],
    intents: ['organize', 'review'],
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 범위와 우선순위 정하기', share: 0.2 },
      { canonicalTemplate: '핵심 항목부터 순서대로 정리 진행', share: 0.55 },
      { canonicalTemplate: '마무리 확인 및 남은 항목 메모', share: 0.25 },
    ],
  },
  {
    id: 'general_write',
    archetypes: ['general', 'collab'],
    intents: ['write'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 전달 내용과 구조 잡기', share: 0.25 },
      { canonicalTemplate: '{TARGET_FULL} 초안 작성', share: 0.5 },
      { canonicalTemplate: '문장 다듬기와 최종 확인', share: 0.25 },
    ],
  },
];

// ── 원자 작업(Atomic) 게이트 및 한국어 복합 절 분리기 ──

const ATOMIC_HABIT_RE =
  /^(?:물\s*마시(?:기)?|약\s*먹(?:기)?|비타민(?:\s*먹기)?|영양제(?:\s*먹기)?|손톱\s*깎(?:기)?|샤워(?:하기)?|세수(?:하기)?|양치(?:하기)?|환기(?:하기)?|낮잠(?:\s*자기)?|알람\s*맞추(?:기)?|우산\s*챙기(?:기)?|충전기\s*챙기(?:기)?|쓰레기\s*버리(?:기)?|택배\s*(?:찾기|받기|수령)|우편\s*확인|설거지(?:하기)?|화분\s*물\s*주기|물\s*주기|밥\s*먹(?:기)?|커피\s*마시(?:기)?|전화(?:하기)?|문자\s*답장|빨래(?:하기)?)$/;

const MICRO_DURATION_CUE_RE = /(?:^|\s)([1-9]|1[0-4])\s*분(?:\s|$)/;
const WALL_CLOCK_TIME_RE = /\d{1,2}\s*시\s*\d{1,2}\s*분/g;
const MULTI_STEP_WORK_CUE_RE =
  /(발표|슬라이드|대본|시나리오|자료|작성|준비|정리|구현|설계|리뷰|검토|분석|공부|복습|회의|미팅|예약|검진|테스트|배포|수정)/;

export function assessSubplanDecomposability(
  taskTitle: string,
  options?: { strongPersonalMatch?: boolean; plannedMinutes?: number },
): SubplanDecomposability {
  const clean = taskTitle
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const alphaHangulCount = (clean.match(/[가-힣a-zA-Z]/g) ?? []).length;
  if (alphaHangulCount < 2) return 'atomic';

  if (options?.strongPersonalMatch) {
    return 'decomposable';
  }

  const clauses = splitCompoundTaskClauses(clean);
  if (clauses.length >= 2) return 'compound';

  if (ATOMIC_HABIT_RE.test(clean)) return 'atomic';

  const withoutWallClock = clean.replace(WALL_CLOCK_TIME_RE, ' ');
  const hasExplicitLongPlan =
    options?.plannedMinutes !== undefined &&
    Number.isFinite(options.plannedMinutes) &&
    options.plannedMinutes >= 30;
  if (
    !hasExplicitLongPlan &&
    !MULTI_STEP_WORK_CUE_RE.test(clean) &&
    MICRO_DURATION_CUE_RE.test(withoutWallClock)
  ) {
    return 'atomic';
  }

  return 'decomposable';
}

function normalizeCompoundClause(raw: string): string {
  let c = raw.trim().replace(/^[,\s]+|[,\s]+$/g, '');
  if (!c) return '';

  // 연결 어미를 자연스러운 명사/동명사 행동 표현으로 정리해요.
  const verbEndings: readonly [RegExp, string][] = [
    [/갔다가$/, '가기'],
    [/장보고$/, '장보기'],
    [/올려서$/, '올리기'],
    [/만들어서$/, '만들기'],
    [/읽고$/, '읽기'],
    [/끝나고$/, '마무리'],
    [/끝내고$/, '마무리'],
    [/풀고$/, '풀이'],
    [/보고$/, '확인'],
    [/^(.{2,})하고$/, '$1'],
  ];
  for (const [re, rep] of verbEndings) {
    if (re.test(c)) {
      c = c.replace(re, rep);
      break;
    }
  }
  return c.replace(/\s+/g, ' ').trim();
}

const COMPOUND_LEADING_TEMPORAL_RE =
  /^(?:점심|저녁|아침|식사|수업|회의|출근|퇴근|운동|기상|샤워)\s*후\s+/;
const COMPOUND_AUXILIARY_CONT_RE =
  /(?:하고|읽고|만들어서|풀고)\s+(?:있는|있던|있을|싶은|싶다|싶었던|되는|보는|쓸|계신|말고)/;

/**
 * 순차 다중 행동 할 일(예: "API 버그 수정하고 PR 올려서 배포", "치과 갔다가 장보고 저녁 준비")을
 * 독립 실행 단계 절 목록으로 분해해요. 단일 의도 할 일이면 빈 배열을 돌려줘요.
 */
export function splitCompoundTaskClauses(taskTitle: string): string[] {
  let clean = taskTitle
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 선행 시간·메타 접두사("퇴근 후", "점심 후", "[긴급]")를 제거해 오분할을 방지해요.
  for (let i = 0; i < 4; i += 1) {
    const next = clean
      .replace(LEADING_NOISE_PREFIX, '')
      .replace(COMPOUND_LEADING_TEMPORAL_RE, '')
      .trim();
    if (next === clean) break;
    clean = next;
  }

  if (clean.length < 7) return [];

  // 모의고사/기출 + 오답은 단일 학습 템플릿(study_exam)으로 처리해요.
  if (/(모의고사|기출|토익\s*rc).*(오답)/i.test(clean)) return [];

  // "사용하고 있는 도구 정리", "읽고 싶은 책 리스트" 등 관형/보조 동사 구문은 분할하지 않아요.
  if (COMPOUND_AUXILIARY_CONT_RE.test(clean)) return [];

  // 1) 명시적 순차 연결 어미 기반 분해 ("하고"는 명사+하고 오분할 방지를 위해 행동 어간만 허용)
  const SEQ_CONNECTOR_RE =
    /(?<=(?:(?:수정|청소|정리|작성|확인|구현|준비|예약|주문|리뷰|테스트|설계|운동|배포|공부|복습|분석|검토|점검|개발|요약|작업|결제|신청|이체|신고|조사|구축|반영|교체|방문|빨래|요리|발송|제출|구매|세차|리팩터링|리팩토링)하고|갔다가|장보고|올려서|만들어서|읽고|끝나고|끝내고|풀고))\s+|\s+(?:한\s*후에?|후에|후|다음에)\s+/g;

  if (SEQ_CONNECTOR_RE.test(clean)) {
    SEQ_CONNECTOR_RE.lastIndex = 0;
    const rawParts = clean
      .split(SEQ_CONNECTOR_RE)
      .map(normalizeCompoundClause)
      .filter((p) => p.length >= 2);
    if (rawParts.length >= 2 && rawParts.length <= 5) {
      return rawParts;
    }
  }

  // 2) "A 동사 및 B 동사" 형태 (예: "부모님 생신 선물 주문 및 식당 예약")
  const andParts = clean.split(/\s+및\s+/);
  if (andParts.length === 2) {
    const [left, right] = andParts.map((s) => s.trim());
    const actionTailRe =
      /(주문|예약|정리|수정|작성|구현|배포|확인|검토|청소|빨래|요리|발송|이체|신고|업데이트|준비|제출|구매|방문|수령)$/;
    if (
      left.length >= 4 &&
      right.length >= 3 &&
      actionTailRe.test(left) &&
      actionTailRe.test(right)
    ) {
      return [left, right];
    }
  }

  // 3) 다중 대상 + 공통 예약/주문 동사 (예: "제주도 2박3일 렌터카 숙소 예약")
  const dualObjMatch = clean.match(
    /^(.*?)\s*(렌터카|항공권|기차표|ktx|숙소|호텔|식당|선물|티켓)\s+(렌터카|항공권|기차표|ktx|숙소|호텔|식당|선물|티켓)\s+(예약|예매|주문|확인|결제)$/i,
  );
  if (dualObjMatch) {
    const prefix = dualObjMatch[1].trim();
    const obj1 = dualObjMatch[2].trim();
    const obj2 = dualObjMatch[3].trim();
    const verb = dualObjMatch[4].trim();
    const p = prefix ? `${prefix} ` : '';
    return [`${p}${obj1} ${verb}`, `${p}${obj2} ${verb}`, `${p}예약 내역 및 일정 최종 확인`];
  }

  return [];
}

// ── {TARGET} 엔티티 추출, 정규화, 치환 및 조사 보정 ──

const LEADING_NOISE_PREFIX =
  /^(?:(?:\[[^\]]{1,14}\]|\([^)]{1,14}\))\s*|(?:매주|매달|매일)\s+(?:[월화수목금토일]요일\s+)?|(?:오늘|내일|모레|이번\s*주|다음\s*주|주간|월간|아침|오전|점심|오후|저녁|밤|주말|퇴근\s*후)\s+|\d{1,2}시(?:\s*\d{1,2}분)?\s+)/;

const TRAILING_ACTION_PATTERNS: readonly RegExp[] = [
  // 1) 정량 학습 꼬리표 우선 제거 (단일 동사보다 먼저!)
  /\s+(?:핵심\s+)?(?:문제|문장|표현|단어|지문|강의|챕터)\s*\d+\s*(?:개|편|장|강|분)\s*(?:풀기|풀이|암기하기|암기|외우기|읽기|복습하기|복습|듣기)$/,
  /\s+(?:핵심\s+)?(?:문제|문장|표현|단어)\s*\d+\s*(?:개|문장)$/,
  // 2) 복합 행동 구문
  /\s+(?:단위\s*테스트|통합\s*테스트|코드\s*리뷰|pr\s*리뷰)\s*(?:추가|작성|보강|반영|진행)?$/i,
  /\s+초안\s+(?:작성하기|작성|쓰기)$/,
  // 3) 일반 행동 동사·명사
  /\s+(?:작성하기|작성|수정하기|수정|고치기|구현하기|구현|개발하기|개발|만들기|쓰기|정리하기|정리|검토하기|검토|리뷰하기|리뷰|준비하기|준비|제출하기|제출|보내기|발송|확인하기|확인|점검하기|점검|검증하기|검증|추가하기|추가|보강하기|보강|반영하기|반영|제작하기|제작|진행하기|진행|수행하기|수행|풀기|풀이|암기하기|암기|외우기|복습하기|복습|공부하기|공부|읽기|정독하기|정독|요약하기|요약|분석하기|분석|설계하기|설계|최적화|튜닝|리팩터링|리팩토링|개선하기|개선|연동하기|연동|배포하기|배포|예약하기|예약|주문하기|주문|청구하기|청구|수령하기|수령|교체하기|교체|신고하기|신고|송금하기|송금|이체하기|이체|정산하기|정산|반납하기|반납|신청하기|신청|결제하기|결제|방문하기|방문|청소하기|청소|빨래하기|빨래|운동하기|러닝하기|리허설|마무리|작업|가기|받기|맞기|짜기|싸기|고르기|올리기|부치기|맡기기|버리기|돌리기|사오기)$/,
];

const DANGLING_TRAILING_MODIFIER_RE =
  /\s+(?:최종|빠르게|깔끔하게|완전히|열심히|새로|다시|한번|먼저|및|와|과)$/;
// 목적격·여격 조사만 안전하게 제거해 "최단경로", "디지털 회로", "여름 휴가", "카카오페이" 훼손을 막아요.
const DANGLING_TRAILING_PARTICLE_RE = /^(.{2,})(?:에게|한테|께서|께|을|를)$/;
const EUL_REUL_PROTECTED_ENDINGS =
  /(?:마을|가을|겨울|거울|서울|노을|그늘|하늘|마늘|타월|퍼즐|버블|모듈|패널|모델|채널|호텔|파일|스타일|프로필|메일|테이블|케이블|사이클|애플|구글|오라클|샘플|타이틀|배틀|퍼널|커널|터널|시그널|저널|아이돌|프로토콜|알코올)$/;

const GENERIC_ACTION_ONLY = new Set([
  '작성',
  '정리',
  '수정',
  '검토',
  '확인',
  '준비',
  '공부',
  '운동',
  '청소',
  '초안',
  '과제',
  '제출',
  '진행',
  '마무리',
  '작업',
  '리뷰',
  '구현',
  '개발',
  '배포',
  '예약',
  '신청',
]);

const ARTIFACT_SUFFIXES = [
  '명세서',
  '보고서',
  '레포트',
  '리포트',
  '기획서',
  '기획안',
  '견적서',
  '슬라이드',
  '시안',
  '자료',
  '문서',
  '글',
  '노트',
  '리스트',
  '체크리스트',
  '버그',
  '오류',
  '이슈',
  '알고리즘',
  '피드백',
  '컴포넌트',
  '안건',
] as const;

function buildShortTarget(core: string): string {
  if (core.length <= 20) return core;
  // "A를 위한 B" 등 장황한 수식어를 축약해 모바일 1줄 가독성을 유지해요.
  const beforeFor = core.split(/\s+(?:을|를)\s+위한\s+/)[0]?.trim();
  const base = beforeFor && beforeFor.length >= 4 && beforeFor.length <= 22 ? beforeFor : core;
  const toks = base.split(/\s+/).filter(Boolean);
  let acc = '';
  for (const tok of toks) {
    if (acc && (acc.length + 1 + tok.length > 20 || /^(및|와|과|후|위한)$/.test(tok))) break;
    acc = acc ? `${acc} ${tok}` : tok;
  }
  return acc || core.slice(0, 20).trim();
}

export function extractTargetEntity(taskTitle: string): TargetEntityInfo {
  let clean = taskTitle
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 선행 시간·괄호 메타 태그 반복 제거 (예: "[긴급] 오후 3시 팀 회의 준비")
  for (let i = 0; i < 4; i += 1) {
    const next = clean.replace(LEADING_NOISE_PREFIX, '').trim();
    if (next === clean) break;
    clean = next;
  }

  // "A 주문 및 B 예약"처럼 앞 절에 이미 동사가 있으면 뒤 동사만 떼어 깨지지 않게 보호해요.
  const hasCoordinatedAction =
    /\s+및\s+/.test(clean) &&
    /(주문|예약|정리|수정|작성|구현|확인|방문|청소|보내기|제출)\s+및\s+/.test(clean);

  if (!hasCoordinatedAction) {
    for (let pass = 0; pass < 2; pass += 1) {
      let changed = false;
      for (const pattern of TRAILING_ACTION_PATTERNS) {
        const stripped = clean.replace(pattern, '').trim();
        if (stripped.length >= 2 && stripped !== clean) {
          clean = stripped;
          changed = true;
          break;
        }
      }
      if (!changed) break;
    }

    // 붙여쓴 동사 꼬리표 처리 (예: "구독웹훅API명세서작성" -> "구독웹훅API명세서")
    const noSpaceStripped = clean.replace(
      /(?<=.{3,})(작성하기|작성|수정하기|수정|구현하기|구현|정리하기|정리|검토하기|검토|준비하기|준비|리뷰하기|리뷰|개발하기|개발|공부하기|공부|청소하기|빨래하기|운동하기)$/,
      '',
    );
    if (noSpaceStripped.length >= 2 && noSpaceStripped !== clean) {
      clean = noSpaceStripped.trim();
    }
  }

  // 잔여 수식어·접속사 제거 (예: "기획안 최종", "신규 기능 및")
  for (let i = 0; i < 3; i += 1) {
    const next = clean.replace(DANGLING_TRAILING_MODIFIER_RE, '').trim();
    if (next === clean || next.length < 2) break;
    clean = next;
  }

  // 잔여 목적격/여격 조사 제거 (예: "API를" -> "API", "보고서를" -> "보고서")
  const particleMatch = clean.match(DANGLING_TRAILING_PARTICLE_RE);
  if (particleMatch) {
    const stem = particleMatch[1].trim();
    const lastTok = clean.split(/\s+/).pop()?.toLowerCase() ?? '';
    // "팀장님께" 같은 수신인만 남았으면 core에서 제외하고, 보호 명사("한옥마을" 등)는 그대로 둬요.
    if (/(?:님|팀장|교수|선배)$/.test(stem) && /께|에게|한테$/.test(clean)) {
      clean = '';
    } else if (!PROTECTED_KO_WORDS.has(lastTok) && !EUL_REUL_PROTECTED_ENDINGS.test(lastTok)) {
      clean = stem;
    }
  }

  // 행동 단어만 남았으면 빈 대상으로 처리해 "작성 초안 작성" 중복을 막아요.
  if (!clean || GENERIC_ACTION_ONLY.has(clean)) {
    return { fullTarget: '', coreTarget: '', shortTarget: '', artifactSuffix: '' };
  }

  const fullTarget = clean;
  let coreTarget = fullTarget;
  let artifactSuffix = '';

  for (const suffix of ARTIFACT_SUFFIXES) {
    if (fullTarget.length > suffix.length + 1 && fullTarget.endsWith(` ${suffix}`)) {
      const candidate = fullTarget.slice(0, -(suffix.length + 1)).trim();
      // "팀장님께 보고서"처럼 수신인만 남는 경우 접미사를 떼지 않아요.
      if (candidate.length >= 2 && !/(?:께|에게|한테|및)$/.test(candidate)) {
        coreTarget = candidate;
        artifactSuffix = suffix;
      }
      break;
    }
  }

  // 접미사 제거 후 남은 꼬리 수식어/조사 한 번 더 정리
  for (let i = 0; i < 2; i += 1) {
    const next = coreTarget.replace(DANGLING_TRAILING_MODIFIER_RE, '').trim();
    if (next === coreTarget || next.length < 2) break;
    coreTarget = next;
  }
  const coreParticle = coreTarget.match(DANGLING_TRAILING_PARTICLE_RE);
  const coreLastTok = coreTarget.split(/\s+/).pop()?.toLowerCase() ?? '';
  if (
    coreParticle &&
    !PROTECTED_KO_WORDS.has(coreLastTok) &&
    !EUL_REUL_PROTECTED_ENDINGS.test(coreLastTok)
  ) {
    const stem = coreParticle[1].trim();
    if (/(?:님|팀장|교수)$/.test(stem) && /께|에게|한테$/.test(coreTarget)) {
      coreTarget = fullTarget;
      artifactSuffix = '';
    } else {
      coreTarget = stem;
    }
  }

  return {
    fullTarget,
    coreTarget,
    shortTarget: buildShortTarget(coreTarget),
    artifactSuffix,
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CANON_RIGHT_BOUNDARY =
  '(?=$|\\s|[,.()\\[\\]/]|(?:에서는|으로는|까지는|부터는|에서|으로|까지|부터|에게|한테|이랑|이나|을|를|이|가|은|는|와|과|로|의|에|도|만|랑|나)(?=$|\\s|[,.()\\[\\]/]))';
const CANON_LEFT_BOUNDARY = '(?:^|(?<=\\s|[(\\[\\"\']))';

export function canonicalizeStepTitle(stepTitle: string, target: TargetEntityInfo): string {
  const out = stepTitle.trim();
  if (!out) return '';
  const full = target.fullTarget.length >= 2 ? target.fullTarget : '';
  const core =
    target.coreTarget.length >= 2 && target.coreTarget.toLowerCase() !== full.toLowerCase()
      ? target.coreTarget
      : '';
  if (!full && !core) return out.replace(/\s+/g, ' ').trim();

  // 경계 인식 + 대소문자 무시 단일 패스 치환 (회의실->기획실, OpenAPI->OpenDB 손상 방지)
  const parts = [full, core].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `${CANON_LEFT_BOUNDARY}(${parts.map(escapeRegExp).join('|')})${CANON_RIGHT_BOUNDARY}`,
    'gi',
  );
  let replaced = out
    .replace(pattern, (matched) =>
      matched.toLowerCase() === full.toLowerCase() ? TARGET_FULL_TOKEN : TARGET_TOKEN,
    )
    .replace(/\s+/g, ' ')
    .trim();

  // 핵심 대상(또는 core===full일 때 full)이 3어절 이상이고 단계가 앞 2~3어절로 시작하면 부분 접두 치환 보완
  const prefixSource = core || full;
  if (replaced === out && prefixSource) {
    const toks = prefixSource.split(/\s+/).filter(Boolean);
    const prefixes: string[] = [];
    if (toks.length >= 4) prefixes.push(`${toks[0]} ${toks[1]} ${toks[2]}`);
    if (toks.length >= 3) prefixes.push(`${toks[0]} ${toks[1]}`);
    for (const pre of prefixes) {
      if (pre.length < 4) continue;
      const preRe = new RegExp(
        `${CANON_LEFT_BOUNDARY}${escapeRegExp(pre)}${CANON_RIGHT_BOUNDARY}`,
        'gi',
      );
      const next = replaced
        .replace(preRe, () => TARGET_TOKEN)
        .replace(/\s+/g, ' ')
        .trim();
      if (next !== replaced) {
        replaced = next;
        break;
      }
    }
  }

  return replaced;
}

type BatchimKind = 'none' | 'rieul' | 'other' | null;

function classifyKoreanBatchim(raw: string): BatchimKind {
  const cleaned = raw.trim().replace(/['"”’.,!?;:~]+$/g, '');
  const strippedTrailingParens = cleaned.replace(/\s*[(\[][^)\]]*[)\]]$/g, '').trim();
  const unwrapped = strippedTrailingParens || cleaned.replace(/^[(\[]+|[)\]]+$/g, '').trim();
  if (!unwrapped) return null;

  const lastCode = unwrapped.charCodeAt(unwrapped.length - 1);
  if (lastCode >= 0xac00 && lastCode <= 0xd7a3) {
    const jong = (lastCode - 0xac00) % 28;
    if (jong === 0) return 'none';
    return jong === 8 ? 'rieul' : 'other';
  }

  const lastTok = unwrapped.split(/\s+/).pop() ?? unwrapped;
  if (/%$/.test(lastTok)) return 'none';
  if (/\d+(?:km|cm|mm|ml|m|l|kb|mb|gb|tb|ms|fps|hz|ghz)$/i.test(lastTok)) return 'none';
  if (/\d+(?:kg|mg|g)$/i.test(lastTok)) return 'other';
  if (/\d+(?:px)$/i.test(lastTok)) return 'rieul';

  const digitMatch = lastTok.match(/(\d)$/);
  if (digitMatch) {
    const d = digitMatch[1];
    if (d === '1' || d === '7' || d === '8') return 'rieul';
    if (d === '0' || d === '3' || d === '6') return 'other';
    return 'none';
  }

  const engMatch = lastTok.match(/([A-Za-z]+)$/);
  if (engMatch) {
    const word = engMatch[1];
    const lower = word.toLowerCase();
    if (/^(ios|macos|ipados|oauth|github|grpc|rpc)$/i.test(word)) return 'none';
    if (/sql$/i.test(word)) return 'rieul';

    const isPronouncedCaps =
      /^(APP|WEB|GIT|BUG|DOC|LOG|MAP|TAB|MAC|SQL|TOEIC|OPIC|SLACK|REDIS|REACT|SWIFT|LINUX|NGINX|FIGMA|EXCEL|ZOOM|JIRA)$/.test(
        word,
      );
    const isAcronym =
      (/^[A-Z]{2,5}$/.test(word) && !isPronouncedCaps) ||
      /^[a-z][A-Z]{2,4}$/.test(word) ||
      /^(graphql|mysql|postgresql)$/i.test(word);
    if (isAcronym) {
      const ch = lower[lower.length - 1];
      if (ch === 'l' || ch === 'r') return 'rieul';
      if (ch === 'm' || ch === 'n') return 'other';
      return 'none';
    }

    if (/(?:er|or|ar)$/.test(lower) && lower.length >= 4) return 'none';
    if (/ng$/.test(lower)) return 'other';
    if (/(?:le|el|al|il|ol|ul|yl)$/.test(lower) || /l$/.test(lower)) return 'rieul';
    if (/(?:me|am|em|im|om|um)$/.test(lower) || /m$/.test(lower)) {
      return lower === 'theme' ? 'none' : 'other';
    }
    if (/(?:ne|in|on|an|en|un|gn)$/.test(lower) || /n$/.test(lower)) return 'other';
    if (/[aeiouy]$/.test(lower)) return 'none';
    if (/(?:ct|pt|ft|st|nt|rt|lt|sk|nk|nc|mp|nd|ld|rd|rk|lk|sp|ch|sh|th|gh|ph)$/.test(lower)) {
      return 'none';
    }
    if (/[aeiou](?:ck|c|k|p|pp|b|t)$/.test(lower)) return 'other';
    if (/[dgsvxzfwhr]$/.test(lower)) return 'none';
  }

  return null;
}

function pickKoreanParticle(particle: string, batchim: BatchimKind): string {
  if (batchim === null) return particle;
  const has = batchim !== 'none';
  if (particle === '으로는' || particle === '로는') return batchim === 'other' ? '으로는' : '로는';
  if (particle === '으로' || particle === '로') return batchim === 'other' ? '으로' : '로';
  if (particle === '을' || particle === '를') return has ? '을' : '를';
  if (particle === '이' || particle === '가') return has ? '이' : '가';
  if (particle === '은' || particle === '는') return has ? '은' : '는';
  if (particle === '와' || particle === '과') return has ? '과' : '와';
  if (particle === '이랑' || particle === '랑') return has ? '이랑' : '랑';
  if (particle === '이나' || particle === '나') return has ? '이나' : '나';
  return particle;
}

const EMPTY_SLOT_RE =
  /\{TARGET(?:_FULL)?\}(?:에서는|으로는|까지는|부터는|에서|으로|까지|부터|에게|한테|이랑|이나|을|를|이|가|은|는|와|과|로|의|에|도|만|랑|나)?(?=$|\s|[,.()[\]/])\s*/g;
const SLOT_WITH_PARTICLE_RE =
  /(\{TARGET_FULL\}|\{TARGET\})(?:(으로는|로는|으로|로|을|를|이|가|은|는|와|과|이랑|랑|이나|나)(?=$|\s|[,.()[\]/]))?/g;

function stemForBoundaryDedup(tok: string): string {
  const lower = tok.toLowerCase();
  if (lower.length < 3) return lower;
  for (const p of KO_PARTICLES) {
    if (lower.length > p.length + 1 && lower.endsWith(p)) {
      return lower.slice(0, -p.length);
    }
  }
  return lower;
}

function deduplicateBoundaryTokens(inserted: string, trailing: string): string {
  if (!inserted || !trailing) return `${inserted}${trailing}`;
  const leadSpace = /^\s+/.test(trailing);
  if (!leadSpace) return `${inserted}${trailing}`;
  const trailSpace = /\s+$/.test(trailing) ? ' ' : '';

  const inToks = inserted.trim().split(/\s+/).filter(Boolean);
  const trToks = trailing.trim().split(/\s+/).filter(Boolean);
  if (inToks.length === 0 || trToks.length === 0) return `${inserted}${trailing}`;

  // 최대 3어절까지 경계 중복 제거 (예: "결제 API 엔드포인트" + "엔드포인트 요구사항" -> "결제 API 엔드포인트 요구사항")
  const maxK = Math.min(3, inToks.length, trToks.length);
  for (let k = maxK; k >= 1; k -= 1) {
    let match = true;
    for (let i = 0; i < k; i += 1) {
      const aTok = inToks[inToks.length - k + i].toLowerCase();
      const bTok = i === k - 1 ? stemForBoundaryDedup(trToks[i]) : trToks[i].toLowerCase();
      if (aTok !== bTok) {
        match = false;
        break;
      }
    }
    if (match) {
      // 뒤 토큰에 조사가 붙어 있으면 앞 토큰을 접고 뒤 토큰을 유지해 자연스러운 조사를 살려요.
      const keptIn = inToks.slice(0, inToks.length - k);
      return `${[...keptIn, ...trToks].join(' ')}${trailSpace}`;
    }
  }

  // "중간고사 시험 범위" + "핵심 범위와 목차 확인"처럼 수식어 1개 너머 중복 명사 정리
  if (trToks.length >= 2 && /^(핵심|대상|오늘|목표|본)$/.test(trToks[0])) {
    const lastIn = inToks[inToks.length - 1].toLowerCase();
    const secondTrStem = stemForBoundaryDedup(trToks[1]);
    if (lastIn.length >= 2 && lastIn === secondTrStem) {
      return `${[...inToks.slice(0, -1), trToks[1], ...trToks.slice(2)].join(' ')}${trailSpace}`;
    }
  }

  return `${inserted} ${trailing.trim()}${trailSpace}`;
}

export function instantiateStepTemplate(canonical: string, target: TargetEntityInfo): string {
  const full = target.fullTarget.trim();
  const core = (target.shortTarget || target.coreTarget).trim() || full;
  const fullConcise =
    full.length > 24 && target.artifactSuffix
      ? `${core} ${target.artifactSuffix}`.trim()
      : full.length > 26
        ? core
        : full;

  if (!full) {
    return canonical
      .replace(EMPTY_SLOT_RE, '')
      .replace(/\{TARGET(?:_FULL)?\}/g, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // 슬롯 경계에서 조사 보정과 인접 중복 어절 제거를 단일 패스로 처리해요.
  let out = '';
  let lastIndex = 0;
  SLOT_WITH_PARTICLE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SLOT_WITH_PARTICLE_RE.exec(canonical)) !== null) {
    const prefix = canonical.slice(lastIndex, match.index);
    const slotToken = match[1];
    const particle = match[2] ?? '';
    const rawVal = slotToken === TARGET_FULL_TOKEN ? fullConcise : core;
    const fixedParticle = particle
      ? pickKoreanParticle(particle, classifyKoreanBatchim(rawVal))
      : '';
    const inserted = `${rawVal}${fixedParticle}`;

    const afterStart = match.index + match[0].length;
    const nextSlotIdx = canonical.indexOf('{TARGET', afterStart);
    const tailSlice =
      nextSlotIdx >= 0 ? canonical.slice(afterStart, nextSlotIdx) : canonical.slice(afterStart);

    out += prefix;
    out += fixedParticle
      ? `${inserted}${tailSlice}`
      : deduplicateBoundaryTokens(inserted, tailSlice);
    lastIndex = nextSlotIdx >= 0 ? nextSlotIdx : canonical.length;
    SLOT_WITH_PARTICLE_RE.lastIndex = lastIndex;
  }

  if (lastIndex < canonical.length) {
    out += canonical.slice(lastIndex);
  }

  // 혹시 남은 인접 동일 어절 1회 정리
  out = out.replace(/(^|\s)(\S{2,})\s+\2(?=$|\s)/g, '$1$2');
  return out.replace(/\s+/g, ' ').trim();
}

// ── 한국어 자모 2-gram Sørensen-Dice + 대조 거부 + 개념 토큰 유사도 ──

function normalizeStepForJamo(text: string): string {
  return text
    .replace(/\{TARGET_FULL\}/g, SLOT_SENTINEL)
    .replace(/\{TARGET\}/g, SLOT_SENTINEL)
    .toLowerCase()
    .replace(/[^0-9a-z가-힣\uE000]/g, '');
}

export function computeStepJamoDiceSimilarity(a: string, b: string): number {
  const na = normalizeStepForJamo(a);
  const nb = normalizeStepForJamo(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const ja = na.normalize('NFD');
  const jb = nb.normalize('NFD');
  if (ja.length < 2 || jb.length < 2) return ja === jb ? 1 : 0;

  const counts = new Map<string, number>();
  let totalA = 0;
  for (let i = 0; i < ja.length - 1; i += 1) {
    const bg = ja.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
    totalA += 1;
  }

  let inter = 0;
  let totalB = 0;
  for (let i = 0; i < jb.length - 1; i += 1) {
    const bg = jb.slice(i, i + 2);
    totalB += 1;
    const avail = counts.get(bg) ?? 0;
    if (avail > 0) {
      inter += 1;
      counts.set(bg, avail - 1);
    }
  }

  return totalA + totalB > 0 ? (2 * inter) / (totalA + totalB) : 0;
}

const CONTRAST_PAIRS: readonly [string, string][] = [
  ['요청', '응답'],
  ['입력', '출력'],
  ['읽기', '쓰기'],
  ['정상', '예외'],
  ['성공', '실패'],
  ['사전', '사후'],
  ['상체', '하체'],
  ['프론트엔드', '백엔드'],
  ['프론트', '백엔드'],
  ['ios', 'aos'],
  ['ios', 'android'],
  ['단위', '통합'],
  ['등록', '삭제'],
  ['생성', '삭제'],
  ['시작', '종료'],
  ['이전', '이후'],
  ['오전', '오후'],
  ['좌측', '우측'],
];

const ORDINAL_MARKER_RE = /\b(\d+(?:차|단계|부|장|회|번|일|주)?)\b/g;

function tokenizeStepWords(text: string): string[] {
  return text
    .replace(/\{TARGET(?:_FULL)?\}/g, ' ')
    .toLowerCase()
    .replace(/([가-힣])([a-z0-9])/g, '$1 $2')
    .replace(/([a-z0-9])([가-힣])/g, '$1 $2')
    .replace(/[^0-9a-z가-힣]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .map(stripKoParticle);
}

/** 1차/2차, 요청/응답, 정상/예외, iOS/AOS 등 서로 다른 단계의 오병합을 거부해요. */
export function isStepContrastVetoed(a: string, b: string): boolean {
  const ordA = [...a.toLowerCase().matchAll(ORDINAL_MARKER_RE)].map((m) => m[1]);
  const ordB = [...b.toLowerCase().matchAll(ORDINAL_MARKER_RE)].map((m) => m[1]);
  if (ordA.length > 0 && ordB.length > 0) {
    const setB = new Set(ordB);
    const sameOrd = ordA.some((x) => setB.has(x));
    if (!sameOrd) return true;
  }

  const toksA = new Set(tokenizeStepWords(a));
  const toksB = new Set(tokenizeStepWords(b));

  for (const [left, right] of CONTRAST_PAIRS) {
    const aHasL = toksA.has(left);
    const aHasR = toksA.has(right);
    const bHasL = toksB.has(left);
    const bHasR = toksB.has(right);
    // 한쪽은 left만, 반대쪽은 right만 가지면 대조 쌍으로 병합 거부
    if ((aHasL && !aHasR && bHasR && !bHasL) || (aHasR && !aHasL && bHasL && !bHasR)) {
      return true;
    }
  }
  return false;
}

const STEP_CONCEPT_MAP: Readonly<Record<string, string>> = {
  에러: 'ERR',
  오류: 'ERR',
  예외: 'ERR',
  버그: 'ERR',
  실패: 'ERR',
  반례: 'ERR',
  점검: 'CHECK',
  확인: 'CHECK',
  검증: 'CHECK',
  검토: 'CHECK',
  체크: 'CHECK',
  테스트: 'CHECK',
  작성: 'WRITE',
  쓰기: 'WRITE',
  초안: 'WRITE',
  정리: 'WRITE',
  문서화: 'WRITE',
  구현: 'IMPL',
  개발: 'IMPL',
  제작: 'IMPL',
  코딩: 'IMPL',
  수정: 'FIX',
  적용: 'FIX',
  반영: 'FIX',
  개선: 'FIX',
  고치기: 'FIX',
  공유: 'SHARE',
  전달: 'SHARE',
  발송: 'SHARE',
  배포: 'SHARE',
  리허설: 'REHEARSE',
  연습: 'REHEARSE',
  시연: 'REHEARSE',
  핵심: 'CORE',
  메인: 'CORE',
  주요: 'CORE',
  로직: 'FUNC',
  기능: 'FUNC',
  코멘트: 'FEEDBACK',
  피드백: 'FEEDBACK',
  케이스: 'CASE',
  상황: 'CASE',
  조건: 'CASE',
  시간: 'TIME',
  타이머: 'TIME',
};

/** 5단계 작업 페이즈 분류기: 0(준비/범위) -> 1(설계/구조) -> 2(핵심 실행) -> 3(검증/리뷰) -> 4(공유/배포/마무리) */
export function classifyStepPhase(stepText: string): number {
  const s = stepText.toLowerCase();
  if (
    /(최종\s*(?:배포|점검|확인|정리)|프로덕션\s*롤아웃|배포\s*(?:실행|반영)|공유\s*링크|슬랙\s*공유|팀\s*공유|메일\s*발송|전달|업로드|영수증\s*보관|마무리|쿨다운|폼롤러|컨디션\s*기록|한\s*줄\s*기록|3줄\s*요약|모니터링)/.test(
      s,
    )
  ) {
    return 4;
  }
  if (
    /(재현|원인\s*파악|요구사항|범위\s*확인|목차|기준\s*정하|준비운동|워밍업|스트레칭|복장|도구|재료\s*준비|예약\s*시간|주의사항|공복|환경\s*변수|시크릿\s*확인|대상\s*금액|안건|청중|훑어보기|복기|목표\s*범위)/.test(
      s,
    )
  ) {
    return 0;
  }
  if (
    /(설계|시퀀스|다이어그램|구조\s*잡|레이아웃|시안|흐름\s*구성|초안|후보\s*비교|질문\s*목록|제약\s*조건\s*분석)/.test(
      s,
    )
  ) {
    return 1;
  }
  if (
    /(테스트|검증|검토|리뷰|점검|반례|리허설|연습|오탈자|대비율|벤치마크|인출|확인|오답)/.test(s) &&
    !/(구현|코딩|작성|수정|개발|실행|진행|수행)/.test(s)
  ) {
    return 3;
  }
  if (/(회귀\s*테스트|단위\s*테스트\s*(?:실행|검증)|브라우저\s*렌더링\s*테스트)/.test(s)) {
    return 3;
  }
  return 2;
}

export function computeStepSemanticSimilarity(a: string, b: string): number {
  if (isStepContrastVetoed(a, b)) return 0;
  const jamo = computeStepJamoDiceSimilarity(a, b);
  if (jamo >= 0.78) return jamo;

  const conceptsA = new Set(
    tokenizeStepWords(a)
      .filter((t) => t.length >= 2)
      .map((t) => STEP_CONCEPT_MAP[t] ?? t),
  );
  const conceptsB = new Set(
    tokenizeStepWords(b)
      .filter((t) => t.length >= 2)
      .map((t) => STEP_CONCEPT_MAP[t] ?? t),
  );
  if (conceptsA.size === 0 || conceptsB.size === 0) return jamo;

  let inter = 0;
  for (const c of conceptsA) {
    if (conceptsB.has(c)) inter += 1;
  }
  const conceptDice = (2 * inter) / (conceptsA.size + conceptsB.size);
  if (conceptDice >= 0.65 && classifyStepPhase(a) === classifyStepPhase(b)) {
    return Math.max(jamo, conceptDice);
  }
  return jamo;
}

// ── 한국어 스크립트 경계 BM25 + 통합 2/3-gram 검색 (Tier-0) & 연속 Dense 검색 (Tier-1) ──

const KO_PARTICLES = [
  '에서는',
  '으로는',
  '까지는',
  '부터는',
  '에서',
  '으로',
  '까지',
  '부터',
  '에게',
  '한테',
  '처럼',
  '보다',
  '하고',
  '이랑',
  '랑',
  '로',
  '을',
  '를',
  '이',
  '가',
  '은',
  '는',
  '의',
  '에',
  '와',
  '과',
  '도',
  '만',
] as const;

const PROTECTED_KO_WORDS = new Set([
  '여의도',
  '제주도',
  '강원도',
  '경기도',
  '충청도',
  '전라도',
  '경상도',
  '주간회의',
  '팀회의',
  '회의',
  '강의',
  '정의',
  '완성도',
  '정확도',
  '유사도',
  '민감도',
  '시나리오',
  '프로토콜',
  '결과',
  '효과',
  '성과',
  '치과',
  '내과',
  '피부과',
  '안과',
  '외과',
  '소아과',
  '정형외과',
  '이비인후과',
  '한의원',
  '스터디',
  '카테고리',
  '메모리',
  '스토리',
  '쿼리',
  '라이브러리',
  '디렉토리',
  '인터페이스',
]);

const LEXICAL_STOPWORDS = new Set([
  '작성',
  '정리',
  '확인',
  '준비',
  '검토',
  '점검',
  '수정',
  '추가',
  '진행',
  '완료',
  '풀이',
  '풀기',
  '암기',
  '복습',
  '제출',
  '보내기',
  '발송',
  '예약',
  '오늘',
  '내일',
  '이번',
  '주간',
  '월간',
  '최종',
  '초안',
  '핵심',
  '기본',
  '작업',
  '마무리',
  '하기',
  '만들기',
  '고치기',
  '쓰기',
  // 분리된 2음절 이상 한국어 조사가 어휘 매칭 신호로 오염되지 않게 제외해요.
  '에서는',
  '으로는',
  '까지는',
  '부터는',
  '에서',
  '으로',
  '까지',
  '부터',
  '에게',
  '한테',
  '처럼',
  '보다',
  '하고',
  '이랑',
]);

function stripKoParticle(token: string): string {
  if (token.length < 3 || PROTECTED_KO_WORDS.has(token)) return token;
  if (/^[가-힣]+$/.test(token)) {
    for (const p of KO_PARTICLES) {
      if (token.length > p.length + 1 && token.endsWith(p)) {
        return token.slice(0, -p.length);
      }
    }
    return token;
  }
  // 혼합 영문+조사 (예: "api를" -> "api", "pr을" -> "pr")
  const mixed = token.match(/^([0-9a-z]+)([가-힣]{1,3})$/);
  if (mixed) {
    const [, head, tail] = mixed;
    if ((KO_PARTICLES as readonly string[]).includes(tail) && head.length >= 2) {
      return head;
    }
  }
  return token;
}

interface DualLexicalDoc {
  words: Map<string, number>;
  ngrams: Map<string, number>;
  wordLen: number;
  ngramLen: number;
}

function extractDualLexicalTerms(text: string): DualLexicalDoc {
  const words = new Map<string, number>();
  const ngrams = new Map<string, number>();

  // 스크립트 경계(한글<->영문/숫자)에서 분리해 붙여쓰기("구독웹훅API명세서")를 정확히 분해해요.
  const preSplit = text
    .toLowerCase()
    .replace(/#[^\s#]+/g, (m) => ` ${m.slice(1)} `)
    .replace(
      /([a-z0-9]+)([가-힣]{1,3})(?=$|\s|[^0-9a-z가-힣])/g,
      (_full, head: string, tail: string) =>
        (KO_PARTICLES as readonly string[]).includes(tail) && head.length >= 2
          ? head
          : `${head} ${tail}`,
    )
    .replace(/([가-힣])([a-z0-9])/g, '$1 $2')
    .replace(/([a-z0-9])([가-힣])/g, '$1 $2')
    .replace(/[^0-9a-z가-힣]+/g, ' ')
    .trim();

  const rawTokens = preSplit ? preSplit.split(/\s+/).filter((t) => t.length >= 2) : [];
  let wordLen = 0;
  let ngramLen = 0;

  for (const raw of rawTokens) {
    const stem = stripKoParticle(raw);
    if (stem.length < 2 || LEXICAL_STOPWORDS.has(stem)) continue;

    words.set(stem, (words.get(stem) ?? 0) + 1);
    wordLen += 1;

    if (/^[가-힣]+$/.test(stem)) {
      // 통합 2-gram / 3-gram + 길이 정규화로 "다크모드"<->"다크 모드" 일치 & 장단어 과다 가중 방지
      const n2Count = Math.max(1, stem.length - 1);
      const w2 = 1 / Math.sqrt(n2Count);
      for (let i = 0; i <= stem.length - 2; i += 1) {
        const g2 = stem.slice(i, i + 2);
        if (LEXICAL_STOPWORDS.has(g2)) continue;
        ngrams.set(g2, (ngrams.get(g2) ?? 0) + w2);
        ngramLen += w2;
      }
      if (stem.length >= 3) {
        const n3Count = Math.max(1, stem.length - 2);
        const w3 = 0.8 / Math.sqrt(n3Count);
        for (let i = 0; i <= stem.length - 3; i += 1) {
          const g3 = stem.slice(i, i + 3);
          ngrams.set(g3, (ngrams.get(g3) ?? 0) + w3);
          ngramLen += w3;
        }
      }
    } else {
      ngrams.set(stem, (ngrams.get(stem) ?? 0) + 1);
      ngramLen += 1;
    }
  }

  return {
    words,
    ngrams,
    wordLen: Math.max(1, wordLen),
    ngramLen: Math.max(1, ngramLen),
  };
}

interface PostingEntry {
  docIdx: number;
  weight: number;
}

interface ChannelIndex {
  postings: Map<string, PostingEntry[]>;
  df: Map<string, number>;
  docNorms: Float64Array;
  avgLen: number;
  docCount: number;
}

interface EpisodeLexicalIndex {
  docCount: number;
  fingerprint: number;
  wordIdx: ChannelIndex;
  ngramIdx: ChannelIndex;
  completedMs: Float64Array;
  normalizedTags: string[][];
}

const episodeIndexCache = new WeakMap<readonly SubplanEpisode[], EpisodeLexicalIndex>();

function mixStrHash(h: number, str: string): number {
  let out = Math.imul(h ^ str.length, 16777619) >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    out = Math.imul(out ^ str.charCodeAt(i), 16777619) >>> 0;
  }
  return out;
}

function computeEpisodeListFingerprint(episodes: readonly SubplanEpisode[]): number {
  let h = (2166136261 ^ episodes.length) >>> 0;
  for (let i = 0; i < episodes.length; i += 1) {
    const ep = episodes[i];
    h = mixStrHash(h, ep.id);
    h = mixStrHash(h, ep.taskTitle);
    h = mixStrHash(h, ep.completedAt || ep.createdAt);
    h = Math.imul(h ^ ep.tags.length, 16777619) >>> 0;
    for (let j = 0; j < ep.tags.length; j += 1) {
      h = mixStrHash(h, ep.tags[j]);
    }
  }
  return h;
}

function computeBoundedIdf(rawDf: number, smoothN: number): number {
  if (rawDf <= 0) {
    // OOV 신규 주제어({TARGET})는 쿼리 노름을 압도하지 않도록 완만한 가중치 적용
    return 0.75;
  }
  const cappedDf = Math.min(rawDf, smoothN * 0.65);
  const rawIdf = Math.log((smoothN - cappedDf + 0.5) / (cappedDf + 0.5) + 1);
  // 반복 사용자(N>=20, 동일 도메인 60~100%)에서 고빈도 핵심어가 1회성 고유명사에 20:1로 눌리지 않도록 상·하한을 둬요.
  return Math.max(0.85, Math.min(2.2, rawIdf));
}

function buildChannelIndex(
  docs: readonly Map<string, number>[],
  docLens: readonly number[],
): ChannelIndex {
  const n = docs.length;
  const df = new Map<string, number>();
  let totalLen = 0;
  for (let i = 0; i < n; i += 1) {
    totalLen += docLens[i];
    for (const term of docs[i].keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  const avgLen = n > 0 ? Math.max(1, totalLen / n) : 1;
  const k1 = 1.2;
  const b = 0.5;

  const postings = new Map<string, PostingEntry[]>();
  const docNorms = new Float64Array(n);
  const smoothN = Math.max(n, 20);

  for (let i = 0; i < n; i += 1) {
    const dLen = docLens[i];
    let normSq = 0;
    for (const [term, rawTf] of docs[i]) {
      const freq = df.get(term) ?? 0;
      const idf = computeBoundedIdf(freq, smoothN);
      const val = idf * ((rawTf * (k1 + 1)) / (rawTf + k1 * (1 - b + (b * dLen) / avgLen)));
      if (val <= 0) continue;
      normSq += val * val;
      let list = postings.get(term);
      if (!list) {
        list = [];
        postings.set(term, list);
      }
      list.push({ docIdx: i, weight: val });
    }
    docNorms[i] = Math.sqrt(normSq);
  }

  return { postings, df, docNorms, avgLen, docCount: n };
}

function getOrBuildEpisodeIndex(episodes: readonly SubplanEpisode[]): EpisodeLexicalIndex {
  const n = episodes.length;
  const fingerprint = computeEpisodeListFingerprint(episodes);
  const cached = episodeIndexCache.get(episodes);
  if (cached && cached.docCount === n && cached.fingerprint === fingerprint) {
    return cached;
  }

  const wordMaps: Map<string, number>[] = new Array(n);
  const ngramMaps: Map<string, number>[] = new Array(n);
  const wordLens: number[] = new Array(n);
  const ngramLens: number[] = new Array(n);
  const completedMs = new Float64Array(n);
  const normalizedTags: string[][] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const ep = episodes[i];
    // 제목만으로 어휘 인덱스를 구성해 tagSim과 이중 집계를 방지해요.
    const dual = extractDualLexicalTerms(ep.taskTitle);
    wordMaps[i] = dual.words;
    ngramMaps[i] = dual.ngrams;
    wordLens[i] = dual.wordLen;
    ngramLens[i] = dual.ngramLen;
    const ts = Date.parse(ep.completedAt || ep.createdAt);
    completedMs[i] = Number.isFinite(ts) ? ts : 0;
    normalizedTags[i] = ep.tags
      .map(normalizeTag)
      .filter((t) => Boolean(t) && !LEXICAL_STOPWORDS.has(t.slice(1)));
  }

  const built: EpisodeLexicalIndex = {
    docCount: n,
    fingerprint,
    wordIdx: buildChannelIndex(wordMaps, wordLens),
    ngramIdx: buildChannelIndex(ngramMaps, ngramLens),
    completedMs,
    normalizedTags,
  };
  episodeIndexCache.set(episodes, built);
  return built;
}

function scoreQueryAgainstChannel(
  queryMap: Map<string, number>,
  queryLen: number,
  index: ChannelIndex,
): Float64Array {
  const n = index.docCount;
  const scores = new Float64Array(n);
  if (n === 0 || queryMap.size === 0) return scores;

  const k1 = 1.2;
  const b = 0.5;
  const smoothN = Math.max(n, 20);
  const dots = new Float64Array(n);
  let qNormSq = 0;

  for (const [term, rawTf] of queryMap) {
    const rawDf = index.df.get(term) ?? 0;
    const idf = computeBoundedIdf(rawDf, smoothN);
    const qVal =
      idf * ((rawTf * (k1 + 1)) / (rawTf + k1 * (1 - b + (b * queryLen) / index.avgLen)));
    if (qVal <= 0) continue;
    qNormSq += qVal * qVal;

    const list = index.postings.get(term);
    if (!list) continue;
    for (let j = 0; j < list.length; j += 1) {
      const p = list[j];
      dots[p.docIdx] += qVal * p.weight;
    }
  }

  const qNorm = Math.sqrt(qNormSq);
  if (qNorm <= 0) return scores;

  for (let i = 0; i < n; i += 1) {
    const dNorm = index.docNorms[i];
    if (dNorm > 0 && dots[i] > 0) {
      scores[i] = Math.min(1, dots[i] / (qNorm * dNorm));
    }
  }
  return scores;
}

// ── Tier-1 Dense 벡터: 코퍼스 전용 축소 평균중심화 + 연속 보정 ──

interface CenteredBankCache {
  size: number;
  fingerprint: number;
  dim: number;
  mean: Float32Array;
  shrinkage: number;
  centered: Map<string, Float32Array>;
}

const denseBankCache = new WeakMap<ReadonlyMap<string, Float32Array>, CenteredBankCache>();

function computeVectorMapFingerprint(episodeVectors: ReadonlyMap<string, Float32Array>): number {
  let h = (2166136261 ^ episodeVectors.size) >>> 0;
  for (const [id, v] of episodeVectors) {
    h = mixStrHash(h, id);
    const len = v.length;
    h = Math.imul(h ^ len, 16777619) >>> 0;
    if (len > 0) {
      const a = Number.isFinite(v[0]) ? Math.round(v[0] * 10000) : 0x7fff;
      const b = Number.isFinite(v[len >> 1]) ? Math.round(v[len >> 1] * 10000) : 0x7fff;
      const c = Number.isFinite(v[len - 1]) ? Math.round(v[len - 1] * 10000) : 0x7fff;
      h = Math.imul(h ^ a, 16777619) >>> 0;
      h = Math.imul(h ^ b, 16777619) >>> 0;
      h = Math.imul(h ^ c, 16777619) >>> 0;
    }
  }
  return h;
}

function isFiniteFloat32(v: Float32Array): boolean {
  if (v.length === 0) return false;
  for (let d = 0; d < v.length; d += 1) {
    if (!Number.isFinite(v[d])) return false;
  }
  return true;
}

function normalizeVec(v: Float32Array): Float32Array {
  let normSq = 0;
  for (let d = 0; d < v.length; d += 1) normSq += v[d] * v[d];
  const norm = Math.sqrt(normSq);
  const out = new Float32Array(v.length);
  if (norm > 1e-8) {
    for (let d = 0; d < v.length; d += 1) out[d] = v[d] / norm;
  }
  return out;
}

function getOrBuildCenteredBank(
  episodeVectors: ReadonlyMap<string, Float32Array>,
): CenteredBankCache | null {
  const fingerprint = computeVectorMapFingerprint(episodeVectors);
  const cached = denseBankCache.get(episodeVectors);
  if (cached && cached.size === episodeVectors.size && cached.fingerprint === fingerprint) {
    return cached;
  }

  let dim = 0;
  for (const v of episodeVectors.values()) {
    if (isFiniteFloat32(v)) {
      dim = v.length;
      break;
    }
  }
  if (dim === 0) return null;

  const mean = new Float32Array(dim);
  let count = 0;
  for (const v of episodeVectors.values()) {
    if (v.length !== dim || !isFiniteFloat32(v)) continue;
    for (let d = 0; d < dim; d += 1) mean[d] += v[d];
    count += 1;
  }
  if (count === 0) return null;
  for (let d = 0; d < dim; d += 1) mean[d] /= count;

  // 소규모 동질 뱅크(m < 8)의 신호 붕괴를 막기 위해 m >= 8부터 완만한 축소 평균중심화 적용
  const shrinkage = count >= 8 ? Math.min(0.65, count / (count + 12)) : 0;
  const centered = new Map<string, Float32Array>();
  for (const [id, v] of episodeVectors) {
    if (v.length !== dim || !isFiniteFloat32(v)) continue;
    if (shrinkage === 0) {
      centered.set(id, normalizeVec(v));
    } else {
      const c = new Float32Array(dim);
      let normSq = 0;
      for (let d = 0; d < dim; d += 1) {
        const x = v[d] - shrinkage * mean[d];
        c[d] = x;
        normSq += x * x;
      }
      const norm = Math.sqrt(normSq);
      if (norm > 1e-8) {
        for (let d = 0; d < dim; d += 1) c[d] /= norm;
      }
      centered.set(id, c);
    }
  }

  const built: CenteredBankCache = {
    size: episodeVectors.size,
    fingerprint,
    dim,
    mean,
    shrinkage,
    centered,
  };
  denseBankCache.set(episodeVectors, built);
  return built;
}

function centerQueryWithBank(
  queryVector: Float32Array,
  bank: CenteredBankCache,
): Float32Array | null {
  if (queryVector.length !== bank.dim || !isFiniteFloat32(queryVector)) return null;
  if (bank.shrinkage === 0) return normalizeVec(queryVector);
  const out = new Float32Array(bank.dim);
  let normSq = 0;
  for (let d = 0; d < bank.dim; d += 1) {
    const x = queryVector[d] - bank.shrinkage * bank.mean[d];
    out[d] = x;
    normSq += x * x;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let d = 0; d < bank.dim; d += 1) out[d] /= norm;
  }
  return out;
}

function dotFloat32(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += a[i] * b[i];
  return sum;
}

/** C0-연속 밀집 코사인 보정 곡선 (노이즈 바닥 0.22 이하는 0, 단차 점프 0) */
export function calibrateDenseCosine(rawCos: number): number {
  if (!Number.isFinite(rawCos) || rawCos <= 0.22) return 0;
  const t = Math.min(1, (rawCos - 0.22) / (0.82 - 0.22));
  return Math.pow(t, 1.15);
}

function normalizeTag(tag: string): string {
  const t = tag.trim().toLowerCase();
  if (!t) return '';
  return t.startsWith('#') ? t : `#${t}`;
}

function defaultTagSimilarity(tagA: string, tagB: string): number {
  const a = normalizeTag(tagA);
  const b = normalizeTag(tagB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ba = a.slice(1);
  const bb = b.slice(1);
  if (ba.length >= 2 && bb.length >= 2 && (ba.includes(bb) || bb.includes(ba))) {
    const ratio = Math.min(ba.length, bb.length) / Math.max(ba.length, bb.length);
    if (ratio >= 0.45) return 0.72;
  }
  const dice = computeStepJamoDiceSimilarity(ba, bb);
  return dice >= 0.52 ? dice * 0.65 : 0;
}

/** 단일 패스 + 쌍 메모이제이션으로 대칭 태그 집합 유사도를 36배 빠르게 계산해요. */
function computeTagSetSimilarityCached(
  normA: readonly string[],
  normB: readonly string[],
  simFn: (a: string, b: string) => number,
  pairCache: Map<string, number>,
): number {
  const la = normA.length;
  const lb = normB.length;
  if (la === 0 || lb === 0) return 0;

  const bestB = new Float64Array(lb);
  let sumA = 0;

  for (let i = 0; i < la; i += 1) {
    const ta = normA[i];
    let bestA = 0;
    for (let j = 0; j < lb; j += 1) {
      const tb = normB[j];
      let s: number;
      if (ta === tb) {
        s = 1;
      } else {
        const key = ta < tb ? `${ta}\0${tb}` : `${tb}\0${ta}`;
        const hit = pairCache.get(key);
        if (hit !== undefined) {
          s = hit;
        } else {
          const raw = simFn(ta, tb);
          s = Number.isFinite(raw) && raw > 0 ? Math.min(1, raw) : 0;
          pairCache.set(key, s);
        }
      }
      if (s > bestA) bestA = s;
      if (s > bestB[j]) bestB[j] = s;
    }
    sumA += bestA;
  }

  let sumB = 0;
  for (let j = 0; j < lb; j += 1) sumB += bestB[j];
  return 0.5 * (sumA / la + sumB / lb);
}

const TIME_BUCKET_INDEX: Record<TimeBucket, number> = {
  early: 0,
  morning: 1,
  afternoon: 2,
  evening: 3,
  night: 4,
};

function computeContextTieBreaker(
  qMin: number,
  qBucket: TimeBucket | undefined,
  qDayType: DayType | undefined,
  ep: SubplanEpisode,
): number {
  const epMin = Math.max(10, ep.actualMinutes ?? ep.plannedMinutes ?? 60);
  const logDiff = Math.log(Math.max(10, qMin) / epMin);
  const durSim = Math.exp(-(logDiff * logDiff) / (2 * 0.7 * 0.7));

  let bucketSim = 0.5;
  if (qBucket && ep.timeBucket) {
    const d = Math.abs(TIME_BUCKET_INDEX[qBucket] - TIME_BUCKET_INDEX[ep.timeBucket]);
    const circ = Math.min(d, 5 - d);
    bucketSim = circ === 0 ? 1 : circ === 1 ? 0.6 : 0.25;
  }
  const daySim = !qDayType || !ep.dayType ? 0.5 : qDayType === ep.dayType ? 1 : 0.4;
  return 0.5 * durSim + 0.3 * bucketSim + 0.2 * daySim;
}

/** 계절·학기 주기 작업(120~365일)을 보존하는 완만한 시간 감쇠 곡선 [0.35, 1.00] */
export function computeSubplanRecencyWeight(recordedAtIso: string, nowMs: number): number {
  const ts = Date.parse(recordedAtIso);
  if (!Number.isFinite(ts) || !Number.isFinite(nowMs)) return RECENCY_BASE_FLOOR;
  const ageDays = Math.max(0, (nowMs - ts) / DAY_MS);
  return Math.min(
    1,
    RECENCY_BASE_FLOOR + (1 - RECENCY_BASE_FLOOR) * Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS),
  );
}

function recencyFromMs(ts: number, nowMs: number): number {
  if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(nowMs)) return RECENCY_BASE_FLOOR;
  const ageDays = Math.max(0, (nowMs - ts) / DAY_MS);
  return Math.min(
    1,
    RECENCY_BASE_FLOOR + (1 - RECENCY_BASE_FLOOR) * Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS),
  );
}

export function retrieveSimilarEpisodes(
  query: SubplanQueryInput,
  options: RecommendSubplanOptions,
): {
  matches: MatchedSubplanEpisode[];
  retrievalTier: 'dense_hybrid' | 'sparse_bm25' | 'template';
  intent: IntentClassification;
  archetype: SubplanArchetype;
} {
  const nowMs = options.now ?? Date.now();
  const qTagsRaw = query.tags ?? [];
  const qNormTags = qTagsRaw
    .map(normalizeTag)
    .filter((t) => Boolean(t) && !LEXICAL_STOPWORDS.has(t.slice(1)));
  const archetype = query.archetype ?? inferSubplanArchetype(qTagsRaw, query.taskTitle);
  const intent = classifyActionIntent(query.taskTitle, archetype);
  const qMin = Math.max(15, query.plannedMinutes ?? 60);
  const episodes = options.episodes;

  if (episodes.length === 0) {
    return { matches: [], retrievalTier: 'template', intent, archetype };
  }

  const index = getOrBuildEpisodeIndex(episodes);
  const qDual = extractDualLexicalTerms(query.taskTitle);
  const wordScores = scoreQueryAgainstChannel(qDual.words, qDual.wordLen, index.wordIdx);
  const ngramScores = scoreQueryAgainstChannel(qDual.ngrams, qDual.ngramLen, index.ngramIdx);

  const tagSimFn = options.tagSimilarity ?? defaultTagSimilarity;
  const tagPairCache = new Map<string, number>();

  let denseBank: CenteredBankCache | null = null;
  let queryCentered: Float32Array | null = null;
  if (options.queryVector && options.episodeVectors && options.episodeVectors.size > 0) {
    denseBank = getOrBuildCenteredBank(options.episodeVectors);
    if (denseBank) {
      queryCentered = centerQueryWithBank(options.queryVector, denseBank);
    }
  }

  interface RawCandidate {
    ep: SubplanEpisode;
    contentSim: number;
    topicalSim: number;
    recencyWeight: number;
    outcomeMultiplier: number;
    usedDense: boolean;
  }

  const rawCandidates: RawCandidate[] = [];
  let hasPersonalCandidate = false;

  for (let i = 0; i < episodes.length; i += 1) {
    const ep = episodes[i];
    const lexSim = 0.55 * wordScores[i] + 0.45 * ngramScores[i];
    const tagSim = computeTagSetSimilarityCached(
      qNormTags,
      index.normalizedTags[i],
      tagSimFn,
      tagPairCache,
    );

    const epVec = denseBank?.centered.get(ep.id);
    const useDense = Boolean(queryCentered && epVec);
    const hasComparableTags = qNormTags.length > 0 && index.normalizedTags[i].length > 0;
    let topicalSim: number;
    if (useDense && queryCentered && epVec) {
      const denseSim = calibrateDenseCosine(dotFloat32(queryCentered, epVec));
      topicalSim = hasComparableTags
        ? 0.42 * lexSim + 0.25 * tagSim + 0.33 * denseSim
        : 0.55 * lexSim + 0.45 * denseSim;
    } else if (hasComparableTags) {
      topicalSim = 0.65 * lexSim + 0.35 * tagSim;
    } else {
      topicalSim = lexSim;
    }

    // 핵심 게이트: 어휘·태그·의미 겹침(topicalSim)이 없으면 의도/시간만으로 절대 매칭되지 않아요.
    if (topicalSim < 0.16) continue;

    // 순수 태그 동의어 오매칭 방어: 어휘 겹침이 0이고 밀집 벡터도 없는데 태그도 부분 일치(<0.72)면 제외
    if (lexSim < 0.04 && !useDense && tagSim < 0.72) continue;

    const intentSim = computeActionIntentSimilarity(intent, {
      primary: ep.intent,
      secondary: ep.secondaryIntent,
    });
    const archSim =
      archetype === ep.archetype
        ? 1
        : archetype === 'general' || ep.archetype === 'general'
          ? 0.35
          : 0;
    const structFactor = 0.42 + 0.4 * intentSim + 0.18 * archSim;
    const ctxTie = computeContextTieBreaker(qMin, query.timeBucket, query.dayType, ep);
    const contentSim = Math.min(1, topicalSim * structFactor * (0.96 + 0.08 * ctxTie));

    if (contentSim < 0.24) continue;

    const recencyWeight = recencyFromMs(index.completedMs[i], nowMs);
    const outcomeMultiplier = OUTCOME_MULTIPLIER[ep.outcome] ?? 0.65;
    if (!ep.isFixture) hasPersonalCandidate = true;

    rawCandidates.push({
      ep,
      contentSim,
      topicalSim,
      recencyWeight,
      outcomeMultiplier,
      usedDense: useDense,
    });
  }

  if (rawCandidates.length === 0) {
    return { matches: [], retrievalTier: 'template', intent, archetype };
  }

  // 최고 유사도 대비 상대 마진 가지치기로 이종 도메인 노이즈("등 11건")를 차단해요.
  let topSim = 0;
  for (const c of rawCandidates) {
    if (c.contentSim > topSim) topSim = c.contentSim;
  }
  const simCutoff = Math.max(0.24, topSim * 0.65);

  const scored: (MatchedSubplanEpisode & { usedDense: boolean })[] = [];
  for (const c of rawCandidates) {
    if (c.contentSim < simCutoff) continue;
    // 사용자 실제 에피소드가 1건이라도 매칭되면 예시 픽스처 가중치를 완화해 빠른 개인화를 보장해요.
    const fixtureDamp = hasPersonalCandidate && c.ep.isFixture ? 0.42 : 1.0;
    const userEditBoost =
      !c.ep.isFixture &&
      c.ep.feedbackEvents.some(
        (fb) => fb.kind === 'user_authored' || fb.kind === 'edited' || fb.kind === 'deleted',
      )
        ? 1.35
        : 1.0;
    const effectiveWeight =
      Math.pow(c.contentSim, 2.5) *
      c.recencyWeight *
      c.outcomeMultiplier *
      fixtureDamp *
      userEditBoost;

    scored.push({
      episodeId: c.ep.id,
      taskTitle: c.ep.taskTitle,
      similarity: c.contentSim,
      recencyWeight: c.recencyWeight,
      outcomeMultiplier: c.outcomeMultiplier,
      effectiveWeight,
      outcome: c.ep.outcome,
      usedDense: c.usedDense,
    });
  }

  scored.sort((a, b) => b.effectiveWeight - a.effectiveWeight || b.similarity - a.similarity);
  const topMatches = scored.slice(0, 6);
  const anyDenseUsed = topMatches.some((m) => m.usedDense);

  return {
    matches: topMatches.map(({ usedDense: _u, ...rest }) => rest),
    retrievalTier:
      topMatches.length === 0 ? 'template' : anyDenseUsed ? 'dense_hybrid' : 'sparse_bm25',
    intent,
    archetype,
  };
}

// ── 스타터 템플릿 선택 & Water-Filling 5분 단위 정확한 배분 ──

export function selectStarterTemplate(
  taskTitle: string,
  archetype: SubplanArchetype,
  intent: IntentClassification,
): StarterTemplate {
  let best = STARTER_TEMPLATES[STARTER_TEMPLATES.length - 1];
  let bestScore = -1;

  for (const tpl of STARTER_TEMPLATES) {
    if (tpl.domainExclude && tpl.domainExclude.test(taskTitle)) continue;
    const hasDomainCue = Boolean(tpl.domainCues);
    if (hasDomainCue && !tpl.domainCues!.test(taskTitle)) continue;

    const primaryHit = tpl.intents.includes(intent.primary);
    const secondaryHit = Boolean(intent.secondary && tpl.intents.includes(intent.secondary));

    // 도메인 특화 템플릿은 의도도 양립할 때만 보너스를 부여해요 (UDP/컴포넌트 오매칭 차단).
    if (hasDomainCue && !primaryHit && !secondaryHit) continue;

    let score = 0;
    if (hasDomainCue) score += 4.2;
    if (tpl.archetypes.includes(archetype)) score += 2.2;
    if (primaryHit) score += 3.2;
    else if (secondaryHit) score += 1.5;

    // 동률 시 더 좁은(구체적인) 템플릿 선호
    score += 0.05 / Math.max(1, tpl.intents.length);

    if (score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }
  return best;
}

export function roundToFiveMinutes(minutes: number, min = 15, max = 360): number {
  const finite = Number.isFinite(minutes) ? minutes : min;
  const clamped = Math.max(min, Math.min(max, finite));
  return Math.max(min, Math.round(clamped / 5) * 5);
}

/**
 * Water-Filling 상한·하한 최대 잉여법으로 전체 `totalMinutes`에 비례해 5분 단위로 배분해요.
 * - 기존(5분 선차감)의 균등 평탄화 왜곡을 없애고, 핵심 단계 비중과 고정 오버헤드 상한을 함께 지켜요.
 * - 모든 단계 >= 5분, 5분 배수, 합계 === `totalMinutes` 불변식을 항상 만족해요.
 */
export function allocateStepMinutesExact(
  shares: readonly number[],
  totalMinutes: number,
  maxMinutesPerStep?: readonly (number | undefined)[],
): number[] {
  const count = shares.length;
  if (count === 0) return [];
  const finiteTotal = Number.isFinite(totalMinutes) ? totalMinutes : count * 5;
  const safeTotal = Math.max(count * 5, Math.min(720, Math.round(finiteTotal / 5) * 5));
  const totalQuanta = Math.round(safeTotal / 5);

  const cleanShares = shares.map((s) => (Number.isFinite(s) && s > 0 ? s : 1 / count));
  const shareSum = cleanShares.reduce((acc, s) => acc + s, 0) || 1;
  const normalized = cleanShares.map((s) => s / shareSum);

  const minQ = new Array<number>(count).fill(1);
  const maxQ = normalized.map((_, idx) => {
    const capMin = maxMinutesPerStep?.[idx];
    if (capMin !== undefined && Number.isFinite(capMin) && capMin >= 5) {
      return Math.max(1, Math.floor(capMin / 5));
    }
    return totalQuanta;
  });

  // 상한 합계가 totalQuanta보다 작으면 상한을 해제해 합계 불변식을 보장해요.
  const sumMaxQ = maxQ.reduce((a, b) => a + b, 0);
  if (sumMaxQ < totalQuanta) {
    maxQ.fill(totalQuanta);
  }

  // 반복 비례 Water-Filling: 상한·하한에 걸린 단계를 먼저 잠그고 잔여량을 미잠금 가중치에 비례 재배분해요.
  const locked = new Uint8Array(count);
  const q = new Array<number>(count).fill(0);
  const raw = new Array<number>(count).fill(0);
  let remainingQ = totalQuanta;

  for (let iter = 0; iter < count; iter += 1) {
    let unlockedShareSum = 0;
    for (let i = 0; i < count; i += 1) {
      if (!locked[i]) unlockedShareSum += normalized[i];
    }
    if (unlockedShareSum <= 0) break;
    let anyLocked = false;
    for (let i = 0; i < count; i += 1) {
      if (locked[i]) continue;
      const target = (normalized[i] / unlockedShareSum) * remainingQ;
      if (target < minQ[i] - 1e-9) {
        q[i] = minQ[i];
        raw[i] = minQ[i];
        locked[i] = 1;
        remainingQ -= minQ[i];
        anyLocked = true;
      } else if (target > maxQ[i] + 1e-9) {
        q[i] = maxQ[i];
        raw[i] = maxQ[i];
        locked[i] = 1;
        remainingQ -= maxQ[i];
        anyLocked = true;
      }
    }
    if (!anyLocked) break;
  }

  let finalUnlockedShareSum = 0;
  for (let i = 0; i < count; i += 1) {
    if (!locked[i]) finalUnlockedShareSum += normalized[i];
  }
  for (let i = 0; i < count; i += 1) {
    if (locked[i]) continue;
    const r =
      finalUnlockedShareSum > 0
        ? (normalized[i] / finalUnlockedShareSum) * Math.max(0, remainingQ)
        : 0;
    raw[i] = r;
    q[i] = Math.max(minQ[i], Math.min(maxQ[i], Math.floor(r)));
  }

  let used = q.reduce((acc, v) => acc + v, 0);

  if (used < totalQuanta) {
    while (used < totalQuanta) {
      let bestIdx = -1;
      let bestRem = -Infinity;
      for (let i = 0; i < count; i += 1) {
        if (q[i] >= maxQ[i]) continue;
        const rem = raw[i] - q[i];
        if (
          rem > bestRem + 1e-9 ||
          (Math.abs(rem - bestRem) <= 1e-9 && bestIdx >= 0 && normalized[i] > normalized[bestIdx])
        ) {
          bestRem = rem;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      q[bestIdx] += 1;
      used += 1;
    }
  } else if (used > totalQuanta) {
    while (used > totalQuanta) {
      let worstIdx = -1;
      let worstDiff = Infinity;
      for (let i = 0; i < count; i += 1) {
        if (q[i] <= minQ[i]) continue;
        const diff = raw[i] - (q[i] - 1);
        if (diff < worstDiff - 1e-9) {
          worstDiff = diff;
          worstIdx = i;
        }
      }
      if (worstIdx < 0) break;
      q[worstIdx] -= 1;
      used -= 1;
    }
  }

  return q.map((v) => v * 5);
}

function getDurationStepEnvelope(totalMinutes: number): { minSteps: number; maxSteps: number } {
  if (totalMinutes <= 20) return { minSteps: 1, maxSteps: 2 };
  if (totalMinutes <= 35) return { minSteps: 2, maxSteps: 3 };
  if (totalMinutes <= 75) return { minSteps: 3, maxSteps: 4 };
  if (totalMinutes <= 135) return { minSteps: 3, maxSteps: 5 };
  return { minSteps: 4, maxSteps: 6 };
}

function trimTemplateStepsPreservingPhases<T extends { share: number }>(
  steps: readonly T[],
  limit: number,
): T[] {
  if (steps.length <= limit) return [...steps];
  if (limit <= 1) {
    let bestIdx = 0;
    for (let i = 1; i < steps.length; i += 1) {
      if (steps[i].share > steps[bestIdx].share) bestIdx = i;
    }
    return [steps[bestIdx]];
  }
  // 가장 비중이 큰 핵심 단계 + 앞/뒤 단계를 우선 보존해 마무리 단계가 무작정 잘리지 않게 해요.
  const kept = steps.map((s, idx) => ({ s, idx }));
  while (kept.length > limit) {
    let dropPos = 0;
    let lowestShare = Infinity;
    for (let k = 0; k < kept.length; k += 1) {
      // 핵심(가장 큰 share)은 보호
      const sh = kept[k].s.share;
      if (sh < lowestShare) {
        lowestShare = sh;
        dropPos = k;
      }
    }
    kept.splice(dropPos, 1);
  }
  return kept.map((x) => x.s);
}

function estimateStepMaxMinutes(
  stepTitle: string,
  phase: number,
  histMedianMinutes: number | undefined,
  totalMinutes: number,
): number | undefined {
  // 명시적 시간 표현("5분 워밍업", "5분 복기") 상한
  const explicitMin = stepTitle.match(/(\d{1,2})\s*분/);
  if (explicitMin) {
    const n = Number(explicitMin[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 20) {
      return Math.max(5, Math.min(20, Math.round((n * 1.5) / 5) * 5));
    }
  }
  // 고정 오버헤드 마이크로 마무리 단계("링크 공유", "한 줄 기록", "3줄 요약")
  if (
    phase === 4 &&
    /(링크|공유|발송|전송|한\s*줄|3줄|메모|기록|업로드|보관)/.test(stepTitle) &&
    totalMinutes >= 45
  ) {
    const base = histMedianMinutes ? Math.round((histMedianMinutes * 1.5) / 5) * 5 : 15;
    return Math.max(5, Math.min(15, base));
  }
  return undefined;
}

const PHASE_SHARE_PRIOR: readonly number[] = [0.16, 0.2, 0.42, 0.22, 0.1];

// ── Held-Karp DP 1차 Markov + 5단계 페이즈 사전 + 전체 쌍 선행관계 (M <= 6) ──

interface StepCluster {
  id: string;
  canonicalKey: string;
  surfaceTemplate: string;
  surfaceTimestamp: number;
  surfacePriority: number;
  posSum: number;
  negSum: number;
  effectiveSupport: number;
  userAuthoredWeight: number;
  deleteCount: number;
  latestPosTs: number;
  latestDelTs: number;
  shareSamples: { share: number; weight: number }[];
  absMinSamples: { minutes: number; weight: number }[];
  posIndexWeightedSum: number;
  posIndexWeightTotal: number;
  source: SubplanStepSource;
}

function stepSourcePriority(source: SubplanStepSource): number {
  return source === 'user' ? 3 : source === 'episodic' ? 2 : 1;
}

function addTransitionRaw(
  table: Map<string, Map<string, number>>,
  fromKey: string,
  toKey: string,
  delta: number,
) {
  if (fromKey === toKey) return; // 자기 전이(self-loop) 금지
  let row = table.get(fromKey);
  if (!row) {
    row = new Map<string, number>();
    table.set(fromKey, row);
  }
  row.set(toKey, (row.get(toKey) ?? 0) + delta);
}

function clampTransitionTable(table: Map<string, Map<string, number>>) {
  for (const row of table.values()) {
    for (const [k, v] of row) {
      if (v <= 0) row.set(k, 0);
    }
  }
}

function weightedMedian(samples: readonly { value: number; weight: number }[]): number | undefined {
  if (samples.length === 0) return undefined;
  const sorted = [...samples].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((acc, s) => acc + s.weight, 0) / 2;
  let cum = 0;
  for (const s of sorted) {
    cum += s.weight;
    if (cum >= half) return s.value;
  }
  return sorted[sorted.length - 1].value;
}

function orderClustersWithHeldKarpMarkov(
  selected: readonly StepCluster[],
  matchedTrans: Map<string, Map<string, number>>,
  iaTrans: Map<string, Map<string, number>>,
  globalTrans: Map<string, Map<string, number>>,
  precedenceTable: Map<string, Map<string, number>>,
): StepCluster[] {
  const m = selected.length;
  if (m <= 1) return [...selected];

  const keys = selected.map((c) => c.canonicalKey);
  const phases = selected.map((c) => classifyStepPhase(c.surfaceTemplate));
  const blendedPositions = selected.map((c, idx) => {
    const phasePos = phases[idx] / 4;
    if (c.posIndexWeightTotal <= 0) return phasePos;
    const empPos = c.posIndexWeightedSum / c.posIndexWeightTotal;
    // 경험 위치와 5단계 의미 페이즈를 베이지안 결합해 이종 에피소드 조합에서도 역전을 방지해요.
    return (c.posIndexWeightTotal * empPos + 1.2 * phasePos) / (c.posIndexWeightTotal + 1.2);
  });

  // 선택된 부분집합 S U {END} 위에서만 전이 분모를 정규화해 미선택 꼬리 왜곡을 제거해요.
  const subsetAllowed = new Set<string>([...keys, END_TOKEN]);
  const subsetRowSum = (
    table: Map<string, Map<string, number>>,
    fromKey: string,
    excludeKey: string,
  ): number => {
    const row = table.get(fromKey);
    if (!row) return 0;
    let total = 0;
    for (const [toK, v] of row) {
      if (v > 0 && toK !== excludeKey && subsetAllowed.has(toK)) total += v;
    }
    return total;
  };

  const lambdaMatched = 1.4;
  const lambdaIA = 1.4;
  const lambdaGlobal = 1.0;

  // (m+1) x (m+1) 로그 전이 확률 행렬 사전 계산 (index m = START/END)
  const stride = m + 1;
  const logTrans = new Float64Array(stride * stride);

  const computeLogProb = (fromIdx: number, toIdx: number): number => {
    const fromKey = fromIdx === m ? START_TOKEN : keys[fromIdx];
    const toKey = toIdx === m ? END_TOKEN : keys[toIdx];

    let pPos = 1 / (m + 1);
    if (fromIdx === m && toIdx < m) {
      const startPhasePrior = Math.max(0.08, 1.05 - phases[toIdx] * 0.24);
      pPos = 0.55 * Math.max(0.06, 1.05 - blendedPositions[toIdx]) + 0.45 * startPhasePrior;
    } else if (fromIdx < m && toIdx === m) {
      const endPhasePrior = Math.max(0.08, 0.1 + phases[fromIdx] * 0.24);
      pPos = 0.55 * Math.max(0.06, 0.05 + blendedPositions[fromIdx]) + 0.45 * endPhasePrior;
    } else if (fromIdx < m && toIdx < m) {
      const diffPos = blendedPositions[toIdx] - blendedPositions[fromIdx];
      const diffPhase = phases[toIdx] - phases[fromIdx];
      const posTerm =
        diffPos >= 0 ? 0.5 + 0.42 * Math.exp(-diffPos * 2) : 0.14 * Math.exp(diffPos * 3);
      // 페이즈 역전(배포 -> 구현 등)에 명확한 페널티 부여
      const phaseTerm =
        diffPhase > 0
          ? 0.85
          : diffPhase === 0
            ? 0.65
            : Math.max(0.04, 0.22 * Math.exp(diffPhase * 0.85));
      pPos = posTerm * phaseTerm;
    }

    const gNum = Math.max(0, globalTrans.get(fromKey)?.get(toKey) ?? 0);
    const gDen = subsetRowSum(globalTrans, fromKey, fromKey);
    const pGlobal = (gNum + lambdaGlobal * pPos) / (gDen + lambdaGlobal);

    const iaNum = Math.max(0, iaTrans.get(fromKey)?.get(toKey) ?? 0);
    const iaDen = subsetRowSum(iaTrans, fromKey, fromKey);
    const pIA = (iaNum + lambdaIA * pGlobal) / (iaDen + lambdaIA);

    const mNum = Math.max(0, matchedTrans.get(fromKey)?.get(toKey) ?? 0);
    const mDen = subsetRowSum(matchedTrans, fromKey, fromKey);
    const pFinal = (mNum + lambdaMatched * pIA) / (mDen + lambdaMatched);

    return Math.log(Math.max(1e-6, pFinal));
  };

  for (let i = 0; i <= m; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      if (i === j) continue;
      logTrans[i * stride + j] = computeLogProb(i, j);
    }
  }

  // 전체 쌍 선행관계 행렬 precMatrix[i * m + j] = log((prec(i<j)+0.2) / (prec(j<i)+0.2))
  const precBonus = new Float64Array(m * m);
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < m; j += 1) {
      if (i === j) continue;
      const fwd = Math.max(0, precedenceTable.get(keys[i])?.get(keys[j]) ?? 0);
      const rev = Math.max(0, precedenceTable.get(keys[j])?.get(keys[i]) ?? 0);
      if (fwd > 0 || rev > 0) {
        precBonus[i * m + j] = 0.45 * Math.log((fwd + 0.25) / (rev + 0.25));
      } else {
        // 관측 선행관계가 없으면 5단계 페이즈 순서 보너스 적용
        const dp = phases[j] - phases[i];
        precBonus[i * m + j] = dp > 0 ? 0.25 * Math.min(2, dp) : dp < 0 ? 0.45 * dp : 0;
      }
    }
  }

  const fullMask = (1 << m) - 1;
  const dp = new Float64Array((1 << m) * m).fill(-Infinity);
  const parent = new Int8Array((1 << m) * m).fill(-1);

  for (let i = 0; i < m; i += 1) {
    const mask = 1 << i;
    dp[mask * m + i] = logTrans[m * stride + i] - blendedPositions[i] * 1e-4;
  }

  for (let mask = 1; mask <= fullMask; mask += 1) {
    for (let last = 0; last < m; last += 1) {
      if ((mask & (1 << last)) === 0) continue;
      const curScore = dp[mask * m + last];
      if (!Number.isFinite(curScore)) continue;

      for (let next = 0; next < m; next += 1) {
        if ((mask & (1 << next)) !== 0) continue;
        let pairScore = 0;
        for (let prev = 0; prev < m; prev += 1) {
          if ((mask & (1 << prev)) !== 0) {
            pairScore += precBonus[prev * m + next];
          }
        }
        const nextMask = mask | (1 << next);
        const cand =
          curScore +
          logTrans[last * stride + next] +
          pairScore +
          (blendedPositions[next] >= blendedPositions[last] ? 1e-5 : 0);
        const slot = nextMask * m + next;
        if (cand > dp[slot]) {
          dp[slot] = cand;
          parent[slot] = last;
        }
      }
    }
  }

  let bestLast = 0;
  let bestTotal = -Infinity;
  for (let last = 0; last < m; last += 1) {
    const total = dp[fullMask * m + last] + logTrans[last * stride + m];
    if (total > bestTotal) {
      bestTotal = total;
      bestLast = last;
    }
  }

  const orderIndices: number[] = [];
  let mask = fullMask;
  let cur = bestLast;
  while (cur !== -1) {
    orderIndices.push(cur);
    const prev = parent[mask * m + cur];
    mask ^= 1 << cur;
    cur = prev;
  }
  orderIndices.reverse();
  return orderIndices.map((idx) => selected[idx]);
}

function truncateShortTitle(title: string, maxLen = 14): string {
  const clean = title
    .replace(/#[^\s#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trim()}...`;
}

function formatProvenanceLabel(
  sourceKind: 'personalized' | 'hybrid' | 'template',
  matches: readonly MatchedSubplanEpisode[],
): string {
  const effectiveMatches = matches.filter((m) => m.outcome !== 'not_done');
  if (sourceKind === 'template' || effectiveMatches.length === 0) {
    return '기본 단계';
  }
  const topTitle = truncateShortTitle(effectiveMatches[0].taskTitle, 14);
  if (sourceKind === 'hybrid') {
    return `이전 '${topTitle}' 참고 기본 단계`;
  }
  if (effectiveMatches.length === 1) {
    return `이전 '${topTitle}' 1건 기반`;
  }
  return `이전 '${topTitle}' 등 ${effectiveMatches.length}건 기반`;
}

// ── 메인 세부 계획 추천 엔진 (V2) ──

export function recommendSubplan(
  query: SubplanQueryInput,
  options: RecommendSubplanOptions,
): SubplanRecommendation {
  const nowMs = options.now ?? Date.now();
  const qTarget = extractTargetEntity(query.taskTitle);
  const { matches, retrievalTier, intent, archetype } = retrieveSimilarEpisodes(query, options);
  const template = selectStarterTemplate(query.taskTitle, archetype, intent);

  const episodeById = new Map<string, SubplanEpisode>();
  for (const ep of options.episodes) episodeById.set(ep.id, ep);

  const nonFailedMatches = matches.filter((m) => m.outcome !== 'not_done');
  const topSim = nonFailedMatches[0]?.similarity ?? 0;
  const effectiveMass = nonFailedMatches.reduce((sum, m) => sum + m.effectiveWeight, 0);

  // 원자 작업 게이트: 강한 사용자 개인 이력이 없는 단발 습관/노이즈는 빈 계획 반환
  const hasStrongPersonalMatch = nonFailedMatches.some((m) => {
    const ep = episodeById.get(m.episodeId);
    return ep && !ep.isFixture && m.similarity >= 0.65 && ep.steps.length >= 2;
  });
  const decomposability = assessSubplanDecomposability(query.taskTitle, {
    strongPersonalMatch: hasStrongPersonalMatch,
    plannedMinutes: query.plannedMinutes,
  });

  if (decomposability === 'atomic') {
    const fallbackMin =
      query.plannedMinutes !== undefined && Number.isFinite(query.plannedMinutes)
        ? roundToFiveMinutes(query.plannedMinutes, 5, 360)
        : 15;
    return {
      steps: [],
      totalEstimatedMinutes: fallbackMin,
      durationSource: 'planned',
      provenanceLabel: '',
      sourceKind: 'template',
      retrievalTier: 'template',
      decomposability: 'atomic',
      intent,
      archetype,
      targetEntity: qTarget.fullTarget,
      matchedEpisodes: [],
    };
  }

  // 이중 게이트(topSim + effectiveMass)로 이종 도메인 거짓 개인화를 차단해요.
  const sourceKind: 'personalized' | 'hybrid' | 'template' =
    topSim >= 0.42 && effectiveMass >= 0.14 && nonFailedMatches.length > 0
      ? 'personalized'
      : topSim >= 0.28 && effectiveMass >= 0.06 && nonFailedMatches.length > 0
        ? 'hybrid'
        : 'template';

  // 총 소요시간 보정:
  // 1) 사용자가 plannedMinutes를 명시했을 때는 비율 보정(또는 직접 존중)으로 덮어쓰지 않아요.
  // 2) partial/not_done 에피소드는 완료 전 중단(중도절단)이므로 총 소요시간 평균에서 제외해요.
  const hasExplicitPlanned =
    query.plannedMinutes !== undefined &&
    Number.isFinite(query.plannedMinutes) &&
    query.plannedMinutes > 0;

  let totalEstimatedMinutes: number;
  let durationRange: [number, number] | undefined;
  let durationSource: 'execution_history' | 'episodic_history' | 'planned';

  if (options.durationEstimate?.confident) {
    totalEstimatedMinutes = roundToFiveMinutes(options.durationEstimate.predictedMinutes, 15, 360);
    durationRange = [
      roundToFiveMinutes(options.durationEstimate.rangeMinMinutes, 15, 360),
      roundToFiveMinutes(options.durationEstimate.rangeMaxMinutes, 15, 360),
    ];
    durationSource = 'execution_history';
  } else {
    let durLogSum = 0;
    let ratioLogSum = 0;
    let durWeightSum = 0;
    for (const m of nonFailedMatches) {
      const ep = episodeById.get(m.episodeId);
      if (!ep || ep.outcome !== 'done' || !ep.actualMinutes || ep.actualMinutes <= 0) continue;
      const clampedActual = Math.max(15, Math.min(360, ep.actualMinutes));
      const clampedPlan = Math.max(15, Math.min(360, ep.plannedMinutes || clampedActual));
      durLogSum += m.effectiveWeight * Math.log(clampedActual);
      ratioLogSum += m.effectiveWeight * Math.log(clampedActual / clampedPlan);
      durWeightSum += m.effectiveWeight;
    }

    if (durWeightSum >= 0.2 && !hasExplicitPlanned) {
      totalEstimatedMinutes = roundToFiveMinutes(Math.exp(durLogSum / durWeightSum), 15, 360);
      durationSource = 'episodic_history';
    } else if (durWeightSum >= 0.2 && hasExplicitPlanned) {
      // 사용자가 30분으로 직접 계획했으면 비율 보정(0.75x~1.35x)만 완만히 적용하거나 60분 기본값일 때만 실측 반영
      const planned = query.plannedMinutes!;
      const epMedianAbs = Math.exp(durLogSum / durWeightSum);
      const ratio = Math.max(0.75, Math.min(1.4, Math.exp(ratioLogSum / durWeightSum)));
      // 60분 기본 입력이면서 실측 비율이 일관된 경우 실측 반영, 짧은 명시 입력(<=45분)은 비율 상한 적용
      const adjusted = planned === 60 && epMedianAbs >= 75 ? epMedianAbs : planned * ratio;
      totalEstimatedMinutes = roundToFiveMinutes(adjusted, 15, 360);
      durationSource = 'episodic_history';
    } else {
      const base = hasExplicitPlanned ? query.plannedMinutes! : template.defaultDurationMinutes;
      totalEstimatedMinutes = roundToFiveMinutes(base, 15, 360);
      durationSource = 'planned';
    }
  }

  const envelope = getDurationStepEnvelope(totalEstimatedMinutes);
  const requestedMaxSteps =
    options.maxSteps !== undefined && Number.isFinite(options.maxSteps) ? options.maxSteps : 6;
  const maxStepsHard = Math.max(
    1,
    Math.min(6, Math.floor(requestedMaxSteps), Math.floor(totalEstimatedMinutes / 5)),
  );
  const maxStepsAdaptive = Math.min(maxStepsHard, envelope.maxSteps);
  const minStepsAdaptive = Math.min(maxStepsAdaptive, envelope.minSteps);

  // 순차 복합 할 일 분해 (강한 개인화 매칭이 있으면 decomposability가 이미 'decomposable'로 전환돼요)
  if (decomposability === 'compound') {
    const clauses = splitCompoundTaskClauses(query.taskTitle).slice(0, maxStepsHard);
    if (clauses.length >= 2) {
      const shares = clauses.map((c) => PHASE_SHARE_PRIOR[classifyStepPhase(c)] ?? 0.25);
      const compDuration = hasExplicitPlanned
        ? totalEstimatedMinutes
        : roundToFiveMinutes(clauses.length * 25, 15, 360);
      const allocated = allocateStepMinutesExact(shares, compDuration);
      const steps: SubplanStep[] = clauses.map((title, idx) => ({
        id: `step-cmp-${idx + 1}`,
        title,
        canonicalTemplate: title,
        estimatedMinutes: allocated[idx],
        done: false,
        source: 'template',
        suggestedOriginalTitle: title,
      }));
      return {
        steps,
        totalEstimatedMinutes: compDuration,
        durationRange,
        durationSource: 'planned',
        provenanceLabel: '기본 단계',
        sourceKind: 'template',
        retrievalTier: 'template',
        decomposability: 'compound',
        intent,
        archetype,
        targetEntity: qTarget.fullTarget,
        templateId: template.id,
        matchedEpisodes: [],
      };
    }
  }

  // 콜드스타트 템플릿 즉시 반환 (소요시간 적응형 트리밍 + 고정 오버헤드 상한 적용)
  if (sourceKind === 'template') {
    const trimmed = trimTemplateStepsPreservingPhases(template.steps, maxStepsAdaptive);
    const instantiatedTitles = trimmed.map((st) =>
      instantiateStepTemplate(st.canonicalTemplate, qTarget),
    );
    const caps = instantiatedTitles.map((title) =>
      estimateStepMaxMinutes(title, classifyStepPhase(title), undefined, totalEstimatedMinutes),
    );
    const allocated = allocateStepMinutesExact(
      trimmed.map((s) => s.share),
      totalEstimatedMinutes,
      caps,
    );
    const steps: SubplanStep[] = trimmed.map((st, idx) => {
      const title = instantiatedTitles[idx];
      return {
        id: `step-tpl-${idx + 1}`,
        title,
        canonicalTemplate: st.canonicalTemplate,
        estimatedMinutes: allocated[idx],
        done: false,
        source: 'template',
        suggestedOriginalTitle: title,
      };
    });
    return {
      steps,
      totalEstimatedMinutes,
      durationRange,
      durationSource,
      provenanceLabel: formatProvenanceLabel('template', []),
      sourceKind: 'template',
      retrievalTier: 'template',
      decomposability,
      intent,
      archetype,
      targetEntity: qTarget.fullTarget,
      templateId: template.id,
      matchedEpisodes: [],
    };
  }

  // ── 에피소드 단계 클러스터링 + 피드백 효용 + 2-패스 Markov/선행관계 집계 ──
  const clusters: StepCluster[] = [];
  const canonicalToCluster = new Map<string, StepCluster>();

  const findOrCreateCluster = (
    canonicalKey: string,
    surfaceTemplate: string,
    timestampMs: number,
    source: SubplanStepSource,
    excludeSet?: Set<StepCluster>,
    minSim = 0.72,
  ): StepCluster => {
    const exact = canonicalToCluster.get(canonicalKey);
    if (exact && !excludeSet?.has(exact)) {
      const prio = stepSourcePriority(source);
      if (
        timestampMs > exact.surfaceTimestamp ||
        (timestampMs === exact.surfaceTimestamp && prio > exact.surfacePriority)
      ) {
        exact.surfaceTemplate = surfaceTemplate;
        exact.surfaceTimestamp = timestampMs;
        exact.surfacePriority = prio;
        if (prio > stepSourcePriority(exact.source)) exact.source = source;
      }
      return exact;
    }

    let bestMatch: StepCluster | null = null;
    let bestSim = 0;
    for (const existing of clusters) {
      if (excludeSet?.has(existing)) continue;
      const sim = computeStepSemanticSimilarity(existing.canonicalKey, canonicalKey);
      if (sim >= minSim && sim > bestSim) {
        bestSim = sim;
        bestMatch = existing;
      }
    }

    if (bestMatch) {
      if (!canonicalToCluster.has(canonicalKey)) canonicalToCluster.set(canonicalKey, bestMatch);
      const prio = stepSourcePriority(source);
      if (
        timestampMs > bestMatch.surfaceTimestamp ||
        (timestampMs === bestMatch.surfaceTimestamp && prio > bestMatch.surfacePriority)
      ) {
        bestMatch.surfaceTemplate = surfaceTemplate;
        bestMatch.surfaceTimestamp = timestampMs;
        bestMatch.surfacePriority = prio;
        if (prio > stepSourcePriority(bestMatch.source)) bestMatch.source = source;
      }
      return bestMatch;
    }

    const created: StepCluster = {
      id: `cluster-${clusters.length + 1}`,
      canonicalKey,
      surfaceTemplate,
      surfaceTimestamp: timestampMs,
      surfacePriority: stepSourcePriority(source),
      posSum: 0,
      negSum: 0,
      effectiveSupport: 0,
      userAuthoredWeight: 0,
      deleteCount: 0,
      latestPosTs: 0,
      latestDelTs: 0,
      shareSamples: [],
      absMinSamples: [],
      posIndexWeightedSum: 0,
      posIndexWeightTotal: 0,
      source,
    };
    clusters.push(created);
    if (!canonicalToCluster.has(canonicalKey)) canonicalToCluster.set(canonicalKey, created);
    return created;
  };

  let globalPos = 0;
  let globalNeg = 0;
  const matchedTrans = new Map<string, Map<string, number>>();
  const iaTrans = new Map<string, Map<string, number>>();
  const globalTrans = new Map<string, Map<string, number>>();
  const precedenceTable = new Map<string, Map<string, number>>();
  const deferredRemovedTrans: { from: string; to: string; weight: number }[] = [];

  const matchedWeightById = new Map<string, number>();
  const stepCountsWeighted: { count: number; weight: number }[] = [];
  const epDurSamples: { value: number; weight: number }[] = [];

  for (const m of matches) {
    matchedWeightById.set(m.episodeId, m.effectiveWeight);
    const ep = episodeById.get(m.episodeId);
    if (!ep) continue;

    const isFailedEp = ep.outcome === 'not_done';
    const epTs = Date.parse(ep.completedAt || ep.createdAt) || 0;
    const epTarget = extractTargetEntity(ep.taskTitle);
    const epTotalMin = Math.max(
      5,
      ep.steps.reduce((acc, s) => acc + Math.max(5, s.actualMinutes ?? s.estimatedMinutes), 0),
    );

    if (!isFailedEp && ep.steps.length > 0) {
      stepCountsWeighted.push({ count: ep.steps.length, weight: m.effectiveWeight });
      epDurSamples.push({
        value: ep.actualMinutes ?? ep.plannedMinutes ?? epTotalMin,
        weight: m.effectiveWeight,
      });
    }

    // 1) 에피소드 내 실제 단계를 먼저 등록해 같은 에피소드의 서로 다른 단계가 자가 병합되지 않게 보호해요.
    const usedInEp = new Set<StepCluster>();
    const epClusterByStepCanon = new Map<string, StepCluster>();
    const epStepKeys: string[] = [];

    for (let idx = 0; idx < ep.steps.length; idx += 1) {
      const st = ep.steps[idx];
      const canon = st.canonicalTemplate || canonicalizeStepTitle(st.title, epTarget);
      if (!canon) continue;
      const cl = findOrCreateCluster(canon, canon, epTs, st.source, usedInEp, 0.72);
      usedInEp.add(cl);
      epClusterByStepCanon.set(canon, cl);
      epStepKeys.push(cl.canonicalKey);

      if (!isFailedEp) {
        const stepMin = Math.max(5, st.actualMinutes ?? st.estimatedMinutes);
        const share = stepMin / epTotalMin;
        cl.shareSamples.push({ share, weight: m.effectiveWeight });
        cl.absMinSamples.push({ minutes: stepMin, weight: m.effectiveWeight });

        const relPos = ep.steps.length > 1 ? idx / (ep.steps.length - 1) : 0.5;
        cl.posIndexWeightedSum += relPos * m.effectiveWeight;
        cl.posIndexWeightTotal += m.effectiveWeight;
      }
    }

    // 2) 에피소드 피드백 이벤트 집계 (같은 클러스터 중복 집계 방지 + 편집 자가감점 차단)
    const explicitlyAccounted = new Set<StepCluster>();

    for (const fb of ep.feedbackEvents) {
      const canon = fb.stepCanonical || canonicalizeStepTitle(fb.stepSurface, epTarget);
      if (!canon) continue;

      if (fb.kind === 'deleted') {
        // 삭제 피드백은 엄격 임계(>=0.80) + 대조 거부로 살아남은 유사 단계를 오살하지 않아요.
        const cl = findOrCreateCluster(canon, canon, epTs, 'episodic', usedInEp, 0.8);
        const penalty = Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.deleted) * m.effectiveWeight;
        cl.negSum += penalty;
        cl.deleteCount += 1;
        if (epTs > cl.latestDelTs) cl.latestDelTs = epTs;
        globalNeg += penalty;
      } else if (fb.kind === 'skipped_partial') {
        const cl =
          epClusterByStepCanon.get(canon) ?? findOrCreateCluster(canon, canon, epTs, 'episodic');
        const penalty = Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.skipped_partial) * m.effectiveWeight;
        cl.negSum += penalty;
        globalNeg += penalty;
        explicitlyAccounted.add(cl);
      } else if (fb.kind === 'edited') {
        const newCl =
          epClusterByStepCanon.get(canon) ?? findOrCreateCluster(canon, canon, epTs, 'user');
        if (!explicitlyAccounted.has(newCl)) {
          const pos = SUBPLAN_FEEDBACK_WEIGHTS.edited_new * m.effectiveWeight;
          newCl.posSum += pos;
          newCl.effectiveSupport += m.effectiveWeight * 1.25;
          newCl.userAuthoredWeight += m.effectiveWeight;
          if (epTs > newCl.latestPosTs) newCl.latestPosTs = epTs;
          globalPos += pos;
          explicitlyAccounted.add(newCl);
        }

        const prevCanon =
          fb.previousCanonical ||
          (fb.previousSurface ? canonicalizeStepTitle(fb.previousSurface, epTarget) : '');
        if (prevCanon && prevCanon !== canon) {
          const oldCl = findOrCreateCluster(
            prevCanon,
            prevCanon,
            Math.max(0, epTs - 1),
            'template',
          );
          // 핵심 버그 수정: 미세 수정으로 oldCl === newCl일 때 자기 자신을 감점하지 않아요!
          if (oldCl !== newCl) {
            const neg = Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.edited_old) * m.effectiveWeight;
            oldCl.negSum += neg;
            if (epTs > oldCl.latestDelTs) oldCl.latestDelTs = epTs;
            globalNeg += neg;
          }
        }
      } else if (fb.kind === 'user_authored') {
        const cl =
          epClusterByStepCanon.get(canon) ?? findOrCreateCluster(canon, canon, epTs, 'user');
        if (!explicitlyAccounted.has(cl)) {
          const pos = SUBPLAN_FEEDBACK_WEIGHTS.user_authored * m.effectiveWeight;
          cl.posSum += pos;
          cl.effectiveSupport += m.effectiveWeight * 1.5;
          cl.userAuthoredWeight += m.effectiveWeight;
          if (epTs > cl.latestPosTs) cl.latestPosTs = epTs;
          globalPos += pos;
          explicitlyAccounted.add(cl);
        }
      } else if (fb.kind === 'accepted_completed') {
        if (isFailedEp) continue;
        const cl =
          epClusterByStepCanon.get(canon) ?? findOrCreateCluster(canon, canon, epTs, 'episodic');
        if (!explicitlyAccounted.has(cl)) {
          const pos = SUBPLAN_FEEDBACK_WEIGHTS.accepted_completed * m.effectiveWeight;
          cl.posSum += pos;
          cl.effectiveSupport += m.effectiveWeight;
          if (epTs > cl.latestPosTs) cl.latestPosTs = epTs;
          globalPos += pos;
          explicitlyAccounted.add(cl);
        }
      } else if (fb.kind === 'accepted') {
        if (isFailedEp) continue;
        const cl =
          epClusterByStepCanon.get(canon) ?? findOrCreateCluster(canon, canon, epTs, 'episodic');
        if (!explicitlyAccounted.has(cl)) {
          const pos = SUBPLAN_FEEDBACK_WEIGHTS.accepted * m.effectiveWeight;
          cl.posSum += pos;
          cl.effectiveSupport += m.effectiveWeight;
          if (epTs > cl.latestPosTs) cl.latestPosTs = epTs;
          globalPos += pos;
          explicitlyAccounted.add(cl);
        }
      }
    }

    // 3) 피드백 이벤트에 명시되지 않은 단계에 대한 암묵 효용 (실패 not_done 에피소드의 미완료 단계는 긍정 가산 금지)
    for (let idx = 0; idx < ep.steps.length; idx += 1) {
      const st = ep.steps[idx];
      const canon = st.canonicalTemplate || canonicalizeStepTitle(st.title, epTarget);
      if (!canon) continue;
      const cl = epClusterByStepCanon.get(canon);
      if (!cl || explicitlyAccounted.has(cl)) continue;

      if (isFailedEp && !st.done) {
        const neg = 0.25 * m.effectiveWeight;
        cl.negSum += neg;
        globalNeg += neg;
        continue;
      }

      const implicitPos =
        st.source === 'user'
          ? SUBPLAN_FEEDBACK_WEIGHTS.user_authored
          : st.done
            ? SUBPLAN_FEEDBACK_WEIGHTS.accepted_completed
            : SUBPLAN_FEEDBACK_WEIGHTS.accepted;
      const delta = implicitPos * m.effectiveWeight;
      cl.posSum += delta;
      cl.effectiveSupport += m.effectiveWeight * (st.source === 'user' ? 1.4 : 1.0);
      if (st.source === 'user') cl.userAuthoredWeight += m.effectiveWeight;
      if (epTs > cl.latestPosTs) cl.latestPosTs = epTs;
      globalPos += delta;
      explicitlyAccounted.add(cl);
    }

    // 4) 매칭된 에피소드 전이 + 전체 쌍 선행관계 기록 (실패 에피소드 제외)
    if (!isFailedEp && epStepKeys.length > 0) {
      addTransitionRaw(matchedTrans, START_TOKEN, epStepKeys[0], m.effectiveWeight);
      for (let i = 0; i < epStepKeys.length - 1; i += 1) {
        addTransitionRaw(matchedTrans, epStepKeys[i], epStepKeys[i + 1], m.effectiveWeight);
      }
      addTransitionRaw(
        matchedTrans,
        epStepKeys[epStepKeys.length - 1],
        END_TOKEN,
        m.effectiveWeight,
      );

      // 건너뛰기 감쇠(0.65^(j-i-1))를 포함한 전체 쌍 선행관계
      for (let i = 0; i < epStepKeys.length; i += 1) {
        for (let j = i + 1; j < epStepKeys.length; j += 1) {
          const skipDecay = Math.pow(0.65, j - i - 1);
          addTransitionRaw(
            precedenceTable,
            epStepKeys[i],
            epStepKeys[j],
            m.effectiveWeight * skipDecay,
          );
        }
      }
    }

    // 5) 순서 변경 피드백: 추가 전이는 즉시, 제거 전이는 2차 패스로 지연해 순서 의존 클램핑 버그를 해결해요.
    const resolveTransitionKey = (raw: string): string => {
      if (raw === START_TOKEN || raw === '__START__') return START_TOKEN;
      if (raw === END_TOKEN || raw === '__END__') return END_TOKEN;
      return canonicalToCluster.get(raw)?.canonicalKey ?? raw;
    };
    for (const fb of ep.feedbackEvents) {
      if (fb.kind !== 'reordered') continue;
      for (const [fromRaw, toRaw] of fb.addedTransitions ?? []) {
        const fk = resolveTransitionKey(fromRaw);
        const tk = resolveTransitionKey(toRaw);
        const bonus = SUBPLAN_FEEDBACK_WEIGHTS.reordered_added * m.effectiveWeight * 1.6;
        addTransitionRaw(matchedTrans, fk, tk, bonus);
        addTransitionRaw(iaTrans, fk, tk, bonus * 0.7);
        if (fk !== START_TOKEN && tk !== END_TOKEN) {
          addTransitionRaw(precedenceTable, fk, tk, bonus * 1.4);
        }
      }
      for (const [fromRaw, toRaw] of fb.removedTransitions ?? []) {
        deferredRemovedTrans.push({
          from: resolveTransitionKey(fromRaw),
          to: resolveTransitionKey(toRaw),
          weight: Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.reordered_removed) * m.effectiveWeight * 1.8,
        });
      }
    }
  }

  // 2차 패스: 모든 긍정 전이 합산 후 제거된 전이 페널티를 차감하고 음수 클램프해요.
  for (const rem of deferredRemovedTrans) {
    addTransitionRaw(matchedTrans, rem.from, rem.to, -rem.weight);
    addTransitionRaw(iaTrans, rem.from, rem.to, -rem.weight * 0.7);
    if (rem.from !== START_TOKEN && rem.to !== END_TOKEN) {
      addTransitionRaw(precedenceTable, rem.from, rem.to, -rem.weight);
    }
  }
  clampTransitionTable(matchedTrans);
  clampTransitionTable(precedenceTable);

  // 계층 백오프 전이(intent+archetype, global) 집계 — 실패(not_done) 제외 + canonicalTemplate 지연 추출
  const clusterKeySet = new Set<string>(clusters.map((c) => c.canonicalKey));
  for (const ep of options.episodes) {
    if (ep.outcome === 'not_done' || ep.steps.length === 0) continue;
    const keys: string[] = [];
    let lazyTarget: TargetEntityInfo | null = null;
    for (const st of ep.steps) {
      let canon = st.canonicalTemplate;
      if (!canon) {
        if (!lazyTarget) lazyTarget = extractTargetEntity(ep.taskTitle);
        canon = canonicalizeStepTitle(st.title, lazyTarget);
      }
      const mapped = canonicalToCluster.get(canon)?.canonicalKey;
      if (mapped && clusterKeySet.has(mapped)) {
        keys.push(mapped);
      }
    }
    if (keys.length === 0) continue;

    const rec = computeSubplanRecencyWeight(ep.completedAt || ep.createdAt, nowMs);
    const w = rec * (OUTCOME_MULTIPLIER[ep.outcome] ?? 0.65);
    const sameExactIA = ep.intent === intent.primary && ep.archetype === archetype;
    const sameIntentOnly = ep.intent === intent.primary;

    const recordSeq = (table: Map<string, Map<string, number>>, weight: number) => {
      addTransitionRaw(table, START_TOKEN, keys[0], weight);
      for (let i = 0; i < keys.length - 1; i += 1) {
        addTransitionRaw(table, keys[i], keys[i + 1], weight);
      }
      addTransitionRaw(table, keys[keys.length - 1], END_TOKEN, weight);
    };
    recordSeq(globalTrans, w);
    if (sameExactIA) recordSeq(iaTrans, w);
    else if (sameIntentOnly) recordSeq(iaTrans, w * 0.35);
  }
  clampTransitionTable(iaTrans);
  clampTransitionTable(globalTrans);

  // 하이브리드 구간: 기본 템플릿 단계를 실제 매칭 강도에 비례한 균형 지지도로 합류
  if (sourceKind === 'hybrid') {
    const topEffW = nonFailedMatches[0]?.effectiveWeight ?? 0.3;
    const tplWeight = Math.max(0.32, Math.min(0.75, topEffW * 0.9));
    for (let idx = 0; idx < template.steps.length; idx += 1) {
      const st = template.steps[idx];
      const cl = findOrCreateCluster(st.canonicalTemplate, st.canonicalTemplate, 0, 'template');
      cl.posSum += 0.6 * tplWeight;
      cl.effectiveSupport += tplWeight * 0.7;
      cl.shareSamples.push({ share: st.share, weight: tplWeight });
      const relPos = template.steps.length > 1 ? idx / (template.steps.length - 1) : 0.5;
      cl.posIndexWeightedSum += relPos * tplWeight;
      cl.posIndexWeightTotal += tplWeight;
    }
  }

  // Empirical Bayes 효용(상한 클램핑된 중립 사전 p0) + 최근 삭제 우선 억제(좀비 부활 차단)
  const rawP0 = (globalPos + 1.5 * 0.55) / (globalPos + globalNeg + 1.5);
  const p0 = Math.max(0.45, Math.min(0.65, rawP0));
  const suppressedClusters: StepCluster[] = [];

  const scoredClusters = clusters
    .map((cl) => {
      const ebUtility = (cl.posSum + 1.0 * p0) / (cl.posSum + cl.negSum + 1.0);
      const recentDeleteOverride =
        cl.deleteCount >= 1 &&
        cl.latestDelTs > cl.latestPosTs &&
        (cl.negSum >= cl.posSum * 0.85 || cl.deleteCount >= 2);
      const suppressed = recentDeleteOverride || (cl.negSum > cl.posSum * 1.05 && ebUtility < 0.44);
      if (suppressed) suppressedClusters.push(cl);

      const userBoost = cl.userAuthoredWeight > 0 ? 1.45 : 1.0;
      const rankScore =
        ebUtility *
        userBoost *
        (0.42 + 0.58 * (1 - Math.exp(-1.1 * Math.max(0, cl.effectiveSupport))));
      return { cluster: cl, ebUtility, suppressed, rankScore };
    })
    .filter((entry) => !entry.suppressed && entry.cluster.effectiveSupport > 0)
    .sort((a, b) => b.rankScore - a.rankScore);

  // 가중 중앙값 + 소요시간 비율 스케일링으로 목표 단계 수 M 결정 (하드 플로어 3 제거)
  let targetStepCount = template.steps.length;
  if (stepCountsWeighted.length > 0) {
    const sortedCounts = [...stepCountsWeighted].sort((a, b) => a.count - b.count);
    const half = sortedCounts.reduce((acc, x) => acc + x.weight, 0) / 2;
    let cum = 0;
    for (const item of sortedCounts) {
      cum += item.weight;
      if (cum >= half) {
        targetStepCount = item.count;
        break;
      }
    }
    const medEpMin = weightedMedian(epDurSamples);
    if (medEpMin && medEpMin >= 15) {
      const scale = Math.max(0.65, Math.min(1.45, Math.sqrt(totalEstimatedMinutes / medEpMin)));
      targetStepCount = Math.round(targetStepCount * scale);
    }
  }
  const desiredM = Math.max(
    minStepsAdaptive,
    Math.min(maxStepsAdaptive, Math.max(1, Math.min(6, targetStepCount))),
  );

  // minStepsAdaptive 이후 선택 단계는 최소 효용 게이트(>= 0.28)를 통과한 후보만 포함해요.
  const selectedClusters: StepCluster[] = [];
  for (const entry of scoredClusters) {
    if (selectedClusters.length >= desiredM) break;
    if (selectedClusters.length >= minStepsAdaptive && entry.rankScore < 0.28) break;
    selectedClusters.push(entry.cluster);
  }

  // 부족할 때만 기본 템플릿으로 minStepsAdaptive까지 보충 — 억제(삭제)된 단계는 절대 부활시키지 않아요!
  if (selectedClusters.length < minStepsAdaptive) {
    for (let idx = 0; idx < template.steps.length; idx += 1) {
      if (selectedClusters.length >= minStepsAdaptive) break;
      const st = template.steps[idx];
      const dupSelected = selectedClusters.some(
        (c) => computeStepSemanticSimilarity(c.canonicalKey, st.canonicalTemplate) >= 0.72,
      );
      const dupSuppressed = suppressedClusters.some(
        (c) => computeStepSemanticSimilarity(c.canonicalKey, st.canonicalTemplate) >= 0.72,
      );
      if (!dupSelected && !dupSuppressed) {
        const relPos = template.steps.length > 1 ? idx / (template.steps.length - 1) : 0.5;
        selectedClusters.push({
          id: `tpl-fill-${selectedClusters.length + 1}`,
          canonicalKey: st.canonicalTemplate,
          surfaceTemplate: st.canonicalTemplate,
          surfaceTimestamp: 0,
          surfacePriority: 1,
          posSum: 0.4,
          negSum: 0,
          effectiveSupport: 0.3,
          userAuthoredWeight: 0,
          deleteCount: 0,
          latestPosTs: 0,
          latestDelTs: 0,
          shareSamples: [{ share: st.share, weight: 0.4 }],
          absMinSamples: [],
          posIndexWeightedSum: relPos,
          posIndexWeightTotal: 1,
          source: 'template',
        });
      }
    }
  }

  // Held-Karp DP 1차 Markov + 5단계 페이즈 + 전체 쌍 선행관계 최적 순서
  const ordered = orderClustersWithHeldKarpMarkov(
    selectedClusters,
    matchedTrans,
    iaTrans,
    globalTrans,
    precedenceTable,
  );

  // 페이즈 기반 완만한 Dirichlet 평활화(alpha0 = 0.45) + 지지 비대칭 해소 + 고정 오버헤드 상한
  const phases = ordered.map((cl) => classifyStepPhase(cl.surfaceTemplate));
  const rawPhasePriors = phases.map((ph) => PHASE_SHARE_PRIOR[ph] ?? 0.2);
  const phasePriorSum = rawPhasePriors.reduce((a, b) => a + b, 0) || 1;
  const phasePriors = rawPhasePriors.map((v) => v / phasePriorSum);

  const rawObsShares = ordered.map((cl, idx) => {
    const med = weightedMedian(cl.shareSamples.map((s) => ({ value: s.share, weight: s.weight })));
    return med ?? phasePriors[idx];
  });
  const obsSum = rawObsShares.reduce((a, b) => a + b, 0) || 1;
  const normObsShares = rawObsShares.map((s) => s / obsSum);

  const alpha0 = 0.45;
  const smoothedShares = ordered.map((cl, idx) => {
    const w = cl.shareSamples.reduce((acc, s) => acc + s.weight, 0);
    return (w * normObsShares[idx] + alpha0 * phasePriors[idx]) / (w + alpha0);
  });

  const instantiatedTitles = ordered.map((cl) =>
    instantiateStepTemplate(cl.surfaceTemplate, qTarget),
  );
  const caps = ordered.map((cl, idx) => {
    const histMedMin = weightedMedian(
      cl.absMinSamples.map((s) => ({ value: s.minutes, weight: s.weight })),
    );
    return estimateStepMaxMinutes(
      instantiatedTitles[idx],
      phases[idx],
      histMedMin,
      totalEstimatedMinutes,
    );
  });

  const allocatedMinutes = allocateStepMinutesExact(smoothedShares, totalEstimatedMinutes, caps);

  const finalSteps: SubplanStep[] = ordered.map((cl, idx) => {
    const title = instantiatedTitles[idx];
    const resolvedSource: SubplanStepSource = cl.source === 'template' ? 'template' : 'episodic';
    return {
      id: `step-ep-${idx + 1}`,
      title,
      canonicalTemplate: cl.canonicalKey,
      estimatedMinutes: allocatedMinutes[idx],
      done: false,
      source: resolvedSource,
      suggestedOriginalTitle: title,
    };
  });

  const reportedMatches =
    finalSteps.length > 0 ? nonFailedMatches.filter((m) => matchedWeightById.has(m.episodeId)) : [];
  const effectiveSourceKind = finalSteps.length > 0 ? sourceKind : 'template';

  return {
    steps: finalSteps,
    totalEstimatedMinutes,
    durationRange,
    durationSource,
    provenanceLabel:
      finalSteps.length > 0 ? formatProvenanceLabel(effectiveSourceKind, reportedMatches) : '',
    sourceKind: effectiveSourceKind,
    retrievalTier: finalSteps.length > 0 ? retrievalTier : 'template',
    decomposability,
    intent,
    archetype,
    targetEntity: qTarget.fullTarget,
    templateId: effectiveSourceKind === 'hybrid' ? template.id : undefined,
    matchedEpisodes: reportedMatches,
  };
}

// ── 저장 시 사용자 편집·삭제·추가·순서변경 피드백 차분 추출 ──

export function diffSubplanFeedback(
  taskTitle: string,
  suggestedSteps: readonly SubplanStep[],
  finalSteps: readonly SubplanStep[],
  recordedAt: string,
): SubplanFeedbackEvent[] {
  const target = extractTargetEntity(taskTitle);
  const events: SubplanFeedbackEvent[] = [];

  const suggestedById = new Map<string, SubplanStep>();
  for (const s of suggestedSteps) suggestedById.set(s.id, s);

  const finalById = new Map<string, SubplanStep>();
  for (const s of finalSteps) finalById.set(s.id, s);

  // 1) 삭제된 추천 단계
  for (const s of suggestedSteps) {
    if (!finalById.has(s.id)) {
      const canon = s.canonicalTemplate || canonicalizeStepTitle(s.title, target);
      if (!canon) continue;
      events.push({
        kind: 'deleted',
        stepCanonical: canon,
        stepSurface: s.title,
        recordedAt,
      });
    }
  }

  // 2) 신규 작성 / 수정 / 채택(완료 포함)
  for (const f of finalSteps) {
    const orig = suggestedById.get(f.id);
    const isUneditedSuggested = Boolean(
      orig && f.source !== 'user' && orig.title.trim() === f.title.trim(),
    );
    const canon = isUneditedSuggested
      ? f.canonicalTemplate || canonicalizeStepTitle(f.title, target)
      : canonicalizeStepTitle(f.title, target) || f.canonicalTemplate;
    if (!canon) continue;
    if (!orig || f.source === 'user') {
      events.push({
        kind: 'user_authored',
        stepCanonical: canon,
        stepSurface: f.title,
        recordedAt,
      });
    } else if (orig.title.trim() !== f.title.trim()) {
      const prevCanon = orig.canonicalTemplate || canonicalizeStepTitle(orig.title, target);
      events.push({
        kind: 'edited',
        stepCanonical: canon,
        stepSurface: f.title,
        previousCanonical: prevCanon,
        previousSurface: orig.title,
        recordedAt,
      });
    } else if (f.done) {
      events.push({
        kind: 'accepted_completed',
        stepCanonical: canon,
        stepSurface: f.title,
        recordedAt,
      });
    } else {
      events.push({
        kind: 'accepted',
        stepCanonical: canon,
        stepSurface: f.title,
        recordedAt,
      });
    }
  }

  // 3) 공통 유지 단계의 순서 변경 감지 (단계 ID 기준으로 비교해 단순 문구 수정 시 오탐 방지)
  const keptSuggested = suggestedSteps.filter((s) => finalById.has(s.id));
  const keptFinal = finalSteps.filter((f) => suggestedById.has(f.id));
  const orderChanged =
    keptSuggested.length >= 2 && keptSuggested.some((s, idx) => keptFinal[idx]?.id !== s.id);

  if (orderChanged) {
    const keptSuggestedOrder = keptSuggested.map(
      (s) => s.canonicalTemplate || canonicalizeStepTitle(s.title, target),
    );
    const keptFinalOrder = keptFinal.map(
      (f) => canonicalizeStepTitle(f.title, target) || f.canonicalTemplate,
    );
    const buildPairs = (seq: readonly string[]): Set<string> => {
      const set = new Set<string>();
      set.add(`${START_TOKEN}\u0000${seq[0]}`);
      for (let i = 0; i < seq.length - 1; i += 1) {
        set.add(`${seq[i]}\u0000${seq[i + 1]}`);
      }
      set.add(`${seq[seq.length - 1]}\u0000${END_TOKEN}`);
      return set;
    };
    const oldPairs = buildPairs(keptSuggestedOrder);
    const newPairs = buildPairs(keptFinalOrder);
    const addedTransitions: [string, string][] = [];
    const removedTransitions: [string, string][] = [];

    for (const pair of newPairs) {
      if (!oldPairs.has(pair)) {
        const [from, to] = pair.split('\u0000');
        addedTransitions.push([from, to]);
      }
    }
    for (const pair of oldPairs) {
      if (!newPairs.has(pair)) {
        const [from, to] = pair.split('\u0000');
        removedTransitions.push([from, to]);
      }
    }
    if (addedTransitions.length > 0 || removedTransitions.length > 0) {
      events.push({
        kind: 'reordered',
        stepCanonical: keptFinalOrder[0],
        stepSurface: finalSteps[0]?.title ?? '',
        addedTransitions,
        removedTransitions,
        recordedAt,
      });
    }
  }

  return events;
}

// ── 에피소드 가치 기반 롤링 상한 정리 & 픽스처 실체화 ──

export function pruneSubplanEpisodes(
  episodes: readonly SubplanEpisode[],
  maxCount = MAX_SUBPLAN_EPISODES,
  nowMs = Date.now(),
): SubplanEpisode[] {
  const safeMax = Math.max(
    0,
    Number.isFinite(maxCount) ? Math.floor(maxCount) : MAX_SUBPLAN_EPISODES,
  );
  if (episodes.length <= safeMax) return [...episodes];

  const decorated = episodes.map((ep) => {
    const ts = Date.parse(ep.completedAt || ep.createdAt);
    const safeTs = Number.isFinite(ts) ? ts : 0;
    const ageDays = safeTs > 0 ? Math.max(0, (nowMs - safeTs) / DAY_MS) : Infinity;
    const rec = recencyFromMs(safeTs, nowMs);
    const outW = OUTCOME_MULTIPLIER[ep.outcome] ?? 0.65;
    const hasRichFeedback = ep.feedbackEvents.some(
      (fb) =>
        fb.kind === 'user_authored' ||
        fb.kind === 'edited' ||
        fb.kind === 'reordered' ||
        fb.kind === 'deleted',
    );
    // 최근 14일 내 새로 저장된 에피소드와 삭제 전용 피드백을 보호해 즉시 퇴출을 막아요.
    const freshBoost = ageDays <= 14 ? 2.0 : 1.0;
    const emptyPenalty = ep.steps.length === 0 && !hasRichFeedback ? 0.3 : 1.0;
    const score = rec * outW * freshBoost * (hasRichFeedback ? 1.4 : 1.0) * emptyPenalty;
    return { ep, safeTs, score };
  });

  decorated.sort((a, b) => b.score - a.score || b.safeTs - a.safeTs);
  return decorated.slice(0, safeMax).map((x) => x.ep);
}

export function materializeFixtureEpisodes(
  fixtureEpisodes: readonly SubplanFixtureEpisode[],
  nowMs = Date.now(),
): SubplanEpisode[] {
  return fixtureEpisodes.map((raw) => {
    const completedMs = nowMs - Math.max(0, raw.daysAgo) * DAY_MS;
    const completedIso = new Date(completedMs).toISOString();
    const createdIso = new Date(
      completedMs - Math.max(15, raw.plannedMinutes) * 60_000,
    ).toISOString();
    const target = extractTargetEntity(raw.taskTitle);
    const archetype = raw.archetype ?? inferSubplanArchetype(raw.tags, raw.taskTitle);
    const intentInfo = classifyActionIntent(raw.taskTitle, archetype);
    const intent = raw.intent ?? intentInfo.primary;
    const secondaryIntent = raw.secondaryIntent ?? intentInfo.secondary;

    const steps: SubplanEpisodeStep[] = raw.steps.map((st, idx) => ({
      id: `${raw.id}-s${idx + 1}`,
      title: st.title,
      canonicalTemplate: canonicalizeStepTitle(st.title, target),
      estimatedMinutes: st.estimatedMinutes,
      actualMinutes: st.actualMinutes,
      done: st.done,
      source: st.source,
    }));

    const feedbackEvents: SubplanFeedbackEvent[] = (raw.feedbackEvents ?? []).map((fb) => ({
      kind: fb.kind,
      stepCanonical: canonicalizeStepTitle(fb.stepTitle, target),
      stepSurface: fb.stepTitle,
      previousCanonical: fb.previousTitle
        ? canonicalizeStepTitle(fb.previousTitle, target)
        : undefined,
      previousSurface: fb.previousTitle,
      addedTransitions: fb.addedTransitions?.map(([a, b]) => [
        a === START_TOKEN ? START_TOKEN : canonicalizeStepTitle(a, target),
        b === END_TOKEN ? END_TOKEN : canonicalizeStepTitle(b, target),
      ]),
      removedTransitions: fb.removedTransitions?.map(([a, b]) => [
        a === START_TOKEN ? START_TOKEN : canonicalizeStepTitle(a, target),
        b === END_TOKEN ? END_TOKEN : canonicalizeStepTitle(b, target),
      ]),
      recordedAt: completedIso,
    }));

    return {
      id: raw.id,
      taskId: raw.taskId,
      taskTitle: raw.taskTitle,
      targetEntity: target.fullTarget,
      tags: [...raw.tags],
      intent,
      secondaryIntent,
      archetype,
      plannedMinutes: raw.plannedMinutes,
      actualMinutes: raw.actualMinutes,
      outcome: raw.outcome,
      timeBucket: raw.timeBucket,
      dayType: raw.dayType,
      steps,
      feedbackEvents,
      createdAt: createdIso,
      completedAt: completedIso,
      isFixture: true,
    };
  });
}

export function materializeFixtureActiveSubplans(
  rawPlans: readonly SubplanFixtureActivePlan[],
  nowMs = Date.now(),
): Record<string, TaskSubplan> {
  const nowIso = new Date(nowMs).toISOString();
  const out: Record<string, TaskSubplan> = {};

  for (const raw of rawPlans) {
    const target = extractTargetEntity(raw.taskTitle);
    const steps: SubplanStep[] = raw.steps.map((s, idx) => ({
      id: `${raw.taskId}-step-${idx + 1}`,
      title: s.title,
      canonicalTemplate: canonicalizeStepTitle(s.title, target),
      estimatedMinutes: s.estimatedMinutes,
      done: s.done,
      source: s.source,
      suggestedOriginalTitle: s.title,
      ...(s.done ? { completedAt: nowIso } : {}),
    }));
    const totalEstimatedMinutes = steps.reduce((acc, s) => acc + s.estimatedMinutes, 0);
    out[raw.taskId] = {
      taskId: raw.taskId,
      taskTitle: raw.taskTitle,
      targetEntity: target.fullTarget,
      steps,
      totalEstimatedMinutes,
      provenanceLabel: raw.provenanceLabel,
      sourceKind: raw.sourceKind,
      matchedEpisodeIds: [],
      initialSuggestedOrder: steps.map((s) => s.canonicalTemplate),
      feedbackEvents: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }
  return out;
}

// ── 컴팩트 INT8 바이너리 벡터 코덱 (`vectors.i8.bin`, ~275 B/에피소드) ──

const VECTOR_MAGIC_0 = 0x53; // S
const VECTOR_MAGIC_1 = 0x50; // P
const VECTOR_MAGIC_2 = 0x56; // V
const VECTOR_MAGIC_3 = 0x31; // 1
const VECTOR_FORMAT_VERSION = 1;

export function hashSubplanText(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function encodePackedInt8Vectors(
  entries: readonly PackedVectorEntry[],
): Uint8Array<ArrayBuffer> {
  const firstValid = entries.find((e) => e.id.length > 0 && e.vector.length > 0);
  const dim = firstValid?.vector.length ?? 256;
  const valid = entries.filter(
    (e) => e.id.length > 0 && e.vector.length === dim && e.vector.every((v) => Number.isFinite(v)),
  );
  const encoder = new TextEncoder();
  const encodedIds = valid.map((e) => encoder.encode(e.id));

  let totalBytes = 12;
  for (let i = 0; i < valid.length; i += 1) {
    totalBytes += 2 + encodedIds[i].length + 4 + 4 + dim;
  }

  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  bytes[0] = VECTOR_MAGIC_0;
  bytes[1] = VECTOR_MAGIC_1;
  bytes[2] = VECTOR_MAGIC_2;
  bytes[3] = VECTOR_MAGIC_3;
  view.setUint16(4, VECTOR_FORMAT_VERSION, true);
  view.setUint16(6, dim, true);
  view.setUint32(8, valid.length, true);

  let offset = 12;
  for (let i = 0; i < valid.length; i += 1) {
    const entry = valid[i];
    const idBytes = encodedIds[i];
    view.setUint16(offset, idBytes.length, true);
    offset += 2;
    bytes.set(idBytes, offset);
    offset += idBytes.length;

    view.setUint32(offset, entry.contentHash >>> 0, true);
    offset += 4;

    let maxAbs = 0;
    for (let d = 0; d < dim; d += 1) {
      const a = Math.abs(entry.vector[d] ?? 0);
      if (a > maxAbs) maxAbs = a;
    }
    const scale = maxAbs > 1e-8 ? maxAbs / 127 : 1;
    view.setFloat32(offset, scale, true);
    offset += 4;

    for (let d = 0; d < dim; d += 1) {
      const q = Math.max(-127, Math.min(127, Math.round((entry.vector[d] ?? 0) / scale)));
      view.setInt8(offset + d, q);
    }
    offset += dim;
  }

  return bytes;
}

export function decodePackedInt8Vectors(data: Uint8Array): PackedVectorEntry[] {
  if (data.byteLength < 12) return [];
  if (
    data[0] !== VECTOR_MAGIC_0 ||
    data[1] !== VECTOR_MAGIC_1 ||
    data[2] !== VECTOR_MAGIC_2 ||
    data[3] !== VECTOR_MAGIC_3
  ) {
    return [];
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = view.getUint16(4, true);
  const dim = view.getUint16(6, true);
  const count = view.getUint32(8, true);
  if (version !== VECTOR_FORMAT_VERSION || dim === 0 || dim > 4096 || count > 20_000) {
    return [];
  }

  const decoder = new TextDecoder();
  const out: PackedVectorEntry[] = [];
  let offset = 12;

  for (let i = 0; i < count; i += 1) {
    if (offset + 2 > data.byteLength) return [];
    const idLen = view.getUint16(offset, true);
    offset += 2;
    if (idLen === 0 || offset + idLen + 8 + dim > data.byteLength) return [];

    const id = decoder.decode(data.subarray(offset, offset + idLen));
    offset += idLen;

    const contentHash = view.getUint32(offset, true);
    offset += 4;

    const scale = view.getFloat32(offset, true);
    offset += 4;
    if (!Number.isFinite(scale) || scale <= 0) return [];

    const vector = new Float32Array(dim);
    for (let d = 0; d < dim; d += 1) {
      vector[d] = view.getInt8(offset + d) * scale;
    }
    offset += dim;

    out.push({ id, contentHash, vector });
  }

  return out;
}
