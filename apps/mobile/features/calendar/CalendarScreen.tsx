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
import { type ComponentRef, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

import { CalendarDayList } from './CalendarDayList';
import { CalendarDaySheet } from './CalendarDaySheet';
import { CalendarQuickMenu } from './CalendarQuickMenu';
import { CalendarTimeline } from './CalendarTimeline';
import { HashtagGraphSheet } from './HashtagGraphSheet';
import { TimeCandidates } from './TimeCandidates';
import { confirmTask, loadCalendar, refreshCalendar, useCalendar } from './data';
import { recordQuickTaskDone, useExecutionRecords } from './executionStore';
import { markAllSubplanStepsDone, recordSubplanExecutionFeedback } from './subplanStore';
import {
  computeMonthCellAnchor,
  dayKey,
  type DaySheetTargetState,
  eventsOnDay,
  groupEventsByDay,
  interpolateSplitSlideY,
  type QuickMenuAnchor,
  resetSheetTargetForTaskSelection,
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
const EMPTY_WEEK_STRIP: WeekDay[] = [];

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

interface SplitMetrics {
  restingTopHeight: number;
  dualHeight: number;
  usableHeight: number;
  layoutMode: LayoutMode;
}

interface SplitController {
  splitYAnim: Animated.Value;
  splitPanHandlers: ReturnType<typeof PanResponder.create>['panHandlers'];
  monthAreaPanHandlers: ReturnType<typeof PanResponder.create>['panHandlers'];
  listAreaPanHandlers: ReturnType<typeof PanResponder.create>['panHandlers'];
  syncMetrics: (metrics: SplitMetrics, onCommitMode: (mode: LayoutMode) => void) => void;
  syncLayout: (restingTopHeight: number, splitHeight: number) => void;
  snapToMode: (nextMode: LayoutMode, targetY?: number) => void;
  getLayoutMode: () => LayoutMode;
  setListScrollY: (y: number) => void;
  setMonthViewport: (h: number) => void;
  setMonthContent: (h: number) => void;
}

/**
 * 달력·목록 분할 슬라이드 컨트롤러.
 * PanResponder 3개를 마운트 시 1회만 만들고, 스냅 애니메이션을 네이티브 드라이버로 먼저 끝낸 뒤
 * React 상태를 반영해 드래그·모드 전환 시 프레임 드롭을 없애요.
 */
function createSplitController(initialY: number): SplitController {
  const splitYAnim = new Animated.Value(initialY);
  let hasMeasured = false;
  let listScrollY = 0;
  let monthViewport = 0;
  let monthContent = 0;
  let pendingMode: LayoutMode | null = null;
  let commitMode: (mode: LayoutMode) => void = () => {};
  let metrics: SplitMetrics = {
    restingTopHeight: initialY,
    dualHeight: initialY,
    usableHeight: Math.max(240, initialY),
    layoutMode: 'dual',
  };
  let track = {
    currentY: initialY,
    animating: false,
    fromY: initialY,
    toY: initialY,
    startMs: 0,
  };

  const readCurrentY = () => {
    if (!track.animating) return track.currentY;
    return interpolateSplitSlideY(
      track.fromY,
      track.toY,
      Date.now() - track.startMs,
      SNAP_DURATION_MS,
    );
  };

  const clamp = (y: number) => Math.max(0, Math.min(metrics.usableHeight, y));

  const animateTo = (toValue: number, immediate = false, onDone?: (finished: boolean) => void) => {
    const fromY = readCurrentY();
    splitYAnim.stopAnimation();
    if (immediate || Math.abs(fromY - toValue) <= 0.5) {
      track = { currentY: toValue, animating: false, fromY: toValue, toY: toValue, startMs: 0 };
      splitYAnim.setValue(toValue);
      onDone?.(true);
      return;
    }
    track = { currentY: fromY, animating: true, fromY, toY: toValue, startMs: Date.now() };
    // 튕기지 않고 일정하게 감속해요. 스프링보다 끝이 덜 흔들려요.
    Animated.timing(splitYAnim, {
      toValue,
      duration: SNAP_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start(({ finished }) => {
      if (finished) {
        track = { currentY: toValue, animating: false, fromY: toValue, toY: toValue, startMs: 0 };
      }
      onDone?.(finished);
    });
  };

  const snapToMode = (nextMode: LayoutMode, explicitY?: number) => {
    const targetY =
      explicitY ??
      (nextMode === 'day' ? 0 : nextMode === 'month' ? metrics.usableHeight : metrics.dualHeight);
    pendingMode = nextMode;
    animateTo(targetY, false, (finished) => {
      if (!finished) return;
      pendingMode = null;
      if (metrics.layoutMode !== nextMode) {
        metrics = { ...metrics, layoutMode: nextMode };
        commitMode(nextMode);
      }
    });
  };

  const buildResponder = (shouldCapture?: (g: PanResponderGestureState) => boolean) => {
    let maxAbsDy = 0;
    let dragStartY = 0;
    // 넓은 영역은 조금 움직인 뒤에야 잡혀요. 그만큼을 빼야 잡는 순간 화면이 툭 튀지 않아요.
    let grantDy = 0;
    const area = !!shouldCapture;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !area,
      onMoveShouldSetPanResponder: () => !area,
      onMoveShouldSetPanResponderCapture: (_, g) => (shouldCapture ? shouldCapture(g) : false),
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (_, g) => {
        maxAbsDy = 0;
        grantDy = g.dy;
        dragStartY = readCurrentY();
        splitYAnim.stopAnimation();
        pendingMode = null;
        track = {
          currentY: dragStartY,
          animating: false,
          fromY: dragStartY,
          toY: dragStartY,
          startMs: 0,
        };
        splitYAnim.setValue(dragStartY);
      },
      onPanResponderMove: (_, g) => {
        const moved = g.dy - grantDy;
        const absDy = Math.abs(moved);
        if (absDy > maxAbsDy) maxAbsDy = absDy;
        if (!area && maxAbsDy < DRAG_THRESHOLD_PX) return;
        const nextY = clamp(dragStartY + moved);
        track.currentY = nextY;
        track.animating = false;
        splitYAnim.setValue(nextY);
      },
      onPanResponderRelease: (_, g) => {
        const moved = g.dy - grantDy;
        if (!area && maxAbsDy < DRAG_THRESHOLD_PX) {
          const baseMode = pendingMode ?? metrics.layoutMode;
          snapToMode(NEXT_LAYOUT[baseMode]);
          return;
        }
        // 살짝만 끌어도 끈 방향의 다음 단계까지 한 번에 가요.
        const down = moved > 0 || (moved === 0 && g.vy > 0);
        const farEnough =
          Math.abs(moved) >= SNAP_MIN_DRAG_PX || Math.abs(g.vy) >= SNAP_MIN_VELOCITY;
        if (!farEnough) {
          pendingMode = null;
          animateTo(metrics.restingTopHeight);
          return;
        }
        const stops = [0, metrics.dualHeight, metrics.usableHeight];
        const finalY = clamp(dragStartY + moved);
        const ahead = down
          ? stops.filter((y) => y > dragStartY + 1)
          : stops.filter((y) => y < dragStartY - 1).reverse();
        if (!ahead.length) {
          pendingMode = null;
          animateTo(metrics.restingTopHeight);
          return;
        }
        let target = ahead[0];
        if (
          ahead.length > 1 &&
          (down ? finalY > target + SNAP_SKIP_PX : finalY < target - SNAP_SKIP_PX)
        ) {
          target = ahead[1];
        }
        if (target <= 0) snapToMode('day', 0);
        else if (target >= metrics.usableHeight) snapToMode('month', metrics.usableHeight);
        else snapToMode('dual', target);
      },
      onPanResponderTerminate: () => {
        pendingMode = null;
        animateTo(metrics.restingTopHeight);
      },
    });
  };

  const splitPan = buildResponder();
  const monthAreaPan = buildResponder((g) => {
    if (!isVerticalDrag(g)) return false;
    if (metrics.layoutMode === 'dual') return true;
    if (metrics.layoutMode === 'month') return monthContent <= monthViewport + 1;
    return false;
  });
  const listAreaPan = buildResponder((g) => {
    if (!isVerticalDrag(g)) return false;
    if (metrics.layoutMode === 'dual') return true;
    if (metrics.layoutMode === 'day') return listScrollY <= 0 && g.dy > 0;
    return false;
  });

  return {
    splitYAnim,
    splitPanHandlers: splitPan.panHandlers,
    monthAreaPanHandlers: monthAreaPan.panHandlers,
    listAreaPanHandlers: listAreaPan.panHandlers,
    syncMetrics(nextMetrics, onCommitMode) {
      metrics = nextMetrics;
      commitMode = onCommitMode;
    },
    syncLayout(restingTopHeight, splitHeight) {
      if (!hasMeasured) {
        animateTo(restingTopHeight, true);
        if (splitHeight > 0) hasMeasured = true;
        return;
      }
      if (pendingMode !== null) return;
      if (Math.abs(readCurrentY() - restingTopHeight) <= 1) return;
      animateTo(restingTopHeight);
    },
    snapToMode,
    getLayoutMode: () => metrics.layoutMode,
    setListScrollY: (y) => {
      listScrollY = y;
    },
    setMonthViewport: (h) => {
      monthViewport = h;
    },
    setMonthContent: (h) => {
      monthContent = h;
    },
  };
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
  const [contentTab, setContentTab] = useState<ContentTab>('목록');
  const [timelineSpan, setTimelineSpan] = useState<TimelineSpan>('day');
  const [fullDay, setFullDay] = useState(false);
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
  const [quickMenuTarget, setQuickMenuTarget] = useState<{
    day: string;
    anchor?: QuickMenuAnchor;
  }>();
  const monthGridRef = useRef<ComponentRef<typeof View>>(null);
  const [sheetTarget, setSheetTarget] = useState<DaySheetTargetState>();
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
    layoutMode === 'day' ? 0 : layoutMode === 'month' ? usableHeight : defaultDualHeight;
  const isCompactGrid =
    layoutMode !== 'month' && restingTopHeight < compactCalendarHeight + EXPAND_GRID_EXTRA_PX;

  const [splitController] = useState(() => createSplitController(defaultDualHeight));

  useEffect(() => {
    splitController.syncMetrics(
      {
        restingTopHeight,
        dualHeight: defaultDualHeight,
        usableHeight,
        layoutMode,
      },
      setLayoutMode,
    );
    splitController.syncLayout(restingTopHeight, splitHeight);
  }, [defaultDualHeight, layoutMode, restingTopHeight, splitController, splitHeight, usableHeight]);

  const animatedSheetStyle = useMemo(
    () => ({
      position: 'absolute' as const,
      top: 0,
      left: 0,
      right: 0,
      zIndex: 10,
      height: splitHeight > 0 ? splitHeight : ('100%' as const),
      transform: [{ translateY: splitController.splitYAnim }],
    }),
    [splitController.splitYAnim, splitHeight],
  );

  const handleMonthViewportLayout = useCallback(
    (e: LayoutChangeEvent) => {
      splitController.setMonthViewport(e.nativeEvent.layout.height);
    },
    [splitController],
  );

  const handleMonthContentSizeChange = useCallback(
    (_: number, h: number) => {
      splitController.setMonthContent(h);
    },
    [splitController],
  );

  const handleListScrollY = useCallback(
    (y: number) => {
      splitController.setListScrollY(y);
    },
    [splitController],
  );

  const monthEventsByDay = useMemo(
    () => groupEventsByDay(events, monthWeeks.flat()),
    [events, monthWeeks],
  );

  const scheduledTasksByDay = useMemo(() => {
    const map = new Map<string, Card[]>();
    for (const task of tasks) {
      if (task.status === 'dismissed' || !task.startAt) continue;
      const d = dayKey(task.startAt);
      if (!d) continue;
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

  const showWeekStrip = contentTab === '시간표' && layoutMode === 'day' && timelineSpan === 'day';

  const weekStripDays = useMemo<WeekDay[]>(() => {
    if (!showWeekStrip) return EMPTY_WEEK_STRIP;
    const byDay = groupEventsByDay(events, currentWeekDays);
    return currentWeekDays.map((d) => {
      const evs = byDay.get(d) ?? EMPTY_EVENTS;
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
  }, [currentWeekDays, events, scheduledTasksByDay, showWeekStrip]);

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
    (
      targetDay: string,
      initialHour?: number,
      initialTab?: 'agenda' | 'add',
      options?: { notice?: string; addKind?: 'event' | 'task' },
    ) => {
      setDay(targetDay);
      setSheetTarget({
        day: targetDay,
        initialHour,
        initialTab,
        initialAddKind: options?.addKind,
        notice: options?.notice,
      });
    },
    [],
  );

  const openEventEditor = useCallback(
    (ev: CalendarEvent) => {
      const targetDay = dayKey(ev.startAt) || day;
      setDay(targetDay);
      setSheetTarget({ day: targetDay, initialTab: 'add', editEvent: ev });
    },
    [day],
  );

  const handleSelectTaskFromGraph = useCallback((task: Card) => {
    const taskDay = task.startAt ? dayKey(task.startAt) : '';
    if (taskDay) setDay(taskDay);
    setCandidateTask(task);
  }, []);

  const handleSelectTaskFromSheet = useCallback((task: Card) => {
    setSheetTarget((prev) => resetSheetTargetForTaskSelection(prev));
    setCandidateTask(task);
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
      if (nextDone) {
        void markAllSubplanStepsDone(task.id, true);
      } else {
        void markAllSubplanStepsDone(task.id, false).then(() =>
          recordSubplanExecutionFeedback(task.id, { result: 'not_done' }),
        );
      }
    },
    [checkedTaskIds],
  );

  const handleSelectMonthDate = useCallback(
    (dateNum: number) => {
      const nextDay = `${month}-${String(dateNum).padStart(2, '0')}`;
      setDay(nextDay);
      if (splitController.getLayoutMode() === 'month') {
        splitController.snapToMode('dual');
      }
    },
    [month, splitController],
  );

  const handleLongPressMonthDate = useCallback(
    (dateNum: number) => {
      const nextDay = `${month}-${String(dateNum).padStart(2, '0')}`;
      setDay(nextDay);
      let weekIndex = -1;
      let dayIndex = -1;
      for (let w = 0; w < monthWeeks.length; w += 1) {
        const idx = monthWeeks[w].indexOf(nextDay);
        if (idx >= 0) {
          weekIndex = w;
          dayIndex = idx;
          break;
        }
      }
      const gridNode = monthGridRef.current;
      if (
        weekIndex >= 0 &&
        dayIndex >= 0 &&
        gridNode &&
        typeof gridNode.measureInWindow === 'function'
      ) {
        gridNode.measureInWindow((x, y, width, height) => {
          if (width > 0 && height > 0) {
            const anchor = computeMonthCellAnchor(
              { x, y, width, height },
              monthWeeks.length,
              weekIndex,
              dayIndex,
              isCompactGrid,
            );
            setQuickMenuTarget({ day: nextDay, anchor });
            return;
          }
          setQuickMenuTarget({ day: nextDay });
        });
        return;
      }
      setQuickMenuTarget({ day: nextDay });
    },
    [isCompactGrid, month, monthWeeks],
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

  const handleChangeContentTab = useCallback(
    (next: string) => {
      splitController.setListScrollY(0); // 탭을 바꾸면 목록이 맨 위에서 다시 시작해요
      setContentTab(next as ContentTab);
      if (splitController.getLayoutMode() === 'month') {
        splitController.snapToMode('dual');
      }
    },
    [splitController],
  );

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

  const quickMenuDay = quickMenuTarget?.day;
  const quickMenuActions = quickMenuDay
    ? [
        {
          icon: CalendarPlusIcon,
          label: '일정',
          onPress: () => {
            const targetDay = quickMenuDay;
            setQuickMenuTarget(undefined);
            openDaySheet(targetDay, undefined, 'add', { addKind: 'event' });
          },
        },
        {
          icon: CheckSquareIcon,
          label: '할 일',
          onPress: () => {
            const targetDay = quickMenuDay;
            setQuickMenuTarget(undefined);
            openDaySheet(targetDay, undefined, 'add', { addKind: 'task' });
          },
        },
        {
          icon: PencilLineIcon,
          label: '메모',
          onPress: () => {
            setQuickMenuTarget(undefined);
            router.push('/notes');
          },
        },
        {
          icon: MicIcon,
          label: '녹음',
          onPress: () => {
            setQuickMenuTarget(undefined);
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
            {...splitController.monthAreaPanHandlers}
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
              onLayout={handleMonthViewportLayout}
              onContentSizeChange={handleMonthContentSizeChange}
            >
              <View className="w-full px-2 pt-2">
                <View ref={monthGridRef} collapsable={false}>
                  <MemoMonthGrid
                    weeks={monthGridWeeks}
                    selected={selectedMonthDate}
                    today={todayMonthDate}
                    compact={isCompactGrid}
                    onSelect={handleSelectMonthDate}
                    onLongPress={handleLongPressMonthDate}
                  />
                </View>
              </View>
            </ScrollView>
          </View>

          <Animated.View style={animatedSheetStyle}>
            <View className="flex-1 bg-background">
              <View
                {...splitController.splitPanHandlers}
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
                {...splitController.listAreaPanHandlers}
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
                    extraBottomPadding={0}
                    scrollEnabled={layoutMode === 'day'}
                    onScrollY={handleListScrollY}
                    onToggleTaskCheck={handleToggleTaskCheck}
                    onOpenDaySheet={openDaySheet}
                    onSelectEvent={openEventEditor}
                    onSelectTask={handleSelectTaskFromSheet}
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
                      onSelectTask={handleSelectTaskFromSheet}
                    />
                  </ScrollView>
                )}
              </View>
            </View>
          </Animated.View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="일정 또는 할 일 추가"
          onPress={() => openDaySheet(day, undefined, 'add', { addKind: 'event' })}
          className="absolute right-5 z-20"
          style={{ bottom: insets.bottom + 20 }}
        >
          <Fab icon={PlusIcon} size={52} />
        </Pressable>
      </View>

      {quickMenuTarget ? (
        <CalendarQuickMenu
          dateLabel={String(Number(quickMenuTarget.day.slice(-2)))}
          actions={quickMenuActions}
          anchor={quickMenuTarget.anchor}
          onClose={() => setQuickMenuTarget(undefined)}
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
          day={sheetTarget.day}
          initialHour={sheetTarget.initialHour}
          initialTab={sheetTarget.initialTab}
          initialAddKind={sheetTarget.initialAddKind}
          initialEditEvent={sheetTarget.editEvent}
          initialNotice={sheetTarget.notice}
          events={sheetDayEvents}
          allEvents={events}
          tasks={tasks}
          onChangeDay={(nextDay, nextNotice) =>
            openDaySheet(nextDay, undefined, 'agenda', { notice: nextNotice })
          }
          onSelectTask={handleSelectTaskFromSheet}
          onPressTag={openTagGraph}
          onClose={() => setSheetTarget(undefined)}
        />
      ) : showHashtags ? (
        <HashtagGraphSheet
          events={events}
          tasks={tasks}
          initialTag={graphFocusTag}
          onSelectEvent={openEventEditor}
          onSelectTask={handleSelectTaskFromGraph}
          onClose={() => {
            setShowHashtags(false);
            setGraphFocusTag(undefined);
          }}
        />
      ) : null}
    </View>
  );
}
