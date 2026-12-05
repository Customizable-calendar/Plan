import type { CalendarEvent, Card } from '@noteapp/shared';
import {
  BottomSheet,
  Button,
  DaySectionTitle,
  EventBlock,
  Icon,
  Input,
  RailCard,
  Scrim,
  SegmentTabs,
  Switch,
  Text,
} from '@noteapp/ui';
import { router } from 'expo-router';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HiddenTagDisclosure } from './HiddenTagDisclosure';
import { formatClock, TimeWheel } from './TimeWheel';
import { extractAutoHashtags } from './autoTags';
import { useCalendarTagSimilarity } from './embeddingEngine';
import {
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  estimateRealisticDuration,
} from './executionIntelligence';
import { useExecutionRecords } from './executionStore';
import { recordSlotChoiceFeedback, useSlotFeedbackEntries } from './slotFeedbackStore';
import {
  clearTaskTimeSlot,
  confirmAndSaveTimeSlot,
  confirmTask,
  deleteCalendarEvent,
  saveCalendarEvent,
} from './data';
import {
  busyHoursOnDay,
  dayKey,
  MAX_EVENT_TITLE_LENGTH,
  overlaps,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
  TIMEZONE,
  type TimeSlot,
} from './model';
import { useCalendarTagContext, useResolvedCalendarTags } from './tagStore';

type SheetTab = 'agenda' | 'add';
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;
const MAX_FREE_RANGES = 4;

/** 「1시간 30분」처럼 읽기 쉬운 길이 */
function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}분`;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

/** 시작, 종료 한 줄. 누르면 아래에 시각 휠이 열려요 */
function TimeRow({
  label,
  value,
  open,
  onPress,
}: {
  label: string;
  value: string;
  open: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${label} ${value}`}
      onPress={onPress}
      className="h-12 flex-row items-center justify-between"
    >
      <Text className="text-[15px] text-foreground">{label}</Text>
      <Text className={`text-[15px] font-semibold ${open ? 'text-primary' : 'text-foreground'}`}>
        {value}
      </Text>
    </Pressable>
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function SheetPill({
  label,
  selected = false,
  disabled = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-8 items-center justify-center rounded-full border px-3 py-1 ${
        selected ? 'border-foreground bg-foreground' : 'border-border bg-background'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      <Text
        className={`text-xs ${selected ? 'font-bold text-background' : 'font-medium text-foreground'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function CalendarDaySheet({
  day,
  initialHour,
  initialTab,
  events,
  tasks,
  onChangeDay,
  onSelectTask,
  onPressTag,
  onClose,
}: {
  day: string;
  initialHour?: number;
  initialTab?: SheetTab;
  events: CalendarEvent[];
  tasks: Card[];
  onChangeDay: (nextDay: string) => void;
  onSelectTask: (task: Card) => void;
  onPressTag?: (tag: string) => void;
  onClose: () => void;
}) {
  const dayEvents = events;
  const { dayTasks, unscheduled, busyItems } = useMemo(() => {
    const active = tasks.filter((t) => t.status !== 'dismissed');
    return {
      dayTasks: active.filter((t) => t.startAt && dayKey(t.startAt) === day),
      unscheduled: active.filter((t) => !t.startAt),
      busyItems: [...events, ...active],
    };
  }, [day, events, tasks]);

  const [tab, setTab] = useState<SheetTab>(
    () => initialTab ?? (initialHour !== undefined && unscheduled.length === 0 ? 'add' : 'agenda'),
  );
  const [title, setTitle] = useState('');
  const [previewTagsOpen, setPreviewTagsOpen] = useState(false);
  const [allDay, setAllDay] = useState(false);
  const [selectedHour, setSelectedHour] = useState(() => initialHour ?? 9);
  const [selectedMinute, setSelectedMinute] = useState(0);
  // 시작, 종료 중 어느 휠이 열려 있는지
  const [openPicker, setOpenPicker] = useState<'start' | 'end' | null>(null);
  const insets = useSafeAreaInsets();
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openedAt] = useState(() => Date.now());

  const weekday = WEEKDAY_NAMES[new Date(`${day}T12:00:00+09:00`).getUTCDay()];
  const dayHeading = `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 ${weekday}요일`;

  const timelineHours = useMemo(
    () => busyHoursOnDay(day, events, tasks, { startHour: 8, endHour: 21 }),
    [day, events, tasks],
  );
  // 비어 있는 시간을 「9시 ~ 12시」처럼 이어진 구간으로 묶어요. 누르면 그 시각으로 새 일정을 써요.
  const freeRanges = useMemo(() => {
    const ranges: { start: number; end: number }[] = [];
    for (const slot of timelineHours) {
      if (slot.busy) continue;
      const last = ranges[ranges.length - 1];
      if (last && last.end === slot.hour) last.end = slot.hour + 1;
      else ranges.push({ start: slot.hour, end: slot.hour + 1 });
    }
    return ranges.slice(0, MAX_FREE_RANGES);
  }, [timelineHours]);

  const startMinutes = selectedHour * 60 + selectedMinute;
  const endMinutes = startMinutes + durationMinutes;

  // 고른 시간이 다른 일정이나 시간 잡은 할 일과 겹치는지 (종일 일정은 빼요)
  const overlapsOther = useMemo(() => {
    if (allDay) return false;
    const startMs = Date.parse(`${day}T${pad2(selectedHour)}:${pad2(selectedMinute)}:00+09:00`);
    if (!Number.isFinite(startMs)) return false;
    const startAt = new Date(startMs).toISOString();
    const endAt = new Date(startMs + durationMinutes * 60000).toISOString();
    return busyItems.some(
      (item) =>
        !('allDay' in item && item.allDay) &&
        item.startAt &&
        item.endAt &&
        overlaps(startAt, endAt, item.startAt, item.endAt),
    );
  }, [allDay, busyItems, day, durationMinutes, selectedHour, selectedMinute]);

  // 타임라인 빈 시간 칸을 눌렀을 때 1시간 빠른 배정이 가능한지 미리 계산해요.
  const quickHourSlot = useMemo<TimeSlot | undefined>(() => {
    if (initialHour === undefined) return undefined;
    const startMs = Date.parse(`${day}T${pad2(initialHour)}:00:00+09:00`);
    const endMs = startMs + 3600000;
    if (!Number.isFinite(startMs) || startMs < openedAt) return undefined;
    const startAt = new Date(startMs).toISOString();
    const endAt = new Date(endMs).toISOString();
    const hasConflict = busyItems.some(
      (item) => item.startAt && item.endAt && overlaps(startAt, endAt, item.startAt, item.endAt),
    );
    if (hasConflict) return undefined;
    return {
      startAt,
      endAt,
      day,
      fit: 'good',
      reason: '선택한 빈 시간에 바로 배정했어요.',
    };
  }, [busyItems, day, initialHour, openedAt]);

  const timelineItems = useMemo(() => {
    const entries = [
      ...dayEvents.map((ev) => ({
        key: `event:${ev.id}`,
        kind: 'event' as const,
        sortAt: ev.allDay ? '0000' : ev.startAt,
        event: ev,
      })),
      ...dayTasks.map((task) => ({
        key: `task:${task.id}`,
        kind: 'task' as const,
        sortAt: task.startAt ?? '',
        task,
      })),
    ];
    return entries.sort((a, b) => a.sortAt.localeCompare(b.sortAt));
  }, [dayEvents, dayTasks]);

  const { tagLevel, preferredTags, corpusFreq } = useCalendarTagContext();
  const executionRecords = useExecutionRecords();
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
  const { tagSimilarity } = useCalendarTagSimilarity(itemsForSimilarity);
  const slotFeedbackEntries = useSlotFeedbackEntries();

  const itemTagsById = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const [id, entry] of resolvedTagById.entries()) {
      map.set(id, entry.tags);
    }
    return map;
  }, [resolvedTagById]);

  const autoPreviewTags = useMemo(
    () =>
      title.trim().length > 0
        ? extractAutoHashtags(title, { level: tagLevel, corpusFreq, preferredTags })
        : [],
    [corpusFreq, preferredTags, tagLevel, title],
  );

  const chronotypeProfile = useMemo(
    () =>
      computeChronotypeProfile(executionRecords, tasks, {
        targetTags: autoPreviewTags,
        itemTagsById,
        tagSimilarity,
        now: openedAt,
      }),
    [autoPreviewTags, executionRecords, itemTagsById, openedAt, tagSimilarity, tasks],
  );

  const preferenceBonus = useMemo(
    () =>
      computeSlotPreferenceBonus(slotFeedbackEntries, {
        targetTags: autoPreviewTags,
        tagSimilarity,
        now: openedAt,
      }),
    [autoPreviewTags, openedAt, slotFeedbackEntries, tagSimilarity],
  );

  const durationEstimate = useMemo(() => {
    const est = estimateRealisticDuration(60, executionRecords, tasks, {
      targetTags: autoPreviewTags,
      itemTagsById,
      tagSimilarity,
      now: openedAt,
    });
    return {
      ...est,
      shouldSuggest: est.shouldSuggest && Math.abs(est.predictedMinutes - durationMinutes) >= 15,
    };
  }, [
    autoPreviewTags,
    durationMinutes,
    executionRecords,
    itemTagsById,
    openedAt,
    tagSimilarity,
    tasks,
  ]);

  const addEventRecommendations = useMemo(() => {
    if (allDay || title.trim().length < 2) return [];
    const dayStartMs = Date.parse(`${day}T00:00:00+09:00`);
    const scanStart = Number.isFinite(dayStartMs) ? Math.min(openedAt, dayStartMs) : openedAt;
    return suggestSlotsAcrossDays([day], events, tasks, {
      targetTitle: title,
      targetTags: autoPreviewTags,
      itemTagsById,
      tagSimilarity,
      chronotypeBonus: chronotypeProfile.bonusForHour,
      preferenceBonus,
      durationMinutes,
      limit: 3,
      now: scanStart,
    });
  }, [
    allDay,
    autoPreviewTags,
    chronotypeProfile,
    day,
    durationMinutes,
    events,
    itemTagsById,
    openedAt,
    preferenceBonus,
    tagSimilarity,
    tasks,
    title,
  ]);

  async function handleConfirm(taskId: string) {
    setBusyId(taskId);
    setError('');
    setNotice('');
    try {
      await confirmTask(taskId);
      setNotice('할 일을 확인했어요. 이제 시간을 잡을 수 있어요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '할 일을 확인하지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  async function handleQuickAssign(task: Card, slot: TimeSlot) {
    setBusyId(task.id);
    setError('');
    setNotice('');
    try {
      await confirmAndSaveTimeSlot(task.id, slot, { allowPastDue: true });
      setNotice(`${timeLabel(slot.startAt)}에 할 일을 바로 배정했어요.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '할 일 시간을 저장하지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  async function handleClearTaskSlot(taskId: string) {
    setBusyId(taskId);
    setError('');
    setNotice('');
    try {
      await clearTaskTimeSlot(taskId);
      setNotice('배정된 시간을 비웠어요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '배정된 시간을 비우지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  async function handleDeleteEvent(eventId: string) {
    setBusyId(eventId);
    setError('');
    setNotice('');
    try {
      await deleteCalendarEvent(eventId);
      setNotice('일정을 삭제했어요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '일정을 삭제하지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  async function handleAddEvent() {
    const trimmed = title.trim();
    if (!trimmed) {
      setError('일정 제목을 입력해 주세요.');
      return;
    }
    if (trimmed.length > MAX_EVENT_TITLE_LENGTH) {
      setError(`일정 제목은 ${MAX_EVENT_TITLE_LENGTH}자 이하로 입력해 주세요.`);
      return;
    }
    setBusyId('add-event');
    setError('');
    setNotice('');
    try {
      const startAt = allDay
        ? new Date(`${day}T00:00:00+09:00`).toISOString()
        : new Date(`${day}T${pad2(selectedHour)}:${pad2(selectedMinute)}:00+09:00`).toISOString();
      const endAt = allDay
        ? new Date(`${shiftDay(day, 1)}T00:00:00+09:00`).toISOString()
        : new Date(Date.parse(startAt) + durationMinutes * 60000).toISOString();
      await saveCalendarEvent({
        id: `local-${Date.now()}`,
        calendarId: '내 캘린더',
        title: trimmed,
        startAt,
        endAt,
        allDay,
        timezone: TIMEZONE,
        source: 'google',
      });
      if (!allDay) {
        void recordSlotChoiceFeedback({
          tags: autoPreviewTags,
          chosenStartAt: startAt,
          topRecommendedStartAt: addEventRecommendations[0]?.startAt,
        });
      }
      setTitle('');
      setPreviewTagsOpen(false);
      setNotice('새 일정을 저장했어요.');
      setTab('agenda');
    } catch (err) {
      setError(err instanceof Error ? err.message : '일정을 저장하지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  function goExecution() {
    onClose();
    router.push({ pathname: '/execution', params: { date: day } });
  }

  const agendaTabLabel = `일정 ${dayEvents.length + dayTasks.length}`;
  const addTabLabel = '새 일정';

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="날짜 상세 시트 닫기"
          onPress={onClose}
          className="absolute inset-0"
        >
          <Scrim />
        </Pressable>

        <BottomSheet className="mx-auto max-h-[90%] w-full max-w-[640px]">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="이전 날"
                onPress={() => onChangeDay(shiftDay(day, -1))}
                className="h-9 w-9 items-center justify-center rounded-full bg-muted active:bg-accent"
              >
                <Icon as={ChevronLeftIcon} size={18} className="text-foreground" />
              </Pressable>
              <View className="px-1.5">
                <Text
                  accessibilityRole="header"
                  className="text-lg font-bold text-popover-foreground"
                >
                  {dayHeading}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {initialHour !== undefined
                    ? `선택한 시간 ${pad2(initialHour)}:00`
                    : `일정 ${dayEvents.length}개, 할 일 ${dayTasks.length}개`}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="다음 날"
                onPress={() => onChangeDay(shiftDay(day, 1))}
                className="h-9 w-9 items-center justify-center rounded-full bg-muted active:bg-accent"
              >
                <Icon as={ChevronRightIcon} size={18} className="text-foreground" />
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={onClose}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
            >
              <Icon as={XIcon} size={20} className="text-muted-foreground" />
            </Pressable>
          </View>

          <SegmentTabs
            items={[agendaTabLabel, addTabLabel]}
            active={tab === 'agenda' ? agendaTabLabel : addTabLabel}
            onChange={(nextLabel) => {
              setTab(nextLabel === addTabLabel ? 'add' : 'agenda');
              setError('');
              setNotice('');
            }}
          />

          <ScrollView className="shrink" contentContainerClassName="gap-4 pb-2">
            {!!error && (
              <View className="rounded-lg bg-destructive/10 px-3.5 py-2.5">
                <Text accessibilityRole="alert" className="text-xs font-semibold text-destructive">
                  {error}
                </Text>
              </View>
            )}
            {!!notice && (
              <View className="rounded-lg bg-task-soft px-3.5 py-2.5">
                <Text className="text-xs font-semibold text-task">{notice}</Text>
              </View>
            )}

            {tab === 'agenda' && (
              <View className="gap-4">
                {initialHour !== undefined && (
                  <View className="gap-2.5 rounded-lg bg-primary-soft/60 p-3.5">
                    <View className="flex-row flex-wrap items-center justify-between gap-2">
                      <View className="flex-1">
                        <Text className="text-xs font-bold text-primary-soft-foreground">
                          {pad2(initialHour)}:00{' '}
                          {quickHourSlot ? '빈 시간 빠른 배정' : '선택한 시간대'}
                        </Text>
                        {quickHourSlot ? null : (
                          <Text className="text-[11px] text-muted-foreground">
                            이미 지나갔거나 다른 일정과 겹치는 시간대예요.
                          </Text>
                        )}
                      </View>
                      <Button
                        size="sm"
                        onPress={() => {
                          setSelectedHour(initialHour);
                          setSelectedMinute(0);
                          setAllDay(false);
                          setOpenPicker(null);
                          setTab('add');
                        }}
                      >
                        <Text>{pad2(initialHour)}:00 일정 추가</Text>
                      </Button>
                    </View>

                    {quickHourSlot && unscheduled.length > 0 && (
                      <View className="gap-1.5">
                        {unscheduled.slice(0, 3).map((task) => {
                          const { cleanTitle } = splitTitleAndTags(task.title);
                          const isBusy = busyId === task.id;
                          return (
                            <View
                              key={task.id}
                              className="flex-row items-center justify-between gap-2 rounded-lg bg-background px-3 py-2"
                            >
                              <Text
                                numberOfLines={1}
                                className="flex-1 text-xs font-semibold text-foreground"
                              >
                                {cleanTitle}
                              </Text>
                              <Pressable
                                accessibilityRole="button"
                                disabled={isBusy}
                                onPress={() => void handleQuickAssign(task, quickHourSlot)}
                                hitSlop={6}
                              >
                                <Text className="text-xs font-bold text-primary">
                                  {isBusy ? '배정 중' : '바로 배정'}
                                </Text>
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )}

                <View className="gap-2">
                  <Text className="text-[13px] font-bold text-muted-foreground">빈 시간</Text>
                  {freeRanges.length === 0 ? (
                    <Text className="text-xs text-muted-foreground">
                      08시 ~ 22시 사이에 빈 시간이 없어요.
                    </Text>
                  ) : (
                    <View className="flex-row flex-wrap gap-1.5">
                      {freeRanges.map((range) => (
                        <SheetPill
                          key={range.start}
                          label={`${range.start}시 ~ ${range.end}시`}
                          onPress={() => {
                            setSelectedHour(range.start);
                            setSelectedMinute(0);
                            setDurationMinutes(Math.min(60, (range.end - range.start) * 60));
                            setAllDay(false);
                            setOpenPicker(null);
                            setTab('add');
                          }}
                        />
                      ))}
                    </View>
                  )}
                </View>

                <View className="gap-2">
                  <DaySectionTitle label="일정" count={timelineItems.length} />

                  {timelineItems.length === 0 ? (
                    <Text className="py-2 text-xs text-muted-foreground">일정이 없어요.</Text>
                  ) : (
                    <View className="gap-2">
                      {timelineItems.map((entry, idx) => {
                        if (entry.kind === 'event') {
                          const ev = entry.event;
                          const { cleanTitle } = splitTitleAndTags(ev.title);
                          const canDelete = !ev.id.startsWith('card-event:');
                          const calLabel =
                            ev.calendarId && ev.calendarId !== 'demo'
                              ? ev.calendarId
                              : ev.calendarId === '노트 일정'
                                ? '개인'
                                : '회사';
                          const metaText = `${
                            ev.allDay ? '종일' : `${timeLabel(ev.startAt)} ~ ${timeLabel(ev.endAt)}`
                          }, ${calLabel}`;
                          return (
                            <View key={entry.key} className="gap-1.5">
                              <View className="flex-row items-center gap-2">
                                <View className="flex-1">
                                  <EventBlock
                                    account={ev.calendarId === '노트 일정' ? 2 : 1}
                                    title={cleanTitle}
                                    meta={metaText}
                                  />
                                </View>
                                {canDelete ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${cleanTitle} 삭제`}
                                    disabled={busyId === ev.id}
                                    onPress={() => void handleDeleteEvent(ev.id)}
                                    className="h-9 w-9 items-center justify-center rounded-md active:bg-muted"
                                  >
                                    <Icon as={Trash2Icon} size={16} className="text-destructive" />
                                  </Pressable>
                                ) : null}
                              </View>
                              <HiddenTagDisclosure
                                itemId={ev.id}
                                title={ev.title}
                                editable
                                compact
                                onPressTag={onPressTag}
                              />
                            </View>
                          );
                        }

                        const task = entry.task;
                        const { cleanTitle } = splitTitleAndTags(task.title);
                        const isBusy = busyId === task.id;
                        const timeText =
                          task.startAt && task.endAt
                            ? `${timeLabel(task.startAt)} ~ ${timeLabel(task.endAt)}`
                            : '시간 미정';
                        return (
                          <View key={entry.key}>
                            {idx > 0 ? <View className="h-px bg-border" /> : null}
                            <RailCard
                              type="task"
                              title={cleanTitle}
                              meta={timeText}
                              right={
                                <View className="flex-row items-center gap-3">
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={isBusy}
                                    onPress={() => onSelectTask(task)}
                                    hitSlop={6}
                                  >
                                    <Text className="text-xs font-bold text-primary">
                                      시간 변경
                                    </Text>
                                  </Pressable>
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={isBusy}
                                    onPress={() => void handleClearTaskSlot(task.id)}
                                    hitSlop={6}
                                  >
                                    <Text className="text-xs font-semibold text-muted-foreground">
                                      비우기
                                    </Text>
                                  </Pressable>
                                </View>
                              }
                            />
                            <View className="pb-1">
                              <HiddenTagDisclosure
                                itemId={task.id}
                                title={task.title}
                                editable
                                compact
                                onPressTag={onPressTag}
                              />
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>

                <View className="gap-1">
                  <DaySectionTitle label="시간 안 잡은 할 일" count={unscheduled.length} />

                  {unscheduled.length === 0 ? (
                    <Text className="py-1 text-xs text-muted-foreground">
                      모든 할 일에 시간이 잡혀 있어요.
                    </Text>
                  ) : (
                    unscheduled.map((task, idx) => {
                      const { cleanTitle } = splitTitleAndTags(task.title);
                      const isBusy = busyId === task.id;
                      const dueText = task.dueAt
                        ? `마감 ${dayKey(task.dueAt).slice(5)} ${timeLabel(task.dueAt)}`
                        : task.status === 'confirmed'
                          ? '미배정'
                          : '확인 대기';
                      return (
                        <View key={task.id}>
                          {idx > 0 ? <View className="h-px bg-border" /> : null}
                          <RailCard
                            type="task"
                            title={cleanTitle}
                            meta={dueText}
                            right={
                              <View className="flex-row items-center gap-3">
                                {task.status === 'suggested' ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={isBusy}
                                    onPress={() => void handleConfirm(task.id)}
                                    hitSlop={6}
                                  >
                                    <Text className="text-xs font-bold text-foreground">
                                      {isBusy ? '확인 중' : '확인'}
                                    </Text>
                                  </Pressable>
                                ) : null}
                                <Pressable
                                  accessibilityRole="button"
                                  disabled={isBusy}
                                  onPress={() => onSelectTask(task)}
                                  hitSlop={6}
                                >
                                  <Text className="text-xs font-bold text-primary">시간 잡기</Text>
                                </Pressable>
                              </View>
                            }
                          />
                          <View className="pb-1">
                            <HiddenTagDisclosure
                              itemId={task.id}
                              title={task.title}
                              editable
                              compact
                              onPressTag={onPressTag}
                            />
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>

                <Pressable
                  accessibilityRole="link"
                  onPress={goExecution}
                  className="h-12 flex-row items-center gap-3 border-t border-border"
                >
                  <Icon as={ClipboardCheckIcon} size={18} className="text-muted-foreground" />
                  <Text className="flex-1 text-[15px] text-foreground">수행 기록</Text>
                  <Icon as={ChevronRightIcon} size={18} className="text-muted-foreground" />
                </Pressable>
              </View>
            )}

            {tab === 'add' && (
              <View className="gap-3.5">
                <View className="gap-1.5">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-xs font-bold text-muted-foreground">일정 제목</Text>
                    {title.length >= 160 && (
                      <Text className="text-[11px] text-muted-foreground">
                        {title.length}/{MAX_EVENT_TITLE_LENGTH}
                      </Text>
                    )}
                  </View>
                  <Input
                    value={title}
                    maxLength={MAX_EVENT_TITLE_LENGTH}
                    onChangeText={(text) => {
                      setTitle(text);
                      if (error) setError('');
                    }}
                    placeholder="예: 주간 백엔드 API 명세 회의"
                  />
                  {title.trim().length > 0 && (
                    <View className="gap-1.5 pt-1">
                      <Pressable
                        onPress={() => setPreviewTagsOpen((prev) => !prev)}
                        className="self-start rounded-full border border-border bg-muted px-2.5 py-1"
                      >
                        <Text className="text-[11px] font-semibold text-muted-foreground">
                          {previewTagsOpen ? '태그 닫기' : `태그 ${autoPreviewTags.length}`}
                        </Text>
                      </Pressable>
                      {previewTagsOpen && (
                        <View className="flex-row flex-wrap gap-1.5 rounded-lg bg-muted/50 p-2.5">
                          {autoPreviewTags.length > 0 ? (
                            autoPreviewTags.map((tag) => (
                              <View key={tag} className="rounded-full bg-primary-soft px-2.5 py-1">
                                <Text className="text-[11px] font-semibold text-primary-soft-foreground">
                                  {tag}
                                </Text>
                              </View>
                            ))
                          ) : (
                            <Text className="text-xs text-muted-foreground">
                              추출된 태그가 없어요.
                            </Text>
                          )}
                        </View>
                      )}
                    </View>
                  )}
                </View>

                <View className="h-12 flex-row items-center justify-between">
                  <Text className="text-[15px] text-foreground">종일</Text>
                  <Switch
                    checked={allDay}
                    onCheckedChange={(next) => {
                      setAllDay(next);
                      setOpenPicker(null);
                    }}
                  />
                </View>

                {!allDay && (
                  <>
                    {addEventRecommendations.length > 0 && (
                      <View className="gap-1.5">
                        <View className="flex-row items-center gap-1.5">
                          <Icon as={SparklesIcon} size={13} className="text-ai" />
                          <Text className="text-xs font-bold text-ai">맞춤 시간 추천</Text>
                        </View>
                        <View className="flex-row flex-wrap gap-1.5">
                          {addEventRecommendations.map((slot) => {
                            const startLabel = timeLabel(slot.startAt);
                            const recHour = Number(startLabel.slice(0, 2));
                            const recMin = Number(startLabel.slice(3, 5));
                            const selected =
                              Number.isFinite(recHour) &&
                              selectedHour === recHour &&
                              selectedMinute === recMin;
                            return (
                              <SheetPill
                                key={slot.startAt}
                                label={formatClock(recHour * 60 + recMin)}
                                selected={selected}
                                onPress={() => {
                                  if (Number.isFinite(recHour) && Number.isFinite(recMin)) {
                                    setSelectedHour(recHour);
                                    setSelectedMinute(recMin);
                                  }
                                }}
                              />
                            );
                          })}
                        </View>
                        <Text className="text-[11px] text-muted-foreground">
                          {addEventRecommendations[0].reason}
                        </Text>
                      </View>
                    )}

                    <View className="border-y border-border">
                      <TimeRow
                        label="시작"
                        value={formatClock(startMinutes)}
                        open={openPicker === 'start'}
                        onPress={() => setOpenPicker(openPicker === 'start' ? null : 'start')}
                      />
                      {openPicker === 'start' ? (
                        <View className="pb-3">
                          <TimeWheel
                            minutes={startMinutes}
                            onChange={(m) => {
                              setSelectedHour(Math.floor(m / 60));
                              setSelectedMinute(m % 60);
                            }}
                          />
                        </View>
                      ) : null}
                      <View className="h-px bg-border" />
                      <TimeRow
                        label="종료"
                        value={formatClock(endMinutes)}
                        open={openPicker === 'end'}
                        onPress={() => setOpenPicker(openPicker === 'end' ? null : 'end')}
                      />
                      {openPicker === 'end' ? (
                        <View className="pb-3">
                          <TimeWheel
                            minutes={Math.min(endMinutes, 23 * 60 + 55)}
                            onChange={(m) => setDurationMinutes(Math.max(5, m - startMinutes))}
                          />
                        </View>
                      ) : null}
                    </View>

                    <View className="flex-row flex-wrap items-center justify-between gap-2">
                      <Text className="text-xs text-muted-foreground">
                        {durationLabel(durationMinutes)}
                      </Text>
                      {durationEstimate.shouldSuggest ? (
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => setDurationMinutes(durationEstimate.predictedMinutes)}
                        >
                          <Text className="text-xs font-bold text-primary">
                            비슷한 일은 보통 {durationLabel(durationEstimate.predictedMinutes)}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>

                    {overlapsOther ? (
                      <Text className="text-xs font-semibold text-secondary">
                        다른 일정과 시간이 겹쳐요
                      </Text>
                    ) : null}
                  </>
                )}
              </View>
            )}
          </ScrollView>

          {tab === 'add' ? (
            <View className="border-t border-border pt-3">
              <Button
                size="lg"
                disabled={busyId === 'add-event'}
                onPress={() => void handleAddEvent()}
              >
                <Text>{busyId === 'add-event' ? '저장 중' : '일정 저장'}</Text>
              </Button>
            </View>
          ) : null}
          {/* 갤럭시 아래 버튼 줄에 저장 버튼이 가려지지 않게 그만큼 띄워요 */}
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </View>
    </Modal>
  );
}
