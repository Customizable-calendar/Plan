import type { CalendarEvent, Card } from '@noteapp/shared';
import {
  DualHandle,
  Fab,
  Icon,
  MonthGrid,
  SegmentTabs,
  SyncBanner,
  Text,
  WeekStrip,
  type Account,
  type MonthDay,
  type MonthEvent,
  type WeekDay,
} from '@noteapp/ui';
import { router, useFocusEffect } from 'expo-router';
import {
  CalendarPlusIcon,
  CheckSquareIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HashIcon,
  MicIcon,
  PencilLineIcon,
  PlusIcon,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type LayoutChangeEvent,
  PanResponder,
  type PanResponderGestureState,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDevMode } from '@/lib/dev-mode';

import { CalendarDayList } from './CalendarDayList';
import { CalendarDaySheet } from './CalendarDaySheet';
import { CalendarQuickMenu } from './CalendarQuickMenu';
import { CalendarTimeline } from './CalendarTimeline';
import { HashtagGraphSheet } from './HashtagGraphSheet';
import { TimeCandidates } from './TimeCandidates';
import { confirmTask, loadCalendar, refreshCalendar, useCalendar } from './data';
import { recordQuickTaskDone, useExecutionRecords } from './executionStore';
import {
  resetCalendarTestMode,
  setCalendarTestMode,
  toggleCalendarTestMode,
  useCalendarTestMode,
} from './testMode';
import {
  dayKey,
  eventsOnDay,
  groupEventsByDay,
  shiftDay,
  shiftMonth,
  splitTitleAndTags,
  weekDays,
} from './model';

type LayoutMode = 'dual' | 'day' | 'month';
type ContentTab = '목록' | '시간표';
type TimelineSpan = 'day' | 'week';

const NEXT_LAYOUT: Record<LayoutMode, LayoutMode> = {
  month: 'dual',
  dual: 'day',
  day: 'month',
};

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;
const EMPTY_EVENTS: CalendarEvent[] = [];
const EMPTY_TASKS: Card[] = [];

const HANDLE_HEIGHT = 24;
const MONTH_HEADER_HEIGHT = 24;
const COMPACT_ROW_HEIGHT = 45;
const MONTH_TOP_PAD = 12;
const EXPAND_GRID_EXTRA_PX = 64;
const DRAG_THRESHOLD_PX = 5;
// 이만큼만 끌어도(또는 빠르게 튕겨도) 다음 단계까지 한 번에 가요. 덜 끌면 제자리로 돌아와요.
const SNAP_MIN_DRAG_PX = 14;
const SNAP_MIN_VELOCITY = 0.25;
// 다음 단계를 이만큼 넘겨 끌면 그다음 단계까지 가요 (하루만 보기에서 달력만 보기로 한 번에).
const SNAP_SKIP_PX = 48;
const SNAP_DURATION_MS = 240;
// 손잡이가 아닌 곳에서는 세로로 이만큼 움직여야 높이 조절로 봐요. 가로 넘기기와 누르기를 방해하지 않게요.
const AREA_DRAG_START_PX = 8;
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const MemoMonthGrid = memo(MonthGrid);

/** MonthGrid 헤더(일~토)에 맞춰 일요일 시작 주간 배열을 만들어요. */
function buildSundayMonthWeeks(monthStart: string): string[][] {
  const nextMonth = shiftMonth(monthStart, 1);
  const firstDow = new Date(`${monthStart}T12:00:00+09:00`).getUTCDay();
  const gridStart = shiftDay(monthStart, -firstDow);
  return Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => shiftDay(gridStart, w * 7 + d)),
  ).filter((w) => w[0] < nextMonth);
}

/** 가로보다 세로로 뚜렷하게 끈 경우만 높이 조절로 봐요. */
function isVerticalDrag(g: PanResponderGestureState) {
  return Math.abs(g.dy) > AREA_DRAG_START_PX && Math.abs(g.dy) > Math.abs(g.dx) * 1.5;
}

function createSplitPanResponder({
  restingTopHeight,
  dualHeight,
  usableHeight,
  splitYAnim,
  onTapCycle,
  onSnapDay,
  onSnapMonth,
  onSnapDual,
  onCancel,
  shouldCapture,
}: {
  restingTopHeight: number;
  /** 반반일 때 달력 높이. 멈추는 자리는 0(하루만), 이 값(반반), usableHeight(달력만) 세 곳뿐이에요 */
  dualHeight: number;
  usableHeight: number;
  splitYAnim: Animated.Value;
  onTapCycle: () => void;
  onSnapDay: () => void;
  onSnapMonth: (usable: number) => void;
  onSnapDual: (targetY: number) => void;
  onCancel: () => void;
  /**
   * 손잡이가 아닌 넓은 영역(달력, 목록)에 붙일 때만 넘겨요.
   * 세로로 끌기 시작했을 때만 잡아서, 안쪽의 누르기와 가로 넘기기는 그대로 둬요.
   */
  shouldCapture?: (g: PanResponderGestureState) => boolean;
}) {
  let maxAbsDy = 0;
  let dragStartY = restingTopHeight;
  // 넓은 영역은 조금 움직인 뒤에야 잡혀요. 그만큼을 빼야 잡는 순간 화면이 툭 튀지 않아요.
  let grantDy = 0;
  const area = !!shouldCapture;
  const clamp = (y: number) => Math.max(0, Math.min(usableHeight, y));
  return PanResponder.create({
    onStartShouldSetPanResponder: () => !area,
    onMoveShouldSetPanResponder: () => !area,
    onMoveShouldSetPanResponderCapture: (_, g) => (shouldCapture ? shouldCapture(g) : false),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (_, g) => {
      maxAbsDy = 0;
      grantDy = g.dy;
      dragStartY = restingTopHeight;
      splitYAnim.stopAnimation((val) => {
        if (typeof val === 'number') dragStartY = val;
      });
    },
    onPanResponderMove: (_, g) => {
      const moved = g.dy - grantDy;
      const absDy = Math.abs(moved);
      if (absDy > maxAbsDy) maxAbsDy = absDy;
      if (!area && maxAbsDy < DRAG_THRESHOLD_PX) return;
      splitYAnim.setValue(clamp(dragStartY + moved));
    },
    onPanResponderRelease: (_, g) => {
      const moved = g.dy - grantDy;
      if (!area && maxAbsDy < DRAG_THRESHOLD_PX) {
        onTapCycle(); // 손잡이는 누르면 보기를 바꿔요
        return;
      }
      // 살짝만 끌어도 끈 방향의 다음 단계까지 한 번에 가요.
      const down = moved > 0 || (moved === 0 && g.vy > 0);
      const farEnough = Math.abs(moved) >= SNAP_MIN_DRAG_PX || Math.abs(g.vy) >= SNAP_MIN_VELOCITY;
      if (!farEnough) {
        onCancel();
        return;
      }
      const stops = [0, dualHeight, usableHeight];
      const finalY = clamp(dragStartY + moved);
      // 끌기 시작한 자리에서 끈 방향으로 처음 만나는 단계
      const ahead = down
        ? stops.filter((y) => y > dragStartY + 1)
        : stops.filter((y) => y < dragStartY - 1).reverse();
      if (!ahead.length) {
        onCancel();
        return;
      }
      // 그 단계를 넉넉히 넘겨 끌었으면 그다음 단계까지
      let target = ahead[0];
      if (
        ahead.length > 1 &&
        (down ? finalY > target + SNAP_SKIP_PX : finalY < target - SNAP_SKIP_PX)
      ) {
        target = ahead[1];
      }
      if (target <= 0) onSnapDay();
      else if (target >= usableHeight) onSnapMonth(usableHeight);
      else onSnapDual(target);
    },
    onPanResponderTerminate: () => {
      onCancel();
    },
  });
}

export function CalendarScreen() {
  const insets = useSafeAreaInsets();
  const { events, tasks, loading, error } = useCalendar();
  useFocusEffect(
    useCallback(() => {
      void refreshCalendar();
    }, []),
  );

  const today = useMemo(() => dayKey(new Date()), []);
  const [day, setDay] = useState(() => dayKey(new Date()));
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('dual');
  const [splitHeight, setSplitHeight] = useState(0);
  const [splitRatio, setSplitRatio] = useState<number | null>(null);
  const [contentTab, setContentTab] = useState<ContentTab>('목록');
  const [timelineSpan, setTimelineSpan] = useState<TimelineSpan>('day');
  const [fullDay, setFullDay] = useState(false);
  const devMode = useDevMode();
  const testMode = useCalendarTestMode();
  const executionRecords = useExecutionRecords();
  const checkedTaskIds = useMemo(() => {
    const latestByCard = new Map<string, string>();
    for (const rec of executionRecords) {
      if (!latestByCard.has(rec.cardId)) {
        latestByCard.set(rec.cardId, rec.result);
      }
    }
    const doneSet = new Set<string>();
    for (const [cardId, result] of latestByCard.entries()) {
      if (result === 'done') doneSet.add(cardId);
    }
    return doneSet;
  }, [executionRecords]);
  const [quickMenuDay, setQuickMenuDay] = useState<string>();
  const [sheetTarget, setSheetTarget] = useState<{
    day: string;
    initialHour?: number;
    initialTab?: 'agenda' | 'add';
    editEvent?: CalendarEvent;
    notice?: string;
  }>();
  const [candidateTask, setCandidateTask] = useState<Card>();
  const [showHashtags, setShowHashtags] = useState(false);
  const [graphFocusTag, setGraphFocusTag] = useState<string>();

  const month = day.slice(0, 7);
  const monthStart = `${month}-01`;
  const yearNum = Number(day.slice(0, 4));
  const monthNum = Number(day.slice(5, 7));

  const monthWeeks = useMemo(() => buildSundayMonthWeeks(monthStart), [monthStart]);
  const currentWeekDays = useMemo(() => weekDays(day), [day]);

  const usableHeight = Math.max(240, (splitHeight > 0 ? splitHeight : 664) - HANDLE_HEIGHT);
  const compactCalendarHeight =
    MONTH_HEADER_HEIGHT + monthWeeks.length * COMPACT_ROW_HEIGHT + MONTH_TOP_PAD;
  const defaultDualHeight = Math.min(compactCalendarHeight, Math.round(usableHeight * 0.65));
  const restingTopHeight =
    layoutMode === 'day'
      ? 0
      : layoutMode === 'month'
        ? usableHeight
        : splitRatio !== null
          ? Math.round(Math.min(usableHeight, Math.max(0, splitRatio * usableHeight)))
          : defaultDualHeight;
  const isCompactGrid =
    layoutMode !== 'month' && restingTopHeight < compactCalendarHeight + EXPAND_GRID_EXTRA_PX;

  const [splitYAnim] = useState(() => new Animated.Value(0));
  const hasMeasuredSplitRef = useRef(false);
  const layoutModeRef = useRef<LayoutMode>(layoutMode);
  // 아래 목록을 얼마나 내렸는지, 달력이 화면보다 긴지. 끌기를 잡을지 정할 때 봐요.
  const listScrollYRef = useRef(0);
  const monthViewportRef = useRef(0);
  const monthContentRef = useRef(0);

  // 지금 어디로 움직이는 중인지. 같은 자리로 또 시작하면 움직임이 끊겨 보여서 건너뛰어요.
  const animateSplitTo = useCallback(
    (toValue: number, immediate = false) => {
      splitYAnim.stopAnimation();
      if (immediate) {
        splitYAnim.setValue(toValue);
        return;
      }
      // 튕기지 않고 일정하게 감속해요. 스프링보다 끝이 덜 흔들려요.
      Animated.timing(splitYAnim, {
        toValue,
        duration: SNAP_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    },
    [splitYAnim],
  );

  useEffect(() => {
    layoutModeRef.current = layoutMode;
    if (!hasMeasuredSplitRef.current) {
      splitYAnim.setValue(restingTopHeight);
      if (splitHeight > 0) {
        hasMeasuredSplitRef.current = true;
      }
      return;
    }
    animateSplitTo(restingTopHeight);
  }, [animateSplitTo, layoutMode, restingTopHeight, splitHeight, splitYAnim]);

  const handleTapCycle = useCallback(() => {
    setSplitRatio(null);
    setLayoutMode((m) => NEXT_LAYOUT[m]);
  }, []);

  // 보기가 바뀌면 위 useEffect가 새 자리로 한 번만 움직여요. 여기서도 움직이면 두 번 시작돼서 끊겨 보여요.
  // 같은 보기로 돌아올 때(덜 끌었을 때)만 여기서 직접 제자리로 보내요.
  const handleSnapDay = useCallback(() => {
    if (layoutMode === 'day') animateSplitTo(0);
    else setLayoutMode('day');
    setSplitRatio(null);
  }, [animateSplitTo, layoutMode]);

  const handleSnapMonth = useCallback(
    (usable: number) => {
      if (layoutMode === 'month') animateSplitTo(usable);
      else setLayoutMode('month');
      setSplitRatio(null);
    },
    [animateSplitTo, layoutMode],
  );

  const handleSnapDual = useCallback(
    (targetY: number) => {
      if (layoutMode === 'dual' && splitRatio === null) animateSplitTo(targetY);
      else setLayoutMode('dual');
      setSplitRatio(null);
    },
    [animateSplitTo, layoutMode, splitRatio],
  );

  const handleDragCancel = useCallback(() => {
    animateSplitTo(restingTopHeight);
  }, [animateSplitTo, restingTopHeight]);

  // 네이버 캘린더처럼 손잡이가 아니어도 화면 아무 곳에서나 위아래로 끌어 높이를 바꿔요.
  const splitHandlers = useMemo(
    () => ({
      restingTopHeight,
      dualHeight: defaultDualHeight,
      usableHeight,
      splitYAnim,
      onTapCycle: handleTapCycle,
      onSnapDay: handleSnapDay,
      onSnapMonth: handleSnapMonth,
      onSnapDual: handleSnapDual,
      onCancel: handleDragCancel,
    }),
    [
      defaultDualHeight,
      handleDragCancel,
      handleSnapDay,
      handleSnapDual,
      handleSnapMonth,
      handleTapCycle,
      restingTopHeight,
      splitYAnim,
      usableHeight,
    ],
  );

  // 달력 쪽: 반반일 때는 언제나, 달력만 볼 때는 달력이 화면 안에 다 들어올 때만 잡아요(길면 달력 스크롤이 먼저).
  const monthAreaPan = useMemo(
    () =>
      createSplitPanResponder({
        ...splitHandlers,
        shouldCapture: (g) => {
          if (!isVerticalDrag(g)) return false;
          const mode = layoutModeRef.current;
          if (mode === 'dual') return true;
          if (mode === 'month') return monthContentRef.current <= monthViewportRef.current + 1;
          return false;
        },
      }),
    [splitHandlers],
  );

  // 목록 쪽: 반반일 때는 위로 끌면 목록이 커지고 아래로 끌면 달력이 커져요.
  // 목록만 볼 때는 목록 스크롤이 먼저이고, 맨 위에서 아래로 끌 때만 달력이 다시 나와요.
  const listAreaPan = useMemo(
    () =>
      createSplitPanResponder({
        ...splitHandlers,
        shouldCapture: (g) => {
          if (!isVerticalDrag(g)) return false;
          const mode = layoutModeRef.current;
          if (mode === 'dual') return true;
          if (mode === 'day') return listScrollYRef.current <= 0 && g.dy > 0;
          return false;
        },
      }),
    [splitHandlers],
  );

  const splitPanResponder = useMemo(() => createSplitPanResponder(splitHandlers), [splitHandlers]);

  const handleListScrollY = useCallback((y: number) => {
    listScrollYRef.current = y;
  }, []);

  const monthEventsByDay = useMemo(
    () => groupEventsByDay(events, monthWeeks.flat()),
    [events, monthWeeks],
  );

  const scheduledTasksByDay = useMemo(() => {
    const map = new Map<string, Card[]>();
    for (const task of tasks) {
      if (task.status === 'dismissed' || !task.startAt) continue;
      const d = dayKey(task.startAt);
      const list = map.get(d);
      if (list) list.push(task);
      else map.set(d, [task]);
    }
    return map;
  }, [tasks]);

  const unscheduledTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'dismissed' && !t.startAt),
    [tasks],
  );

  const monthGridWeeks = useMemo<MonthDay[][]>(
    () =>
      monthWeeks.map((week) =>
        week.map((d) => {
          const evs = monthEventsByDay.get(d) ?? EMPTY_EVENTS;
          const dayTasks = scheduledTasksByDay.get(d) ?? EMPTY_TASKS;
          const gridEvents: MonthEvent[] = [
            ...evs.map((ev) => ({
              account: (ev.calendarId === '노트 일정' ? 2 : 1) as Account,
              title: splitTitleAndTags(ev.title).cleanTitle,
            })),
            ...dayTasks.map((task) => ({
              account: task.status === 'suggested' ? undefined : (2 as Account),
              title: splitTitleAndTags(task.title).cleanTitle,
            })),
          ];
          return {
            date: Number(d.slice(-2)),
            out: !d.startsWith(month),
            events: gridEvents,
          };
        }),
      ),
    [month, monthEventsByDay, monthWeeks, scheduledTasksByDay],
  );

  const weekStripDays = useMemo<WeekDay[]>(() => {
    return currentWeekDays.map((d) => {
      const evs = eventsOnDay(events, d);
      const dayTasks = scheduledTasksByDay.get(d) ?? EMPTY_TASKS;
      const accounts: Account[] = [];
      if (evs.some((e) => e.calendarId !== '노트 일정')) accounts.push(1);
      if (
        evs.some((e) => e.calendarId === '노트 일정') ||
        dayTasks.some((t) => t.status !== 'suggested')
      ) {
        accounts.push(2);
      }
      const dow = WEEKDAY_NAMES[new Date(`${d}T12:00:00+09:00`).getUTCDay()];
      return {
        label: dow,
        date: Number(d.slice(-2)),
        accounts: accounts.length > 0 ? accounts : undefined,
      };
    });
  }, [currentWeekDays, events, scheduledTasksByDay]);

  const selectedDayEvents = useMemo(
    () => monthEventsByDay.get(day) ?? eventsOnDay(events, day),
    [day, events, monthEventsByDay],
  );
  const selectedDayTasks = useMemo(
    () => scheduledTasksByDay.get(day) ?? EMPTY_TASKS,
    [day, scheduledTasksByDay],
  );
  const sheetDayEvents = useMemo(
    () => (sheetTarget ? eventsOnDay(events, sheetTarget.day) : EMPTY_EVENTS),
    [events, sheetTarget],
  );

  const openDaySheet = useCallback(
    (targetDay: string, initialHour?: number, initialTab?: 'agenda' | 'add', notice?: string) => {
      setDay(targetDay);
      setSheetTarget({ day: targetDay, initialHour, initialTab, notice });
    },
    [],
  );

  const openEventEditor = useCallback((ev: CalendarEvent) => {
    const targetDay = dayKey(ev.startAt);
    setDay(targetDay);
    setSheetTarget({ day: targetDay, initialTab: 'add', editEvent: ev });
  }, []);

  const openTagGraph = useCallback((tag?: string) => {
    setCandidateTask(undefined);
    setSheetTarget(undefined);
    setGraphFocusTag(tag);
    setShowHashtags(true);
  }, []);

  const handleToggleTaskCheck = useCallback(
    (task: Card) => {
      if (task.status === 'suggested') {
        void confirmTask(task.id);
        return;
      }
      const nextDone = !checkedTaskIds.has(task.id);
      void recordQuickTaskDone(task.id, nextDone);
    },
    [checkedTaskIds],
  );

  const handleSelectMonthDate = useCallback(
    (dateNum: number) => {
      const nextDay = `${month}-${String(dateNum).padStart(2, '0')}`;
      setDay(nextDay);
      if (layoutModeRef.current === 'month') {
        setLayoutMode('dual');
        setSplitRatio(null);
      }
    },
    [month],
  );

  const handleLongPressMonthDate = useCallback(
    (dateNum: number) => {
      const nextDay = `${month}-${String(dateNum).padStart(2, '0')}`;
      setDay(nextDay);
      setQuickMenuDay(nextDay);
    },
    [month],
  );

  const handleJumpToday = useCallback(() => {
    setDay(today);
  }, [today]);

  const handleOpenExecution = useCallback(() => {
    router.push({ pathname: '/execution', params: { date: day } });
  }, [day]);

  const handleSelectTimelineDayHeader = useCallback((nextDay: string) => {
    setDay(nextDay);
    setTimelineSpan('day');
  }, []);

  const handleSelectTimelineSlot = useCallback(
    (targetDay: string, hr?: number) => {
      openDaySheet(targetDay, hr);
    },
    [openDaySheet],
  );

  const handleChangeContentTab = useCallback((next: string) => {
    listScrollYRef.current = 0; // 탭을 바꾸면 목록이 맨 위에서 다시 시작해요
    setContentTab(next as ContentTab);
    if (layoutModeRef.current === 'month') {
      setLayoutMode('dual');
      setSplitRatio(null);
    }
  }, []);

  const handleSplitLayout = useCallback((e: LayoutChangeEvent) => {
    const nextH = Math.round(e.nativeEvent.layout.height);
    if (nextH > 0) {
      setSplitHeight((prev) => (Math.abs(nextH - prev) > 1 ? nextH : prev));
    }
  }, []);

  const selectedMonthDate = day.startsWith(month) ? Number(day.slice(-2)) : undefined;
  const todayMonthDate = today.startsWith(month) ? Number(today.slice(-2)) : undefined;
  const singleDayList = useMemo(() => [day], [day]);
  const timelineDays = timelineSpan === 'week' ? currentWeekDays : singleDayList;

  const quickMenuActions = quickMenuDay
    ? [
        {
          icon: CalendarPlusIcon,
          label: '일정',
          onPress: () => {
            const targetDay = quickMenuDay;
            setQuickMenuDay(undefined);
            openDaySheet(targetDay, undefined, 'add');
          },
        },
        {
          icon: CheckSquareIcon,
          label: '할 일',
          onPress: () => {
            const targetDay = quickMenuDay;
            setQuickMenuDay(undefined);
            openDaySheet(targetDay, undefined, 'agenda');
          },
        },
        {
          icon: PencilLineIcon,
          label: '메모',
          onPress: () => {
            setQuickMenuDay(undefined);
            router.push('/notes');
          },
        },
        {
          icon: MicIcon,
          label: '녹음',
          onPress: () => {
            setQuickMenuDay(undefined);
            router.push('/stt');
          },
        },
      ]
    : [];

  const activeWeekIdx = useMemo(() => {
    const idx = monthWeeks.findIndex((w) => w.includes(day));
    return idx >= 0 ? idx + 1 : 1;
  }, [day, monthWeeks]);

  const selectedWeekIdx = Math.max(0, currentWeekDays.indexOf(day));
  const timetableLabel =
    timelineSpan === 'week'
      ? `${monthNum}월 ${activeWeekIdx}주차`
      : `${monthNum}월 ${Number(day.slice(8, 10))}일 ${
          WEEKDAY_NAMES[new Date(`${day}T12:00:00+09:00`).getUTCDay()]
        }요일`;

  return (
    <View className="flex-1 bg-background">
      <View className="mx-auto w-full max-w-[960px] flex-1">
        <View className="gap-1.5 border-b border-border px-3 pb-2 pt-1.5">
          <View className="min-h-[38px] flex-row items-center justify-between gap-2">
            <View className="shrink-0 flex-row items-center gap-0.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="이전 달"
                onPress={() => setDay(shiftMonth(monthStart, -1))}
                hitSlop={6}
                className="h-9 w-8 items-center justify-center rounded-md active:bg-muted"
              >
                <Icon as={ChevronLeftIcon} size={18} className="text-foreground" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="오늘 날짜로 이동"
                onPress={handleJumpToday}
                className="px-1.5 py-1"
              >
                <Text
                  numberOfLines={1}
                  accessibilityRole="header"
                  className="text-base font-bold text-foreground"
                >
                  {yearNum}. {String(monthNum).padStart(2, '0')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="다음 달"
                onPress={() => setDay(shiftMonth(monthStart, 1))}
                hitSlop={6}
                className="h-9 w-8 items-center justify-center rounded-md active:bg-muted"
              >
                <Icon as={ChevronRightIcon} size={18} className="text-foreground" />
              </Pressable>
            </View>

            <View className="shrink-0 flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="해시태그 연결망"
                onPress={() => openTagGraph()}
                className="h-9 w-9 items-center justify-center rounded-md active:bg-muted"
              >
                <Icon as={HashIcon} size={19} className="text-foreground" />
              </Pressable>
              {devMode ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={testMode ? '테스트 모드 끄기' : '테스트 모드 켜기'}
                  onPress={toggleCalendarTestMode}
                  className={`h-8 items-center justify-center rounded-full border px-2.5 ${
                    testMode ? 'border-primary bg-primary-soft' : 'border-border bg-background'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      testMode ? 'text-primary-soft-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {testMode ? '테스트 중' : '테스트'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View className="flex-row items-center justify-between gap-2">
            <View className="shrink-0">
              <SegmentTabs
                items={['목록', '시간표']}
                active={contentTab}
                onChange={handleChangeContentTab}
              />
            </View>
            {day !== today ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="오늘로 이동"
                onPress={handleJumpToday}
                className="h-8 items-center justify-center rounded-full border border-primary/30 bg-primary-soft/60 px-3 active:bg-primary-soft"
              >
                <Text className="text-xs font-bold text-primary-soft-foreground">오늘</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {devMode && testMode ? (
          <View className="flex-row items-center justify-between gap-2 border-b border-border bg-primary-soft/50 px-3 py-1.5">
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

        {loading ? (
          <View className="px-4 pt-2">
            <SyncBanner state="syncing" />
          </View>
        ) : null}

        {!!error ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="일정 다시 불러오기"
            onPress={() => void loadCalendar()}
            className="px-4 pt-2"
          >
            <SyncBanner state="partial" text={error} />
          </Pressable>
        ) : null}

        <View
          className="relative flex-1 overflow-hidden bg-background"
          onLayout={handleSplitLayout}
        >
          <View
            {...monthAreaPan.panHandlers}
            className="flex-1 bg-background"
            style={{ paddingBottom: HANDLE_HEIGHT }}
            pointerEvents={layoutMode === 'day' ? 'none' : 'auto'}
          >
            <ScrollView
              scrollEnabled={layoutMode === 'month'}
              bounces={false}
              overScrollMode="never"
              showsVerticalScrollIndicator={false}
              className="flex-1"
              contentContainerStyle={{ width: '100%' }}
              onLayout={(e) => {
                monthViewportRef.current = e.nativeEvent.layout.height;
              }}
              onContentSizeChange={(_, h) => {
                monthContentRef.current = h;
              }}
            >
              <View className="w-full px-2 pt-2">
                <MemoMonthGrid
                  weeks={monthGridWeeks}
                  selected={selectedMonthDate}
                  today={todayMonthDate}
                  compact={isCompactGrid}
                  onSelect={handleSelectMonthDate}
                  onLongPress={handleLongPressMonthDate}
                />
              </View>
            </ScrollView>
          </View>

          <Animated.View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              zIndex: 10,
              height: splitHeight > 0 ? splitHeight : '100%',
              transform: [{ translateY: splitYAnim }],
            }}
          >
            <View className="flex-1 bg-background">
              <View
                {...splitPanResponder.panHandlers}
                hitSlop={{ top: 10, bottom: 10, left: 0, right: 0 }}
                accessibilityRole="adjustable"
                accessibilityLabel="달력 높이 조절 손잡이"
                accessibilityHint="위아래로 끌어 달력과 목록 비율을 조절하거나 눌러서 보기를 바꿉니다"
                className="cursor-row-resize touch-none select-none"
              >
                <View pointerEvents="none">
                  <DualHandle />
                </View>
              </View>

              <View
                {...listAreaPan.panHandlers}
                className="flex-1 overflow-hidden bg-background"
                pointerEvents={layoutMode === 'month' ? 'none' : 'auto'}
              >
                {contentTab === '목록' ? (
                  <CalendarDayList
                    day={day}
                    today={today}
                    events={selectedDayEvents}
                    dayTasks={selectedDayTasks}
                    unscheduledTasks={unscheduledTasks}
                    checkedTaskIds={checkedTaskIds}
                    extraBottomPadding={restingTopHeight}
                    scrollEnabled={layoutMode === 'day'}
                    onScrollY={handleListScrollY}
                    onToggleTaskCheck={handleToggleTaskCheck}
                    onOpenDaySheet={openDaySheet}
                    onSelectEvent={openEventEditor}
                    onSelectTask={setCandidateTask}
                    onPressTag={openTagGraph}
                    onJumpToday={handleJumpToday}
                    onOpenExecution={handleOpenExecution}
                  />
                ) : (
                  <ScrollView
                    className="flex-1"
                    contentContainerStyle={{ paddingBottom: restingTopHeight + 96 }}
                    scrollEnabled={layoutMode === 'day'}
                    bounces={false}
                    overScrollMode="never"
                    scrollEventThrottle={16}
                    onScroll={(e) => handleListScrollY(e.nativeEvent.contentOffset.y)}
                  >
                    <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3">
                      <View className="flex-row items-center gap-1">
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={timelineSpan === 'week' ? '이전 주' : '이전 날'}
                          onPress={() => setDay(shiftDay(day, timelineSpan === 'week' ? -7 : -1))}
                          className="h-8 w-8 items-center justify-center rounded-md active:bg-muted"
                        >
                          <Icon as={ChevronLeftIcon} size={16} className="text-foreground" />
                        </Pressable>
                        <Text
                          accessibilityRole="header"
                          className="text-base font-bold text-foreground"
                        >
                          {timetableLabel}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={timelineSpan === 'week' ? '다음 주' : '다음 날'}
                          onPress={() => setDay(shiftDay(day, timelineSpan === 'week' ? 7 : 1))}
                          className="h-8 w-8 items-center justify-center rounded-md active:bg-muted"
                        >
                          <Icon as={ChevronRightIcon} size={16} className="text-foreground" />
                        </Pressable>
                      </View>

                      <View className="flex-row items-center gap-2">
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setTimelineSpan((s) => (s === 'day' ? 'week' : 'day'))}
                          className="rounded-full border border-border bg-background px-2.5 py-1"
                        >
                          <Text className="text-xs font-semibold text-foreground">
                            {timelineSpan === 'day' ? '주간 보기' : '일간 보기'}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setFullDay((v) => !v)}
                          className={`rounded-full border px-2.5 py-1 ${fullDay ? 'border-primary bg-primary-soft' : 'border-border bg-background'}`}
                        >
                          <Text
                            className={`text-xs font-semibold ${fullDay ? 'text-primary-soft-foreground' : 'text-foreground'}`}
                          >
                            {fullDay ? '07~22시' : '24시간'}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => openDaySheet(day, undefined, 'agenda')}
                          hitSlop={6}
                        >
                          <Text className="text-xs font-bold text-primary">상세</Text>
                        </Pressable>
                      </View>
                    </View>

                    {layoutMode === 'day' && timelineSpan === 'day' ? (
                      <View className="px-4 pb-2">
                        <WeekStrip
                          days={weekStripDays}
                          selected={selectedWeekIdx}
                          onSelect={(idx) => setDay(currentWeekDays[idx])}
                        />
                      </View>
                    ) : null}

                    <CalendarTimeline
                      days={timelineDays}
                      events={events}
                      tasks={tasks}
                      compact={timelineSpan === 'week'}
                      fullDay={fullDay}
                      onSelectDayHeader={handleSelectTimelineDayHeader}
                      onSelectSlot={handleSelectTimelineSlot}
                      onSelectEvent={openEventEditor}
                      onSelectTask={setCandidateTask}
                    />
                  </ScrollView>
                )}
              </View>
            </View>
          </Animated.View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="새 일정 추가"
          onPress={() => openDaySheet(day, undefined, 'add')}
          className="absolute right-5"
          style={{ bottom: insets.bottom + 20 }}
        >
          <Fab icon={PlusIcon} size={52} />
        </Pressable>
      </View>

      {quickMenuDay ? (
        <CalendarQuickMenu
          dateLabel={String(Number(quickMenuDay.slice(-2)))}
          actions={quickMenuActions}
          onClose={() => setQuickMenuDay(undefined)}
        />
      ) : null}

      {candidateTask ? (
        <TimeCandidates
          task={candidateTask}
          day={sheetTarget?.day ?? day}
          onPressTag={openTagGraph}
          onClose={() => setCandidateTask(undefined)}
        />
      ) : sheetTarget ? (
        <CalendarDaySheet
          key={`${sheetTarget.day}:${sheetTarget.initialHour ?? 'd'}:${sheetTarget.initialTab ?? 'auto'}:${sheetTarget.editEvent?.id ?? 'new'}:${sheetTarget.notice ?? ''}`}
          day={sheetTarget.day}
          initialHour={sheetTarget.initialHour}
          initialTab={sheetTarget.initialTab}
          initialEditEvent={sheetTarget.editEvent}
          initialNotice={sheetTarget.notice}
          events={sheetDayEvents}
          allEvents={events}
          tasks={tasks}
          onChangeDay={(nextDay, nextNotice) =>
            openDaySheet(nextDay, undefined, 'agenda', nextNotice)
          }
          onSelectTask={setCandidateTask}
          onPressTag={openTagGraph}
          onClose={() => setSheetTarget(undefined)}
        />
      ) : showHashtags ? (
        <HashtagGraphSheet
          events={events}
          tasks={tasks}
          initialTag={graphFocusTag}
          onClose={() => {
            setShowHashtags(false);
            setGraphFocusTag(undefined);
          }}
        />
      ) : null}
    </View>
  );
}
