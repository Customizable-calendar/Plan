import type { Card } from '@noteapp/shared';
import {
  BottomSheet,
  Button,
  Icon,
  RailCard,
  Scrim,
  ScrollChips,
  SlotOption,
  Text,
  type ChipItem,
} from '@noteapp/ui';
import { SparklesIcon } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HiddenTagDisclosure } from './HiddenTagDisclosure';
import { clearTaskTimeSlot, confirmAndSaveTimeSlot, useCalendar } from './data';
import { useCalendarTagSimilarity } from './embeddingEngine';
import {
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  estimateRealisticDuration,
  getSeoulDayType,
} from './executionIntelligence';
import { useExecutionRecords } from './executionStore';
import {
  busyHoursOnDay,
  dayKey,
  formatTimeRangeLabel,
  overlaps,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
  type TimeSlot,
} from './model';
import { recordSlotChoiceFeedback, useSlotFeedbackEntries } from './slotFeedbackStore';
import { useTaskSubplan } from './subplanStore';
import { useResolvedCalendarTags } from './tagStore';

type RangeScope = 'today' | 'tomorrow' | 'week' | 'target';
type PickerMode = 'recommend' | 'manual';

const DURATIONS = [30, 60, 90, 120] as const;

function formatDurationLabel(minutes: number): string {
  if (minutes === 60) return '1시간';
  if (minutes === 90) return '1시간 30분';
  if (minutes === 120) return '2시간';
  return `${minutes}분`;
}

function formatDayPill(day: string, today: string, tomorrow: string): string {
  if (!day) return '날짜 미정';
  if (day === today) return '오늘';
  if (day === tomorrow) return '내일';
  const parsed = new Date(`${day}T00:00:00+09:00`);
  if (!Number.isFinite(parsed.getTime())) return day;
  const weekday = parsed.toLocaleDateString('ko-KR', {
    timeZone: 'Asia/Seoul',
    weekday: 'short',
  });
  return `${day.slice(5).replace('-', '/')} (${weekday})`;
}

export function TimeCandidates({
  task,
  day,
  onClose,
  onPressTag,
}: {
  task: Card;
  day: string;
  onClose: () => void;
  onPressTag?: (tag: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { events, tasks } = useCalendar();
  const executionRecords = useExecutionRecords();
  const taskSubplan = useTaskSubplan(task.id);
  const [openedAt] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => openedAt);

  // 시트를 열어 둔 채 정각·30분 경계가 지나도 만료된 시간 후보를 즉시 걸러내요.
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const today = useMemo(() => dayKey(new Date(nowMs)), [nowMs]);
  const tomorrow = useMemo(() => shiftDay(today, 1), [today]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, idx) => shiftDay(today, idx)),
    [today],
  );

  const rawTagItems = useMemo(
    () => [
      ...events.map((item) => ({ id: item.id, title: item.title })),
      ...tasks.map((item) => ({ id: item.id, title: item.title })),
    ],
    [events, tasks],
  );
  const { byId: resolvedTagById, itemsWithTags } = useResolvedCalendarTags(rawTagItems);
  const itemsForSimilarity = useMemo(
    () => itemsWithTags.map((item) => ({ id: item.id, title: item.cleanTitle, tags: item.tags })),
    [itemsWithTags],
  );
  const { tagSimilarity, embeddingActive } = useCalendarTagSimilarity(itemsForSimilarity);
  const slotFeedbackEntries = useSlotFeedbackEntries();

  const itemTagsById = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const [id, entry] of resolvedTagById.entries()) {
      map.set(id, entry.tags);
    }
    return map;
  }, [resolvedTagById]);
  const targetTags = useMemo(
    () => resolvedTagById.get(task.id)?.tags ?? [],
    [resolvedTagById, task.id],
  );

  const otherTasksAndEvents = useMemo(
    () => tasks.filter((item) => item.id !== task.id),
    [task.id, tasks],
  );

  const [initialPlannedMinutes] = useState<number>(() => {
    if (task.startAt && task.endAt) {
      const diff = Math.round((Date.parse(task.endAt) - Date.parse(task.startAt)) / 60000);
      if (diff === 30 || diff === 60 || diff === 90 || diff === 120) return diff;
    }
    if (taskSubplan && taskSubplan.steps.length > 0) {
      const remaining = taskSubplan.steps
        .filter((s) => !s.done)
        .reduce((acc, s) => acc + s.estimatedMinutes, 0);
      const targetMin = remaining > 0 ? remaining : taskSubplan.totalEstimatedMinutes;
      let nearest: number = DURATIONS[1];
      let bestDiff = Infinity;
      for (const opt of DURATIONS) {
        const d = Math.abs(opt - targetMin);
        if (d < bestDiff) {
          bestDiff = d;
          nearest = opt;
        }
      }
      return nearest;
    }
    return 60;
  });
  const [durationMinutes, setDurationMinutes] = useState<number>(initialPlannedMinutes);
  const [durationHintDismissed, setDurationHintDismissed] = useState(false);

  const chronotypeProfile = useMemo(
    () =>
      computeChronotypeProfile(executionRecords, tasks, {
        targetTags,
        itemTagsById,
        tagSimilarity,
        now: openedAt,
      }),
    [executionRecords, itemTagsById, openedAt, tagSimilarity, targetTags, tasks],
  );

  const preferenceBonus = useMemo(
    () =>
      computeSlotPreferenceBonus(slotFeedbackEntries, {
        targetTags,
        tagSimilarity,
        now: openedAt,
      }),
    [openedAt, slotFeedbackEntries, tagSimilarity, targetTags],
  );

  const durationEstimate = useMemo(() => {
    const est = estimateRealisticDuration(initialPlannedMinutes, executionRecords, tasks, {
      targetTags,
      itemTagsById,
      tagSimilarity,
      now: openedAt,
    });
    return {
      ...est,
      shouldSuggest: est.shouldSuggest && Math.abs(est.predictedMinutes - durationMinutes) >= 15,
    };
  }, [
    durationMinutes,
    executionRecords,
    initialPlannedMinutes,
    itemTagsById,
    openedAt,
    tagSimilarity,
    targetTags,
    tasks,
  ]);

  // 오늘 남은 시간이 전혀 없으면 처음부터 '이번 주 추천'을 펼쳐 빈 후보 화면을 피해요.
  const [scope, setScope] = useState<RangeScope>(() => {
    if (day !== today && day !== tomorrow) return 'target';
    const initialSlots = suggestSlotsAcrossDays([day], events, otherTasksAndEvents, {
      dueAt: task.dueAt,
      now: openedAt,
      durationMinutes: 60,
      excludeTaskId: task.id,
      targetTitle: task.title,
      targetTags,
      itemTagsById,
      tagSimilarity,
      chronotypeBonus: chronotypeProfile.bonusForHour,
      preferenceBonus,
      limit: 1,
    });
    if (initialSlots.length > 0) {
      return day === tomorrow ? 'tomorrow' : 'today';
    }
    return 'week';
  });

  const [mode, setMode] = useState<PickerMode>('recommend');
  const [manualDay, setManualDay] = useState<string>(() => {
    if (scope === 'tomorrow') return tomorrow;
    if (scope === 'target') return day;
    return today;
  });
  const [selectedStartAt, setSelectedStartAt] = useState<string | undefined>();
  const [manualSlot, setManualSlot] = useState<TimeSlot | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { cleanTitle } = splitTitleAndTags(task.title);

  const targetDays = useMemo(() => {
    if (scope === 'today') return [today];
    if (scope === 'tomorrow') return [tomorrow];
    if (scope === 'target') return [day];
    return weekDays;
  }, [day, scope, today, tomorrow, weekDays]);

  const candidates = useMemo(
    () =>
      suggestSlotsAcrossDays(targetDays, events, tasks, {
        dueAt: task.dueAt,
        now: nowMs,
        durationMinutes,
        limit: scope === 'week' ? 6 : 4,
        excludeTaskId: task.id,
        targetTitle: task.title,
        targetTags,
        itemTagsById,
        tagSimilarity,
        chronotypeBonus: chronotypeProfile.bonusForHour,
        preferenceBonus,
      }),
    [
      chronotypeProfile,
      durationMinutes,
      events,
      itemTagsById,
      nowMs,
      preferenceBonus,
      scope,
      tagSimilarity,
      targetDays,
      targetTags,
      task.dueAt,
      task.id,
      task.title,
      tasks,
    ],
  );

  const effectiveCandidate = useMemo(() => {
    if (mode === 'manual') return manualSlot;
    return candidates.find((slot) => slot.startAt === selectedStartAt) ?? candidates[0];
  }, [candidates, manualSlot, mode, selectedStartAt]);

  // 상단 08시~21시 타임라인 막대가 보여줄 기준 날짜예요.
  const inspectDay =
    mode === 'manual'
      ? manualDay
      : (effectiveCandidate?.day ??
        (scope === 'tomorrow' ? tomorrow : scope === 'target' ? day : today));

  const hourAvailability = useMemo(
    () =>
      busyHoursOnDay(inspectDay, events, tasks, {
        startHour: 8,
        endHour: 21,
        excludeTaskId: task.id,
      }),
    [events, inspectDay, task.id, tasks],
  );

  const busyIntervals = useMemo(
    () =>
      [...events, ...otherTasksAndEvents.filter((item) => item.status !== 'dismissed')]
        .filter((item) => Boolean(item.startAt && item.endAt))
        .map((item) => ({ startAt: item.startAt!, endAt: item.endAt! })),
    [events, otherTasksAndEvents],
  );

  const buildHourSlot = (slotDay: string, hour: number): TimeSlot | undefined => {
    const midnight = Date.parse(`${slotDay}T00:00:00+09:00`);
    const fromMs = midnight + hour * 3600000;
    const toMs = fromMs + durationMinutes * 60000;
    if (!Number.isFinite(fromMs) || fromMs < nowMs) return undefined;
    const startAt = new Date(fromMs).toISOString();
    const endAt = new Date(toMs).toISOString();
    if (busyIntervals.some((item) => overlaps(startAt, endAt, item.startAt, item.endAt))) {
      return undefined;
    }
    return {
      startAt,
      endAt,
      day: slotDay,
      fit: hour >= 9 && hour < 18 ? 'good' : 'ok',
      reason: '직접 선택한 빈 시간이에요.',
    };
  };

  const selectScope = (nextScope: RangeScope) => {
    setNowMs(Date.now());
    setScope(nextScope);
    setSelectedStartAt(undefined);
    setManualSlot(undefined);
    setError('');
    if (nextScope === 'today') setManualDay(today);
    else if (nextScope === 'tomorrow') setManualDay(tomorrow);
    else if (nextScope === 'target') setManualDay(day);
  };

  const selectDuration = (nextMinutes: number) => {
    setNowMs(Date.now());
    setDurationMinutes(nextMinutes);
    setSelectedStartAt(undefined);
    setManualSlot(undefined);
    setError('');
  };

  const handleSave = async () => {
    if (!effectiveCandidate || saving) return;
    const currentNow = Date.now();
    if (Date.parse(effectiveCandidate.startAt) < currentNow) {
      setNowMs(currentNow);
      setSelectedStartAt(undefined);
      setManualSlot(undefined);
      setError('선택한 시작 시각이 이미 지났어요. 갱신된 후보에서 다시 골라 주세요.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await confirmAndSaveTimeSlot(task.id, effectiveCandidate, { allowPastDue: true });
      void recordSlotChoiceFeedback({
        tags: targetTags,
        chosenStartAt: effectiveCandidate.startAt,
        topRecommendedStartAt: candidates[0]?.startAt,
      });
      onClose();
    } catch (err) {
      setNowMs(Date.now());
      setError(err instanceof Error ? err.message : '시간을 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await clearTaskTimeSlot(task.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '배정된 시간을 비우지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const selectedDayForBar = effectiveCandidate
    ? dayKey(effectiveCandidate.startAt) || undefined
    : undefined;
  const dueMs = task.dueAt ? Date.parse(task.dueAt) : undefined;
  const isPastDueSelection =
    Boolean(dueMs && effectiveCandidate) && Date.parse(effectiveCandidate!.endAt) > dueMs!;

  const metaParts: string[] = [formatDurationLabel(durationMinutes)];
  const currentTaskDay = task.startAt ? dayKey(task.startAt) : '';
  const currentTaskRange = formatTimeRangeLabel(task.startAt, task.endAt);
  if (currentTaskDay && currentTaskRange) {
    metaParts.push(`현재 ${formatDayPill(currentTaskDay, today, tomorrow)} ${currentTaskRange}`);
  }
  const currentDueDay = task.dueAt ? dayKey(task.dueAt) : '';
  if (currentDueDay) {
    const currentDueTime = task.dueAt ? timeLabel(task.dueAt) : '';
    metaParts.push(`마감 ${currentDueDay.slice(5)}${currentDueTime ? ` ${currentDueTime}` : ''}`);
  }

  const scopeChips: ChipItem[] = [
    { key: 'today', label: '오늘' },
    { key: 'tomorrow', label: '내일' },
    ...(day !== today && day !== tomorrow
      ? [{ key: 'target', label: formatDayPill(day, today, tomorrow) }]
      : []),
    { key: 'week', label: '이번 주' },
    { key: 'manual', label: '직접 고르기' },
  ];

  const effectiveRange = effectiveCandidate
    ? formatTimeRangeLabel(effectiveCandidate.startAt, effectiveCandidate.endAt)
    : '';
  const effectiveDay = effectiveCandidate
    ? (effectiveCandidate.day ?? dayKey(effectiveCandidate.startAt))
    : '';
  const primaryLabel = saving
    ? '저장 중'
    : effectiveCandidate
      ? `${formatDayPill(effectiveDay, today, tomorrow)} ${effectiveRange}에 저장`
      : '시간을 먼저 골라 주세요';

  const inspectDayType = getSeoulDayType(inspectDay);
  const displayGoldenBucket =
    chronotypeProfile.bestBucketForDayType(inspectDayType) ?? chronotypeProfile.bestBucket;
  const goldenHeaderPrefix =
    displayGoldenBucket &&
    'dayTypeSpecific' in displayGoldenBucket &&
    displayGoldenBucket.dayTypeSpecific
      ? inspectDayType === 'weekend'
        ? '주말 골든아워'
        : '평일 골든아워'
      : '개인 골든아워';

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="시간 잡기 창 닫기"
          disabled={saving}
          onPress={onClose}
          className="absolute inset-0"
        >
          <Scrim />
        </Pressable>
        <BottomSheet title="시간 잡기" className="mx-auto max-h-[88%] w-full max-w-[640px]">
          <ScrollView className="shrink" contentContainerClassName="gap-4 pb-2">
            <View className="gap-1">
              <RailCard
                type="task"
                title={cleanTitle}
                meta={metaParts.join(', ')}
                right={
                  <Text className="text-xs text-muted-foreground">
                    {task.status === 'confirmed' ? '할 일' : '확인 대기'}
                  </Text>
                }
              />
              <HiddenTagDisclosure
                itemId={task.id}
                title={task.title}
                editable
                compact
                onPressTag={onPressTag}
              />
            </View>

            <View className="-mx-5">
              <ScrollChips
                items={scopeChips}
                active={mode === 'manual' ? 'manual' : scope}
                onChange={(nextKey) => {
                  setNowMs(Date.now());
                  if (nextKey === 'manual') {
                    setMode('manual');
                    setError('');
                    return;
                  }
                  setMode('recommend');
                  selectScope(nextKey as RangeScope);
                }}
              />
            </View>

            <View className="gap-2 rounded-lg bg-muted/40 p-3">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-semibold text-foreground">
                  {formatDayPill(inspectDay, today, tomorrow)} 빈 시간 (08시 ~ 21시)
                </Text>
                <Text className="text-[11px] text-muted-foreground">칸을 눌러 바로 선택</Text>
              </View>

              <View className="flex-row gap-1">
                {hourAvailability.map((slot) => {
                  const isSelectedHour =
                    Boolean(effectiveCandidate && selectedDayForBar === inspectDay) &&
                    (() => {
                      const midnight = Date.parse(`${inspectDay}T00:00:00+09:00`);
                      const hStart = new Date(midnight + slot.hour * 3600000).toISOString();
                      const hEnd = new Date(midnight + (slot.hour + 1) * 3600000).toISOString();
                      return overlaps(
                        hStart,
                        hEnd,
                        effectiveCandidate!.startAt,
                        effectiveCandidate!.endAt,
                      );
                    })();

                  const candidateSlot = buildHourSlot(inspectDay, slot.hour);
                  const canTap = Boolean(candidateSlot);

                  return (
                    <Pressable
                      key={slot.hour}
                      disabled={!canTap}
                      onPress={() => {
                        if (!candidateSlot) return;
                        setMode('manual');
                        setManualDay(inspectDay);
                        setManualSlot(candidateSlot);
                        setError('');
                      }}
                      className="flex-1 items-center gap-1"
                    >
                      <View
                        className={
                          isSelectedHour
                            ? 'h-6 w-full rounded border border-primary bg-primary'
                            : slot.busy
                              ? 'h-6 w-full rounded border border-secondary/35 bg-secondary-soft'
                              : canTap
                                ? 'h-6 w-full rounded border border-task/35 bg-task-soft'
                                : 'h-6 w-full rounded border border-border bg-muted'
                        }
                      />
                      <Text className="text-[10px] font-medium text-muted-foreground">
                        {String(slot.hour).padStart(2, '0')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View className="flex-row flex-wrap items-center gap-3 pt-0.5">
                <View className="flex-row items-center gap-1.5">
                  <View className="h-2.5 w-2.5 rounded-sm border border-task/40 bg-task-soft" />
                  <Text className="text-[11px] text-muted-foreground">비어 있음</Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <View className="h-2.5 w-2.5 rounded-sm border border-secondary/40 bg-secondary-soft" />
                  <Text className="text-[11px] text-muted-foreground">일정 있음</Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <View className="h-2.5 w-2.5 rounded-sm border border-primary bg-primary" />
                  <Text className="text-[11px] text-muted-foreground">선택한 시간</Text>
                </View>
              </View>
            </View>

            {mode === 'recommend' ? (
              <View className="gap-2">
                <View className="flex-row items-center gap-1.5">
                  <Icon as={SparklesIcon} size={14} className="text-ai" />
                  <Text className="flex-1 text-[13px] font-bold text-ai">
                    겹치지 않는 시간 {candidates.length}개
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setNowMs(Date.now());
                      setMode('manual');
                      setError('');
                    }}
                    hitSlop={6}
                  >
                    <Text className="text-[13px] font-bold text-primary">직접 고르기</Text>
                  </Pressable>
                </View>

                {targetTags.length > 0 || embeddingActive ? (
                  <Text className="text-[11px] text-muted-foreground">
                    {[
                      targetTags.length > 0
                        ? `분석 기준 태그: ${targetTags.slice(0, 4).join(', ')}`
                        : '',
                      embeddingActive ? '로컬 의미 임베딩 적용 중' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </Text>
                ) : null}

                {displayGoldenBucket ? (
                  <View className="flex-row flex-wrap items-center justify-between gap-1 rounded-lg bg-primary-soft/50 px-3 py-2">
                    <Text className="text-xs font-semibold text-primary-soft-foreground">
                      {goldenHeaderPrefix}: {displayGoldenBucket.label} 완료율{' '}
                      {displayGoldenBucket.ratePercent}%
                    </Text>
                    <Text className="text-[11px] text-muted-foreground">
                      표본 {displayGoldenBucket.sampleCount}건 기준
                    </Text>
                  </View>
                ) : null}

                {durationEstimate.shouldSuggest && !durationHintDismissed ? (
                  <View className="flex-row flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2.5">
                    <View className="min-w-[180px] flex-1 gap-0.5">
                      <Text className="text-xs font-bold text-foreground">
                        현실 소요 시간 {formatDurationLabel(durationEstimate.predictedMinutes)} 추천
                      </Text>
                      <Text className="text-[11px] text-muted-foreground">
                        {durationEstimate.matchedTags.length > 0
                          ? `비슷한 ${durationEstimate.matchedTags.join(', ')} 작업 평균`
                          : '과거 수행 기록'}{' '}
                        {durationEstimate.sampleCount}건 기준 보통{' '}
                        {formatDurationLabel(durationEstimate.predictedMinutes)}
                        {durationEstimate.rangeMinMinutes < durationEstimate.rangeMaxMinutes
                          ? ` (${formatDurationLabel(durationEstimate.rangeMinMinutes)}~${formatDurationLabel(durationEstimate.rangeMaxMinutes)})`
                          : ''}{' '}
                        걸렸어요.
                      </Text>
                    </View>
                    <View className="flex-row items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={() => selectDuration(durationEstimate.predictedMinutes)}
                      >
                        <Text>
                          {formatDurationLabel(durationEstimate.predictedMinutes)}으로 변경
                        </Text>
                      </Button>
                      <Pressable
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={() => setDurationHintDismissed(true)}
                      >
                        <Text className="text-[11px] text-muted-foreground">유지</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {candidates.length === 0 ? (
                  <View className="gap-1.5 rounded-lg bg-muted/40 p-3.5">
                    <Text className="text-sm font-semibold text-foreground">
                      선택한 날짜에 비어 있는 {formatDurationLabel(durationMinutes)} 슬롯이 없어요.
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      위에서 내일, 이번 주 또는 30분 단위로 바꿔 보세요.
                    </Text>
                  </View>
                ) : (
                  <View accessibilityLabel="시간 후보 목록" className="gap-2">
                    {candidates.map((slot) => {
                      const slotDay = slot.day ?? dayKey(slot.startAt);
                      const slotRange = formatTimeRangeLabel(slot.startAt, slot.endAt);
                      const timeText =
                        scope === 'week'
                          ? `${formatDayPill(slotDay, today, tomorrow)} ${slotRange}`
                          : slotRange;
                      const fit = slot.fit ?? 'ok';
                      const score = slot.score ?? (fit === 'good' ? 92 : fit === 'ok' ? 78 : 62);
                      return (
                        <SlotOption
                          key={slot.startAt}
                          time={timeText}
                          fit={fit}
                          score={score}
                          reason={slot.reason}
                          selected={effectiveCandidate?.startAt === slot.startAt}
                          onPress={() => {
                            setSelectedStartAt(slot.startAt);
                            setError('');
                          }}
                        />
                      );
                    })}
                  </View>
                )}
              </View>
            ) : (
              <View className="gap-2.5">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[13px] font-bold text-foreground">
                    날짜와 시작 시각 직접 고르기
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setNowMs(Date.now());
                      setMode('recommend');
                      setError('');
                    }}
                    hitSlop={6}
                  >
                    <Text className="text-[13px] font-bold text-primary">추천 보기</Text>
                  </Pressable>
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row gap-1.5">
                    {weekDays.map((candidateDay) => {
                      const active = manualDay === candidateDay;
                      return (
                        <Pressable
                          key={candidateDay}
                          onPress={() => {
                            setManualDay(candidateDay);
                            setManualSlot(undefined);
                            setError('');
                          }}
                          className={
                            active
                              ? 'rounded-full border border-foreground bg-foreground px-3 py-1.5'
                              : 'rounded-full border border-border bg-background px-3 py-1.5'
                          }
                        >
                          <Text
                            className={
                              active
                                ? 'text-xs font-bold text-background'
                                : 'text-xs font-medium text-foreground'
                            }
                          >
                            {formatDayPill(candidateDay, today, tomorrow)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>

                <View className="flex-row flex-wrap gap-2">
                  {hourAvailability.map((slot) => {
                    const candidateSlot = buildHourSlot(manualDay, slot.hour);
                    const isSelected =
                      manualSlot?.startAt === candidateSlot?.startAt && Boolean(candidateSlot);
                    return (
                      <Pressable
                        key={slot.hour}
                        disabled={!candidateSlot}
                        onPress={() => {
                          if (!candidateSlot) return;
                          setManualSlot(candidateSlot);
                          setError('');
                        }}
                        className={
                          isSelected
                            ? 'w-[23%] items-center rounded-lg border-2 border-primary bg-primary-soft/40 py-2'
                            : candidateSlot
                              ? 'w-[23%] items-center rounded-lg border border-border bg-card py-2'
                              : 'w-[23%] items-center rounded-lg border border-border bg-muted py-2 opacity-45'
                        }
                      >
                        <Text
                          className={
                            isSelected
                              ? 'text-xs font-bold text-primary'
                              : 'text-xs font-semibold text-foreground'
                          }
                        >
                          {String(slot.hour).padStart(2, '0')}:00
                        </Text>
                        <Text
                          className={
                            isSelected
                              ? 'text-[10px] font-semibold text-primary'
                              : 'text-[10px] text-muted-foreground'
                          }
                        >
                          {slot.busy ? '일정 있음' : candidateSlot ? '선택 가능' : '지남'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            <View>
              <View className="h-px bg-border" />
              <View className="min-h-[48px] flex-row items-center justify-between gap-2 py-2">
                <Text className="text-[15px] text-foreground">소요 시간</Text>
                <View className="flex-row gap-1.5">
                  {DURATIONS.map((minutes) => {
                    const active = durationMinutes === minutes;
                    return (
                      <Pressable
                        key={minutes}
                        onPress={() => selectDuration(minutes)}
                        className={
                          active
                            ? 'rounded-full border border-primary bg-primary-soft px-3 py-1'
                            : 'rounded-full border border-border bg-background px-3 py-1'
                        }
                      >
                        <Text
                          className={
                            active
                              ? 'text-xs font-bold text-primary-soft-foreground'
                              : 'text-xs text-muted-foreground'
                          }
                        >
                          {formatDurationLabel(minutes)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              {task.startAt ? (
                <>
                  <View className="h-px bg-border" />
                  <View className="min-h-[48px] flex-row items-center justify-between py-2">
                    <Text className="text-[15px] text-foreground">배정된 시간</Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => void handleClear()}
                      hitSlop={8}
                    >
                      <Text className="text-sm font-semibold text-destructive">비우기</Text>
                    </Pressable>
                  </View>
                </>
              ) : null}
              <View className="h-px bg-border" />
            </View>

            {isPastDueSelection ? (
              <View className="rounded-lg bg-accent px-3 py-2">
                <Text className="text-xs font-medium text-accent-foreground">
                  기존 마감 기준 이후 시간으로 배정돼요. 필요하면 그대로 저장할 수 있어요.
                </Text>
              </View>
            ) : null}

            {!!error ? (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {error}
              </Text>
            ) : null}
          </ScrollView>

          <View className="flex-row items-center gap-2 border-t border-border pt-3">
            <Button variant="ghost" disabled={saving} onPress={onClose}>
              <Text>닫기</Text>
            </Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={!effectiveCandidate || saving}
              onPress={() => void handleSave()}
            >
              <Text>{primaryLabel}</Text>
            </Button>
          </View>
          {/* 갤럭시 아래 버튼 줄에 가려지지 않게 그만큼 띄워요 */}
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </View>
    </Modal>
  );
}
