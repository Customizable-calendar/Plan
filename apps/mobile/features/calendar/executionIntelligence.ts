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

const KST_OFFSET_MS = 9 * 3600000;
const DAY_MS = 86400000;
const TWO_PI_OVER_24 = (2 * Math.PI) / 24;

/** 24시간 원형 거리(`0~12h`, 자정 `23:30 ↔ 00:30` = `1h`)를 계산해요. */
export function circularHourDiff(hourA: number, hourB: number): number {
  const raw = Math.abs(hourA - hourB) % 24;
  return raw > 12 ? 24 - raw : raw;
}

/** 한국 표준시(UTC+9, DST 없음) 기준 `YYYY-MM-DD`를 `Intl` 없이 O(1) 산술로 계산해요. */
function seoulDayKey(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return '1970-01-01';
  const kst = new Date(ms + KST_OFFSET_MS);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 서울 기준 YYYY-MM-DD 또는 ISO 시각이 평일인지 주말인지 판별해요. */
export function getSeoulDayType(dayOrIso: string | number): DayType {
  if (typeof dayOrIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dayOrIso)) {
    const dow = new Date(`${dayOrIso}T12:00:00+09:00`).getUTCDay();
    return dow === 0 || dow === 6 ? 'weekend' : 'weekday';
  }
  const ms = typeof dayOrIso === 'number' ? dayOrIso : Date.parse(dayOrIso);
  if (!Number.isFinite(ms)) return 'weekday';
  const dow = new Date(ms + KST_OFFSET_MS).getUTCDay();
  return dow === 0 || dow === 6 ? 'weekend' : 'weekday';
}

function seoulMidHour(startAt: string, endAt: string): number {
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  const midMs = (startMs + endMs) / 2;
  const kstMs = (((midMs + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return kstMs / 3600000;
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

function recencyWeight(recordedAt: string, nowMs: number, halfLifeDays = 60): number {
  const ms = Date.parse(recordedAt);
  if (!Number.isFinite(ms)) return 0.5;
  const ageDays = Math.max(0, (nowMs - ms) / DAY_MS);
  // 반감기 감쇠를 적용해 습관 변화를 반영하면서 최근 기록에 더 무게를 둬요.
  return Math.max(0.15, Math.min(1, Math.pow(0.5, ageDays / halfLifeDays)));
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

const HYPER_PRIOR_RATE = 0.52;
const HYPER_PRIOR_STRENGTH = 2.0;
// σ ≈ 1.5h의 정확한 24시간 원형 대응값(κ ≈ 1 / (σ^2 * (2π/24)^2) ≈ 6.5): 자정·버킷 경계는 부드럽게 잇고 3시간 이상 원거리 누설은 억제해요.
const VON_MISES_KAPPA = 6.5;
const GLOBAL_CURVE_ALPHA = 2.0;
const DAY_TYPE_CURVE_ALPHA = 2.5;
const TAG_CURVE_ALPHA = 2.5;
const TRANSFER_CURVE_ALPHA = 3.0;
const BUCKET_ORDER: readonly TimeBucket[] = ['early', 'morning', 'afternoon', 'evening', 'night'];
const BUCKET_REP_HOURS: Record<TimeBucket, readonly number[]> = {
  early: [6.5, 7.5, 8.5],
  morning: [9.5, 10.5, 11.5],
  afternoon: [13, 14.5, 16, 17],
  evening: [18.5, 19.5, 20.5],
  night: [21.5, 22.5, 23.5],
};

interface BucketCountStat {
  sampleCount: number;
  tagSampleCount: number;
  effectiveWeight: number;
  weightedSuccess: number;
  weightedTotal: number;
}

function createEmptyBucketMap(): Map<TimeBucket, BucketCountStat> {
  const map = new Map<TimeBucket, BucketCountStat>();
  for (const b of BUCKET_ORDER) {
    map.set(b, {
      sampleCount: 0,
      tagSampleCount: 0,
      effectiveWeight: 0,
      weightedSuccess: 0,
      weightedTotal: 0,
    });
  }
  return map;
}

/**
 * 수행 확인 기록(`ExecutionRecord`)을 계층적 경험 베이즈(Empirical Bayes) +
 * 24시간 원형 von Mises 커널 밀도 추정(KDE) + 유사 태그 콜드스타트 전이로 학습해
 * 버킷 경계 단절과 자정 불연속 없이 개인 골든아워 프로필을 계산해요.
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
  const targetSet = new Set(targetTags);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const runtime = hdcGoldenHourRuntime;
  const hdcCfg = options?.hdcConfig ?? runtime?.getActiveConfig();
  const hdcGoldenActive = Boolean(runtime && hdcCfg?.enabled && hdcCfg.goldenHour);

  const bucketCounts = createEmptyBucketMap();
  const bucketCountsByDayType: Record<DayType, Map<TimeBucket, BucketCountStat>> = {
    weekday: createEmptyBucketMap(),
    weekend: createEmptyBucketMap(),
  };

  interface ChronoSample {
    midHour: number;
    score: number;
    recency: number;
    tagWeight: number;
    exactTag: boolean;
    transferSim: number;
    matchedTagSpecific: boolean;
    bucket: TimeBucket;
    dayType: DayType;
  }

  const samples: ChronoSample[] = [];
  const hdcSamples: HdcGoldenHourSample[] = [];
  const simMemo = new Map<string, number>();

  const getTagSim = (t: string, r: string): number => {
    if (t === r) return 1;
    if (!options?.tagSimilarity) return 0;
    const key = t < r ? `${t}\0${r}` : `${r}\0${t}`;
    const hit = simMemo.get(key);
    if (hit !== undefined) return hit;
    const s = options.tagSimilarity(t, r);
    simMemo.set(key, s);
    return s;
  };

  let globalSuccessSum = 0;
  let globalWeightSum = 0;
  let exactTagSampleCount = 0;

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

    let exactTag = false;
    let bestSim = 0;
    if (targetTags.length > 0 && refTags.length > 0) {
      for (const r of refTags) {
        if (targetSet.has(r)) {
          exactTag = true;
          bestSim = 1;
          break;
        }
        for (const t of targetTags) {
          const s = getTagSim(t, r);
          if (s > bestSim) bestSim = s;
        }
      }
    }

    const tagWeight = exactTag ? 1 : bestSim >= 0.72 ? bestSim * 0.8 : 0.45;
    const matchedTagSpecific = exactTag || bestSim >= 0.72;
    const recency = recencyWeight(rec.recordedAt, nowMs, 60);
    const w = recency * tagWeight;
    const score = rec.result === 'done' ? 1 : rec.result === 'partial' ? 0.5 : 0;

    globalSuccessSum += score * recency;
    globalWeightSum += recency;
    if (exactTag) exactTagSampleCount += 1;

    for (const map of [bucketCounts, bucketCountsByDayType[dayType]]) {
      const entry = map.get(bucket)!;
      entry.sampleCount += 1;
      if (matchedTagSpecific) entry.tagSampleCount += 1;
      entry.effectiveWeight += w;
      entry.weightedSuccess += score * w;
      entry.weightedTotal += w;
    }

    samples.push({
      midHour,
      score,
      recency,
      tagWeight,
      exactTag,
      transferSim: exactTag ? 1 : bestSim,
      matchedTagSpecific,
      bucket,
      dayType,
    });
    if (hdcGoldenActive && refTags.length > 0) {
      hdcSamples.push({ midHour, score, recencyWeight: recency, tags: refTags, dayType });
    }
  }

  // Level 1 (경험 베이즈 사용자 전역 기저 완료율): 고정 0.62 대신 사용자 자신의 정규화 평균으로 수축해요.
  const userBaseRate =
    (globalSuccessSum + HYPER_PRIOR_RATE * HYPER_PRIOR_STRENGTH) /
    (globalWeightSum + HYPER_PRIOR_STRENGTH);

  const hdcTransfer =
    hdcGoldenActive && runtime && hdcCfg
      ? runtime.computeHdcGoldenHourTransfer(hdcSamples, targetTags, {
          tagSimilarity: options?.tagSimilarity,
          mode: hdcCfg.mode,
        })
      : null;

  /**
   * 임의의 연속 시각 `hourKst(0~24)`에 대해 24시간 원형 von Mises 커널과
   * 상호 배타적 3계층(배경 -> 요일/교차태그 -> 동일요일·동일태그/유사태그 전이) 경험 베이즈 수축으로
   * 표본 중복 집계 없이 사후 완료율을 계산해요.
   */
  const evaluateContinuousPosterior = (
    hourKst: number,
    dayType?: DayType,
  ): {
    posteriorRate: number;
    effectiveMass: number;
    tagSpecific: boolean;
    dayTypeSpecific: boolean;
    sampleCount: number;
  } => {
    // 각 표본을 상호 배타적 3계층에 단 1회만 귀속시켜 이중/삼중 집계를 원천 차단해요.
    let sBg = 0;
    let mBg = 0;
    let sMid = 0;
    let mMid = 0;
    let sTop = 0;
    let mTop = 0;
    let sTr = 0;
    let mTr = 0;
    let sameDtSucc = 0;
    let sameDtMass = 0;
    let otherDtSucc = 0;
    let otherDtMass = 0;
    let nearCount = 0;

    for (const s of samples) {
      const angle = TWO_PI_OVER_24 * (hourKst - s.midHour);
      const kernel = Math.exp(VON_MISES_KAPPA * (Math.cos(angle) - 1));
      const kw = kernel * s.recency;
      if (kernel >= 0.25) nearCount += 1;

      const sameDt = !dayType || s.dayType === dayType;
      if (dayType) {
        if (sameDt) {
          sameDtSucc += kw * s.score;
          sameDtMass += kw;
        } else {
          otherDtSucc += kw * s.score;
          otherDtMass += kw;
        }
      }

      if (s.exactTag && sameDt) {
        sTop += kw * s.score;
        mTop += kw;
      } else if (s.exactTag && !sameDt) {
        // 반대 요일의 같은 태그: 요일 특화 여부에 따라 부드럽게 감쇠된 중간 계층에 반영해요.
        const w = kw * 0.35;
        sMid += w * s.score;
        mMid += w;
      } else if (!s.exactTag && s.transferSim >= 0.3) {
        // 콜드스타트 유사 태그 전이 (FHRR LUT 없이 sim^2 가중 원형 von Mises 전이)
        const trW = kw * (sameDt ? 1 : 0.35) * s.transferSim * s.transferSim;
        sTr += trW * s.score;
        mTr += trW;
      } else if (sameDt) {
        sMid += kw * s.score;
        mMid += kw;
      } else {
        sBg += kw * s.score;
        mBg += kw;
      }
    }

    // Level 2 -> 3 -> 4 비상호중첩 계층 수축
    const pBg = (sBg + GLOBAL_CURVE_ALPHA * userBaseRate) / (mBg + GLOBAL_CURVE_ALPHA);
    const pMid = (sMid + DAY_TYPE_CURVE_ALPHA * pBg) / (mMid + DAY_TYPE_CURVE_ALPHA);

    let pFinal = pMid;
    let tagSpecific = false;
    if (mTop > 0.05) {
      pFinal = (sTop + TAG_CURVE_ALPHA * pMid) / (mTop + TAG_CURVE_ALPHA);
      tagSpecific = exactTagSampleCount >= 2 && mTop >= 0.5;
    } else if (mTr > 0.05) {
      pFinal = (sTr + TRANSFER_CURVE_ALPHA * pMid) / (mTr + TRANSFER_CURVE_ALPHA);
      tagSpecific = mTr >= 0.5;
    }

    let dayTypeSpecific = false;
    if (dayType && sameDtMass >= 0.8 && otherDtMass >= 0.6) {
      const rSame = (sameDtSucc + 1.5 * userBaseRate) / (sameDtMass + 1.5);
      const rOther = (otherDtSucc + 1.5 * userBaseRate) / (otherDtMass + 1.5);
      dayTypeSpecific = Math.abs(rSame - rOther) >= 0.12;
    }

    return {
      posteriorRate: pFinal,
      effectiveMass: mBg + mMid + mTop + mTr,
      tagSpecific,
      dayTypeSpecific,
      sampleCount: nearCount,
    };
  };

  // UI·계약 호환을 위한 5구간 버킷 요약 (실제 버킷 내 표본 수 유지 + 원형 von Mises 사후 확률 집계)
  const buildBucketStat = (
    bucket: TimeBucket,
    dayType?: DayType,
  ): { stat: ChronotypeBucketStat; dayTypeSpecific: boolean } => {
    const counts = dayType ? bucketCountsByDayType[dayType].get(bucket)! : bucketCounts.get(bucket)!;
    const overallCounts = bucketCounts.get(bucket)!;
    const useDayType = Boolean(dayType && counts.sampleCount >= 2 && counts.effectiveWeight >= 1.1);
    const activeCounts = useDayType ? counts : overallCounts;

    // 해당 버킷 표본의 가중 평균 시각 1점(또는 대표 시각 3~4점)만 평가해 전체 빌드를 엄격한 O(N)으로 유지해요.
    let wSum = 0;
    let weightedHourSum = 0;
    for (const s of samples) {
      if (s.bucket !== bucket || (useDayType && s.dayType !== dayType)) continue;
      const w = s.recency * s.tagWeight;
      weightedHourSum += s.midHour * w;
      wSum += w;
    }

    let posteriorRate = userBaseRate;
    let dayTypeSpecific = false;

    if (wSum > 0) {
      const centerEval = evaluateContinuousPosterior(
        weightedHourSum / wSum,
        useDayType ? dayType : undefined,
      );
      posteriorRate = centerEval.posteriorRate;
      dayTypeSpecific = centerEval.dayTypeSpecific;
    } else {
      const reps = BUCKET_REP_HOURS[bucket];
      let sum = 0;
      for (const h of reps) sum += evaluateContinuousPosterior(h, useDayType ? dayType : undefined).posteriorRate;
      posteriorRate = sum / reps.length;
    }

    const confident = activeCounts.sampleCount >= 2 && activeCounts.effectiveWeight >= 1.1;
    const tagSpecific = activeCounts.tagSampleCount >= 2;
    const gain = tagSpecific ? 75 : 48;
    const rawDelta = confident ? (posteriorRate - userBaseRate) * gain : 0;
    const scoreDelta = Math.max(-12, Math.min(22, Math.round(rawDelta * 10) / 10));

    return {
      stat: {
        bucket,
        label: TIME_BUCKET_LABEL[bucket],
        sampleCount: activeCounts.sampleCount,
        tagSampleCount: activeCounts.tagSampleCount,
        effectiveWeight: activeCounts.effectiveWeight,
        posteriorRate,
        ratePercent: Math.round(posteriorRate * 100),
        scoreDelta,
        confident,
        tagSpecific,
      },
      dayTypeSpecific,
    };
  };

  const buckets: ChronotypeBucketStat[] = BUCKET_ORDER.map((b) => buildBucketStat(b).stat);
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
          ratePercent: Math.max(
            base.ratePercent,
            Math.min(95, Math.round(userBaseRate * 100 + hdcScore * 2.5)),
          ),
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
          ratePercent: Math.max(
            base.ratePercent,
            Math.min(92, Math.round(userBaseRate * 100 + hdcScore * 3)),
          ),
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
                Math.min(95, Math.round(userBaseRate * 100 + hdcScore * 2.5)),
              ),
              dayTypeSpecific:
                hdcTransfer.bestWeekdayHour !== undefined &&
                hdcTransfer.bestWeekendHour !== undefined &&
                circularHourDiff(hdcTransfer.bestWeekdayHour, hdcTransfer.bestWeekendHour) >= 1.5,
            };
          }
        }
      }
      const candidates = BUCKET_ORDER.map((b) => buildBucketStat(b, dayType))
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
      const hdcDelta = hdcTransfer?.active ? hdcTransfer.bonusForHour(hourKst, dayType) : 0;

      // 순수 HDC 모드: 테스트 모드에서 FHRR 순환 연관 메모리 전이 점수를 우선 적용해요.
      if (hdcTransfer?.active && hdcCfg?.mode === 'pure-hdc') {
        if (Math.abs(hdcDelta) < 0.8) return undefined;
        return {
          delta: hdcDelta,
          label: TIME_BUCKET_LABEL[bucket],
          ratePercent: Math.max(35, Math.min(95, Math.round(userBaseRate * 100 + hdcDelta * 2.4))),
          sampleCount: Math.max(1, byBucket.get(bucket)?.sampleCount ?? 1),
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0,
          ...(dayType ? { dayType, dayTypeSpecific: false } : {}),
        };
      }

      if (samples.length < 2 || globalWeightSum < 0.9) {
        if (!hdcTransfer?.active || Math.abs(hdcDelta) < 1.5) return undefined;
        return {
          delta: hdcDelta,
          label: TIME_BUCKET_LABEL[bucket],
          ratePercent: Math.max(40, Math.min(92, Math.round(userBaseRate * 100 + hdcDelta * 3.2))),
          sampleCount: Math.max(1, samples.length),
          tagSpecific: hdcTransfer.matchedTransferTags.length > 0,
          ...(dayType ? { dayType, dayTypeSpecific: false } : {}),
        };
      }

      // 24시간 연속 원형 von Mises KDE (버킷 경계 절벽과 자정 단절을 완전히 제거해요)
      const evalRes = evaluateContinuousPosterior(hourKst, dayType);
      if (evalRes.effectiveMass < 0.35 && Math.abs(hdcDelta) < 1.5) {
        return undefined;
      }

      const gain = evalRes.tagSpecific ? 75 : 52;
      const rawDelta = (evalRes.posteriorRate - userBaseRate) * gain + hdcDelta;
      const finalDelta = Math.max(-12, Math.min(24, Math.round(rawDelta * 10) / 10));
      if (finalDelta === 0) return undefined;

      const bStat = byBucket.get(bucket);
      const reportedSamples = Math.max(
        1,
        bStat && bStat.tagSampleCount > 0
          ? bStat.tagSampleCount
          : bStat && bStat.sampleCount > 0
            ? bStat.sampleCount
            : evalRes.sampleCount,
      );

      return {
        delta: finalDelta,
        label: TIME_BUCKET_LABEL[bucket],
        ratePercent: Math.round(evalRes.posteriorRate * 100),
        sampleCount: reportedSamples,
        tagSpecific: evalRes.tagSpecific || Boolean(hdcTransfer?.matchedTransferTags.length),
        ...(dayType ? { dayType, dayTypeSpecific: evalRes.dayTypeSpecific } : {}),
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
  /** 적용된 구간 추정 방식 (`mondrian-aci`: O(1) 3구간 온라인 컨포멀, `weighted-iqr`: 소표본 사분위) */
  intervalMethod?: 'mondrian-aci' | 'weighted-iqr';
}

function roundTo15Clamped(minutes: number): number {
  return Math.max(15, Math.min(240, Math.round(minutes / 15) * 15));
}

function weightedQuantile(
  sortedSamples: readonly { logRatio: number; weight: number }[],
  totalWeight: number,
  q: number,
): number {
  const target = totalWeight * q;
  let cumulative = 0;
  for (const sample of sortedSamples) {
    cumulative += sample.weight;
    if (cumulative >= target) return sample.logRatio;
  }
  return sortedSamples[sortedSamples.length - 1].logRatio;
}

/** 작업 크기 3분위 Mondrian 버킷 (`0: <=30m`, `1: 31~90m`, `2: >90m`) */
function durationSizeBucket(plannedMinutes: number): 0 | 1 | 2 {
  if (plannedMinutes <= 30) return 0;
  if (plannedMinutes <= 90) return 1;
  return 2;
}

const LOG_RATIO_MIN = Math.log(0.25);
const LOG_RATIO_MAX = Math.log(4.0);

/**
 * 완료된 과거 수행 기록(`result === 'done'`)을 로그-정규 경험 베이즈 수축 +
 * 게이트 중심화 멱법칙 릿지(`Σw >= 12`) + Mondrian O(1) 온라인 컨포멀 구간(ACI, 3크기 버킷 72B)으로
 * 예측해 이상치 방어, 작업 크기별 계획 오류, 분포 시프트 커버리지를 동시에 확보해요.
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
  const safePlanned = Number.isFinite(plannedMinutes) ? Math.max(15, plannedMinutes) : 60;
  const nowMs = options?.now ?? Date.now();
  const targetTags = options?.targetTags ?? [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  interface DurationSample {
    plannedMin: number;
    logPlanned: number;
    logRatio: number;
    weight: number;
    recordedMs: number;
    sizeBucket: 0 | 1 | 2;
  }

  const samples: DurationSample[] = [];
  const matchedTagWeights = new Map<string, number>();

  for (const rec of records) {
    // 미완료·부분완료는 비무작위 중단(informative censoring) 왜곡을 일으켜 완료(`done`) 표본만 반영해요.
    if (rec.result !== 'done') continue;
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

    const rawLogRatio = Math.log(rec.actualMinutes / taskPlannedMin);
    const clampedLogRatio = Math.max(LOG_RATIO_MIN, Math.min(LOG_RATIO_MAX, rawLogRatio));
    const refTags = options?.itemTagsById?.get(task.id) ?? [];
    const { weight: tagWeight, matchedTagSpecific } = tagRelevanceWeight(
      targetTags,
      refTags,
      options?.tagSimilarity,
    );
    const effectiveTagW =
      targetTags.length === 0 ? 0.55 : matchedTagSpecific ? tagWeight : 0.35;
    const w = recencyWeight(rec.recordedAt, nowMs, 60) * effectiveTagW;
    const recMs = Date.parse(rec.recordedAt);

    samples.push({
      plannedMin: taskPlannedMin,
      logPlanned: Math.log(taskPlannedMin),
      logRatio: clampedLogRatio,
      weight: w,
      recordedMs: Number.isFinite(recMs) ? recMs : 0,
      sizeBucket: durationSizeBucket(taskPlannedMin),
    });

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

  // 1) 로그 공간 가중 중앙값 + 경험 베이즈 수축 (이상치 600분 등에 강건하면서 소표본 과적합 방지)
  const byLogRatio = [...samples].sort((a, b) => a.logRatio - b.logRatio);
  const rawMedianLog = weightedQuantile(byLogRatio, totalWeight, 0.5);
  const ebPriorStrength = 0.35;
  let predLogRatio = rawMedianLog * (totalWeight / (totalWeight + ebPriorStrength));

  // 2) 충분한 표본(Σw >= 12)에서는 작업 크기별 계획 오류(Planning Fallacy 멱법칙) 기울기를 활성화해요.
  if (totalWeight >= 12) {
    let meanLogP = 0;
    for (const s of samples) meanLogP += s.weight * s.logPlanned;
    meanLogP /= totalWeight;

    let meanLogR = 0;
    for (const s of samples) meanLogR += s.weight * s.logRatio;
    meanLogR /= totalWeight;

    let varLogP = 0;
    let covPR = 0;
    for (const s of samples) {
      const dp = s.logPlanned - meanLogP;
      const dr = s.logRatio - meanLogR;
      // 극단 잔차는 Huber 가중치로 억제해 릿지 회귀 기울기 폭주를 방지해요.
      const huber = Math.abs(dr) > 0.7 ? 0.7 / Math.abs(dr) : 1;
      const hw = s.weight * huber;
      varLogP += hw * dp * dp;
      covPR += hw * dp * dr;
    }

    if (varLogP > 0.05) {
      const ridgeSlope = Math.max(-0.5, Math.min(0.15, covPR / (varLogP + 12)));
      const targetDp = Math.log(safePlanned) - meanLogP;
      const baseShrunk = meanLogR * (totalWeight / (totalWeight + 1.0));
      predLogRatio = Math.max(
        LOG_RATIO_MIN,
        Math.min(LOG_RATIO_MAX, baseShrunk + ridgeSlope * targetDp),
      );
    }
  }

  const medianRatio = Math.exp(predLogRatio);
  const predictedMinutes = roundTo15Clamped(safePlanned * medianRatio);

  // 3) 구간 추정: 버킷 표본 >= 5이면 Mondrian O(1) 온라인 컨포멀(ACI, 3버킷 72B, 75% 목표), 아니면 로그 가중 사분위
  const targetBucket = durationSizeBucket(safePlanned);
  const chronoSamples = [...samples].sort((a, b) => a.recordedMs - b.recordedMs);
  const aciM = new Float64Array(3);
  const aciQLo = new Float64Array([0.3, 0.3, 0.3]);
  const aciQHi = new Float64Array([0.3, 0.3, 0.3]);
  const bucketCounts = new Int32Array(3);

  const alphaHalf = 0.125; // 양측 75% 목표 커버리지 (모바일 UI에서 실용적인 폭 유지)
  const etaM = 0.03;
  const etaQ = 0.055;

  for (const s of chronoSamples) {
    const b = s.sizeBucket;
    const err = s.logRatio - aciM[b];
    // 핀볼 손실 기반 O(1) 비대칭 온라인 컨포멀 갱신
    aciM[b] += etaM * Math.sign(err);
    const missLo = err < -aciQLo[b] ? 1 : 0;
    const missHi = err > aciQHi[b] ? 1 : 0;
    aciQLo[b] = Math.max(0.08, Math.min(1.1, aciQLo[b] + etaQ * (missLo - alphaHalf)));
    aciQHi[b] = Math.max(0.08, Math.min(1.1, aciQHi[b] + etaQ * (missHi - alphaHalf)));
    bucketCounts[b] += 1;
  }

  let rangeMinMinutes: number;
  let rangeMaxMinutes: number;
  let intervalMethod: 'mondrian-aci' | 'weighted-iqr';

  if (bucketCounts[targetBucket] >= 5) {
    intervalMethod = 'mondrian-aci';
    rangeMinMinutes = Math.min(
      predictedMinutes,
      roundTo15Clamped(safePlanned * Math.exp(predLogRatio - aciQLo[targetBucket])),
    );
    rangeMaxMinutes = Math.max(
      predictedMinutes,
      roundTo15Clamped(safePlanned * Math.exp(predLogRatio + aciQHi[targetBucket])),
    );
  } else {
    intervalMethod = 'weighted-iqr';
    const q25Log = weightedQuantile(byLogRatio, totalWeight, 0.25);
    const q75Log = weightedQuantile(byLogRatio, totalWeight, 0.75);
    rangeMinMinutes = Math.min(predictedMinutes, roundTo15Clamped(safePlanned * Math.exp(q25Log)));
    rangeMaxMinutes = Math.max(predictedMinutes, roundTo15Clamped(safePlanned * Math.exp(q75Log)));
  }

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
    intervalMethod,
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
    const ageDays = Number.isFinite(ms) ? Math.max(0, (nowMs - ms) / DAY_MS) : 0;
    // 14일 EWMA 반감기로 습관 급변 시 탐색 노이즈 없이 후회도를 빠르게 줄여요.
    const recency = Math.max(0.15, Math.min(1, Math.pow(0.5, ageDays / 14)));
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

  const prefSigmaSq2 = 2 * 1.5 * 1.5;

  return (hourKst: number, dayType?: DayType) => {
    let pos = 0;
    let neg = 0;
    let wSum = 0;
    for (const e of prepared) {
      const dtMult = dayType ? (e.dayType === dayType ? 1 : 0.4) : 1;
      const w = e.baseWeight * dtMult;
      wSum += w;
      const dPos = circularHourDiff(hourKst, e.chosenHourKst);
      pos += w * Math.exp(-(dPos * dPos) / prefSigmaSq2);
      if (
        e.rejectedTopHourKst !== undefined &&
        Number.isFinite(e.rejectedTopHourKst) &&
        circularHourDiff(e.chosenHourKst, e.rejectedTopHourKst) >= 2
      ) {
        const dNeg = circularHourDiff(hourKst, e.rejectedTopHourKst);
        neg += 0.35 * w * Math.exp(-(dNeg * dNeg) / prefSigmaSq2);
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
