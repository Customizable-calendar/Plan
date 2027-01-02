import type { Card, ExecutionRecord, ExecutionResult } from '@noteapp/shared';
import {
  Button,
  CompletionBar,
  FOLLOW_UP,
  Icon,
  StatusPicker,
  TaskCheckRow,
  Text,
  cn,
  type Status,
} from '@noteapp/ui';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CheckIcon } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildDurationChipOptions,
  buildRescheduleOptions,
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  confirmAndSaveTimeSlot,
  dayKey,
  diffExecutionRecordDrafts,
  formatKoreanDayHeader,
  HiddenTagDisclosure,
  markAllSubplanStepsDone,
  recordSlotChoiceFeedback,
  recordSubplanExecutionFeedback,
  type RescheduleOption,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  TaskSubplanChecklist,
  timeLabel,
  useAllTaskSubplans,
  useCalendar,
  useCalendarTagSimilarity,
  useExecutionRecords,
  useResolvedCalendarTags,
  useSlotFeedbackEntries,
} from '@/features/calendar';

import {
  loadExecution,
  onExecutionAccountChange,
  removeExecutionRecords,
  saveExecutionRecords,
} from './data';

const toUiStatus = (r?: ExecutionResult): Status | undefined => (r === 'not_done' ? 'missed' : r);

const fromUiStatus = (s: Status): ExecutionResult => (s === 'missed' ? 'not_done' : s);

function formatRescueDay(slotDay: string, today: string): string {
  if (slotDay === today) return '오늘';
  if (slotDay === shiftDay(today, 1)) return '내일';
  return `${Number(slotDay.slice(5, 7))}월 ${Number(slotDay.slice(8, 10))}일`;
}

function plannedMinutesOf(task: Card): number {
  if (!task.startAt || !task.endAt) return 60;
  const diff = Math.round((Date.parse(task.endAt) - Date.parse(task.startAt)) / 60000);
  return diff >= 15 ? diff : 60;
}

// 수행 확인 시트. 상태 선택, 1탭 실제 소요 시간(#136), 미완료 도미노 재조정(#137)을 함께 제공해요.
export function ExecutionScreen() {
  const insets = useSafeAreaInsets();
  const { date } = useLocalSearchParams<{ date?: string }>();
  const today = dayKey(new Date());
  const day =
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date))
      ? date
      : today;

  const { events: calendarEvents, tasks: calendarTasks } = useCalendar();
  const [tasks, setTasks] = useState<Card[]>([]);
  const [initialDrafts, setInitialDrafts] = useState<Record<string, ExecutionRecord>>({});
  const [drafts, setDrafts] = useState<Record<string, ExecutionRecord>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reschedulingKey, setReschedulingKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const requestIdRef = useRef(0);
  const loadedDayRef = useRef<string | null>(null);

  const rawTagItems = useMemo(
    () => [
      ...calendarEvents.map((e) => ({ id: e.id, title: e.title })),
      ...calendarTasks.map((t) => ({ id: t.id, title: t.title })),
    ],
    [calendarEvents, calendarTasks],
  );
  const { byId: resolvedTagById, itemsWithTags } = useResolvedCalendarTags(rawTagItems);
  const itemsForSimilarity = useMemo(
    () => itemsWithTags.map((item) => ({ id: item.id, title: item.cleanTitle, tags: item.tags })),
    [itemsWithTags],
  );
  const { tagSimilarity } = useCalendarTagSimilarity(itemsForSimilarity);
  const allExecutionRecords = useExecutionRecords();
  const slotFeedbackEntries = useSlotFeedbackEntries();
  const allSubplans = useAllTaskSubplans();

  const itemTagsById = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const [id, entry] of resolvedTagById.entries()) {
      map.set(id, entry.tags);
    }
    return map;
  }, [resolvedTagById]);

  const fetchExecution = useCallback(
    (options?: { showSpinner?: boolean; force?: boolean }) => {
      const requestId = ++requestIdRef.current;
      if (options?.showSpinner || loadedDayRef.current !== day) {
        setLoading(true);
      }
      loadExecution(day, { force: options?.force })
        .then(({ tasks: loadedTasks, records }) => {
          if (requestIdRef.current !== requestId) return;
          const taskIds = new Set(loadedTasks.map((task) => task.id));
          const nextDrafts: Record<string, ExecutionRecord> = {};
          for (const record of records) {
            if (taskIds.has(record.cardId) && !nextDrafts[record.cardId]) {
              nextDrafts[record.cardId] = record;
            }
          }
          loadedDayRef.current = day;
          setError('');
          setTasks(loadedTasks);
          setInitialDrafts(nextDrafts);
          setDrafts(nextDrafts);
        })
        .catch((err: Error) => {
          if (requestIdRef.current === requestId) setError(err.message);
        })
        .finally(() => {
          if (requestIdRef.current === requestId) setLoading(false);
        });
    },
    [day],
  );

  useEffect(() => {
    return onExecutionAccountChange(() => {
      loadedDayRef.current = null;
      setError('');
      fetchExecution({ showSpinner: true, force: true });
    });
  }, [fetchExecution]);

  useFocusEffect(
    useCallback(() => {
      fetchExecution();
      return () => {
        requestIdRef.current += 1;
      };
    }, [fetchExecution]),
  );

  function choose(cardId: string, result: ExecutionResult) {
    setMessage('');
    setDrafts((previous) => {
      const prev = previous[cardId];
      const next: ExecutionRecord = {
        ...prev,
        id: prev?.id ?? `exec-${cardId}`,
        cardId,
        result,
        recordedAt: new Date().toISOString(),
      };
      if (prev?.result !== result) {
        delete next.memo;
      }
      if (result === 'not_done' || result === 'unknown') {
        delete next.actualMinutes;
      }
      return {
        ...previous,
        [cardId]: next,
      };
    });
    if (result === 'partial' || result === 'not_done') {
      setOpenId(cardId);
    }
  }

  function setActualMinutes(cardId: string, minutes: number) {
    setMessage('');
    setDrafts((previous) => {
      const prev = previous[cardId];
      if (!prev) return previous;
      return {
        ...previous,
        [cardId]: {
          ...prev,
          actualMinutes: prev.actualMinutes === minutes ? undefined : minutes,
          recordedAt: new Date().toISOString(),
        },
      };
    });
  }

  function setFollowUpMemo(cardId: string, memo: string) {
    setMessage('');
    setDrafts((previous) => {
      const prev = previous[cardId];
      if (!prev) return previous;
      return {
        ...previous,
        [cardId]: {
          ...prev,
          memo: prev.memo === memo ? undefined : memo,
          recordedAt: new Date().toISOString(),
        },
      };
    });
  }

  function toggleQuickDone(cardId: string) {
    const current = drafts[cardId]?.result;
    if (current === 'done') {
      setMessage('');
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[cardId];
        return next;
      });
      setOpenId((cur) => (cur === cardId ? null : cur));
    } else {
      choose(cardId, 'done');
      setOpenId(cardId);
    }
  }

  function completeRemaining() {
    setMessage('');
    const nowIso = new Date().toISOString();
    setDrafts((previous) => {
      const next = { ...previous };
      for (const task of tasks) {
        if (!next[task.id]?.result) {
          next[task.id] = {
            id: `exec-${task.id}`,
            cardId: task.id,
            result: 'done',
            recordedAt: nowIso,
          };
        }
      }
      return next;
    });
    setOpenId(null);
  }

  async function applyRescue(task: Card, opt: RescheduleOption, topStartAt?: string) {
    const key = `${task.id}:${opt.id}`;
    setReschedulingKey(key);
    setError('');
    setMessage('');
    try {
      const draft = drafts[task.id];
      if (draft) {
        await saveExecutionRecords([{ ...draft, recordedAt: new Date().toISOString() }]);
        await recordSubplanExecutionFeedback(task.id, {
          result: draft.result,
          actualMinutes: draft.actualMinutes,
          memo: draft.memo,
        });
      }
      await confirmAndSaveTimeSlot(
        task.id,
        {
          startAt: opt.slot.startAt,
          endAt: opt.slot.endAt,
          reason: opt.slot.reason,
          fit: opt.slot.fit,
        },
        { allowPastDue: true },
      );
      void recordSlotChoiceFeedback({
        tags: itemTagsById.get(task.id) ?? [],
        chosenStartAt: opt.slot.startAt,
        topRecommendedStartAt: topStartAt,
      });
      const slotDay = opt.slot.day ?? dayKey(opt.slot.startAt);
      setMessage(
        `${splitTitleAndTags(task.title).cleanTitle} 일정을 ${formatRescueDay(slotDay, today)} ${timeLabel(opt.slot.startAt)} ~ ${timeLabel(opt.slot.endAt)}로 옮겼어요.`,
      );
      fetchExecution({ force: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '시간을 다시 잡지 못했어요.');
    } finally {
      setReschedulingKey(null);
    }
  }

  const draftDiff = useMemo(
    () => diffExecutionRecordDrafts(initialDrafts, drafts),
    [initialDrafts, drafts],
  );

  const answeredCount = tasks.filter((t) => Boolean(drafts[t.id]?.result)).length;
  const remainingCount = Math.max(0, tasks.length - answeredCount);
  const allAnswered = tasks.length > 0 && answeredCount === tasks.length;
  const hasInitialRecords = Object.keys(initialDrafts).length > 0;
  const canSave = !saving && (draftDiff.hasChanges || (answeredCount > 0 && !hasInitialRecords));
  const doneCount = tasks.filter((t) => drafts[t.id]?.result === 'done').length;
  const partialCount = tasks.filter((t) => drafts[t.id]?.result === 'partial').length;
  const missedCount = tasks.filter((t) => drafts[t.id]?.result === 'not_done').length;
  const unknownCount = tasks.filter((t) => drafts[t.id]?.result === 'unknown').length;
  const dayHeading = useMemo(() => formatKoreanDayHeader(day), [day]);

  async function save() {
    setSaving(true);
    setError('');
    try {
      const nowIso = new Date().toISOString();
      const upsertPayload = draftDiff.hasChanges
        ? draftDiff.toUpsert.map((record) => ({ ...record, recordedAt: nowIso }))
        : Object.values(drafts).map((record) => ({ ...record, recordedAt: nowIso }));

      if (upsertPayload.length > 0) {
        await saveExecutionRecords(upsertPayload);
        for (const record of upsertPayload) {
          if (record.result === 'done') {
            await markAllSubplanStepsDone(record.cardId, true);
          }
          await recordSubplanExecutionFeedback(record.cardId, {
            result: record.result,
            actualMinutes: record.actualMinutes,
            memo: record.memo,
          });
        }
      }
      if (draftDiff.toRemoveCardIds.length > 0) {
        await removeExecutionRecords(draftDiff.toRemoveCardIds);
      }

      const upsertedByCard = new Map(upsertPayload.map((record) => [record.cardId, record]));
      const nextInitial: Record<string, ExecutionRecord> = {};
      for (const [cardId, record] of Object.entries(drafts)) {
        nextInitial[cardId] = upsertedByCard.get(cardId) ?? record;
      }
      setInitialDrafts(nextInitial);
      setMessage(
        draftDiff.toRemoveCardIds.length > 0 && upsertPayload.length === 0
          ? '선택 해제한 기록을 반영했어요.'
          : '수행 기록을 저장했어요.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  }

  const primaryCtaLabel = saving
    ? '저장 중'
    : !draftDiff.hasChanges && hasInitialRecords
      ? '저장 완료'
      : draftDiff.toRemoveCardIds.length > 0 && draftDiff.toUpsert.length === 0
        ? '변경 사항 저장'
        : allAnswered
          ? '오늘 기록 저장'
          : `${answeredCount}개 기록 저장`;

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="mx-auto w-full max-w-[960px] gap-4 px-5 pb-8 pt-5"
      >
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1 gap-0.5">
            <Text
              accessibilityRole="header"
              className="text-xl font-bold tracking-tight text-foreground"
            >
              {dayHeading}
            </Text>
            <Text className="text-xs text-muted-foreground">
              {tasks.length > 0
                ? `${tasks.length}개 중 ${answeredCount}개 확인, 완료 ${doneCount}개`
                : '오늘 확인할 할 일을 정리해요'}
            </Text>
          </View>
          {tasks.length > 0 ? (
            allAnswered ? (
              <View className="flex-row items-center gap-1 rounded-full bg-primary-soft px-3 py-1.5">
                <Icon as={CheckIcon} size={13} className="text-primary-soft-foreground" />
                <Text className="text-xs font-bold text-primary-soft-foreground">
                  {doneCount}개 완료
                </Text>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                onPress={completeRemaining}
                className="min-h-[40px] justify-center rounded-full bg-primary-soft px-3.5"
              >
                <Text className="text-xs font-bold text-primary-soft-foreground">
                  {remainingCount === 1 ? '남은 1개 완료' : `남은 ${remainingCount}개 모두 완료`}
                </Text>
              </Pressable>
            )
          ) : null}
        </View>

        {tasks.length > 0 ? (
          <CompletionBar
            done={doneCount}
            partial={partialCount}
            missed={missedCount}
            unknown={unknownCount}
            total={tasks.length}
          />
        ) : null}

        {loading ? <ActivityIndicator accessibilityLabel="수행 기록 불러오는 중" /> : null}

        {!!error ? (
          <View className="gap-3 rounded-xl border border-border bg-card p-4">
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {error}
            </Text>
            <Button
              variant="outline"
              onPress={() => {
                setError('');
                fetchExecution({ showSpinner: true, force: true });
              }}
            >
              <Text>다시 불러오기</Text>
            </Button>
          </View>
        ) : null}

        {!loading && !error ? (
          <>
            {!tasks.length ? (
              <View className="rounded-xl border border-border bg-card px-4 py-6">
                <Text className="text-center text-sm text-muted-foreground">
                  이 날짜에는 확인할 할 일이 없어요.
                </Text>
              </View>
            ) : (
              <View className="rounded-xl border border-border bg-card px-4">
                {tasks.map((task, index) => {
                  const record = drafts[task.id];
                  const uiStatus = toUiStatus(record?.result);
                  const followUp = uiStatus ? FOLLOW_UP[uiStatus] : undefined;
                  const { cleanTitle } = splitTitleAndTags(task.title);
                  const subplan = allSubplans[task.id];
                  const subplanDone = subplan ? subplan.steps.filter((s) => s.done).length : 0;
                  const subplanTotal = subplan ? subplan.steps.length : 0;
                  const scheduleText = task.startAt
                    ? task.endAt
                      ? `${timeLabel(task.startAt)} ~ ${timeLabel(task.endAt)}`
                      : timeLabel(task.startAt)
                    : '시간 미정';
                  const rowMetaParts = [
                    scheduleText,
                    subplanTotal > 0 ? `단계 ${subplanDone}/${subplanTotal}` : '',
                    record?.actualMinutes ? `실제 ${record.actualMinutes}분` : '',
                  ].filter(Boolean);
                  const expanded = openId === task.id;
                  const plannedMin = plannedMinutesOf(task);
                  const durationChips = buildDurationChipOptions(plannedMin);
                  const targetTags = itemTagsById.get(task.id) ?? [];
                  const rescueChrono =
                    expanded && (record?.result === 'partial' || record?.result === 'not_done')
                      ? computeChronotypeProfile(allExecutionRecords, calendarTasks, {
                          targetTags,
                          itemTagsById,
                          tagSimilarity,
                        })
                      : undefined;
                  const rescuePrefBonus =
                    expanded && (record?.result === 'partial' || record?.result === 'not_done')
                      ? computeSlotPreferenceBonus(slotFeedbackEntries, {
                          targetTags,
                          tagSimilarity,
                        })
                      : undefined;
                  const rescueOptions =
                    expanded && (record?.result === 'partial' || record?.result === 'not_done')
                      ? buildRescheduleOptions(task, record.result, {
                          memo: record.memo,
                          actualMinutes: record.actualMinutes,
                          findSlots: (searchDays, durationMinutes) =>
                            suggestSlotsAcrossDays(searchDays, calendarEvents, calendarTasks, {
                              dueAt: task.dueAt,
                              durationMinutes,
                              excludeTaskId: task.id,
                              targetTitle: task.title,
                              targetTags,
                              itemTagsById,
                              tagSimilarity,
                              chronotypeBonus: rescueChrono?.bonusForHour,
                              preferenceBonus: rescuePrefBonus,
                              limit: 3,
                            }),
                        })
                      : [];

                  return (
                    <View key={task.id} className={cn(index > 0 && 'border-t border-border')}>
                      <TaskCheckRow
                        flat
                        showStatusBadge
                        expanded={expanded}
                        title={cleanTitle}
                        meta={rowMetaParts.join(', ')}
                        status={uiStatus}
                        onToggle={() => toggleQuickDone(task.id)}
                        onPress={() => setOpenId((cur) => (cur === task.id ? null : task.id))}
                      />
                      <View className="pb-2 pl-9">
                        <HiddenTagDisclosure itemId={task.id} title={task.title} compact />
                      </View>
                      {expanded ? (
                        <View className="gap-3 pb-4 pl-9 pt-1">
                          {subplanTotal > 0 ? (
                            <View className="border-y border-border">
                              <TaskSubplanChecklist
                                taskId={task.id}
                                syncExecution={false}
                                onProgressChange={(progress) => {
                                  if (progress.totalCount <= 0) return;
                                  if (progress.doneCount === progress.totalCount) {
                                    choose(task.id, 'done');
                                  } else if (progress.doneCount > 0) {
                                    choose(task.id, 'partial');
                                  } else {
                                    setDrafts((previous) => {
                                      const cur = previous[task.id];
                                      if (!cur || cur.memo || cur.actualMinutes) return previous;
                                      const next = { ...previous };
                                      delete next[task.id];
                                      return next;
                                    });
                                  }
                                }}
                              />
                            </View>
                          ) : null}
                          <StatusPicker
                            value={uiStatus}
                            onChange={(s) => choose(task.id, fromUiStatus(s))}
                          />

                          {followUp ? (
                            <View className="flex-row flex-wrap items-center gap-1.5">
                              <Text className="text-xs font-medium text-muted-foreground">
                                {followUp.label}
                              </Text>
                              {followUp.options.map((opt) => {
                                const active = record?.memo === opt;
                                return (
                                  <Pressable
                                    key={opt}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: active }}
                                    hitSlop={4}
                                    onPress={() => setFollowUpMemo(task.id, opt)}
                                    className={cn(
                                      'min-h-[34px] justify-center rounded-full px-3 py-1',
                                      active ? 'bg-foreground' : 'bg-muted',
                                    )}
                                  >
                                    <Text
                                      className={cn(
                                        'text-xs font-bold',
                                        active ? 'text-background' : 'text-foreground',
                                      )}
                                    >
                                      {opt}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          ) : null}

                          {record?.result === 'done' || record?.result === 'partial' ? (
                            <View className="flex-row flex-wrap items-center gap-1.5">
                              <Text className="text-xs font-medium text-muted-foreground">
                                실제 시간
                              </Text>
                              {durationChips.map((chip) => {
                                const active = record.actualMinutes === chip.minutes;
                                return (
                                  <Pressable
                                    key={chip.key}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: active }}
                                    hitSlop={4}
                                    onPress={() => setActualMinutes(task.id, chip.minutes)}
                                    className={cn(
                                      'min-h-[34px] justify-center rounded-full border px-3 py-1',
                                      active
                                        ? 'border-primary bg-primary-soft'
                                        : 'border-border bg-background',
                                    )}
                                  >
                                    <Text
                                      className={cn(
                                        'text-xs font-semibold',
                                        active ? 'text-primary-soft-foreground' : 'text-foreground',
                                      )}
                                    >
                                      {chip.label} ({chip.minutes}분)
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          ) : null}

                          {rescueOptions.length > 0 ? (
                            <View className="gap-2 rounded-lg border border-border bg-muted/40 p-3">
                              <Text className="text-xs font-bold text-foreground">
                                빈 시간으로 바로 다시 잡기
                              </Text>
                              {rescueOptions.map((opt) => {
                                const slotDay = opt.slot.day ?? dayKey(opt.slot.startAt);
                                const busy = reschedulingKey === `${task.id}:${opt.id}`;
                                return (
                                  <View
                                    key={opt.id}
                                    className="flex-row items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2.5"
                                  >
                                    <View className="flex-1 gap-0.5">
                                      <Text className="text-xs font-bold text-foreground">
                                        {opt.title}: {formatRescueDay(slotDay, today)}{' '}
                                        {timeLabel(opt.slot.startAt)} ~ {timeLabel(opt.slot.endAt)}
                                      </Text>
                                      <Text className="text-xs text-muted-foreground">
                                        {opt.isPastDue
                                          ? '마감 이후이지만 가장 가까운 빈 시간이에요.'
                                          : opt.slot.reason}
                                      </Text>
                                    </View>
                                    <Button
                                      size="sm"
                                      variant={opt.strategy === 'full_move' ? 'default' : 'outline'}
                                      disabled={busy || Boolean(reschedulingKey)}
                                      onPress={() =>
                                        void applyRescue(task, opt, rescueOptions[0]?.slot.startAt)
                                      }
                                    >
                                      <Text>{busy ? '이동 중' : '옮기기'}</Text>
                                    </Button>
                                  </View>
                                );
                              })}
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </>
        ) : null}
      </ScrollView>

      {!loading && !error ? (
        <View
          className="border-t border-border bg-background px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        >
          <View className="mx-auto w-full max-w-[960px] gap-2">
            {!!message ? (
              <Text
                accessibilityLiveRegion="polite"
                className="text-center text-xs font-semibold text-primary"
              >
                {message}
              </Text>
            ) : null}
            <View className="flex-row items-center gap-3">
              <Button
                variant="outline"
                disabled={saving}
                className="min-h-[48px] px-5"
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.replace('/calendar');
                }}
              >
                <Text>닫기</Text>
              </Button>
              {tasks.length > 0 ? (
                <Button
                  size="lg"
                  disabled={!canSave}
                  className="min-h-[48px] flex-1"
                  onPress={() => void save()}
                >
                  <Text>{primaryCtaLabel}</Text>
                </Button>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}
