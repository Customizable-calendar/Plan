import type { Card, ExecutionRecord, ExecutionResult } from '@noteapp/shared';

export type TimeBucket = 'early' | 'morning' | 'afternoon' | 'evening' | 'night';

export const TIME_BUCKET_LABEL: Record<TimeBucket, string> = {
  early: '이른 아침',
  morning: '오전',
  afternoon: '오후',
  evening: '저녁',
  night: '밤',
};

const SEOUL_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function seoulDayKey(isoOrMs: string | number): string {
  const parts = SEOUL_DAY_FMT.formatToParts(new Date(isoOrMs));
  return ['year', 'month', 'day']
    .map((key) => parts.find((p) => p.type === key)?.value ?? '')
    .join('-');
}

function seoulMidHour(startAt: string, endAt: string): number {
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  const midMs = (startMs + endMs) / 2;
  const day = seoulDayKey(midMs);
  const midnight = Date.parse(`${day}T00:00:00+09:00`);
  return Math.max(0, Math.min(24, (midMs - midnight) / 3600000));
}

function addSeoulDays(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00+09:00`);
  d.setUTCDate(d.getUTCDate() + delta);
  return seoulDayKey(d.getTime());
}

/** 서울 시각(0~24)을 개인 골든아워 집계를 위한 5개 활동 시간대 버킷으로 매핑해요. */
export function hourToTimeBucket(hourKst: number): TimeBucket {
  if (hourKst < 9) return 'early';
  if (hourKst < 12) return 'morning';
  if (hourKst < 18) return 'afternoon';
  if (hourKst < 21) return 'evening';
  return 'night';
}

function recencyWeight(recordedAt: string, nowMs: number): number {
  const ms = Date.parse(recordedAt);
  if (!Number.isFinite(ms)) return 0.5;
  const ageDays = Math.max(0, (nowMs - ms) / 86400000);
  // 30일 반감기 감쇠를 적용해 오래된 습관 변화도 반영하면서 최근 기록에 더 무게를 둬요.
  return Math.max(0.15, Math.min(1, Math.pow(0.5, ageDays / 30)));
}

function tagRelevanceWeight(
  targetTags: readonly string[],
  refTags: readonly string[],
  tagSimilarity?: (a: string, b: string) => number,
): { weight: number; matchedTagSpecific: boolean } {
  if (targetTags.length === 0 || refTags.length === 0) {
    return { weight: 0.25, matchedTagSpecific: false };
  }
  const refSet = new Set(refTags);
  let exactHits = 0;
  let bestSim = 0;
  for (const t of targetTags) {
    if (refSet.has(t)) {
      exactHits += 1;
      bestSim = 1;
      continue;
    }
    if (tagSimilarity) {
      for (const r of refTags) {
        const sim = tagSimilarity(t, r);
        if (sim > bestSim) bestSim = sim;
      }
    }
  }
  if (exactHits > 0) return { weight: 1, matchedTagSpecific: true };
  if (bestSim >= 0.72) return { weight: bestSim * 0.8, matchedTagSpecific: true };
  // 태그가 완전히 달라도 사용자의 전반적인 시간대 리듬·작업 체력을 약하게 참고해요.
  return { weight: 0.22, matchedTagSpecific: false };
}

export interface ChronotypeBucketStat {
  bucket: TimeBucket;
  label: string;
  sampleCount: number;
  tagSampleCount: number;
  effectiveWeight: number;
  posteriorRate: number;
  ratePercent: number;
  scoreDelta: number;
  confident: boolean;
  tagSpecific: boolean;
}

export interface ChronotypeSlotBonus {
  delta: number;
  label: string;
  ratePercent: number;
  sampleCount: number;
  tagSpecific: boolean;
}

export interface ChronotypeProfile {
  buckets: ChronotypeBucketStat[];
  bestBucket?: ChronotypeBucketStat;
  avoidBucket?: ChronotypeBucketStat;
  bonusForHour: (hourKst: number) => ChronotypeSlotBonus | undefined;
}

const PRIOR_RATE = 0.62;
const PRIOR_STRENGTH = 2.0;
const BUCKET_ORDER: readonly TimeBucket[] = ['early', 'morning', 'afternoon', 'evening', 'night'];

/**
 * 수행 확인 기록(`ExecutionRecord`)을 해시태그·시간대별로 베이지안 스무딩 집계해
 * 개인 골든아워(완료율이 높은 시간대) 프로필을 온디바이스에서 계산해요.
 */
export function computeChronotypeProfile(
  records: readonly ExecutionRecord[],
  tasks: readonly Card[],
  options?: {
    targetTags?: readonly string[];
    itemTagsById?: ReadonlyMap<string, readonly string[]>;
    tagSimilarity?: (a: string, b: string) => number;
    now?: number;
  },
): ChronotypeProfile {
  const nowMs = options?.now ?? Date.now();
  const targetTags = options?.targetTags ?? [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  const acc = new Map<
    TimeBucket,
    {
      weightedSuccess: number;
      weightedTotal: number;
      sampleCount: number;
      tagSampleCount: number;
    }
  >();
  for (const b of BUCKET_ORDER) {
    acc.set(b, { weightedSuccess: 0, weightedTotal: 0, sampleCount: 0, tagSampleCount: 0 });
  }

  for (const rec of records) {
    if (rec.result === 'unknown') continue;
    const task = taskById.get(rec.cardId);
    if (!task?.startAt || !task.endAt) continue;

    const startMs = Date.parse(task.startAt);
    const endMs = Date.parse(task.endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const midHour = seoulMidHour(task.startAt, task.endAt);
    const bucket = hourToTimeBucket(midHour);
    const refTags = options?.itemTagsById?.get(task.id) ?? [];
    const { weight: tagWeight, matchedTagSpecific } = tagRelevanceWeight(
      targetTags,
      refTags,
      options?.tagSimilarity,
    );
    const w = recencyWeight(rec.recordedAt, nowMs) * tagWeight;
    const score = rec.result === 'done' ? 1 : rec.result === 'partial' ? 0.5 : 0;

    const entry = acc.get(bucket)!;
    entry.weightedSuccess += score * w;
    entry.weightedTotal += w;
    entry.sampleCount += 1;
    if (matchedTagSpecific) entry.tagSampleCount += 1;
  }

  const buckets: ChronotypeBucketStat[] = BUCKET_ORDER.map((bucket) => {
    const entry = acc.get(bucket)!;
    const posteriorRate =
      (entry.weightedSuccess + PRIOR_RATE * PRIOR_STRENGTH) /
      (entry.weightedTotal + PRIOR_STRENGTH);
    const confident = entry.sampleCount >= 2 && entry.weightedTotal >= 1.1;
    const tagSpecific = entry.tagSampleCount >= 2;
    const gain = tagSpecific ? 75 : 48;
    const rawDelta = confident ? (posteriorRate - PRIOR_RATE) * gain : 0;
    const scoreDelta = Math.max(-12, Math.min(22, Math.round(rawDelta * 10) / 10));

    return {
      bucket,
      label: TIME_BUCKET_LABEL[bucket],
      sampleCount: entry.sampleCount,
      tagSampleCount: entry.tagSampleCount,
      effectiveWeight: entry.weightedTotal,
      posteriorRate,
      ratePercent: Math.round(posteriorRate * 100),
      scoreDelta,
      confident,
      tagSpecific,
    };
  });

  const confidentBuckets = buckets.filter((b) => b.confident);
  const bestBucket =
    confidentBuckets.length > 0
      ? [...confidentBuckets].sort(
          (a, b) => b.posteriorRate - a.posteriorRate || b.sampleCount - a.sampleCount,
        )[0]
      : undefined;
  const avoidBucket =
    confidentBuckets.length > 1
      ? [...confidentBuckets].sort(
          (a, b) => a.posteriorRate - b.posteriorRate || b.sampleCount - a.sampleCount,
        )[0]
      : undefined;

  const byBucket = new Map(buckets.map((b) => [b.bucket, b]));

  return {
    buckets,
    bestBucket: bestBucket && bestBucket.scoreDelta >= 2 ? bestBucket : undefined,
    avoidBucket: avoidBucket && avoidBucket.scoreDelta <= -2 ? avoidBucket : undefined,
    bonusForHour: (hourKst: number) => {
      const stat = byBucket.get(hourToTimeBucket(hourKst));
      if (!stat || !stat.confident || stat.scoreDelta === 0) return undefined;
      return {
        delta: stat.scoreDelta,
        label: stat.label,
        ratePercent: stat.ratePercent,
        sampleCount: stat.tagSampleCount > 0 ? stat.tagSampleCount : stat.sampleCount,
        tagSpecific: stat.tagSpecific,
      };
    },
  };
}

export interface DurationEstimate {
  predictedMinutes: number;
  sampleCount: number;
  medianRatio: number;
  confident: boolean;
  shouldSuggest: boolean;
  matchedTags: string[];
}

/**
 * 과거 `ExecutionRecord.actualMinutes`와 계획 시간의 비율을 [0.5x, 2.5x]로 클램핑하고
 * 가중 중앙값으로 집계해 현실적인 소요 시간(15분 단위)을 예측해요.
 */
export function estimateRealisticDuration(
  plannedMinutes: number,
  records: readonly ExecutionRecord[],
  tasks: readonly Card[],
  options?: {
    targetTags?: readonly string[];
    itemTagsById?: ReadonlyMap<string, readonly string[]>;
    tagSimilarity?: (a: string, b: string) => number;
    now?: number;
  },
): DurationEstimate {
  const safePlanned = Math.max(15, plannedMinutes);
  const nowMs = options?.now ?? Date.now();
  const targetTags = options?.targetTags ?? [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  const samples: { ratio: number; weight: number; tags: readonly string[] }[] = [];
  const matchedTagWeights = new Map<string, number>();

  for (const rec of records) {
    if (rec.result === 'unknown') continue;
    if (
      typeof rec.actualMinutes !== 'number' ||
      !Number.isFinite(rec.actualMinutes) ||
      rec.actualMinutes <= 0
    ) {
      continue;
    }
    const task = taskById.get(rec.cardId);
    if (!task?.startAt || !task.endAt) continue;

    const plannedMs = Date.parse(task.endAt) - Date.parse(task.startAt);
    const taskPlannedMin = Math.round(plannedMs / 60000);
    if (!Number.isFinite(taskPlannedMin) || taskPlannedMin < 15) continue;

    const rawRatio = rec.actualMinutes / taskPlannedMin;
    const clampedRatio = Math.max(0.5, Math.min(2.5, rawRatio));
    const refTags = options?.itemTagsById?.get(task.id) ?? [];
    const { weight: tagWeight, matchedTagSpecific } = tagRelevanceWeight(
      targetTags,
      refTags,
      options?.tagSimilarity,
    );
    const w = recencyWeight(rec.recordedAt, nowMs) * (matchedTagSpecific ? tagWeight : 0.25);

    samples.push({ ratio: clampedRatio, weight: w, tags: refTags });
    if (matchedTagSpecific) {
      for (const tag of refTags) {
        matchedTagWeights.set(tag, (matchedTagWeights.get(tag) ?? 0) + w);
      }
    }
  }

  const totalWeight = samples.reduce((sum, s) => sum + s.weight, 0);
  if (samples.length < 3 || totalWeight < 1.1) {
    return {
      predictedMinutes: safePlanned,
      sampleCount: samples.length,
      medianRatio: 1,
      confident: false,
      shouldSuggest: false,
      matchedTags: [],
    };
  }

  samples.sort((a, b) => a.ratio - b.ratio);
  let cumulative = 0;
  let medianRatio = samples[samples.length - 1].ratio;
  const half = totalWeight / 2;
  for (const sample of samples) {
    cumulative += sample.weight;
    if (cumulative >= half) {
      medianRatio = sample.ratio;
      break;
    }
  }

  const rawPredicted = safePlanned * medianRatio;
  const predictedMinutes = Math.max(15, Math.min(240, Math.round(rawPredicted / 15) * 15));
  const shouldSuggest = Math.abs(predictedMinutes - safePlanned) >= 15;
  const matchedTags = [...matchedTagWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([tag]) => tag);

  return {
    predictedMinutes,
    sampleCount: samples.length,
    medianRatio: Math.round(medianRatio * 100) / 100,
    confident: true,
    shouldSuggest,
    matchedTags,
  };
}

export interface DurationChipOption {
  key: 'shorter' | 'exact' | 'plus30' | 'plus60';
  label: string;
  minutes: number;
}

/** 수행 확인 화면에서 실제 소요 시간을 1탭으로 기록할 수 있는 상대 시간 칩 목록을 만들어요. */
export function buildDurationChipOptions(plannedMinutes: number): DurationChipOption[] {
  const safePlanned = Math.max(30, Math.round(plannedMinutes / 15) * 15);
  const shorter = Math.max(15, Math.round((safePlanned * 0.5) / 15) * 15);
  return [
    { key: 'shorter', label: shorter < safePlanned ? '절반 이하' : '더 짧게', minutes: shorter },
    { key: 'exact', label: '딱 맞음', minutes: safePlanned },
    { key: 'plus30', label: '+30분', minutes: Math.min(360, safePlanned + 30) },
    { key: 'plus60', label: '+1시간', minutes: Math.min(360, safePlanned + 60) },
  ];
}

export interface RescheduleSlotLike {
  startAt: string;
  endAt: string;
  reason: string;
  fit?: 'good' | 'ok' | 'tight';
  day?: string;
  score?: number;
}

export interface RescheduleOption {
  id: string;
  strategy: 'full_move' | 'split_finish';
  title: string;
  durationMinutes: number;
  slot: RescheduleSlotLike;
  isPastDue: boolean;
}

/** 부분 완료 사유나 미완료 상태를 바탕으로 남은 예상 작업 분량(분)을 추정해요. */
export function inferRemainingMinutes(
  plannedMinutes: number,
  result: ExecutionResult,
  memo?: string,
): number {
  const base = Math.max(30, plannedMinutes);
  if (result === 'partial') {
    if (memo === '거의 다') return Math.max(15, Math.min(30, Math.round((base * 0.35) / 15) * 15));
    if (memo === '1시간 더 필요') return 60;
    return Math.max(30, Math.round((base * 0.5) / 15) * 15);
  }
  return base >= 90 ? 60 : 30;
}

/**
 * 미완료(`not_done`)·부분 완료(`partial`) 할 일에 대해 고정 일정을 건드리지 않고
 * 즉시 선택할 수 있는 재배치 시나리오(통째 이동 / 남은 분량 마무리)를 생성해요.
 */
export function buildRescheduleOptions(
  task: Card,
  result: ExecutionResult,
  params: {
    now?: number;
    memo?: string;
    findSlots: (days: string[], durationMinutes: number) => RescheduleSlotLike[];
  },
): RescheduleOption[] {
  if (result !== 'partial' && result !== 'not_done') return [];

  const nowMs = params.now ?? Date.now();
  const today = seoulDayKey(nowMs);
  const days = Array.from({ length: 7 }, (_, idx) => addSeoulDays(today, idx));

  const plannedMinutes =
    task.startAt && task.endAt
      ? Math.max(30, Math.round((Date.parse(task.endAt) - Date.parse(task.startAt)) / 60000))
      : 60;
  const dueMs = task.dueAt ? Date.parse(task.dueAt) : Infinity;

  const options: RescheduleOption[] = [];
  const fullSlots = params.findSlots(days, plannedMinutes);
  const firstFull = fullSlots[0];
  if (firstFull) {
    options.push({
      id: `full:${firstFull.startAt}`,
      strategy: 'full_move',
      title: '통째로 옮기기',
      durationMinutes: plannedMinutes,
      slot: firstFull,
      isPastDue: Number.isFinite(dueMs) && Date.parse(firstFull.endAt) > dueMs,
    });
  }

  const remainingMinutes = inferRemainingMinutes(plannedMinutes, result, params.memo);
  const shouldOfferSplit = result === 'partial' || plannedMinutes >= 60;
  if (shouldOfferSplit && remainingMinutes < plannedMinutes) {
    const splitSlots = params.findSlots(days, remainingMinutes);
    const chosenSplit = splitSlots.find((s) => s.startAt !== firstFull?.startAt) ?? splitSlots[0];
    if (chosenSplit) {
      options.push({
        id: `split:${chosenSplit.startAt}`,
        strategy: 'split_finish',
        title:
          result === 'partial'
            ? `남은 ${remainingMinutes}분만 마무리`
            : `먼저 ${remainingMinutes}분만 착수`,
        durationMinutes: remainingMinutes,
        slot: chosenSplit,
        isPastDue: Number.isFinite(dueMs) && Date.parse(chosenSplit.endAt) > dueMs,
      });
    }
  }

  return options;
}
