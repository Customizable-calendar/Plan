import type { ExecutionResult } from '@noteapp/shared';

import type { DayType, DurationEstimate, TimeBucket } from './executionIntelligence';
import type { ActivityArchetype } from './model';

/**
 * 캘린더 할 일 세부 계획 자동 생성 및 온디바이스 지속 학습 엔진.
 *
 * Node 22+ 테스트(`--experimental-strip-types`)와 Hermes/Web 번들 양쪽에서
 * 동일하게 동작하도록 런타임 상대 import 없이 순수 TypeScript로 작성해요.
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
  kind: 'user_authored' | 'accepted_completed' | 'edited' | 'accepted' | 'reordered' | 'deleted';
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
  user_authored: 1.6,
  accepted_completed: 1.3,
  edited_new: 1.1,
  edited_old: -0.4,
  accepted: 0.5,
  reordered_added: 1.0,
  reordered_removed: -0.5,
  deleted: -1.2,
} as const;

const DAY_MS = 86_400_000;
const RECENCY_HALF_LIFE_DAYS = 45;
const RECENCY_FLOOR = 0.03;
const START_TOKEN = '^START^';
const END_TOKEN = '$END$';
const TARGET_FULL_TOKEN = '{TARGET_FULL}';
const TARGET_TOKEN = '{TARGET}';
const HANGUL_SUBWORD_PREFIX = '\u0001';

const OUTCOME_MULTIPLIER: Record<ExecutionResult, number> = {
  done: 1.2,
  partial: 0.95,
  not_done: 0.6,
  unknown: 0.85,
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
    pattern: /(리허설|발표\s*연습|데모\s*시나리오)/i,
    primary: 'present',
    cue: '리허설',
  },
  {
    pattern: /(단위\s*테스트|통합\s*테스트|테스트\s*케이스|테스트\s*추가|테스트\s*보강)/i,
    primary: 'implement',
    secondary: 'review',
    cue: '테스트 구현',
  },
  {
    pattern: /(논문|아티클|문헌).*(요약|정리|작성|리뷰)/i,
    primary: 'write',
    secondary: 'research',
    cue: '논문 요약',
  },
  {
    pattern: /(논문|아티클|트렌드|벤치마크|성능).*(읽기|조사|리서치|탐색|분석|실험)/i,
    primary: 'research',
    cue: '리서치',
  },
  {
    pattern: /(코드\s*리뷰|pr\s*리뷰|리뷰\s*반영|피드백\s*반영)/i,
    primary: 'review',
    secondary: 'fix',
    cue: '리뷰 반영',
  },
  {
    pattern: /(버그|오류|에러|장애|크래시|누락|충돌).*(수정|고치|해결|대응|디버깅|복구)/i,
    primary: 'fix',
    cue: '버그 수정',
  },
  {
    pattern: /(견적서|영수증|청구|보험|연말정산|세금|예약|주문|발송|송금|수령|신청|제출)/i,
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
      /(알고리즘|코딩\s*테스트|기출|문제\s*\d*\s*개|문제\s*풀이|풀이|암기|복습|중간고사|기말고사|시험|토익|회화)/i,
    primary: 'study',
    cue: '학습',
  },
];

const ACTION_INTENT_RULES: readonly IntentRule[] = [
  {
    intent: 'present',
    pattern: /(발표|슬라이드|피피티|ppt|리허설|데모|스토리보드)/i,
    weight: 2.2,
    cue: '발표',
  },
  {
    intent: 'fix',
    pattern: /(버그|오류|에러|수정|고치|디버깅|장애|해결|최적화|튜닝|리팩터링|리팩토링)/i,
    weight: 2.1,
    cue: '수정',
  },
  {
    intent: 'implement',
    pattern: /(구현|개발|설계|제작|추가|연동|구축|시안|프로토타입|만들기|작동|스플리팅)/i,
    weight: 1.9,
    cue: '구현',
  },
  {
    intent: 'review',
    pattern: /(검토|리뷰|점검|검증|체크리스트|확인|테스트|감사|접근성)/i,
    weight: 1.9,
    cue: '검토',
  },
  {
    intent: 'write',
    pattern:
      /(작성|초안|보고서|레포트|리포트|명세서|블로그|회고|학습일지|발제문|작문|문서화|목차|요약)/i,
    weight: 1.8,
    cue: '작성',
  },
  {
    intent: 'research',
    pattern: /(조사|리서치|분석|벤치마크|실험|탐색|비교|읽기|논문|프로파일링)/i,
    weight: 1.9,
    cue: '조사',
  },
  {
    intent: 'study',
    pattern: /(공부|학습|복습|스터디|암기|풀이|풀기|기출|시험|과제|숙제|독서|강의)/i,
    weight: 2.0,
    cue: '학습',
  },
  {
    intent: 'meeting',
    pattern: /(회의|미팅|멘토링|면담|협의|워크숍|스탠드업|세미나|상담|네트워킹)/i,
    weight: 2.0,
    cue: '회의',
  },
  {
    intent: 'admin',
    pattern: /(예약|청구|제출|보내기|발송|주문|수령|정산|결제|신청|교체|병원|치과|검진|세무)/i,
    weight: 2.1,
    cue: '행정',
  },
  {
    intent: 'exercise',
    pattern: /(러닝|달리기|조깅|헬스|근력|운동|요가|필라테스|수영|클라이밍|등산|스트레칭|마라톤)/i,
    weight: 2.4,
    cue: '운동',
  },
  {
    intent: 'organize',
    pattern: /(정리|분류|청소|빨래|장보기|보정|앨범|백업|계획|리스트|피드백)/i,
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

/** 제목에서 활동 유형(archetype)을 자체 추론해요(호출자가 넘기지 않았을 때 폴백). */
export function inferSubplanArchetype(tags: readonly string[], title: string): SubplanArchetype {
  const joined = `${tags.join(' ')} ${title.toLowerCase()}`;
  if (
    /(#운동|#러닝|#달리기|#조깅|#헬스|#헬스장|#요가|#필라테스|#스트레칭|#건강|러닝|조깅|헬스|운동|요가|스트레칭|수영|클라이밍|등산|마라톤)/.test(
      joined,
    )
  ) {
    return 'workout';
  }
  if (
    /(#개발|#백엔드|#프론트엔드|#알고리즘|#성능최적화|#아키텍처|#설계|#코드리뷰|#리팩터링|#리팩토링|#인공지능|#ai|api|sql|pr|배포|테스트|리팩터링|리팩토링|스키마|버그|번들|프론트엔드|백엔드|온디바이스|디자인\s*시스템|다크모드)/.test(
      joined,
    )
  ) {
    return 'deep';
  }
  if (
    /(#회의|#팀회의|#멘토링|#발표|#프레젠테이션|#기획|#자료검토|견적서|보내기|문의|면담|미팅|프레젠테이션|슬라이드|리허설|데모|워크숍)/.test(
      joined,
    )
  ) {
    return 'collab';
  }
  if (
    /(#스터디|#독서|#회고|#학습일지|#강의|#논문리뷰|#학업|#과제|#숙제|#레포트|#리포트|#시험|#중간고사|#기말고사|#토익|#복습|과제|숙제|레포트|리포트|시험|중간고사|기말고사|복습|토익|영어|논문|알고리즘|기출|운영체제|네트워크|데이터베이스)/.test(
      joined,
    )
  ) {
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
 * `autoTags.ts`가 동사성 명사를 불용어로 제거하기 전에, 원문 제목에서 행동 의도를 먼저 분류해요.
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

// ── 18종 한국어 콜드스타트 기본 템플릿 (금지 기호 없음) ──

interface StarterTemplate {
  id: string;
  archetypes: readonly SubplanArchetype[];
  intents: readonly ActionIntent[];
  domainCues?: RegExp;
  defaultDurationMinutes: number;
  steps: readonly { canonicalTemplate: string; share: number }[];
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'deep_implement',
    archetypes: ['deep'],
    intents: ['implement'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 요구사항과 입출력 범위 확인', share: 0.2 },
      { canonicalTemplate: '{TARGET} 핵심 로직과 인터페이스 구현', share: 0.45 },
      { canonicalTemplate: '예외 케이스와 경계 조건 동작 검증', share: 0.2 },
      { canonicalTemplate: '코드 정리 후 변경 내역 최종 점검', share: 0.15 },
    ],
  },
  {
    id: 'deep_fix',
    archetypes: ['deep'],
    intents: ['fix'],
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 재현 조건과 로그 원인 파악', share: 0.25 },
      { canonicalTemplate: '원인 지점 수정 및 부작용 범위 확인', share: 0.4 },
      { canonicalTemplate: '회귀 테스트 추가와 전체 검증 실행', share: 0.25 },
      { canonicalTemplate: '수정 원인 한 줄 기록 및 마무리', share: 0.1 },
    ],
  },
  {
    id: 'deep_write',
    archetypes: ['deep'],
    intents: ['write'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 배경과 목차 구성', share: 0.2 },
      { canonicalTemplate: '{TARGET} 본문 초안 및 예시 정리', share: 0.45 },
      { canonicalTemplate: '예외 케이스와 기술 용어 정확성 검토', share: 0.2 },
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
    domainCues: /(디자인|시안|ui|ux|온보딩|다크모드|접근성|컴포넌트|다이어그램|레이아웃)/i,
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
    domainCues: /(알고리즘|코딩\s*테스트|백준|프로그래머스|그래프|탐색|최단경로|dp|동적계획)/i,
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 유형과 시간복잡도 기준 복기', share: 0.15 },
      { canonicalTemplate: '문제 제약 조건 분석 후 풀이 구현', share: 0.5 },
      { canonicalTemplate: '반례 점검과 더 나은 풀이 비교', share: 0.2 },
      { canonicalTemplate: '실수한 패턴과 핵심 아이디어 메모', share: 0.15 },
    ],
  },
  {
    id: 'study_language',
    archetypes: ['study', 'general'],
    intents: ['study', 'write'],
    domainCues: /(영어|회화|토익|스피킹|작문|어학|단어|문장\s*\d*\s*개)/i,
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 오늘 목표 표현 훑어보기', share: 0.2 },
      { canonicalTemplate: '소리 내어 반복 암기 및 예문 응용', share: 0.45 },
      { canonicalTemplate: '가리고 스스로 인출 테스트', share: 0.2 },
      { canonicalTemplate: '헷갈린 표현만 따로 복습 체크', share: 0.15 },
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
      { canonicalTemplate: '기출 또는 연습 문제로 이해도 점검', share: 0.3 },
      { canonicalTemplate: '오답과 약한 개념 3줄 요약', share: 0.15 },
    ],
  },
  {
    id: 'study_write',
    archetypes: ['study'],
    intents: ['write'],
    defaultDurationMinutes: 90,
    steps: [
      { canonicalTemplate: '{TARGET} 요구 형식과 평가 기준 확인', share: 0.15 },
      { canonicalTemplate: '핵심 근거와 실험 결과 항목별 정리', share: 0.3 },
      { canonicalTemplate: '{TARGET} 본문 초안 작성', share: 0.4 },
      { canonicalTemplate: '오탈자와 출처 형식 최종 확인', share: 0.15 },
    ],
  },
  {
    id: 'study_research',
    archetypes: ['study'],
    intents: ['research'],
    defaultDurationMinutes: 75,
    steps: [
      { canonicalTemplate: '{TARGET} 초록과 결론 먼저 파악', share: 0.2 },
      { canonicalTemplate: '핵심 방법론과 실험 결과 정독', share: 0.45 },
      { canonicalTemplate: '기존 방식 대비 장단점과 한계 메모', share: 0.2 },
      { canonicalTemplate: '내 프로젝트 적용 아이디어 정리', share: 0.15 },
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
      { canonicalTemplate: '예상 질문 답변과 데모 환경 점검', share: 0.15 },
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
      { canonicalTemplate: '회의 후 실행 담당자와 기한 확인 메모 준비', share: 0.3 },
    ],
  },
  {
    id: 'collab_review',
    archetypes: ['collab'],
    intents: ['review', 'write'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 목적과 기존 합의 사항 재확인', share: 0.2 },
      { canonicalTemplate: '누락 항목과 리스크 중심으로 검토', share: 0.45 },
      { canonicalTemplate: '우선순위별 수정 의견 정리', share: 0.2 },
      { canonicalTemplate: '공유 메시지 작성 및 전달', share: 0.15 },
    ],
  },
  {
    id: 'workout_exercise',
    archetypes: ['workout'],
    intents: ['exercise'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '복장 준비와 5분 관절 워밍업', share: 0.15 },
      { canonicalTemplate: '{TARGET} 본 운동 목표 강도로 수행', share: 0.65 },
      { canonicalTemplate: '쿨다운 스트레칭과 컨디션 기록', share: 0.2 },
    ],
  },
  {
    id: 'general_admin',
    archetypes: ['general', 'collab'],
    intents: ['admin'],
    defaultDurationMinutes: 30,
    steps: [
      { canonicalTemplate: '{TARGET} 필요 서류와 마감 조건 확인', share: 0.3 },
      { canonicalTemplate: '{TARGET} 작성 및 신청 처리 진행', share: 0.45 },
      { canonicalTemplate: '접수 완료 내역과 영수증 보관 확인', share: 0.25 },
    ],
  },
  {
    id: 'general_organize',
    archetypes: ['general'],
    intents: ['organize', 'review'],
    defaultDurationMinutes: 45,
    steps: [
      { canonicalTemplate: '{TARGET} 대상 범위와 정리 기준 정하기', share: 0.2 },
      { canonicalTemplate: '불필요한 항목 분리 및 핵심 정리 실행', share: 0.55 },
      { canonicalTemplate: '남은 할 일과 다음 점검 시점 메모', share: 0.25 },
    ],
  },
  {
    id: 'general_write',
    archetypes: ['general', 'collab'],
    intents: ['write'],
    defaultDurationMinutes: 60,
    steps: [
      { canonicalTemplate: '{TARGET} 핵심 전달 내용과 구조 잡기', share: 0.25 },
      { canonicalTemplate: '{TARGET} 초안 작성', share: 0.5 },
      { canonicalTemplate: '문장 다듬기와 최종 확인', share: 0.25 },
    ],
  },
];

// ── {TARGET} 엔티티 추출, 정규화, 치환 및 조사 보정 ──

const LEADING_TIME_PREFIX =
  /^(오늘|내일|모레|이번\s*주|다음\s*주|주간|월간|아침|오전|점심|오후|저녁|밤|주말|퇴근\s*후)\s+/;

const TRAILING_ACTION_PATTERNS: readonly RegExp[] = [
  /\s+(작성하기|작성|수정하기|수정|구현하기|구현|정리하기|정리|검토하기|검토|준비하기|준비|제출하기|제출|보내기|발송|확인하기|확인|점검하기|점검|검증하기|검증|추가하기|추가|반영하기|반영|제작하기|제작|진행하기|진행|수행하기|수행|풀기|풀이|암기하기|암기|복습하기|복습|읽기|요약하기|요약|분석하기|분석|설계하기|설계|최적화|예약하기|예약|주문하기|주문|청구하기|청구|수령하기|수령|교체하기|교체|리허설|마무리)$/,
  /\s+(문제\s*\d+\s*개\s*풀기|문장\s*\d+\s*개\s*암기|표현\s*\d+\s*개\s*암기)$/,
];

const ARTIFACT_SUFFIXES = [
  '명세서',
  '보고서',
  '레포트',
  '리포트',
  '슬라이드',
  '스토리보드',
  '체크리스트',
  '기획안',
  '견적서',
  '영수증',
  '발제문',
  '다이어그램',
  '시나리오',
  '프로토타입',
  '시안',
  '노트',
  '초안',
  '자료',
  '문서',
  '논문',
  '버그',
  '과제',
  '숙제',
  '기출',
  '목차',
  '일지',
  '회고',
] as const;

export function extractTargetEntity(taskTitle: string): TargetEntityInfo {
  let clean = taskTitle
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  while (LEADING_TIME_PREFIX.test(clean)) {
    clean = clean.replace(LEADING_TIME_PREFIX, '').trim();
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of TRAILING_ACTION_PATTERNS) {
      if (pattern.test(clean)) {
        const next = clean.replace(pattern, '').trim();
        if (next.length >= 2) {
          clean = next;
          changed = true;
        }
      }
    }
  }

  const fullTarget = clean;
  let coreTarget = fullTarget;
  let artifactSuffix = '';

  for (const suffix of ARTIFACT_SUFFIXES) {
    if (fullTarget.length > suffix.length + 1 && fullTarget.endsWith(` ${suffix}`)) {
      coreTarget = fullTarget.slice(0, -(suffix.length + 1)).trim();
      artifactSuffix = suffix;
      break;
    }
  }

  return { fullTarget, coreTarget, artifactSuffix };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function canonicalizeStepTitle(stepTitle: string, target: TargetEntityInfo): string {
  const out = stepTitle.trim();
  if (!out) return '';
  const full = target.fullTarget.length >= 2 ? target.fullTarget : '';
  const core = target.coreTarget.length >= 2 && target.coreTarget !== full ? target.coreTarget : '';
  if (!full && !core) return out.replace(/\s+/g, ' ').trim();

  // 단일 패스 정규식으로 치환해 coreTarget이 {TARGET_FULL} 내부 문자열을 재치환하는 손상을 방지해요.
  const parts = [full, core].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(parts.map(escapeRegExp).join('|'), 'g');
  return out
    .replace(pattern, (matched) => (matched === full ? TARGET_FULL_TOKEN : TARGET_TOKEN))
    .replace(/\s+/g, ' ')
    .trim();
}

function hasFinalConsonant(word: string): boolean | null {
  const trimmed = word.trim();
  if (!trimmed) return null;
  const lastCode = trimmed.charCodeAt(trimmed.length - 1);
  if (lastCode >= 0xac00 && lastCode <= 0xd7a3) {
    return (lastCode - 0xac00) % 28 !== 0;
  }
  const lastChar = trimmed[trimmed.length - 1].toLowerCase();
  if (/[013678lmnr]/.test(lastChar)) return true;
  if (/[2459aeiouy]/.test(lastChar)) return false;
  return null;
}

function repairKoreanParticleAfterTarget(text: string, inserted: string): string {
  if (!inserted) return text;
  const hasBatchim = hasFinalConsonant(inserted);
  if (hasBatchim === null) return text;

  const escaped = escapeRegExp(inserted);
  return text.replace(
    new RegExp(`(${escaped})(을|를|이|가|은|는|와|과)(?=$|\\s)`, 'g'),
    (_full, base: string, particle: string) => {
      if (particle === '을' || particle === '를') return `${base}${hasBatchim ? '을' : '를'}`;
      if (particle === '이' || particle === '가') return `${base}${hasBatchim ? '이' : '가'}`;
      if (particle === '은' || particle === '는') return `${base}${hasBatchim ? '은' : '는'}`;
      if (particle === '와' || particle === '과') return `${base}${hasBatchim ? '과' : '와'}`;
      return `${base}${particle}`;
    },
  );
}

export function instantiateStepTemplate(canonical: string, target: TargetEntityInfo): string {
  const full = target.fullTarget.trim();
  const core = target.coreTarget.trim() || full;

  let out = canonical;
  if (!full) {
    out = out.replace(/\{TARGET(?:_FULL)?\}(?:을|를|이|가|은|는|와|과)?\s*/g, '');
  } else {
    out = out.replace(/\{TARGET_FULL\}/g, () => full).replace(/\{TARGET\}/g, () => core);
    // 중복 명사 방지: 예 "결제 모듈 API 명세서 명세서 작성" -> "결제 모듈 API 명세서 작성"
    for (const suffix of ARTIFACT_SUFFIXES) {
      const dupPattern = new RegExp(`${escapeRegExp(suffix)}\\s+${escapeRegExp(suffix)}`, 'g');
      out = out.replace(dupPattern, () => suffix);
    }
    if (canonical.includes(TARGET_FULL_TOKEN)) {
      out = repairKoreanParticleAfterTarget(out, full);
    }
    if (canonical.includes(TARGET_TOKEN)) {
      out = repairKoreanParticleAfterTarget(out, core);
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

// ── 한국어 자모 2-gram Sørensen-Dice 유사도 (단계 중복 병합) ──

function normalizeStepForJamo(text: string): string {
  return text
    .replace(/\{TARGET_FULL\}/g, 'T')
    .replace(/\{TARGET\}/g, 'T')
    .toLowerCase()
    .replace(/[^0-9a-z가-힣t]/g, '');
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

// ── 한국어 BM25 + 2/3-gram 서브워드 검색 (Tier-0) & 중심화 밀집 검색 (Tier-1) ──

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

function stripKoParticle(token: string): string {
  if (token.length < 3 || !/^[가-힣]+$/.test(token)) return token;
  for (const p of KO_PARTICLES) {
    if (token.length > p.length + 1 && token.endsWith(p)) {
      return token.slice(0, -p.length);
    }
  }
  return token;
}

function extractWeightedLexicalTerms(text: string): Map<string, number> {
  const weights = new Map<string, number>();
  const rawTokens = text
    .toLowerCase()
    .replace(/#[^\s#]+/g, (m) => ` ${m.slice(1)} `)
    .replace(/[^0-9a-z가-힣]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const raw of rawTokens) {
    const stem = stripKoParticle(raw);
    weights.set(stem, (weights.get(stem) ?? 0) + 1);
    if (/^[가-힣]+$/.test(stem)) {
      if (stem.length >= 3) {
        for (let i = 0; i <= stem.length - 2; i += 1) {
          const g2 = `${HANGUL_SUBWORD_PREFIX}2:${stem.slice(i, i + 2)}`;
          weights.set(g2, (weights.get(g2) ?? 0) + 0.45);
        }
      }
      if (stem.length >= 4) {
        for (let i = 0; i <= stem.length - 3; i += 1) {
          const g3 = `${HANGUL_SUBWORD_PREFIX}3:${stem.slice(i, i + 3)}`;
          weights.set(g3, (weights.get(g3) ?? 0) + 0.55);
        }
      }
    }
  }
  return weights;
}

function computeBm25CosineAgainstBank(
  queryTerms: Map<string, number>,
  episodeTermsList: readonly Map<string, number>[],
): number[] {
  const n = episodeTermsList.length;
  if (n === 0 || queryTerms.size === 0) return new Array<number>(n).fill(0);

  const df = new Map<string, number>();
  let totalLen = 0;
  const docLens: number[] = new Array<number>(n);

  for (let i = 0; i < n; i += 1) {
    let len = 0;
    for (const [term, w] of episodeTermsList[i]) {
      len += w;
      df.set(term, (df.get(term) ?? 0) + 1);
    }
    docLens[i] = Math.max(1, len);
    totalLen += docLens[i];
  }
  const avgLen = Math.max(1, totalLen / n);
  const k1 = 1.5;
  const b = 0.75;

  const idf = (term: string): number => {
    const freq = df.get(term) ?? 0;
    return Math.log((n - freq + 0.5) / (freq + 0.5) + 1);
  };

  let qLen = 0;
  for (const w of queryTerms.values()) qLen += w;
  qLen = Math.max(1, qLen);

  const qVec = new Map<string, number>();
  let qNormSq = 0;
  for (const [term, rawTf] of queryTerms) {
    const tf = 1 + Math.log(rawTf);
    const val = idf(term) * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * qLen) / avgLen)));
    qVec.set(term, val);
    qNormSq += val * val;
  }
  const qNorm = Math.sqrt(qNormSq);
  if (qNorm <= 0) return new Array<number>(n).fill(0);

  const scores = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const dTerms = episodeTermsList[i];
    const dLen = docLens[i];
    let dot = 0;
    let dNormSq = 0;
    for (const [term, rawTf] of dTerms) {
      const tf = 1 + Math.log(rawTf);
      const val = idf(term) * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dLen) / avgLen)));
      dNormSq += val * val;
      const qv = qVec.get(term);
      if (qv !== undefined) dot += qv * val;
    }
    const dNorm = Math.sqrt(dNormSq);
    scores[i] = dNorm > 0 ? Math.max(0, Math.min(1, dot / (qNorm * dNorm))) : 0;
  }
  return scores;
}

function centerVectorsMeanOnly(
  vectors: ReadonlyMap<string, Float32Array>,
  minCount = 4,
): Map<string, Float32Array> {
  if (vectors.size < minCount) {
    return new Map(vectors);
  }
  let dim = 0;
  for (const v of vectors.values()) {
    dim = v.length;
    break;
  }
  if (dim === 0) return new Map(vectors);

  const mean = new Float32Array(dim);
  let count = 0;
  for (const v of vectors.values()) {
    if (v.length !== dim) continue;
    for (let d = 0; d < dim; d += 1) mean[d] += v[d];
    count += 1;
  }
  if (count < minCount) return new Map(vectors);
  for (let d = 0; d < dim; d += 1) mean[d] /= count;

  const out = new Map<string, Float32Array>();
  for (const [id, v] of vectors) {
    if (v.length !== dim) continue;
    const centered = new Float32Array(dim);
    let normSq = 0;
    for (let d = 0; d < dim; d += 1) {
      const x = v[d] - mean[d];
      centered[d] = x;
      normSq += x * x;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 1e-8) {
      for (let d = 0; d < dim; d += 1) centered[d] /= norm;
    }
    out.set(id, centered);
  }
  return out;
}

function dotFloat32(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += a[i] * b[i];
  return sum;
}

function calibrateDenseCosine(rawCos: number): number {
  if (!Number.isFinite(rawCos) || rawCos < 0.16) return 0;
  const calibrated = 0.55 + 0.43 * (1 - Math.exp(-3.4 * (rawCos - 0.16)));
  return Math.max(0, Math.min(1, calibrated / 0.98));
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
  if (ba.length >= 2 && bb.length >= 2 && (ba.includes(bb) || bb.includes(ba))) return 0.72;
  return computeStepJamoDiceSimilarity(ba, bb) * 0.65;
}

function computeTagSetSimilarity(
  tagsA: readonly string[],
  tagsB: readonly string[],
  simFn: (a: string, b: string) => number,
): number {
  const a = tagsA.map(normalizeTag).filter(Boolean);
  const b = tagsB.map(normalizeTag).filter(Boolean);
  if (a.length === 0 || b.length === 0) return 0;

  let sumA = 0;
  for (const ta of a) {
    let best = 0;
    for (const tb of b) {
      const s = simFn(ta, tb);
      if (s > best) best = s;
    }
    sumA += best;
  }
  let sumB = 0;
  for (const tb of b) {
    let best = 0;
    for (const ta of a) {
      const s = simFn(tb, ta);
      if (s > best) best = s;
    }
    sumB += best;
  }
  return 0.5 * (sumA / a.length + sumB / b.length);
}

const TIME_BUCKET_INDEX: Record<TimeBucket, number> = {
  early: 0,
  morning: 1,
  afternoon: 2,
  evening: 3,
  night: 4,
};

function computeContextCompatibility(
  qArch: SubplanArchetype,
  qMin: number,
  qBucket: TimeBucket | undefined,
  qDayType: DayType | undefined,
  ep: SubplanEpisode,
): number {
  const archSim =
    qArch === ep.archetype ? 1 : qArch === 'general' || ep.archetype === 'general' ? 0.35 : 0;
  const epMin = Math.max(10, ep.actualMinutes ?? ep.plannedMinutes ?? 60);
  const logDiff = Math.log(Math.max(10, qMin) / epMin);
  const durSim = Math.exp(-(logDiff * logDiff) / (2 * 0.65 * 0.65));

  let bucketSim = 0.5;
  if (qBucket && ep.timeBucket) {
    const d = Math.abs(TIME_BUCKET_INDEX[qBucket] - TIME_BUCKET_INDEX[ep.timeBucket]);
    const circ = Math.min(d, 5 - d);
    bucketSim = circ === 0 ? 1 : circ === 1 ? 0.6 : 0.2;
  }
  const daySim = !qDayType || !ep.dayType ? 0.5 : qDayType === ep.dayType ? 1 : 0.35;

  return 0.4 * archSim + 0.3 * durSim + 0.2 * bucketSim + 0.1 * daySim;
}

export function computeSubplanRecencyWeight(recordedAtIso: string, nowMs: number): number {
  const ts = Date.parse(recordedAtIso);
  if (!Number.isFinite(ts) || !Number.isFinite(nowMs)) return RECENCY_FLOOR;
  const ageDays = Math.max(0, (nowMs - ts) / DAY_MS);
  return Math.max(RECENCY_FLOOR, Math.min(1, Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS)));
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
  const qTags = query.tags ?? [];
  const archetype = query.archetype ?? inferSubplanArchetype(qTags, query.taskTitle);
  const intent = classifyActionIntent(query.taskTitle, archetype);
  const qMin = Math.max(15, query.plannedMinutes ?? 60);
  const episodes = options.episodes;

  if (episodes.length === 0) {
    return { matches: [], retrievalTier: 'template', intent, archetype };
  }

  const tagSimFn = options.tagSimilarity ?? defaultTagSimilarity;
  const queryTerms = extractWeightedLexicalTerms(
    `${query.taskTitle} ${qTags.map((t) => t.replace(/^#/, '')).join(' ')}`,
  );
  const episodeTermsList = episodes.map((ep) =>
    extractWeightedLexicalTerms(
      `${ep.taskTitle} ${ep.tags.map((t) => t.replace(/^#/, '')).join(' ')}`,
    ),
  );
  const bm25Scores = computeBm25CosineAgainstBank(queryTerms, episodeTermsList);

  let centeredVectors: Map<string, Float32Array> | null = null;
  let queryCentered: Float32Array | null = null;
  let hasDenseTier = false;

  if (options.queryVector && options.episodeVectors && options.episodeVectors.size > 0) {
    const combined = new Map<string, Float32Array>();
    combined.set('__query__', options.queryVector);
    for (const ep of episodes) {
      const vec = options.episodeVectors.get(ep.id);
      if (vec) combined.set(ep.id, vec);
    }
    if (combined.size >= 2) {
      centeredVectors = centerVectorsMeanOnly(combined, 4);
      queryCentered = centeredVectors.get('__query__') ?? null;
      hasDenseTier = Boolean(queryCentered);
    }
  }

  const scored: MatchedSubplanEpisode[] = [];
  for (let i = 0; i < episodes.length; i += 1) {
    const ep = episodes[i];
    const bm25 = bm25Scores[i];
    const tagSim = computeTagSetSimilarity(qTags, ep.tags, tagSimFn);
    const intentSim = computeActionIntentSimilarity(intent, {
      primary: ep.intent,
      secondary: ep.secondaryIntent,
    });
    const ctxSim = computeContextCompatibility(
      archetype,
      qMin,
      query.timeBucket,
      query.dayType,
      ep,
    );

    const epVec = centeredVectors?.get(ep.id);
    const useDense = Boolean(queryCentered && epVec);
    let contentSim: number;

    if (useDense && queryCentered && epVec) {
      const denseSim = calibrateDenseCosine(dotFloat32(queryCentered, epVec));
      contentSim = 0.26 * denseSim + 0.24 * bm25 + 0.2 * tagSim + 0.18 * intentSim + 0.12 * ctxSim;
    } else {
      contentSim = 0.36 * bm25 + 0.26 * tagSim + 0.23 * intentSim + 0.15 * ctxSim;
    }

    if (contentSim < 0.26) continue;

    const recencyWeight = computeSubplanRecencyWeight(ep.completedAt || ep.createdAt, nowMs);
    const outcomeMultiplier = OUTCOME_MULTIPLIER[ep.outcome] ?? 0.85;
    const effectiveWeight = contentSim * recencyWeight * outcomeMultiplier;

    scored.push({
      episodeId: ep.id,
      taskTitle: ep.taskTitle,
      similarity: contentSim,
      recencyWeight,
      outcomeMultiplier,
      effectiveWeight,
      outcome: ep.outcome,
    });
  }

  scored.sort((a, b) => b.effectiveWeight - a.effectiveWeight || b.similarity - a.similarity);
  const topMatches = scored.slice(0, 12);

  return {
    matches: topMatches,
    retrievalTier:
      topMatches.length === 0 ? 'template' : hasDenseTier ? 'dense_hybrid' : 'sparse_bm25',
    intent,
    archetype,
  };
}

// ── 스타터 템플릿 선택 & 5분 단위 정확한 배분 ──

export function selectStarterTemplate(
  taskTitle: string,
  archetype: SubplanArchetype,
  intent: IntentClassification,
): StarterTemplate {
  let best = STARTER_TEMPLATES[STARTER_TEMPLATES.length - 1];
  let bestScore = -1;

  for (const tpl of STARTER_TEMPLATES) {
    // 도메인 특화 템플릿은 해당 도메인 단서가 있을 때만 후보에 포함해요.
    if (tpl.domainCues && !tpl.domainCues.test(taskTitle)) continue;
    let score = 0;
    if (tpl.domainCues) score += 4.0;
    if (tpl.archetypes.includes(archetype)) score += 2.0;
    if (tpl.intents.includes(intent.primary)) score += 3.0;
    else if (intent.secondary && tpl.intents.includes(intent.secondary)) score += 1.4;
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
 * 최대 잉여법(Largest Remainder)으로 각 단계에 5분 단위 시간을 배분해요.
 * 모든 단계가 5분 이상이고 5분 배수이며, 합계가 정확히 `totalMinutes`와 일치해요.
 */
export function allocateStepMinutesExact(
  shares: readonly number[],
  totalMinutes: number,
): number[] {
  const count = shares.length;
  if (count === 0) return [];
  const finiteTotal = Number.isFinite(totalMinutes) ? totalMinutes : count * 5;
  const safeTotal = Math.max(count * 5, Math.min(720, Math.round(finiteTotal / 5) * 5));
  const totalQuanta = Math.round(safeTotal / 5);
  const remainingQuanta = totalQuanta - count;

  const cleanShares = shares.map((s) => (Number.isFinite(s) && s > 0 ? s : 1 / count));
  const shareSum = cleanShares.reduce((acc, s) => acc + s, 0) || 1;
  const normalized = cleanShares.map((s) => s / shareSum);

  const floors = normalized.map((p) => Math.floor(p * remainingQuanta));
  const remainders = normalized.map((p, idx) => ({
    idx,
    rem: p * remainingQuanta - floors[idx],
    share: p,
  }));

  let used = floors.reduce((acc, v) => acc + v, 0);
  remainders.sort((a, b) => b.rem - a.rem || b.share - a.share || a.idx - b.idx);
  let cursor = 0;
  while (used < remainingQuanta && remainders.length > 0) {
    floors[remainders[cursor % remainders.length].idx] += 1;
    used += 1;
    cursor += 1;
  }

  return floors.map((q) => (1 + q) * 5);
}

// ── Held-Karp DP 1차 Markov 최적 순서 (M <= 6) ──

interface StepCluster {
  id: string;
  canonicalKey: string;
  surfaceTemplate: string;
  surfaceTimestamp: number;
  surfacePriority: number; // user/edited > episodic > template
  posSum: number;
  negSum: number;
  effectiveSupport: number;
  shareWeightedSum: number;
  shareWeightTotal: number;
  posIndexWeightedSum: number;
  posIndexWeightTotal: number;
  source: SubplanStepSource;
}

function stepSourcePriority(source: SubplanStepSource): number {
  return source === 'user' ? 3 : source === 'episodic' ? 2 : 1;
}

function addTransitionWeight(
  table: Map<string, Map<string, number>>,
  fromKey: string,
  toKey: string,
  delta: number,
) {
  let row = table.get(fromKey);
  if (!row) {
    row = new Map<string, number>();
    table.set(fromKey, row);
  }
  const next = Math.max(0, (row.get(toKey) ?? 0) + delta);
  row.set(toKey, next);
}

function sumRow(table: Map<string, Map<string, number>>, fromKey: string): number {
  const row = table.get(fromKey);
  if (!row) return 0;
  let total = 0;
  for (const v of row.values()) total += v;
  return total;
}

function orderClustersWithHeldKarpMarkov(
  selected: readonly StepCluster[],
  matchedTrans: Map<string, Map<string, number>>,
  iaTrans: Map<string, Map<string, number>>,
  globalTrans: Map<string, Map<string, number>>,
): StepCluster[] {
  const m = selected.length;
  if (m <= 1) return [...selected];

  const keys = selected.map((c) => c.canonicalKey);
  const avgPositions = selected.map((c) =>
    c.posIndexWeightTotal > 0 ? c.posIndexWeightedSum / c.posIndexWeightTotal : 0.5,
  );

  const lambdaMatched = 1.5;
  const lambdaIA = 1.5;
  const lambdaGlobal = 1.2;

  const transitionProb = (fromIdx: number, toIdx: number): number => {
    const fromKey = fromIdx === -1 ? START_TOKEN : keys[fromIdx];
    const toKey = toIdx === -1 ? END_TOKEN : keys[toIdx];

    // 위치 기반 백오프 사전 확률
    let pPos = 1 / (m + 1);
    if (fromIdx === -1 && toIdx >= 0) {
      pPos = Math.max(0.05, 1.05 - avgPositions[toIdx]);
    } else if (fromIdx >= 0 && toIdx === -1) {
      pPos = Math.max(0.05, 0.05 + avgPositions[fromIdx]);
    } else if (fromIdx >= 0 && toIdx >= 0) {
      const diff = avgPositions[toIdx] - avgPositions[fromIdx];
      pPos = diff >= 0 ? 0.5 + 0.45 * Math.exp(-diff * 2) : 0.12 * Math.exp(diff * 3);
    }

    const gNum = globalTrans.get(fromKey)?.get(toKey) ?? 0;
    const gDen = sumRow(globalTrans, fromKey);
    const pGlobal = (gNum + lambdaGlobal * pPos) / (gDen + lambdaGlobal);

    const iaNum = iaTrans.get(fromKey)?.get(toKey) ?? 0;
    const iaDen = sumRow(iaTrans, fromKey);
    const pIA = (iaNum + lambdaIA * pGlobal) / (iaDen + lambdaIA);

    const mNum = matchedTrans.get(fromKey)?.get(toKey) ?? 0;
    const mDen = sumRow(matchedTrans, fromKey);
    const pFinal = (mNum + lambdaMatched * pIA) / (mDen + lambdaMatched);

    return Math.max(1e-6, pFinal);
  };

  const fullMask = (1 << m) - 1;
  const dp = new Float64Array((1 << m) * m).fill(-Infinity);
  const parent = new Int8Array((1 << m) * m).fill(-1);

  for (let i = 0; i < m; i += 1) {
    const mask = 1 << i;
    dp[mask * m + i] = Math.log(transitionProb(-1, i)) - avgPositions[i] * 1e-4;
  }

  for (let mask = 1; mask <= fullMask; mask += 1) {
    for (let last = 0; last < m; last += 1) {
      if ((mask & (1 << last)) === 0) continue;
      const curScore = dp[mask * m + last];
      if (!Number.isFinite(curScore)) continue;

      for (let next = 0; next < m; next += 1) {
        if ((mask & (1 << next)) !== 0) continue;
        const nextMask = mask | (1 << next);
        const cand =
          curScore +
          Math.log(transitionProb(last, next)) +
          (avgPositions[next] >= avgPositions[last] ? 1e-5 : 0);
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
    const total = dp[fullMask * m + last] + Math.log(transitionProb(last, -1));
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
  if (sourceKind === 'template' || matches.length === 0) {
    return '기본 단계';
  }
  const topTitle = truncateShortTitle(matches[0].taskTitle, 14);
  if (sourceKind === 'hybrid') {
    return `이전 '${topTitle}' 참고 기본 단계`;
  }
  if (matches.length === 1) {
    return `이전 '${topTitle}' 1건 기반`;
  }
  return `이전 '${topTitle}' 등 ${matches.length}건 기반`;
}

// ── 메인 세부 계획 추천 엔진 ──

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

  const effectiveMass = matches.reduce((sum, m) => sum + m.effectiveWeight, 0);
  const sourceKind: 'personalized' | 'hybrid' | 'template' =
    effectiveMass >= 0.55 && matches.length > 0
      ? 'personalized'
      : effectiveMass >= 0.28 && matches.length > 0
        ? 'hybrid'
        : 'template';

  // 총 소요시간 보정: executionIntelligence -> 에피소드 실측 -> 계획/기본값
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
    let durWeightSum = 0;
    for (const m of matches) {
      const ep = episodeById.get(m.episodeId);
      if (!ep || !ep.actualMinutes || ep.actualMinutes <= 0 || ep.outcome === 'not_done') continue;
      const clampedActual = Math.max(15, Math.min(360, ep.actualMinutes));
      durLogSum += m.effectiveWeight * Math.log(clampedActual);
      durWeightSum += m.effectiveWeight;
    }
    if (durWeightSum >= 0.8) {
      totalEstimatedMinutes = roundToFiveMinutes(Math.exp(durLogSum / durWeightSum), 15, 360);
      durationSource = 'episodic_history';
    } else {
      const base =
        query.plannedMinutes !== undefined && Number.isFinite(query.plannedMinutes)
          ? query.plannedMinutes
          : template.defaultDurationMinutes;
      totalEstimatedMinutes = roundToFiveMinutes(base, 15, 360);
      durationSource = 'planned';
    }
  }

  const requestedMaxSteps =
    options.maxSteps !== undefined && Number.isFinite(options.maxSteps) ? options.maxSteps : 6;
  const maxStepsHard = Math.max(
    1,
    Math.min(6, Math.floor(requestedMaxSteps), Math.floor(totalEstimatedMinutes / 5)),
  );

  // 콜드스타트 템플릿 즉시 반환
  if (sourceKind === 'template') {
    const sliced = template.steps.slice(0, maxStepsHard);
    const allocated = allocateStepMinutesExact(
      sliced.map((s) => s.share),
      totalEstimatedMinutes,
    );
    const steps: SubplanStep[] = sliced.map((st, idx) => {
      const title = instantiateStepTemplate(st.canonicalTemplate, qTarget);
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
      intent,
      archetype,
      targetEntity: qTarget.fullTarget,
      templateId: template.id,
      matchedEpisodes: [],
    };
  }

  // ── 에피소드 단계 클러스터링 + 피드백 효용 + Markov 전이 집계 ──
  const clusters: StepCluster[] = [];
  const canonicalToCluster = new Map<string, StepCluster>();

  const findOrCreateCluster = (
    canonicalKey: string,
    surfaceTemplate: string,
    timestampMs: number,
    source: SubplanStepSource,
  ): StepCluster => {
    const exact = canonicalToCluster.get(canonicalKey);
    if (exact) {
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
    let bestDice = 0;
    for (const existing of clusters) {
      const dice = computeStepJamoDiceSimilarity(existing.canonicalKey, canonicalKey);
      if (dice >= 0.72 && dice > bestDice) {
        bestDice = dice;
        bestMatch = existing;
      }
    }

    if (bestMatch) {
      canonicalToCluster.set(canonicalKey, bestMatch);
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
      shareWeightedSum: 0,
      shareWeightTotal: 0,
      posIndexWeightedSum: 0,
      posIndexWeightTotal: 0,
      source,
    };
    clusters.push(created);
    canonicalToCluster.set(canonicalKey, created);
    return created;
  };

  let globalPos = 0;
  let globalNeg = 0;
  const matchedTrans = new Map<string, Map<string, number>>();
  const iaTrans = new Map<string, Map<string, number>>();
  const globalTrans = new Map<string, Map<string, number>>();

  const matchedWeightById = new Map<string, number>();
  const stepCountsWeighted: { count: number; weight: number }[] = [];

  for (const m of matches) {
    matchedWeightById.set(m.episodeId, m.effectiveWeight);
    const ep = episodeById.get(m.episodeId);
    if (!ep) continue;

    if (ep.steps.length > 0) {
      stepCountsWeighted.push({ count: ep.steps.length, weight: m.effectiveWeight });
    }

    const epTarget = extractTargetEntity(ep.taskTitle);
    const epTs = Date.parse(ep.completedAt || ep.createdAt) || 0;
    const epTotalMin = Math.max(
      5,
      ep.steps.reduce((acc, s) => acc + Math.max(5, s.actualMinutes ?? s.estimatedMinutes), 0),
    );

    const explicitlyAccounted = new Set<string>();

    for (const fb of ep.feedbackEvents) {
      const canon = fb.stepCanonical || canonicalizeStepTitle(fb.stepSurface, epTarget);
      if (!canon) continue;

      if (fb.kind === 'deleted') {
        const cl = findOrCreateCluster(canon, canon, epTs, 'episodic');
        const penalty = Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.deleted) * m.effectiveWeight;
        cl.negSum += penalty;
        globalNeg += penalty;
        explicitlyAccounted.add(cl.canonicalKey);
      } else if (fb.kind === 'edited') {
        const newCl = findOrCreateCluster(canon, canon, epTs, 'user');
        const pos = SUBPLAN_FEEDBACK_WEIGHTS.edited_new * m.effectiveWeight;
        newCl.posSum += pos;
        newCl.effectiveSupport += m.effectiveWeight;
        globalPos += pos;
        explicitlyAccounted.add(newCl.canonicalKey);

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
          const neg = Math.abs(SUBPLAN_FEEDBACK_WEIGHTS.edited_old) * m.effectiveWeight;
          oldCl.negSum += neg;
          globalNeg += neg;
        }
      } else if (fb.kind === 'user_authored') {
        const cl = findOrCreateCluster(canon, canon, epTs, 'user');
        const pos = SUBPLAN_FEEDBACK_WEIGHTS.user_authored * m.effectiveWeight;
        cl.posSum += pos;
        cl.effectiveSupport += m.effectiveWeight;
        globalPos += pos;
        explicitlyAccounted.add(cl.canonicalKey);
      } else if (fb.kind === 'accepted_completed') {
        const cl = findOrCreateCluster(canon, canon, epTs, 'episodic');
        const pos = SUBPLAN_FEEDBACK_WEIGHTS.accepted_completed * m.effectiveWeight;
        cl.posSum += pos;
        cl.effectiveSupport += m.effectiveWeight;
        globalPos += pos;
        explicitlyAccounted.add(cl.canonicalKey);
      } else if (fb.kind === 'accepted') {
        const cl = findOrCreateCluster(canon, canon, epTs, 'episodic');
        const pos = SUBPLAN_FEEDBACK_WEIGHTS.accepted * m.effectiveWeight;
        cl.posSum += pos;
        cl.effectiveSupport += m.effectiveWeight;
        globalPos += pos;
        explicitlyAccounted.add(cl.canonicalKey);
      }
    }

    const epStepKeys: string[] = [];
    for (let idx = 0; idx < ep.steps.length; idx += 1) {
      const st = ep.steps[idx];
      const canon = st.canonicalTemplate || canonicalizeStepTitle(st.title, epTarget);
      if (!canon) continue;
      const cl = findOrCreateCluster(canon, canon, epTs, st.source);
      epStepKeys.push(cl.canonicalKey);

      if (!explicitlyAccounted.has(cl.canonicalKey)) {
        const implicitPos =
          st.source === 'user'
            ? SUBPLAN_FEEDBACK_WEIGHTS.user_authored
            : st.done
              ? SUBPLAN_FEEDBACK_WEIGHTS.accepted_completed
              : SUBPLAN_FEEDBACK_WEIGHTS.accepted;
        const delta = implicitPos * m.effectiveWeight;
        cl.posSum += delta;
        cl.effectiveSupport += m.effectiveWeight;
        globalPos += delta;
      }

      const stepMin = Math.max(5, st.actualMinutes ?? st.estimatedMinutes);
      const share = stepMin / epTotalMin;
      cl.shareWeightedSum += share * m.effectiveWeight;
      cl.shareWeightTotal += m.effectiveWeight;

      const relPos = ep.steps.length > 1 ? idx / (ep.steps.length - 1) : 0.5;
      cl.posIndexWeightedSum += relPos * m.effectiveWeight;
      cl.posIndexWeightTotal += m.effectiveWeight;
    }

    // 매칭된 에피소드 전이 추가
    if (epStepKeys.length > 0) {
      addTransitionWeight(matchedTrans, START_TOKEN, epStepKeys[0], m.effectiveWeight);
      for (let i = 0; i < epStepKeys.length - 1; i += 1) {
        addTransitionWeight(matchedTrans, epStepKeys[i], epStepKeys[i + 1], m.effectiveWeight);
      }
      addTransitionWeight(
        matchedTrans,
        epStepKeys[epStepKeys.length - 1],
        END_TOKEN,
        m.effectiveWeight,
      );
    }

    // 순서 변경 피드백 반영 (+1.0 추가, -0.5 제거)
    for (const fb of ep.feedbackEvents) {
      if (fb.kind !== 'reordered') continue;
      for (const [fromRaw, toRaw] of fb.addedTransitions ?? []) {
        const fk =
          fromRaw === START_TOKEN
            ? START_TOKEN
            : (canonicalToCluster.get(fromRaw)?.canonicalKey ?? fromRaw);
        const tk =
          toRaw === END_TOKEN ? END_TOKEN : (canonicalToCluster.get(toRaw)?.canonicalKey ?? toRaw);
        addTransitionWeight(
          matchedTrans,
          fk,
          tk,
          SUBPLAN_FEEDBACK_WEIGHTS.reordered_added * m.effectiveWeight,
        );
      }
      for (const [fromRaw, toRaw] of fb.removedTransitions ?? []) {
        const fk =
          fromRaw === START_TOKEN
            ? START_TOKEN
            : (canonicalToCluster.get(fromRaw)?.canonicalKey ?? fromRaw);
        const tk =
          toRaw === END_TOKEN ? END_TOKEN : (canonicalToCluster.get(toRaw)?.canonicalKey ?? toRaw);
        addTransitionWeight(
          matchedTrans,
          fk,
          tk,
          SUBPLAN_FEEDBACK_WEIGHTS.reordered_removed * m.effectiveWeight,
        );
      }
    }
  }

  // 전체 에피소드 기반 계층 백오프 전이(intent+archetype, global) 집계
  for (const ep of options.episodes) {
    const rec = computeSubplanRecencyWeight(ep.completedAt || ep.createdAt, nowMs);
    const w = rec * (OUTCOME_MULTIPLIER[ep.outcome] ?? 0.85);
    const epTarget = extractTargetEntity(ep.taskTitle);
    const keys: string[] = [];
    for (const st of ep.steps) {
      const canon = st.canonicalTemplate || canonicalizeStepTitle(st.title, epTarget);
      const mapped = canonicalToCluster.get(canon)?.canonicalKey ?? canon;
      if (mapped) keys.push(mapped);
    }
    if (keys.length === 0) continue;

    const isSameIA = ep.intent === intent.primary || ep.archetype === archetype;
    const recordSeq = (table: Map<string, Map<string, number>>) => {
      addTransitionWeight(table, START_TOKEN, keys[0], w);
      for (let i = 0; i < keys.length - 1; i += 1) {
        addTransitionWeight(table, keys[i], keys[i + 1], w);
      }
      addTransitionWeight(table, keys[keys.length - 1], END_TOKEN, w);
    };
    recordSeq(globalTrans);
    if (isSameIA) recordSeq(iaTrans);
  }

  // 하이브리드 구간(0.28 <= mass < 0.55)이면 기본 템플릿 단계를 약한 사전 지지도로 합류
  if (sourceKind === 'hybrid') {
    const tplWeight = 0.35;
    for (let idx = 0; idx < template.steps.length; idx += 1) {
      const st = template.steps[idx];
      const cl = findOrCreateCluster(st.canonicalTemplate, st.canonicalTemplate, 0, 'template');
      cl.posSum += 0.45 * tplWeight;
      cl.effectiveSupport += tplWeight * 0.6;
      cl.shareWeightedSum += st.share * tplWeight;
      cl.shareWeightTotal += tplWeight;
      const relPos = template.steps.length > 1 ? idx / (template.steps.length - 1) : 0.5;
      cl.posIndexWeightedSum += relPos * tplWeight;
      cl.posIndexWeightTotal += tplWeight;
    }
  }

  // Empirical Bayes 단계 효용 점수 계산 및 거절 단계 필터링
  const p0 = (globalPos + 1.5 * 0.55) / (globalPos + globalNeg + 1.5);
  const scoredClusters = clusters
    .map((cl) => {
      const ebUtility = (cl.posSum + 1.2 * p0) / (cl.posSum + cl.negSum + 1.2);
      const suppressed = cl.negSum > cl.posSum && ebUtility < 0.38;
      const rankScore =
        ebUtility * (0.45 + 0.55 * (1 - Math.exp(-0.9 * Math.max(0, cl.effectiveSupport))));
      return { cluster: cl, ebUtility, suppressed, rankScore };
    })
    .filter((entry) => !entry.suppressed && entry.cluster.effectiveSupport > 0)
    .sort((a, b) => b.rankScore - a.rankScore);

  // 가중 중앙값으로 목표 단계 수 M 결정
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
  }
  const desiredM = Math.max(
    Math.min(3, maxStepsHard),
    Math.min(maxStepsHard, Math.max(3, Math.min(6, targetStepCount))),
  );

  const selectedClusters = scoredClusters.slice(0, desiredM).map((x) => x.cluster);

  // 부족할 때만 기본 템플릿으로 최소 3단계 채움
  if (selectedClusters.length < Math.min(3, maxStepsHard)) {
    for (const st of template.steps) {
      if (selectedClusters.length >= Math.min(3, maxStepsHard)) break;
      const dup = selectedClusters.some(
        (c) => computeStepJamoDiceSimilarity(c.canonicalKey, st.canonicalTemplate) >= 0.72,
      );
      if (!dup) {
        selectedClusters.push({
          id: `tpl-fill-${selectedClusters.length + 1}`,
          canonicalKey: st.canonicalTemplate,
          surfaceTemplate: st.canonicalTemplate,
          surfaceTimestamp: 0,
          surfacePriority: 1,
          posSum: 0.4,
          negSum: 0,
          effectiveSupport: 0.3,
          shareWeightedSum: st.share * 0.4,
          shareWeightTotal: 0.4,
          posIndexWeightedSum: 0.5,
          posIndexWeightTotal: 1,
          source: 'template',
        });
      }
    }
  }

  // Held-Karp DP 1차 Markov 최적 순서 결정
  const ordered = orderClustersWithHeldKarpMarkov(
    selectedClusters,
    matchedTrans,
    iaTrans,
    globalTrans,
  );

  // Dirichlet 평활화 단계 시간 비율 배분
  const alpha0 = 2.0;
  const uniformPrior = 1 / Math.max(1, ordered.length);
  const smoothedShares = ordered.map((cl) => {
    const obsShare = cl.shareWeightTotal > 0 ? cl.shareWeightedSum : 0;
    return (obsShare + alpha0 * uniformPrior) / (cl.shareWeightTotal + alpha0);
  });
  const allocatedMinutes = allocateStepMinutesExact(smoothedShares, totalEstimatedMinutes);

  const finalSteps: SubplanStep[] = ordered.map((cl, idx) => {
    const title = instantiateStepTemplate(cl.surfaceTemplate, qTarget);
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

  // 혹시라도 matchedWeightById가 비어 있지 않은지 보장
  const reportedMatches = matches.filter((m) => matchedWeightById.has(m.episodeId));

  return {
    steps: finalSteps,
    totalEstimatedMinutes,
    durationRange,
    durationSource,
    provenanceLabel: formatProvenanceLabel(sourceKind, reportedMatches),
    sourceKind,
    retrievalTier,
    intent,
    archetype,
    targetEntity: qTarget.fullTarget,
    templateId: sourceKind === 'hybrid' ? template.id : undefined,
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
    const canon = canonicalizeStepTitle(f.title, target) || f.canonicalTemplate;
    if (!canon) continue;
    const orig = suggestedById.get(f.id);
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

// ── 에피소드 롤링 상한 정리 & 픽스처 실체화 ──

export function pruneSubplanEpisodes(
  episodes: readonly SubplanEpisode[],
  maxCount = MAX_SUBPLAN_EPISODES,
): SubplanEpisode[] {
  const safeMax = Math.max(
    0,
    Number.isFinite(maxCount) ? Math.floor(maxCount) : MAX_SUBPLAN_EPISODES,
  );
  if (episodes.length <= safeMax) return [...episodes];
  return [...episodes]
    .sort((a, b) => {
      const tb = Date.parse(b.completedAt || b.createdAt);
      const ta = Date.parse(a.completedAt || a.createdAt);
      const safeB = Number.isFinite(tb) ? tb : -Infinity;
      const safeA = Number.isFinite(ta) ? ta : -Infinity;
      return safeB - safeA;
    })
    .slice(0, safeMax);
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
    let normSq = 0;
    for (let d = 0; d < dim; d += 1) {
      const val = view.getInt8(offset + d) * scale;
      vector[d] = val;
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm)) return [];
    if (norm > 1e-8) {
      for (let d = 0; d < dim; d += 1) vector[d] /= norm;
    }
    offset += dim;
    out.push({ id, contentHash, vector });
  }

  return out;
}
