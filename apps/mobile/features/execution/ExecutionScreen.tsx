import type { Card, ExecutionRecord, ExecutionResult } from '@noteapp/shared';
import {
  Button,
  CompletionBar,
  FOLLOW_UP,
  StatusPicker,
  TaskCheckRow,
  Text,
  cn,
  type Status,
} from '@noteapp/ui';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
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
  HiddenTagDisclosure,
  recordSlotChoiceFeedback,
  type RescheduleOption,
  resetCalendarTestMode,
  setCalendarTestMode,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
  useCalendar,
  useCalendarTagSimilarity,
  useCalendarTestMode,
  useExecutionRecords,
  useResolvedCalendarTags,
  useSlotFeedbackEntries,
} from '@/features/calendar';

import { loadExecution, onExecutionAccountChange, saveExecutionRecords } from './data';

const toUiStatus = (r?: ExecutionResult): Status | undefined => (r === 'not_done' ? 'missed' : r);

const fromUiStatus = (s: Status): ExecutionResult => (s === 'missed' ? 'not_done' : s);

function formatRescueDay(slotDay: string, today: string): string {
  if (slotDay === today) return '오늘';
  if (slotDay === shiftDay(today, 1)) return '내일';
  return `${Number(slotDay.slice(5, 7))}/${Number(slotDay.slice(8, 10))}`;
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

  const testMode = useCalendarTestMode();
  const { events: calendarEvents, tasks: calendarTasks } = useCalendar();
  const [tasks, setTasks] = useState<Card[]>([]);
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

  const itemTagsById = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const [id, entry] of resolvedTagById.entries()) {
      map.set(id, entry.tags);
    }
    return map;
  }, [resolvedTagById]);

  const fetchExecution = useCallback(
    (options?: { showSpinner?: boolean }) => {
      const requestId = ++requestIdRef.current;
      if (options?.showSpinner || loadedDayRef.current !== day) {
        setLoading(true);
      }
      loadExecution(day)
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
      fetchExecution({ showSpinner: true });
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
      setOpenId(null);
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
      fetchExecution();
    } catch (err) {
      setError(err instanceof Error ? err.message : '시간을 다시 잡지 못했어요.');
    } finally {
      setReschedulingKey(null);
    }
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      await saveExecutionRecords(
        Object.values(drafts).map((record) => ({
          ...record,
          recordedAt: new Date().toISOString(),
        })),
      );
      setMessage('수행 기록을 저장했어요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  }

  const answeredCount = tasks.filter((t) => Boolean(drafts[t.id]?.result)).length;
  const allAnswered = tasks.length > 0 && answeredCount === tasks.length;
  const canSave = !saving && answeredCount > 0;
  const doneCount = tasks.filter((t) => drafts[t.id]?.result === 'done').length;
  const partialCount = tasks.filter((t) => drafts[t.id]?.result === 'partial').length;
  const missedCount = tasks.filter((t) => drafts[t.id]?.result === 'not_done').length;

  return (
    <ScrollView
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="mx-auto w-full max-w-[960px] gap-4 p-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
    >
      {testMode ? (
        <View className="flex-row items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary-soft/50 px-3 py-2">
          <Text className="flex-1 text-xs font-medium text-primary-soft-foreground">
            테스트 모드 (임시 예시 데이터, 저장되지 않음)
          </Text>
          <View className="flex-row items-center gap-3">
            <Pressable accessibilityRole="button" onPress={resetCalendarTestMode} hitSlop={6}>
              <Text className="text-xs font-bold text-primary">초기화</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setCalendarTestMode(false)}
              hitSlop={6}
            >
              <Text className="text-xs font-semibold text-muted-foreground">끄기</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View className="flex-row items-end justify-between gap-2">
        <View className="gap-0.5">
          <Text className="text-xs text-muted-foreground">{day} 수행 확인</Text>
          <Text
            accessibilityRole="header"
            className="text-xl font-bold tracking-tight text-foreground"
          >
            오늘 한 일 확인
          </Text>
        </View>
        {tasks.length > 0 ? (
          allAnswered ? (
            <Text className="text-[13px] font-bold text-primary">{doneCount}개 끝냄</Text>
          ) : (
            <Pressable accessibilityRole="button" hitSlop={10} onPress={completeRemaining}>
              <Text className="text-[13px] font-bold text-primary">
                남은 {tasks.length - answeredCount}개 모두 완료
              </Text>
            </Pressable>
          )
        ) : null}
      </View>

      {tasks.length > 0 ? (
        <CompletionBar done={doneCount} partial={partialCount} missed={missedCount} />
      ) : null}

      {loading ? <ActivityIndicator accessibilityLabel="수행 기록 불러오는 중" /> : null}

      {!!error ? (
        <View className="gap-3 border-t border-border pt-4">
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {error}
          </Text>
          <Button
            variant="outline"
            onPress={() => {
              setError('');
              fetchExecution({ showSpinner: true });
            }}
          >
            <Text>다시 불러오기</Text>
          </Button>
        </View>
      ) : null}

      {!loading && !error ? (
        <>
          {!tasks.length ? (
            <Text className="py-4 text-sm text-muted-foreground">
              이 날짜에는 확인할 할 일이 없어요.
            </Text>
          ) : (
            <View>
              {tasks.map((task, index) => {
                const record = drafts[task.id];
                const uiStatus = toUiStatus(record?.result);
                const followUp = uiStatus ? FOLLOW_UP[uiStatus] : undefined;
                const { cleanTitle } = splitTitleAndTags(task.title);
                const scheduleText = task.startAt
                  ? task.endAt
                    ? `${timeLabel(task.startAt)} ~ ${timeLabel(task.endAt)}`
                    : timeLabel(task.startAt)
                  : '시간 미정';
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
                      title={cleanTitle}
                      meta={
                        record?.actualMinutes
                          ? `${scheduleText}, 실제 ${record.actualMinutes}분`
                          : scheduleText
                      }
                      status={uiStatus}
                      onToggle={() => toggleQuickDone(task.id)}
                      onPress={() => setOpenId((cur) => (cur === task.id ? null : task.id))}
                    />
                    <View className="pb-2 pl-9">
                      <HiddenTagDisclosure itemId={task.id} title={task.title} compact />
                    </View>
                    {expanded ? (
                      <View className="gap-3 pb-4 pl-9 pt-1">
                        <StatusPicker
                          value={uiStatus}
                          onChange={(s) => choose(task.id, fromUiStatus(s))}
                        />

                        {followUp ? (
                          <View className="flex-row flex-wrap items-center gap-1.5">
                            <Text className="text-xs text-muted-foreground">{followUp.label}</Text>
                            {followUp.options.map((opt) => {
                              const active = record?.memo === opt;
                              return (
                                <Pressable
                                  key={opt}
                                  accessibilityRole="button"
                                  onPress={() => setFollowUpMemo(task.id, opt)}
                                  className={cn(
                                    'rounded-full px-2.5 py-1',
                                    active ? 'bg-foreground' : 'bg-muted',
                                  )}
                                >
                                  <Text
                                    className={cn(
                                      'text-[11px] font-bold',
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
                            <Text className="text-xs text-muted-foreground">실제 시간</Text>
                            {durationChips.map((chip) => {
                              const active = record.actualMinutes === chip.minutes;
                              return (
                                <Pressable
                                  key={chip.key}
                                  accessibilityRole="button"
                                  onPress={() => setActualMinutes(task.id, chip.minutes)}
                                  className={cn(
                                    'rounded-full border px-2.5 py-1',
                                    active
                                      ? 'border-primary bg-primary-soft'
                                      : 'border-border bg-background',
                                  )}
                                >
                                  <Text
                                    className={cn(
                                      'text-[11px] font-semibold',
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
                                  className="flex-row items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                                >
                                  <View className="flex-1 gap-0.5">
                                    <Text className="text-xs font-bold text-foreground">
                                      {opt.title}: {formatRescueDay(slotDay, today)}{' '}
                                      {timeLabel(opt.slot.startAt)} ~ {timeLabel(opt.slot.endAt)}
                                    </Text>
                                    <Text className="text-[11px] text-muted-foreground">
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

          {!!message ? (
            <Text
              accessibilityLiveRegion="polite"
              className="text-center text-sm font-semibold text-primary"
            >
              {message}
            </Text>
          ) : null}

          <View className="flex-row items-center justify-between border-t border-border pt-3">
            <Button
              variant="ghost"
              disabled={saving}
              onPress={() => {
                if (router.canGoBack()) router.back();
                else router.replace('/calendar');
              }}
            >
              <Text>나중에</Text>
            </Button>
            {tasks.length > 0 ? (
              <Button size="lg" disabled={!canSave} onPress={() => void save()}>
                <Text>
                  {saving ? '저장 중' : allAnswered ? '저장' : `${answeredCount}개만 저장`}
                </Text>
              </Button>
            ) : null}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}
