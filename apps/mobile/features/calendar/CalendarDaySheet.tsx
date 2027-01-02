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
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  PencilLineIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HiddenTagDisclosure } from './HiddenTagDisclosure';
import { TaskSubplanDisclosure } from './TaskSubplanDisclosure';
import { formatClock, TimeWheel } from './TimeWheel';
import { extractAutoHashtags } from './autoTags';
import { useCalendarTagSimilarity } from './embeddingEngine';
import {
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  estimateRealisticDuration,
  getSeoulDayType,
  type TimeBucket,
} from './executionIntelligence';
import { useExecutionRecords } from './executionStore';
import { recordSlotChoiceFeedback, useSlotFeedbackEntries } from './slotFeedbackStore';
import {
  clearTaskTimeSlot,
  confirmAndSaveTimeSlot,
  confirmTask,
  deleteCalendarEvent,
  saveCalendarEvent,
  saveCalendarTask,
} from './data';
import type { SubplanRecommendation, SubplanStep } from './subplanEngine';
import {
  embedSubplanQueryVector,
  recommendSubplanForTask,
  saveTaskSubplanWithLearning,
  useSubplanEpisodes,
  useSubplanVectorsVersion,
} from './subplanStore';
import {
  busyHoursOnDay,
  dayKey,
  eventsOnDay,
  formatTimeRangeLabel,
  hasEventOverlap,
  MAX_EVENT_TITLE_LENGTH,
  overlaps,
  parseEventFormDefaults,
  resolveEndDurationMinutes,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
  TIMEZONE,
  type TimeSlot,
} from './model';
import { useCalendarTagContext, useResolvedCalendarTags } from './tagStore';

type SheetTab = 'agenda' | 'add';
type AddKind = 'event' | 'task';
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;
const MAX_FREE_RANGES = 4;
const STEP_MINUTE_CYCLE = [10, 15, 20, 30, 45, 60] as const;

function nextStepMinutes(current: number): number {
  const idx = STEP_MINUTE_CYCLE.findIndex((m) => m > current);
  return idx >= 0 ? STEP_MINUTE_CYCLE[idx] : STEP_MINUTE_CYCLE[0];
}

function hourToTimeBucket(hour: number): TimeBucket {
  if (hour < 9) return 'early';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  if (hour < 21) return 'evening';
  return 'night';
}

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
  initialAddKind,
  initialEditEvent,
  initialNotice,
  events,
  allEvents,
  tasks,
  onChangeDay,
  onSelectTask,
  onPressTag,
  onClose,
}: {
  day: string;
  initialHour?: number;
  initialTab?: SheetTab;
  initialAddKind?: AddKind;
  initialEditEvent?: CalendarEvent;
  initialNotice?: string;
  events: CalendarEvent[];
  allEvents?: CalendarEvent[];
  tasks: Card[];
  onChangeDay: (nextDay: string, nextNotice?: string) => void;
  onSelectTask: (task: Card) => void;
  onPressTag?: (tag: string) => void;
  onClose: () => void;
}) {
  const dayEvents = events;
  const allKnownEvents = allEvents ?? events;
  const { dayTasks, unscheduled, busyItems, formBusyItems } = useMemo(() => {
    const active = tasks.filter((t) => t.status !== 'dismissed');
    return {
      dayTasks: active.filter((t) => Boolean(t.startAt && dayKey(t.startAt) === day)),
      unscheduled: active.filter((t) => !t.startAt),
      busyItems: [...events, ...active],
      formBusyItems: [...allKnownEvents, ...active],
    };
  }, [allKnownEvents, day, events, tasks]);

  const initialForm = useMemo(
    () => (initialEditEvent ? parseEventFormDefaults(initialEditEvent) : null),
    [initialEditEvent],
  );
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(
    () => initialEditEvent ?? null,
  );
  const [tab, setTab] = useState<SheetTab>(() =>
    initialEditEvent
      ? 'add'
      : (initialTab ?? (initialHour !== undefined && unscheduled.length === 0 ? 'add' : 'agenda')),
  );
  const [addKind, setAddKind] = useState<AddKind>(() =>
    initialEditEvent ? 'event' : (initialAddKind ?? 'event'),
  );
  const [taskHasTime, setTaskHasTime] = useState(true);
  const [draftSteps, setDraftSteps] = useState<SubplanStep[]>([]);
  const [initialSuggestedSteps, setInitialSuggestedSteps] = useState<SubplanStep[]>([]);
  const [subplanRec, setSubplanRec] = useState<SubplanRecommendation | null>(null);
  const [recommendedForTitle, setRecommendedForTitle] = useState('');
  const [subplanDirty, setSubplanDirty] = useState(false);
  const [newStepText, setNewStepText] = useState('');
  const [didTouchDuration, setDidTouchDuration] = useState(false);
  const [appliedDurationSuggestion, setAppliedDurationSuggestion] = useState(false);
  const [formDay, setFormDay] = useState(() => initialForm?.day ?? day);
  const [title, setTitle] = useState(() => initialForm?.title ?? '');
  const [previewTagsOpen, setPreviewTagsOpen] = useState(false);
  const [allDay, setAllDay] = useState(() =>
    initialEditEvent?.id.startsWith('card-event:') ? false : (initialForm?.allDay ?? false),
  );
  const [allDaySpanDays, setAllDaySpanDays] = useState(() => initialForm?.allDaySpanDays ?? 1);
  const [selectedHour, setSelectedHour] = useState(
    () => initialForm?.startHour ?? initialHour ?? 9,
  );
  const [selectedMinute, setSelectedMinute] = useState(() => initialForm?.startMinute ?? 0);
  // 시작, 종료 중 어느 휠이 열려 있는지
  const [openPicker, setOpenPicker] = useState<'start' | 'end' | null>(null);
  const insets = useSafeAreaInsets();
  const [durationMinutes, setDurationMinutes] = useState(() => initialForm?.durationMinutes ?? 60);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(() => initialNotice ?? '');
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState<CalendarEvent | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const didMountRef = useRef(false);
  const unscheduledCountRef = useRef(unscheduled.length);

  useEffect(() => {
    unscheduledCountRef.current = unscheduled.length;
  }, [unscheduled.length]);

  // 모달을 언마운트하지 않고 날짜·수정 대상·안내 문구 prop 변화만 동기화해요.
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const nextDefaults = initialEditEvent ? parseEventFormDefaults(initialEditEvent) : null;
    setEditingEvent(initialEditEvent ?? null);
    setTab(
      initialEditEvent
        ? 'add'
        : (initialTab ??
            (initialHour !== undefined && unscheduledCountRef.current === 0 ? 'add' : 'agenda')),
    );
    setAddKind(initialEditEvent ? 'event' : (initialAddKind ?? 'event'));
    setTaskHasTime(true);
    setDraftSteps([]);
    setInitialSuggestedSteps([]);
    setSubplanRec(null);
    setRecommendedForTitle('');
    setSubplanDirty(false);
    setNewStepText('');
    setDidTouchDuration(false);
    setAppliedDurationSuggestion(false);
    setFormDay(nextDefaults?.day ?? day);
    setTitle(nextDefaults?.title ?? '');
    setPreviewTagsOpen(false);
    setAllDay(
      initialEditEvent?.id.startsWith('card-event:') ? false : (nextDefaults?.allDay ?? false),
    );
    setAllDaySpanDays(nextDefaults?.allDaySpanDays ?? 1);
    setSelectedHour(nextDefaults?.startHour ?? initialHour ?? 9);
    setSelectedMinute(nextDefaults?.startMinute ?? 0);
    setDurationMinutes(nextDefaults?.durationMinutes ?? 60);
    setOpenPicker(null);
    setPendingDeleteEvent(null);
    setError('');
    setNotice(initialNotice ?? '');
    setOpenedAt(Date.now());
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [day, initialAddKind, initialEditEvent, initialHour, initialNotice, initialTab]);

  const isEditing = editingEvent !== null;
  const isEditingCardEvent = Boolean(editingEvent?.id.startsWith('card-event:'));
  const isTaskMode = !isEditing && addKind === 'task';
  const showTimeFields = isTaskMode ? taskHasTime : !allDay;

  const weekday = WEEKDAY_NAMES[new Date(`${day}T12:00:00+09:00`).getUTCDay()];
  const dayHeading = `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 ${weekday}요일`;
  const formWeekday = WEEKDAY_NAMES[new Date(`${formDay}T12:00:00+09:00`).getUTCDay()];
  const formDayLabel = `${Number(formDay.slice(5, 7))}월 ${Number(formDay.slice(8, 10))}일 ${formWeekday}요일`;
  const formDayEvents = useMemo(
    () => (formDay === day ? dayEvents : eventsOnDay(allKnownEvents, formDay)),
    [allKnownEvents, day, dayEvents, formDay],
  );
  const formDayTasks = useMemo(
    () =>
      formDay === day
        ? dayTasks
        : tasks.filter(
            (t) => t.status !== 'dismissed' && Boolean(t.startAt && dayKey(t.startAt) === formDay),
          ),
    [day, dayTasks, formDay, tasks],
  );
  const headerDayHeading = tab === 'add' ? formDayLabel : dayHeading;
  const headerEventCount = tab === 'add' ? formDayEvents.length : dayEvents.length;
  const headerTaskCount = tab === 'add' ? formDayTasks.length : dayTasks.length;
  const showInitialHourHint = initialHour !== undefined && (tab === 'agenda' || formDay === day);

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

  // 고른 시간이 다른 일정이나 시간 잡은 할 일과 겹치는지 (종일 일정과 수정 중인 자기 자신은 빼요)
  const overlapsOther = useMemo(() => {
    if (!showTimeFields) return false;
    const startMs = Date.parse(`${formDay}T${pad2(selectedHour)}:${pad2(selectedMinute)}:00+09:00`);
    if (!Number.isFinite(startMs)) return false;
    const startAt = new Date(startMs).toISOString();
    const endAt = new Date(startMs + durationMinutes * 60000).toISOString();
    return hasEventOverlap(startAt, endAt, formBusyItems, editingEvent?.id);
  }, [
    durationMinutes,
    editingEvent?.id,
    formBusyItems,
    formDay,
    selectedHour,
    selectedMinute,
    showTimeFields,
  ]);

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
      ...allKnownEvents.map((item) => ({ id: item.id, title: item.title })),
      ...tasks.map((item) => ({ id: item.id, title: item.title })),
    ],
    [allKnownEvents, tasks],
  );
  const {
    corpusFreq: resolvedCorpusFreq,
    byId: resolvedTagById,
    itemsWithTags,
  } = useResolvedCalendarTags(rawTagItems);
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

  const effectiveCorpusFreq = resolvedCorpusFreq.size > 0 ? resolvedCorpusFreq : corpusFreq;
  const [debouncedTitle, setDebouncedTitle] = useState(title);
  useEffect(() => {
    const clean = title.trim();
    const delay = clean.length < 2 ? 0 : 180;
    const timer = setTimeout(() => setDebouncedTitle(title), delay);
    return () => clearTimeout(timer);
  }, [title]);

  const autoPreviewTags = useMemo(
    () =>
      debouncedTitle.trim().length > 0
        ? extractAutoHashtags(debouncedTitle, {
            level: tagLevel,
            corpusFreq: effectiveCorpusFreq,
            preferredTags,
          })
        : [],
    [debouncedTitle, effectiveCorpusFreq, preferredTags, tagLevel],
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

  const manualPlannedMinutes = didTouchDuration ? durationMinutes : undefined;
  const baseDurationEstimate = useMemo(
    () =>
      estimateRealisticDuration(manualPlannedMinutes ?? 60, executionRecords, tasks, {
        targetTags: autoPreviewTags,
        itemTagsById,
        tagSimilarity,
        now: openedAt,
      }),
    [
      autoPreviewTags,
      executionRecords,
      itemTagsById,
      manualPlannedMinutes,
      openedAt,
      tagSimilarity,
      tasks,
    ],
  );

  const durationEstimate = useMemo(
    () => ({
      ...baseDurationEstimate,
      shouldSuggest:
        !appliedDurationSuggestion &&
        baseDurationEstimate.shouldSuggest &&
        Math.abs(baseDurationEstimate.predictedMinutes - durationMinutes) >= 15,
    }),
    [appliedDurationSuggestion, baseDurationEstimate, durationMinutes],
  );

  const subplanEpisodes = useSubplanEpisodes();
  const subplanVectorsVersion = useSubplanVectorsVersion();
  const selectedTimeBucket = taskHasTime ? hourToTimeBucket(selectedHour) : undefined;

  // 할 일 제목을 입력하면 250ms 디바운스 후 과거 이력 기반으로 세부 계획을 조용히 채워요.
  useEffect(() => {
    if (!isTaskMode || subplanDirty) return;
    let alive = true;
    const clean = title.trim();
    const delayMs = clean.length < 2 ? 0 : 250;
    const timer = setTimeout(() => {
      if (!alive) return;
      if (clean.length < 2) {
        setDraftSteps([]);
        setInitialSuggestedSteps([]);
        setSubplanRec(null);
        setRecommendedForTitle('');
        if (!didTouchDuration) setDurationMinutes(60);
        return;
      }
      const freshTags = extractAutoHashtags(clean, {
        level: tagLevel,
        corpusFreq: effectiveCorpusFreq,
        preferredTags,
      });
      const freshDurationEstimate = !didTouchDuration
        ? estimateRealisticDuration(60, executionRecords, tasks, {
            targetTags: freshTags,
            itemTagsById,
            tagSimilarity,
            now: openedAt,
          })
        : null;
      const confidentDurationEstimate = freshDurationEstimate?.confident
        ? freshDurationEstimate
        : null;
      const dayMidMs = Date.parse(`${formDay}T12:00:00+09:00`);
      const applyRecommendation = (rec: SubplanRecommendation) => {
        if (!alive) return;
        setDraftSteps(rec.steps);
        setInitialSuggestedSteps(rec.steps);
        setSubplanRec(rec);
        setRecommendedForTitle(clean);
        if (manualPlannedMinutes === undefined) {
          if (rec.decomposability === 'atomic') {
            setDurationMinutes(
              Math.max(15, Math.min(480, Math.round(rec.totalEstimatedMinutes / 5) * 5)),
            );
          } else if (rec.steps.length > 0 && rec.totalEstimatedMinutes >= 15) {
            setDurationMinutes(
              Math.max(15, Math.min(480, Math.round(rec.totalEstimatedMinutes / 5) * 5)),
            );
          }
        }
      };

      const rec = recommendSubplanForTask(
        {
          taskTitle: clean,
          tags: freshTags,
          plannedMinutes: manualPlannedMinutes,
          timeBucket: selectedTimeBucket,
          dayType: Number.isFinite(dayMidMs) ? getSeoulDayType(dayMidMs) : undefined,
        },
        {
          tagSimilarity,
          durationEstimate: confidentDurationEstimate,
          now: openedAt,
        },
      );
      applyRecommendation(rec);

      // 로컬 Model2Vec 벡터가 준비된 기기에서는 비동기 Tier-1 밀집 검색으로 조용히 정교화해요.
      if (subplanVectorsVersion > 0 && rec.decomposability !== 'atomic') {
        void embedSubplanQueryVector(clean, freshTags).then((queryVector) => {
          if (!alive || !queryVector) return;
          const denseRec = recommendSubplanForTask(
            {
              taskTitle: clean,
              tags: freshTags,
              plannedMinutes: manualPlannedMinutes,
              timeBucket: selectedTimeBucket,
              dayType: Number.isFinite(dayMidMs) ? getSeoulDayType(dayMidMs) : undefined,
            },
            {
              tagSimilarity,
              durationEstimate: confidentDurationEstimate,
              queryVector,
              now: openedAt,
            },
          );
          applyRecommendation(denseRec);
        });
      }
    }, delayMs);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [
    didTouchDuration,
    effectiveCorpusFreq,
    executionRecords,
    formDay,
    isTaskMode,
    itemTagsById,
    manualPlannedMinutes,
    openedAt,
    preferredTags,
    selectedTimeBucket,
    subplanDirty,
    subplanEpisodes,
    subplanVectorsVersion,
    tagLevel,
    tagSimilarity,
    tasks,
    title,
  ]);

  const addEventRecommendations = useMemo(() => {
    if (!showTimeFields || title.trim().length < 2) return [];
    const dayStartMs = Date.parse(`${formDay}T00:00:00+09:00`);
    const scanStart = Number.isFinite(dayStartMs) ? Math.min(openedAt, dayStartMs) : openedAt;
    const otherEvents = editingEvent
      ? allKnownEvents.filter((item) => item.id !== editingEvent.id)
      : allKnownEvents;
    return suggestSlotsAcrossDays([formDay], otherEvents, tasks, {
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
    allKnownEvents,
    autoPreviewTags,
    chronotypeProfile,
    durationMinutes,
    editingEvent,
    formDay,
    itemTagsById,
    openedAt,
    preferenceBonus,
    showTimeFields,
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

  function startEditEvent(ev: CalendarEvent) {
    const defaults = parseEventFormDefaults(ev);
    setEditingEvent(ev);
    setAddKind('event');
    setFormDay(defaults.day);
    setTitle(defaults.title);
    setAllDay(ev.id.startsWith('card-event:') ? false : defaults.allDay);
    setAllDaySpanDays(defaults.allDaySpanDays);
    setSelectedHour(defaults.startHour);
    setSelectedMinute(defaults.startMinute);
    setDurationMinutes(defaults.durationMinutes);
    setOpenPicker(null);
    setPreviewTagsOpen(false);
    setPendingDeleteEvent(null);
    setDraftSteps([]);
    setInitialSuggestedSteps([]);
    setSubplanRec(null);
    setRecommendedForTitle('');
    setSubplanDirty(false);
    setNewStepText('');
    setDidTouchDuration(false);
    setAppliedDurationSuggestion(false);
    setError('');
    setNotice('');
    setTab('add');
  }

  function resetToNewEvent(
    targetHour = initialHour ?? 9,
    targetDuration = 60,
    nextKind: AddKind = 'event',
    nextTaskHasTime = true,
  ) {
    setEditingEvent(null);
    setAddKind(nextKind);
    setTaskHasTime(nextTaskHasTime);
    setFormDay(day);
    setTitle('');
    setAllDay(false);
    setAllDaySpanDays(1);
    setSelectedHour(targetHour);
    setSelectedMinute(0);
    setDurationMinutes(targetDuration);
    setOpenPicker(null);
    setPreviewTagsOpen(false);
    setPendingDeleteEvent(null);
    setDraftSteps([]);
    setInitialSuggestedSteps([]);
    setSubplanRec(null);
    setRecommendedForTitle('');
    setSubplanDirty(false);
    setNewStepText('');
    setDidTouchDuration(false);
    setAppliedDurationSuggestion(false);
  }

  function syncTotalDurationFromSteps(steps: readonly SubplanStep[]) {
    if (didTouchDuration || steps.length === 0) return;
    const sum = steps.reduce((acc, s) => acc + s.estimatedMinutes, 0);
    if (sum >= 15) {
      setDurationMinutes(Math.max(15, Math.min(480, Math.round(sum / 5) * 5)));
    }
  }

  function handleToggleDraftStep(stepId: string) {
    setSubplanDirty(true);
    setDraftSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s)));
  }

  function handleEditDraftStepTitle(stepId: string, nextTitle: string) {
    setSubplanDirty(true);
    setDraftSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, title: nextTitle } : s)));
  }

  function handleBlurDraftStep(stepId: string) {
    setDraftSteps((prev) => {
      const target = prev.find((s) => s.id === stepId);
      if (!target || target.title.trim().length > 0) return prev;
      const next = prev.filter((s) => s.id !== stepId);
      syncTotalDurationFromSteps(next);
      return next;
    });
  }

  function handleCycleDraftStepMinutes(stepId: string) {
    setSubplanDirty(true);
    setDraftSteps((prev) => {
      const next = prev.map((s) =>
        s.id === stepId ? { ...s, estimatedMinutes: nextStepMinutes(s.estimatedMinutes) } : s,
      );
      syncTotalDurationFromSteps(next);
      return next;
    });
  }

  function handleRemoveDraftStep(stepId: string) {
    setSubplanDirty(true);
    setDraftSteps((prev) => {
      const next = prev.filter((s) => s.id !== stepId);
      syncTotalDurationFromSteps(next);
      return next;
    });
  }

  function handleAddDraftStep() {
    const cleaned = newStepText.trim();
    if (!cleaned) return;
    setSubplanDirty(true);
    setDraftSteps((prev) => {
      const next: SubplanStep[] = [
        ...prev,
        {
          id: `user-step-${Date.now()}-${prev.length}`,
          title: cleaned,
          canonicalTemplate: '',
          estimatedMinutes: 15,
          done: false,
          source: 'user',
        },
      ];
      syncTotalDurationFromSteps(next);
      return next;
    });
    setNewStepText('');
  }

  async function handleSaveTask() {
    Keyboard.dismiss();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('할 일 제목을 입력해 주세요.');
      return;
    }
    if (trimmed.length > MAX_EVENT_TITLE_LENGTH) {
      setError(`할 일 제목은 ${MAX_EVENT_TITLE_LENGTH}자 이하로 입력해 주세요.`);
      return;
    }
    setBusyId('save-event');
    setError('');
    setNotice('');
    try {
      // 250ms 디바운스 도중 바로 저장을 누른 경우에도 최신 제목 기준 추천을 동기 보정해요.
      const dayMidMs = Date.parse(`${formDay}T12:00:00+09:00`);
      let effectiveDraftSteps = draftSteps;
      let effectiveSuggestedSteps = initialSuggestedSteps;
      let effectiveRec = subplanRec;
      let effectiveDuration = durationMinutes;

      const freshSaveTags = extractAutoHashtags(trimmed, {
        level: tagLevel,
        corpusFreq: effectiveCorpusFreq,
        preferredTags,
      });

      if (!subplanDirty && trimmed.length >= 2 && recommendedForTitle !== trimmed) {
        const freshSaveDurationEstimate = !didTouchDuration
          ? estimateRealisticDuration(60, executionRecords, tasks, {
              targetTags: freshSaveTags,
              itemTagsById,
              tagSimilarity,
              now: openedAt,
            })
          : null;
        const freshRec = recommendSubplanForTask(
          {
            taskTitle: trimmed,
            tags: freshSaveTags,
            plannedMinutes: manualPlannedMinutes,
            timeBucket: selectedTimeBucket,
            dayType: Number.isFinite(dayMidMs) ? getSeoulDayType(dayMidMs) : undefined,
          },
          {
            tagSimilarity,
            durationEstimate: freshSaveDurationEstimate?.confident
              ? freshSaveDurationEstimate
              : null,
            now: openedAt,
          },
        );
        effectiveDraftSteps = freshRec.steps;
        effectiveSuggestedSteps = freshRec.steps;
        effectiveRec = freshRec;
        if (manualPlannedMinutes === undefined) {
          if (freshRec.decomposability === 'atomic') {
            effectiveDuration = Math.max(
              15,
              Math.min(480, Math.round(freshRec.totalEstimatedMinutes / 5) * 5),
            );
          } else if (freshRec.steps.length > 0 && freshRec.totalEstimatedMinutes >= 15) {
            effectiveDuration = Math.max(
              15,
              Math.min(480, Math.round(freshRec.totalEstimatedMinutes / 5) * 5),
            );
          }
        }
      }

      const pendingStepText = newStepText.trim();
      const combinedSteps: SubplanStep[] = pendingStepText
        ? [
            ...effectiveDraftSteps,
            {
              id: `user-step-${Date.now()}-${effectiveDraftSteps.length}`,
              title: pendingStepText,
              canonicalTemplate: '',
              estimatedMinutes: 15,
              done: false,
              source: 'user',
            },
          ]
        : effectiveDraftSteps;
      const cleanFinalSteps = combinedSteps.filter((s) => s.title.trim().length > 0);
      if (
        manualPlannedMinutes === undefined &&
        cleanFinalSteps.length > 0 &&
        (pendingStepText.length > 0 || cleanFinalSteps.length !== effectiveDraftSteps.length)
      ) {
        const stepSum = cleanFinalSteps.reduce((acc, s) => acc + s.estimatedMinutes, 0);
        if (stepSum >= 15) {
          effectiveDuration = Math.max(15, Math.min(480, Math.round(stepSum / 5) * 5));
        }
      }
      const startAt = taskHasTime
        ? new Date(
            `${formDay}T${pad2(selectedHour)}:${pad2(selectedMinute)}:00+09:00`,
          ).toISOString()
        : undefined;
      const endAt =
        taskHasTime && startAt
          ? new Date(Date.parse(startAt) + effectiveDuration * 60000).toISOString()
          : undefined;
      const dueAt = !taskHasTime ? new Date(`${formDay}T23:59:00+09:00`).toISOString() : undefined;

      const savedTargetDay = formDay;
      const savedCard = await saveCalendarTask({
        title: trimmed,
        startAt,
        endAt,
        dueAt,
        tags: freshSaveTags,
      });

      if (cleanFinalSteps.length > 0 || effectiveSuggestedSteps.length > 0) {
        await saveTaskSubplanWithLearning({
          taskId: savedCard.id,
          taskTitle: savedCard.title,
          tags: savedCard.tags ?? freshSaveTags,
          plannedMinutes: effectiveDuration,
          timeBucket: selectedTimeBucket,
          dayType: Number.isFinite(dayMidMs) ? getSeoulDayType(dayMidMs) : undefined,
          suggestedSteps: effectiveSuggestedSteps,
          finalSteps: cleanFinalSteps,
          recommendation: effectiveRec,
        });
      }

      if (taskHasTime && startAt) {
        void recordSlotChoiceFeedback({
          tags: savedCard.tags ?? freshSaveTags,
          chosenStartAt: startAt,
          topRecommendedStartAt: addEventRecommendations[0]?.startAt,
        });
      }

      resetToNewEvent();
      const savedMessage =
        cleanFinalSteps.length > 0
          ? `할 일과 세부 계획 ${cleanFinalSteps.length}단계를 저장했어요.`
          : '할 일을 저장했어요.';
      if (savedTargetDay !== day) {
        onChangeDay(savedTargetDay, savedMessage);
        return;
      }
      setNotice(savedMessage);
      setTab('agenda');
    } catch (err) {
      setError(err instanceof Error ? err.message : '할 일을 저장하지 못했어요.');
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
      setPendingDeleteEvent(null);
      if (editingEvent?.id === eventId) {
        resetToNewEvent();
        setTab('agenda');
      }
      setNotice('일정을 삭제했어요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '일정을 삭제하지 못했어요.');
    } finally {
      setBusyId('');
    }
  }

  async function handleSaveEvent() {
    Keyboard.dismiss();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('일정 제목을 입력해 주세요.');
      return;
    }
    if (trimmed.length > MAX_EVENT_TITLE_LENGTH) {
      setError(`일정 제목은 ${MAX_EVENT_TITLE_LENGTH}자 이하로 입력해 주세요.`);
      return;
    }
    setBusyId('save-event');
    setError('');
    setNotice('');
    try {
      const effectiveAllDay = isEditingCardEvent ? false : allDay;
      const startAt = effectiveAllDay
        ? new Date(`${formDay}T00:00:00+09:00`).toISOString()
        : new Date(
            `${formDay}T${pad2(selectedHour)}:${pad2(selectedMinute)}:00+09:00`,
          ).toISOString();
      const endAt = effectiveAllDay
        ? new Date(`${shiftDay(formDay, allDaySpanDays)}T00:00:00+09:00`).toISOString()
        : new Date(Date.parse(startAt) + durationMinutes * 60000).toISOString();
      const savedTargetDay = formDay;
      const wasEditing = editingEvent !== null;
      await saveCalendarEvent({
        id: editingEvent?.id ?? `local-${Date.now()}`,
        calendarId: editingEvent?.calendarId ?? '내 캘린더',
        title: trimmed,
        startAt,
        endAt,
        allDay: effectiveAllDay,
        timezone: editingEvent?.timezone ?? TIMEZONE,
        source: editingEvent?.source ?? 'google',
      });
      if (!effectiveAllDay) {
        const freshEventTags = extractAutoHashtags(trimmed, {
          level: tagLevel,
          corpusFreq: effectiveCorpusFreq,
          preferredTags,
        });
        void recordSlotChoiceFeedback({
          tags: freshEventTags,
          chosenStartAt: startAt,
          topRecommendedStartAt: addEventRecommendations[0]?.startAt,
        });
      }
      resetToNewEvent();
      const savedMessage = wasEditing ? '일정을 수정했어요.' : '새 일정을 저장했어요.';
      if (savedTargetDay !== day) {
        onChangeDay(savedTargetDay, savedMessage);
        return;
      }
      setNotice(savedMessage);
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
  const addTabLabel = isEditing ? '일정 수정' : '추가';
  const totalDraftStepMinutes = draftSteps.reduce((acc, s) => acc + s.estimatedMinutes, 0);
  const subplanDurationLabel =
    draftSteps.length > 0
      ? `${draftSteps.length}단계, ${durationLabel(totalDraftStepMinutes)}`
      : '';
  const subplanProvenanceCaption =
    draftSteps.length > 0 && !subplanDirty && subplanRec?.provenanceLabel
      ? subplanRec.provenanceLabel
      : '';

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
        className="flex-1 justify-end"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="날짜 상세 시트 닫기"
          onPress={onClose}
          className="absolute inset-0"
        >
          <Scrim />
        </Pressable>

        <BottomSheet className="mx-auto max-h-[90%] w-full max-w-[640px] overflow-hidden">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="이전 날"
                onPress={() => {
                  setPendingDeleteEvent(null);
                  setError('');
                  setNotice('');
                  if (tab === 'add') {
                    setFormDay((prev) => shiftDay(prev, -1));
                  } else {
                    onChangeDay(shiftDay(day, -1));
                  }
                }}
                className="h-9 w-9 items-center justify-center rounded-full bg-muted active:bg-accent"
              >
                <Icon as={ChevronLeftIcon} size={18} className="text-foreground" />
              </Pressable>
              <View className="px-1.5">
                <Text
                  accessibilityRole="header"
                  className="text-lg font-bold text-popover-foreground"
                >
                  {headerDayHeading}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {showInitialHourHint
                    ? `선택한 시간 ${pad2(initialHour)}:00`
                    : `일정 ${headerEventCount}개, 할 일 ${headerTaskCount}개`}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="다음 날"
                onPress={() => {
                  setPendingDeleteEvent(null);
                  setError('');
                  setNotice('');
                  if (tab === 'add') {
                    setFormDay((prev) => shiftDay(prev, 1));
                  } else {
                    onChangeDay(shiftDay(day, 1));
                  }
                }}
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
              if (nextLabel === agendaTabLabel) {
                resetToNewEvent();
                setTab('agenda');
              } else {
                setPendingDeleteEvent(null);
                setTab('add');
              }
              setError('');
              setNotice('');
            }}
          />

          {tab === 'agenda' && !!error && (
            <View className="rounded-lg bg-destructive/10 px-3.5 py-2.5">
              <Text accessibilityRole="alert" className="text-xs font-semibold text-destructive">
                {error}
              </Text>
            </View>
          )}

          {pendingDeleteEvent ? (
            <View
              accessibilityRole="alert"
              className="gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3"
            >
              <View className="gap-0.5">
                <Text className="text-sm font-bold text-destructive">이 일정을 삭제할까요?</Text>
                <Text numberOfLines={1} className="text-xs text-foreground">
                  {splitTitleAndTags(pendingDeleteEvent.title).cleanTitle}
                </Text>
              </View>
              <View className="flex-row justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === pendingDeleteEvent.id}
                  onPress={() => setPendingDeleteEvent(null)}
                >
                  <Text>취소</Text>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busyId === pendingDeleteEvent.id}
                  onPress={() => void handleDeleteEvent(pendingDeleteEvent.id)}
                >
                  <Text>{busyId === pendingDeleteEvent.id ? '삭제 중' : '삭제'}</Text>
                </Button>
              </View>
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            className="min-h-0 shrink"
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 pb-2"
          >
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
                          resetToNewEvent(initialHour, 60);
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
                            resetToNewEvent(
                              range.start,
                              Math.min(60, (range.end - range.start) * 60),
                            );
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
                          const timeText = ev.allDay
                            ? '종일'
                            : formatTimeRangeLabel(ev.startAt, ev.endAt) || '시간 미정';
                          const metaText = `${timeText}, ${calLabel}`;
                          return (
                            <View key={entry.key} className="gap-1.5">
                              <View className="flex-row items-center gap-1.5">
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`${cleanTitle} 수정`}
                                  onPress={() => startEditEvent(ev)}
                                  className="flex-1 active:opacity-80"
                                >
                                  <EventBlock
                                    account={ev.calendarId === '노트 일정' ? 2 : 1}
                                    title={cleanTitle}
                                    meta={metaText}
                                  />
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`${cleanTitle} 편집`}
                                  disabled={busyId === ev.id}
                                  onPress={() => startEditEvent(ev)}
                                  hitSlop={4}
                                  className="h-10 w-10 items-center justify-center rounded-md active:bg-muted"
                                >
                                  <Icon
                                    as={PencilLineIcon}
                                    size={16}
                                    className="text-muted-foreground"
                                  />
                                </Pressable>
                                {canDelete ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${cleanTitle} 삭제`}
                                    disabled={busyId === ev.id}
                                    onPress={() => {
                                      setError('');
                                      setNotice('');
                                      setPendingDeleteEvent(ev);
                                    }}
                                    hitSlop={4}
                                    className="h-10 w-10 items-center justify-center rounded-md active:bg-muted"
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
                          formatTimeRangeLabel(task.startAt, task.endAt) || '시간 미정';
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
                              <TaskSubplanDisclosure taskId={task.id} indent="rail" />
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
                  <DaySectionTitle
                    label="시간 안 잡은 할 일"
                    count={unscheduled.length}
                    action="추가"
                    onAction={() => {
                      resetToNewEvent(initialHour ?? 9, 60, 'task', false);
                      setTab('add');
                    }}
                  />

                  {unscheduled.length === 0 ? (
                    <Text className="py-1 text-xs text-muted-foreground">
                      모든 할 일에 시간이 잡혀 있어요.
                    </Text>
                  ) : (
                    unscheduled.map((task, idx) => {
                      const { cleanTitle } = splitTitleAndTags(task.title);
                      const isBusy = busyId === task.id;
                      const dueDay = task.dueAt ? dayKey(task.dueAt) : '';
                      const dueTime = task.dueAt ? timeLabel(task.dueAt) : '';
                      const dueText = dueDay
                        ? `마감 ${dueDay.slice(5)}${dueTime ? ` ${dueTime}` : ''}`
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
                            <TaskSubplanDisclosure taskId={task.id} indent="rail" />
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
                {!isEditing ? (
                  <View accessibilityRole="tablist" className="flex-row rounded-lg bg-muted p-0.5">
                    {(['event', 'task'] as const).map((kind) => {
                      const active = addKind === kind;
                      return (
                        <Pressable
                          key={kind}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: active }}
                          onPress={() => {
                            setAddKind(kind);
                            setError('');
                            setOpenPicker(null);
                          }}
                          className={`min-h-[40px] flex-1 items-center justify-center rounded-md ${
                            active ? 'bg-background shadow-sm shadow-black/10' : ''
                          }`}
                        >
                          <Text
                            className={`text-xs ${
                              active
                                ? 'font-bold text-foreground'
                                : 'font-medium text-muted-foreground'
                            }`}
                          >
                            {kind === 'event' ? '일정' : '할 일'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <View className="gap-1.5">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-xs font-bold text-muted-foreground">
                      {isTaskMode ? '할 일 제목' : '일정 제목'}
                    </Text>
                    {title.length >= 160 && (
                      <Text className="text-[11px] text-muted-foreground">
                        {title.length}/{MAX_EVENT_TITLE_LENGTH}
                      </Text>
                    )}
                  </View>
                  <Input
                    value={title}
                    maxLength={MAX_EVENT_TITLE_LENGTH}
                    returnKeyType="done"
                    onSubmitEditing={() => Keyboard.dismiss()}
                    onChangeText={(text) => {
                      setTitle(text);
                      if (!didTouchDuration) setAppliedDurationSuggestion(false);
                      if (error) setError('');
                      if (isTaskMode && subplanDirty) {
                        const hasUserModifiedStep = draftSteps.some(
                          (s) =>
                            s.source === 'user' ||
                            (Boolean(s.suggestedOriginalTitle) &&
                              s.title.trim() !== s.suggestedOriginalTitle!.trim()),
                        );
                        const cleanNext = text.trim();
                        if (!hasUserModifiedStep && recommendedForTitle.length >= 2) {
                          if (cleanNext.length < 2) {
                            setSubplanDirty(false);
                          } else if (cleanNext.length >= 4) {
                            const prevToks = new Set(
                              recommendedForTitle
                                .toLowerCase()
                                .split(/[^0-9a-z가-힣]+/)
                                .filter((w) => w.length >= 2),
                            );
                            const nextToks = cleanNext
                              .toLowerCase()
                              .split(/[^0-9a-z가-힣]+/)
                              .filter((w) => w.length >= 2);
                            if (
                              prevToks.size > 0 &&
                              nextToks.length >= 2 &&
                              !nextToks.some((w) => prevToks.has(w))
                            ) {
                              // 완전히 다른 할 일로 제목을 바꿨을 때 이전 할 일의 편집 단계가 오염되는 것을 막아요.
                              setSubplanDirty(false);
                            }
                          }
                        }
                      }
                    }}
                    placeholder={
                      isTaskMode ? '예: 결제 모듈 API 명세서 작성' : '예: 주간 백엔드 API 명세 회의'
                    }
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

                {isTaskMode ? (
                  <View className="gap-1.5">
                    <View className="gap-0.5">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className="shrink-0 text-xs font-bold text-muted-foreground">
                          세부 계획
                        </Text>
                        {subplanDurationLabel ? (
                          <Text className="text-xs font-medium text-muted-foreground">
                            {subplanDurationLabel}
                          </Text>
                        ) : null}
                      </View>
                      {subplanProvenanceCaption ? (
                        <Text numberOfLines={1} className="text-[11px] text-muted-foreground">
                          {subplanProvenanceCaption}
                        </Text>
                      ) : null}
                    </View>
                    <View className="border-y border-border">
                      {draftSteps.map((step, index) => (
                        <View key={step.id}>
                          {index > 0 ? <View className="h-px bg-border" /> : null}
                          <View className="min-h-[44px] flex-row items-center gap-1 py-0.5">
                            <Pressable
                              accessibilityRole="checkbox"
                              accessibilityLabel={`${step.title} ${step.done ? '완료 취소' : '완료 표시'}`}
                              accessibilityState={{ checked: step.done }}
                              onPress={() => handleToggleDraftStep(step.id)}
                              className="-ml-2 h-10 w-10 items-center justify-center active:opacity-70"
                            >
                              <View
                                className={`h-[18px] w-[18px] items-center justify-center rounded border ${
                                  step.done
                                    ? 'border-primary bg-primary'
                                    : 'border-input bg-background'
                                }`}
                              >
                                {step.done ? (
                                  <Icon
                                    as={CheckIcon}
                                    size={12}
                                    className="text-primary-foreground"
                                  />
                                ) : null}
                              </View>
                            </Pressable>
                            <TextInput
                              value={step.title}
                              onChangeText={(next) => handleEditDraftStepTitle(step.id, next)}
                              onBlur={() => handleBlurDraftStep(step.id)}
                              maxLength={120}
                              returnKeyType="done"
                              accessibilityLabel={`세부 계획 ${index + 1}단계`}
                              className={`min-w-0 flex-1 py-1 text-[14px] web:outline-none ${
                                step.done ? 'text-muted-foreground line-through' : 'text-foreground'
                              }`}
                            />
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`${step.title} 예상 시간 ${step.estimatedMinutes}분 변경`}
                              onPress={() => handleCycleDraftStepMinutes(step.id)}
                              className="min-h-[40px] min-w-[40px] items-center justify-center px-1.5 active:opacity-70"
                            >
                              <Text className="text-xs tabular-nums text-muted-foreground">
                                {step.estimatedMinutes}분
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`${step.title} 단계 삭제`}
                              onPress={() => handleRemoveDraftStep(step.id)}
                              className="h-10 w-10 items-center justify-center active:opacity-70"
                            >
                              <Icon as={XIcon} size={14} className="text-muted-foreground" />
                            </Pressable>
                          </View>
                        </View>
                      ))}
                      {draftSteps.length > 0 ? <View className="h-px bg-border" /> : null}
                      <View className="min-h-[44px] flex-row items-center gap-2 py-0.5">
                        <Icon as={PlusIcon} size={15} className="text-muted-foreground" />
                        <TextInput
                          value={newStepText}
                          onChangeText={setNewStepText}
                          onSubmitEditing={handleAddDraftStep}
                          placeholder="단계 추가"
                          maxLength={120}
                          returnKeyType="done"
                          accessibilityLabel="세부 계획 단계 추가"
                          className="min-w-0 flex-1 py-1 text-[14px] text-foreground placeholder:text-muted-foreground web:outline-none"
                        />
                        {newStepText.trim().length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="세부 계획 단계 추가"
                            onPress={handleAddDraftStep}
                            className="min-h-[40px] min-w-[40px] items-center justify-center px-2 active:opacity-70"
                          >
                            <Text className="text-xs font-semibold text-primary">추가</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>
                ) : null}

                <View className="h-12 flex-row items-center justify-between border-y border-border">
                  <Text className="text-[15px] text-foreground">날짜</Text>
                  <View className="flex-row items-center gap-1.5">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="일정 날짜 하루 전"
                      onPress={() => setFormDay((prev) => shiftDay(prev, -1))}
                      hitSlop={6}
                      className="h-9 w-9 items-center justify-center rounded-md bg-muted active:bg-accent"
                    >
                      <Icon as={ChevronLeftIcon} size={16} className="text-foreground" />
                    </Pressable>
                    <Text className="min-w-[116px] text-center text-sm font-semibold text-foreground">
                      {formDayLabel}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="일정 날짜 하루 뒤"
                      onPress={() => setFormDay((prev) => shiftDay(prev, 1))}
                      hitSlop={6}
                      className="h-9 w-9 items-center justify-center rounded-md bg-muted active:bg-accent"
                    >
                      <Icon as={ChevronRightIcon} size={16} className="text-foreground" />
                    </Pressable>
                  </View>
                </View>

                {isTaskMode ? (
                  <View className="gap-1">
                    <View className="h-12 flex-row items-center justify-between">
                      <Text className="text-[15px] text-foreground">시간 지정</Text>
                      <Switch
                        accessibilityLabel="시간 지정"
                        hitSlop={10}
                        checked={taskHasTime}
                        onCheckedChange={(next) => {
                          setTaskHasTime(next);
                          setOpenPicker(null);
                        }}
                      />
                    </View>
                    {!taskHasTime ? (
                      <Text className="text-xs text-muted-foreground">
                        {formDayLabel} 마감, 시간 미정으로 저장해요.
                      </Text>
                    ) : null}
                  </View>
                ) : isEditingCardEvent ? (
                  <Text className="text-xs text-muted-foreground">
                    메모에서 가져온 일정은 시간을 지정해 수정해요.
                  </Text>
                ) : (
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
                )}

                {showTimeFields && (
                  <>
                    {addEventRecommendations.length > 0 && (
                      <View className="gap-1.5">
                        <View className="flex-row items-center gap-1.5">
                          <Icon as={SparklesIcon} size={13} className="text-ai" />
                          <Text className="text-xs font-bold text-ai">
                            {formDay !== day
                              ? `맞춤 시간 추천 (${formDayLabel})`
                              : '맞춤 시간 추천'}
                          </Text>
                        </View>
                        <View className="flex-row flex-wrap gap-1.5">
                          {addEventRecommendations.map((slot) => {
                            const startLabel = timeLabel(slot.startAt);
                            const timeMatch = /^(\d{2}):(\d{2})$/.exec(startLabel);
                            const recHour = timeMatch ? Number(timeMatch[1]) : NaN;
                            const recMin = timeMatch ? Number(timeMatch[2]) : NaN;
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
                          {
                            (
                              addEventRecommendations.find((slot) => {
                                const match = /^(\d{2}):(\d{2})$/.exec(timeLabel(slot.startAt));
                                return (
                                  Boolean(match) &&
                                  selectedHour === Number(match![1]) &&
                                  selectedMinute === Number(match![2])
                                );
                              }) ?? addEventRecommendations[0]
                            ).reason
                          }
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
                            minutes={endMinutes % (24 * 60)}
                            onChange={(m) => {
                              setDidTouchDuration(true);
                              setAppliedDurationSuggestion(false);
                              setDurationMinutes(resolveEndDurationMinutes(startMinutes, m));
                            }}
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
                          onPress={() => {
                            setDidTouchDuration(true);
                            setAppliedDurationSuggestion(true);
                            setDurationMinutes(durationEstimate.predictedMinutes);
                          }}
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

          {tab === 'add' && !!error && (
            <View className="rounded-lg bg-destructive/10 px-3.5 py-2.5">
              <Text accessibilityRole="alert" className="text-xs font-semibold text-destructive">
                {error}
              </Text>
            </View>
          )}

          {tab === 'add' ? (
            <View className="flex-row items-center gap-2 border-t border-border pt-3">
              {isEditing ? (
                <>
                  {!isEditingCardEvent && editingEvent ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="일정 삭제"
                      disabled={busyId === editingEvent.id || busyId === 'save-event'}
                      onPress={() => {
                        Keyboard.dismiss();
                        setError('');
                        setNotice('');
                        setPendingDeleteEvent(editingEvent);
                      }}
                      className="h-11 w-11 items-center justify-center rounded-md border border-border active:bg-muted"
                    >
                      <Icon as={Trash2Icon} size={18} className="text-destructive" />
                    </Pressable>
                  ) : null}
                  <Button
                    size="lg"
                    variant="outline"
                    disabled={busyId === 'save-event'}
                    onPress={() => {
                      resetToNewEvent();
                      setTab('agenda');
                      setError('');
                      setNotice('');
                    }}
                  >
                    <Text>취소</Text>
                  </Button>
                </>
              ) : null}
              <View className="flex-1">
                <Button
                  size="lg"
                  disabled={busyId === 'save-event'}
                  onPress={() => void (isTaskMode ? handleSaveTask() : handleSaveEvent())}
                >
                  <Text>
                    {busyId === 'save-event'
                      ? '저장 중'
                      : isEditing
                        ? '수정 저장'
                        : isTaskMode
                          ? '할 일 저장'
                          : '일정 저장'}
                  </Text>
                </Button>
              </View>
            </View>
          ) : null}
          {/* 갤럭시 아래 버튼 줄에 저장 버튼이 가려지지 않게 그만큼 띄워요 */}
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}
