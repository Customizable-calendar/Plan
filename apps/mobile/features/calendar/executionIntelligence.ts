import type { Card, ExecutionRecord, ExecutionResult } from '@noteapp/shared';

import type {
  HdcAlgorithmMode,
  HdcGoldenHourSample,
  HdcGoldenHourTransferResult,
  HdcTestConfig,
} from './hdcEngine';

export interface HdcGoldenHourRuntime {
  getActiveConfig: () => HdcTestConfig;
  computeHdcGoldenHourTransfer: (
    samples: readonly HdcGoldenHourSample[],
    targetTags: readonly string[],
    options?: {
      tagSimilarity?: (a: string, b: string) => number;
      mode?: HdcAlgorithmMode;
    },
  ) => HdcGoldenHourTransferResult;
}

let hdcGoldenHourRuntime: HdcGoldenHourRuntime | null = null;

/** 앱/테스트 런타임에서 HDC 골든아워 순환 메모리 엔진을 주입해요. */
export function registerHdcGoldenHourRuntime(runtime: HdcGoldenHourRuntime | null): void {
  hdcGoldenHourRuntime = runtime;
}

export type TimeBucket = 'early' | 'morning' | 'afternoon' | 'evening' | 'night';
export type DayType = 'weekday' | 'weekend';

export const TIME_BUCKET_LABEL: Record<TimeBucket, string> = {
  early: '이른 아침',
  morning: '오전',
  afternoon: '오후',
  evening: '저녁',
  night: '밤',
};

/** 서울 기준 YYYY-MM-DD 또는 ISO 시각이 평일인지 주말인지 판별해요. */
export function getSeoulDayType(dayOrIso: string | number): DayType {
  const day =
    typeof dayOrIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dayOrIso)
      ? dayOrIso
      : seoulDayKey(dayOrIso);
  const dow = new Date(`${day}T12:00:00+09:00`).getUTCDay();
  return dow === 0 || dow === 6 ? 'weekend' : 'weekday';
}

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
  // 태그가 완전히 달라도 사용자의 전반적인 시간대 리듬·작업 체력을 참고해요.
  return { weight: 0.45, matchedTagSpecific: false };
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
  dayType?: DayType;
  dayTypeSpecific?: boolean;
}

export interface ChronotypeProfile {
  buckets: ChronotypeBucketStat[];
  bestBucket?: ChronotypeBucketStat;
  avoidBucket?: ChronotypeBucketStat;
  bonusForHour: (hourKst: number, dayType?: DayType) => ChronotypeSlotBonus | undefined;
  bestBucketForDayType: (
    dayType: DayType,
  ) => (ChronotypeBucketStat & { dayTypeSpecific: boolean }) | undefined;
  hdcTransfer?: {
    active: boolean;
    mode: HdcAlgorithmMode;
    bestHour?: number;
    bestWeekdayHour?: number;
    bestWeekendHour?: number;
    confidence: number;
    matchedTransferTags: string[];
  };
}

const PRIOR_RATE = 0.62;
const PRIOR_STRENGTH = 2.0;
const DAY_TYPE_SHRINKAGE = 2.0;
const HOUR_KERNEL_SIGMA = 1.5;
const BUCKET_ORDER: readonly TimeBucket[] = ['early', 'morning', 'afternoon', 'evening', 'night'];

interface BucketAccumulator {
  weightedSuccess: number;
  weightedTotal: number;
  sampleCount: number;
  tagSampleCount: number;
}

function createEmptyBucketMap(): Map<TimeBucket, BucketAccumulator> {
  const map = new Map<TimeBucket, BucketAccumulator>();
  for (const b of BUCKET_ORDER) {
    map.set(b, { weightedSuccess: 0, weightedTotal: 0, sampleCount: 0, tagSampleCount: 0 });
  }
  return map;
}

/**
 * 수행 확인 기록(`ExecutionRecord`)을 해시태그·시간대·요일 유형(평일/주말)별로 계층적 베이지안 스무딩 집계해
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
    hdcConfig?: HdcTestConfig;
  },
): ChronotypeProfile {
  const nowMs = options?.now ?? Date.now();
  const targetTags = options?.targetTags ?? [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const runtime = hdcGoldenHourRuntime;
  const hdcCfg = options?.hdcConfig ?? runtime?.getActiveConfig();
  const hdcGoldenActive = Boolean(runtime && hdcCfg?.enabled && hdcCfg.goldenHour);

  const acc = createEmptyBucketMap();
  const accByDayType: Record<DayType, Map<TimeBucket, BucketAccumulator>> = {
    weekday: createEmptyBucketMap(),
    weekend: createEmptyBucketMap(),
  };
  const hourSamples: {
    midHour: number;
    score: number;
    weight: number;
    bucket: TimeBucket;
    dayType: DayType;
  }[] = [];
  const hdcSamples: HdcGoldenHourSample[] = [];

  for (const rec of records) {
    if (rec.result === 'unknown') continue;
    const task = taskById.get(rec.cardId);
    if (!task?.startAt || !task.endAt) continue;

    const startMs = Date.parse(task.startAt);
    const endMs = Date.parse(task.endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const midHour = seoulMidHour(task.startAt, task.endAt);
    const bucket = hourToTimeBucket(midHour);
    const dayType = getSeoulDayType(task.startAt);
    const refTags = options?.itemTagsById?.get(task.id) ?? [];
    const { weight: tagWeight, matchedTagSpecific } = tagRelevanceWeight(
      targetTags,
      refTags,
      options?.tagSimilarity,
    );
    const recency = recencyWeight(rec.recordedAt, nowMs);
    const w = recency * tagWeight;
    const score = rec.result === 'done' ? 1 : rec.result === 'partial' ? 0.5 : 0;

    for (const targetMap of [acc, accByDayType[dayType]]) {
      const entry = targetMap.get(bucket)!;
      entry.weightedSuccess += score * w;
      entry.weightedTotal += w;
      entry.sampleCount += 1;
      if (matchedTagSpecific) entry.tagSampleCount += 1;
    }
    hourSamples.push({ midHour, score, weight: w, bucket, dayType });
    if (hdcGoldenActive && refTags.length > 0) {
      hdcSamples.push({ midHour, score, recencyWeight: recency, tags: refTags, dayType });
    }
  }

  const hdcTransfer =
    hdcGoldenActive && runtime && hdcCfg
      ? runtime.computeHdcGoldenHourTransfer(hdcSamples, targetTags, {
          tagSimilarity: options?.tagSimilarity,
          mode: hdcCfg.mode,
        })
      : null;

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

  const resolveBucketStatForDayType = (
    bucket: TimeBucket,
    dayType?: DayType,
  ): { stat: ChronotypeBucketStat; dayTypeSpecific: boolean } => {
    const overallStat = byBucket.get(bucket)!;
    if (!dayType) return { stat: overallStat, dayTypeSpecific: false };
    const dt = accByDayType[dayType].get(bucket)!;
    if (dt.sampleCount < 2 || dt.weightedTotal < 1.2) {
      return { stat: overallStat, dayTypeSpecific: false };
    }
    const pDayType =
      (dt.weightedSuccess + DAY_TYPE_SHRINKAGE * overallStat.posteriorRate) /
      (dt.weightedTotal + DAY_TYPE_SHRINKAGE);
    const dayTypeSpecific = Math.abs(pDayType - overallStat.posteriorRate) >= 0.06;
    const tagSpecific = dt.tagSampleCount >= 2 || overallStat.tagSpecific;
    const gain = tagSpecific ? 75 : 48;
    const rawDelta = (pDayType - PRIOR_RATE) * gain;
    const scoreDelta = Math.max(-12, Math.min(22, Math.round(rawDelta * 10) / 10));
    return {
      stat: {
        bucket,
        label: TIME_BUCKET_LABEL[bucket],
        sampleCount: dt.sampleCount,
        tagSampleCount: dt.tagSampleCount,
        effectiveWeight: dt.weightedTotal,
        posteriorRate: pDayType,
        ratePercent: Math.round(pDayType * 100),
        scoreDelta,
        confident: true,
        tagSpecific,
      },
      dayTypeSpecific,
    };
  };

  const resolvedBestBucket = (() => {
    if (
      hdcTransfer?.active &&
      hdcTransfer.bestHour !== undefined &&
      hdcCfg?.mode === 'pure-hdc'
    ) {
      const hdcBucket = hourToTimeBucket(hdcTransfer.bestHour);
      const base = byBucket.get(hdcBucket)!;
      const hdcScore = hdcTransfer.bonusForHour(hdcTransfer.bestHour);
      if (hdcScore >= 2) {
        return {
          ...base,
          confident: true,
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0 || base.tagSpecific,
          scoreDelta: Math.max(base.scoreDelta, hdcScore),
          ratePercent: Math.max(base.ratePercent, Math.min(95, Math.round(62 + hdcScore * 2.5))),
        };
      }
    }
    if (bestBucket && bestBucket.scoreDelta >= 2) return bestBucket;
    if (hdcTransfer?.active && hdcTransfer.bestHour !== undefined) {
      const hdcBucket = hourToTimeBucket(hdcTransfer.bestHour);
      const base = byBucket.get(hdcBucket)!;
      const hdcScore = hdcTransfer.bonusForHour(hdcTransfer.bestHour);
      if (hdcScore >= 2) {
        return {
          ...base,
          confident: true,
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0,
          scoreDelta: hdcScore,
          ratePercent: Math.max(base.ratePercent, Math.min(92, Math.round(62 + hdcScore * 3))),
        };
      }
    }
    return undefined;
  })();

  return {
    buckets,
    bestBucket: resolvedBestBucket,
    avoidBucket: avoidBucket && avoidBucket.scoreDelta <= -2 ? avoidBucket : undefined,
    ...(hdcTransfer && hdcCfg
      ? {
          hdcTransfer: {
            active: hdcTransfer.active,
            mode: hdcCfg.mode,
            bestHour: hdcTransfer.bestHour,
            bestWeekdayHour: hdcTransfer.bestWeekdayHour,
            bestWeekendHour: hdcTransfer.bestWeekendHour,
            confidence: hdcTransfer.confidence,
            matchedTransferTags: hdcTransfer.matchedTransferTags,
          },
        }
      : {}),
    bestBucketForDayType: (dayType: DayType) => {
      if (hdcTransfer?.active && hdcCfg?.mode === 'pure-hdc') {
        const condHour = hdcTransfer.bestHourForDayType(dayType);
        if (condHour !== undefined) {
          const hdcBucket = hourToTimeBucket(condHour);
          const base = byBucket.get(hdcBucket)!;
          const hdcScore = hdcTransfer.bonusForHour(condHour, dayType);
          if (hdcScore >= 1.5) {
            return {
              ...base,
              confident: true,
              tagSpecific: hdcTransfer.matchedTransferTags.length > 0 || base.tagSpecific,
              scoreDelta: Math.max(base.scoreDelta, hdcScore),
              ratePercent: Math.max(
                base.ratePercent,
                Math.min(95, Math.round(62 + hdcScore * 2.5)),
              ),
              dayTypeSpecific:
                hdcTransfer.bestWeekdayHour !== undefined &&
                hdcTransfer.bestWeekendHour !== undefined &&
                Math.abs(hdcTransfer.bestWeekdayHour - hdcTransfer.bestWeekendHour) >= 1.5,
            };
          }
        }
      }
      const candidates = BUCKET_ORDER.map((b) => resolveBucketStatForDayType(b, dayType))
        .filter((entry) => entry.stat.confident && entry.stat.scoreDelta >= 2)
        .sort(
          (a, b) =>
            b.stat.posteriorRate - a.stat.posteriorRate ||
            b.stat.sampleCount - a.stat.sampleCount,
        );
      if (candidates.length === 0) {
        return resolvedBestBucket ? { ...resolvedBestBucket, dayTypeSpecific: false } : undefined;
      }
      return { ...candidates[0].stat, dayTypeSpecific: candidates[0].dayTypeSpecific };
    },
    bonusForHour: (hourKst: number, dayType?: DayType) => {
      const bucket = hourToTimeBucket(hourKst);
      const { stat, dayTypeSpecific } = resolveBucketStatForDayType(bucket, dayType);
      const hdcDelta = hdcTransfer?.active ? hdcTransfer.bonusForHour(hourKst, dayType) : 0;

      // 순수 HDC 모드: 24시간 순환 연관 메모리 전이 점수를 우선 적용해요.
      if (hdcTransfer?.active && hdcCfg?.mode === 'pure-hdc') {
        if (Math.abs(hdcDelta) < 0.8) return undefined;
        return {
          delta: hdcDelta,
          label: TIME_BUCKET_LABEL[bucket],
          ratePercent: Math.max(
            35,
            Math.min(95, Math.round(62 + hdcDelta * 2.4)),
          ),
          sampleCount: Math.max(1, stat.tagSampleCount || stat.sampleCount),
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0,
          ...(dayType ? { dayType, dayTypeSpecific: false } : {}),
        };
      }

      if (!stat.confident) {
        if (!hdcTransfer?.active || Math.abs(hdcDelta) < 1.5) return undefined;
        return {
          delta: hdcDelta,
          label: TIME_BUCKET_LABEL[bucket],
          ratePercent: Math.max(40, Math.min(92, Math.round(62 + hdcDelta * 3.2))),
          sampleCount: Math.max(1, stat.sampleCount),
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0,
          ...(dayType ? { dayType, dayTypeSpecific: false } : {}),
        };
      }

      // 같은 시간대 버킷 안에서도 실제 성공·실패가 몰린 연속 시각을 가우시안 커널로 세밀 보정해요.
      let num = 0;
      let den = 0;
      for (const s of hourSamples) {
        if (s.bucket !== bucket) continue;
        const dtMult = dayType && dayTypeSpecific ? (s.dayType === dayType ? 1 : 0.3) : 1;
        const diff = hourKst - s.midHour;
        const k = Math.exp(-(diff * diff) / (2 * HOUR_KERNEL_SIGMA * HOUR_KERNEL_SIGMA)) * s.weight * dtMult;
        num += k * (s.score - stat.posteriorRate);
        den += k;
      }
      const hourResidual = den > 0 ? Math.max(-3.5, Math.min(3.5, (num / (den + 1.5)) * 7)) : 0;
      const finalDelta = Math.max(
        -12,
        Math.min(24, Math.round((stat.scoreDelta + hourResidual + hdcDelta) * 10) / 10),
      );
      if (finalDelta === 0) return undefined;

      return {
        delta: finalDelta,
        label: stat.label,
        ratePercent: stat.ratePercent,
        sampleCount: stat.tagSampleCount > 0 ? stat.tagSampleCount : stat.sampleCount,
        tagSpecific: stat.tagSpecific || Boolean(hdcTransfer?.matchedTransferTags.length),
        ...(dayType ? { dayType, dayTypeSpecific } : {}),
      };
    },
  };
}

export interface DurationEstimate {
  predictedMinutes: number;
  rangeMinMinutes: number;
  rangeMaxMinutes: number;
  sampleCount: number;
  medianRatio: number;
  confident: boolean;
  shouldSuggest: boolean;
  matchedTags: string[];
}

function roundTo15Clamped(minutes: number): number {
  return Math.max(15, Math.min(240, Math.round(minutes / 15) * 15));
}

function weightedQuantile(
  sortedSamples: readonly { ratio: number; weight: number }[],
  totalWeight: number,
  q: number,
): number {
  const target = totalWeight * q;
  let cumulative = 0;
  for (const sample of sortedSamples) {
    cumulative += sample.weight;
    if (cumulative >= target) return sample.ratio;
  }
  return sortedSamples[sortedSamples.length - 1].ratio;
}

/**
 * 과거 `ExecutionRecord.actualMinutes`와 계획 시간의 비율을 [0.5x, 2.5x]로 클램핑하고
 * 미완료(right-censored) 왜곡을 제거한 뒤 가중 중앙값·사분위 범위(15분 단위)를 예측해요.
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
    if (rec.result === 'unknown' || rec.result === 'not_done') continue;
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

    // 도중에 멈춘 부분 완료(`actualMinutes < planned`)는 실제 총 소요 시간보다 짧아 우측 검열 표본으로 제외해요.
    if (rec.result === 'partial' && rec.actualMinutes < taskPlannedMin) continue;

    const rawRatio = rec.actualMinutes / taskPlannedMin;
    const clampedRatio = Math.max(0.5, Math.min(2.5, rawRatio));
    const refTags = options?.itemTagsById?.get(task.id) ?? [];
    const { weight: tagWeight, matchedTagSpecific } = tagRelevanceWeight(
      targetTags,
      refTags,
      options?.tagSimilarity,
    );
    const statusMult = rec.result === 'partial' ? 0.85 : 1;
    const w =
      recencyWeight(rec.recordedAt, nowMs) * (matchedTagSpecific ? tagWeight : 0.25) * statusMult;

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
      rangeMinMinutes: safePlanned,
      rangeMaxMinutes: safePlanned,
      sampleCount: samples.length,
      medianRatio: 1,
      confident: false,
      shouldSuggest: false,
      matchedTags: [],
    };
  }

  samples.sort((a, b) => a.ratio - b.ratio);
  const q25Ratio = weightedQuantile(samples, totalWeight, 0.25);
  const medianRatio = weightedQuantile(samples, totalWeight, 0.5);
  const q75Ratio = weightedQuantile(samples, totalWeight, 0.75);

  const predictedMinutes = roundTo15Clamped(safePlanned * medianRatio);
  const rangeMinMinutes = Math.min(predictedMinutes, roundTo15Clamped(safePlanned * q25Ratio));
  const rangeMaxMinutes = Math.max(predictedMinutes, roundTo15Clamped(safePlanned * q75Ratio));
  const shouldSuggest = Math.abs(predictedMinutes - safePlanned) >= 15;
  const matchedTags = [...matchedTagWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([tag]) => tag);

  return {
    predictedMinutes,
    rangeMinMinutes,
    rangeMaxMinutes,
    sampleCount: samples.length,
    medianRatio: Math.round(medianRatio * 100) / 100,
    confident: true,
    shouldSuggest,
    matchedTags,
  };
}

export interface SlotFeedbackEntry {
  id: string;
  tags: string[];
  chosenHourKst: number;
  dayType: DayType;
  rejectedTopHourKst?: number;
  recordedAt: string;
}

/**
 * 사용자가 추천 슬롯 중 특정 시간대를 직접 골랐거나 1순위 추천을 건너뛴 암묵적 피드백을
 * 가우시안 커널로 집계해 다음 추천 점수(`-5 ~ +8점`)에 부드럽게 반영해요.
 */
export function computeSlotPreferenceBonus(
  entries: readonly SlotFeedbackEntry[],
  options?: {
    targetTags?: readonly string[];
    tagSimilarity?: (a: string, b: string) => number;
    now?: number;
  },
): (hourKst: number, dayType?: DayType) => number {
  if (entries.length < 2) return () => 0;
  const nowMs = options?.now ?? Date.now();
  const targetTags = options?.targetTags ?? [];

  const prepared: {
    chosenHourKst: number;
    rejectedTopHourKst?: number;
    dayType: DayType;
    baseWeight: number;
  }[] = [];
  let totalBaseWeight = 0;

  for (const entry of entries) {
    if (!Number.isFinite(entry.chosenHourKst)) continue;
    const ms = Date.parse(entry.recordedAt);
    const ageDays = Number.isFinite(ms) ? Math.max(0, (nowMs - ms) / 86400000) : 0;
    const recency = Math.max(0.15, Math.min(1, Math.pow(0.5, ageDays / 21)));
    const rel =
      targetTags.length === 0
        ? 0.5
        : (() => {
            const r = tagRelevanceWeight(targetTags, entry.tags, options?.tagSimilarity);
            return r.matchedTagSpecific ? r.weight : 0.35;
          })();
    const baseWeight = recency * rel;
    totalBaseWeight += baseWeight;
    prepared.push({
      chosenHourKst: entry.chosenHourKst,
      rejectedTopHourKst: entry.rejectedTopHourKst,
      dayType: entry.dayType,
      baseWeight,
    });
  }

  if (prepared.length < 2 || totalBaseWeight < 0.7) {
    return () => 0;
  }

  return (hourKst: number, dayType?: DayType) => {
    let pos = 0;
    let neg = 0;
    let wSum = 0;
    for (const e of prepared) {
      const dtMult = dayType ? (e.dayType === dayType ? 1 : 0.4) : 1;
      const w = e.baseWeight * dtMult;
      wSum += w;
      const dPos = hourKst - e.chosenHourKst;
      pos += w * Math.exp(-(dPos * dPos) / (2 * HOUR_KERNEL_SIGMA * HOUR_KERNEL_SIGMA));
      if (
        e.rejectedTopHourKst !== undefined &&
        Number.isFinite(e.rejectedTopHourKst) &&
        Math.abs(e.chosenHourKst - e.rejectedTopHourKst) >= 2
      ) {
        const dNeg = hourKst - e.rejectedTopHourKst;
        neg += 0.35 * w * Math.exp(-(dNeg * dNeg) / (2 * HOUR_KERNEL_SIGMA * HOUR_KERNEL_SIGMA));
      }
    }
    if (wSum <= 0) return 0;
    const net = (pos - neg) / (wSum + 0.8);
    const delta = Math.round(net * 10 * 10) / 10;
    return Math.max(-5, Math.min(8, delta));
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

/** 부분 완료 사유나 실제 수행 시간, 미완료 상태를 바탕으로 남은 예상 작업 분량(분)을 추정해요. */
export function inferRemainingMinutes(
  plannedMinutes: number,
  result: ExecutionResult,
  memo?: string,
  actualMinutes?: number,
): number {
  const base = Math.max(30, plannedMinutes);
  if (result === 'partial') {
    if (memo === '거의 다') return Math.max(15, Math.min(30, Math.round((base * 0.35) / 15) * 15));
    if (memo === '1시간 더 필요') return 60;
    if (
      !memo &&
      typeof actualMinutes === 'number' &&
      Number.isFinite(actualMinutes) &&
      actualMinutes > 0 &&
      actualMinutes < base
    ) {
      return Math.max(15, Math.min(base, Math.round((base - actualMinutes) / 15) * 15));
    }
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
    actualMinutes?: number;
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

  const remainingMinutes = inferRemainingMinutes(
    plannedMinutes,
    result,
    params.memo,
    params.actualMinutes,
  );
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
