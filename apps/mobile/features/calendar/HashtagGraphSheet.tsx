import {
  type CalendarEvent,
  type Card,
  type Document,
  templates as sharedTemplates,
} from '@noteapp/shared';
import {
  Button,
  DaySectionTitle,
  Icon,
  Input,
  RailCard,
  SegmentTabs,
  Text,
  TypeChip,
} from '@noteapp/ui';
import { router } from 'expo-router';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileTextIcon,
  HashIcon,
  ListIcon,
  MapIcon,
  Maximize2Icon,
  MinusIcon,
  OrbitIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react-native';
import {
  type ComponentRef,
  forwardRef,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  type GestureResponderEvent,
  Modal,
  PanResponder,
  type PanResponderGestureState,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { listAllDocuments } from '@/lib/documents';
import { useDataContextVersion } from '@/lib/local-first';

import {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
  filterCleanHashtags,
  isUnnaturalHashtagToken,
} from './autoTags';
import { useCalendar } from './data';
import { DocumentClusterView } from './DocumentClusterView';
import { useCalendarTagSimilarity } from './embeddingEngine';
import { computeSemanticLinks } from './embeddingMath';
import { EmbeddingModelCard } from './EmbeddingModelCard';
import { HiddenTagDisclosure } from './HiddenTagDisclosure';
import {
  applyNodePositionOverrides,
  applySingleNodeOverride,
  buildHashtagEdges,
  buildHashtagGraph,
  buildOrganicClusterHullPath,
  CANVAS_PAN_SLOP,
  clampCameraWithSafeInsets,
  computeCompactGraphWorldSize,
  computeDomainArcBreakdown,
  computeHopDistances,
  computeOverviewCamera,
  GRAPH_MAX_SCALE,
  GRAPH_MIN_SCALE,
  type GraphCameraSafeInsets,
  type GraphCameraState,
  type GraphZoomTier,
  layoutEgoOrbit,
  layoutHashtagGraph,
  type PositionedTagNode,
  resolveClusterHullVisibility,
  resolveEdgeFocusDepth,
  resolveGraphZoomTier,
  resolveNodeDragUpdate,
  selectVisibleTagNodes,
  shouldShowGraphEdge,
  type TagGraphItem,
  type TagNode,
  toCenterOriginTranslate,
} from './hashtags';
import {
  HashtagGraphSvgLayer,
  type SvgClusterHullEntry,
  type SvgOrbitRings,
  type SvgVisibleEdge,
} from './HashtagGraphSvgLayer';
import { dayKey, formatTimeRangeLabel } from './model';
import { TagCategoryPanel } from './TagCategoryPanel';
import { useResolvedCalendarTags } from './tagStore';

const VIEWPORT_HEIGHT = 480;
const USE_NATIVE_GESTURE_DRIVER = Platform.OS !== 'web';
const DOUBLE_TAP_MS = 280;
const MACRO_MAX_EDGES = 28;
const CANVAS_SAFE_INSETS: GraphCameraSafeInsets = {
  top: 64,
  bottom: 68,
  left: 12,
  right: 12,
};
const EMPTY_NODE_OFFSETS: Record<string, { x: number; y: number }> = {};

function getActiveTouchCount(
  e: GestureResponderEvent,
  g?: PanResponderGestureState,
): number {
  return Math.max(e.nativeEvent.touches?.length ?? 0, g?.numberActiveTouches ?? 0);
}

export type HashtagGraphSource = 'all' | 'calendar' | 'sessions';
export type HashtagGraphViewMode = 'tags' | 'documents';
export type HashtagCanvasLens = 'map' | 'orbit' | 'list';

type SheetScrollLockHandle = {
  setLocked: (locked: boolean) => void;
  scrollTo: (options: { y: number; animated?: boolean }) => void;
};

/** 드래그 중 스크롤 잠금 상태만 국소 리렌더해 상위 HashtagGraphSheet 전체 리렌더를 막아요. */
const LockableSheetScrollView = forwardRef<
  SheetScrollLockHandle,
  {
    contentContainerClassName?: string;
    keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
    children: ReactNode;
  }
>(function LockableSheetScrollView(
  { contentContainerClassName, keyboardShouldPersistTaps, children },
  ref,
) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const lockedRef = useRef(false);
  const [locked, setLocked] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      setLocked(nextLocked: boolean) {
        const node = scrollRef.current as unknown as {
          setNativeProps?: (props: { scrollEnabled: boolean }) => void;
        } | null;
        node?.setNativeProps?.({ scrollEnabled: !nextLocked });
        if (lockedRef.current !== nextLocked) {
          lockedRef.current = nextLocked;
          setLocked(nextLocked);
        }
      },
      scrollTo(options) {
        scrollRef.current?.scrollTo(options);
      },
    }),
    [],
  );

  return (
    <ScrollView
      ref={scrollRef}
      scrollEnabled={!locked}
      contentContainerClassName={contentContainerClassName}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
    >
      {children}
    </ScrollView>
  );
});

const VIEW_MODE_TABS: readonly { key: HashtagGraphViewMode; label: string }[] = [
  { key: 'tags', label: '해시태그 연결망' },
  { key: 'documents', label: '긴 글 주제 군집' },
];

const SOURCE_TABS: readonly { key: HashtagGraphSource; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'calendar', label: '캘린더' },
  { key: 'sessions', label: '세션' },
];

const CLUSTER_STYLES = [
  {
    bg: 'bg-primary',
    border: 'border-primary',
    haloBg: 'bg-primary-soft/50',
    haloBorder: 'border-primary/25',
    haloText: 'text-primary-soft-foreground',
  },
  {
    bg: 'bg-cal-1',
    border: 'border-cal-1',
    haloBg: 'bg-cal-1-soft/50',
    haloBorder: 'border-cal-1/25',
    haloText: 'text-cal-1',
  },
  {
    bg: 'bg-cal-2',
    border: 'border-cal-2',
    haloBg: 'bg-cal-2-soft/50',
    haloBorder: 'border-cal-2/25',
    haloText: 'text-cal-2',
  },
  {
    bg: 'bg-event',
    border: 'border-event',
    haloBg: 'bg-event-soft/50',
    haloBorder: 'border-event/25',
    haloText: 'text-event',
  },
  {
    bg: 'bg-person',
    border: 'border-person',
    haloBg: 'bg-person-soft/50',
    haloBorder: 'border-person/25',
    haloText: 'text-person',
  },
  {
    bg: 'bg-idea',
    border: 'border-idea',
    haloBg: 'bg-idea-soft/50',
    haloBorder: 'border-idea/25',
    haloText: 'text-idea',
  },
] as const;

const TEMPLATE_BY_ID = new Map(sharedTemplates.map((t) => [t.id, t]));

const SEMANTIC_REASON_LABEL = {
  embedding: '임베딩',
  synonym: '유의어',
  context: '문맥',
  category: '카테고리',
} as const;

type InspectedItemFilter = 'all' | 'event' | 'task' | 'document';

/** DB의 Document.tags(있을 때)에서 과거 서술어·조사 누수 태그(#만들며, #앱을 등)를 정리해 쓰고, 없으면 자동추출 결과를 써요. */
function resolveSessionDocumentTags(
  doc: Document,
  corpusFreq?: ReadonlyMap<string, number>,
): string[] {
  const rawField = 'tags' in doc ? (doc as { tags?: unknown }).tags : undefined;
  const storedTags = Array.isArray(rawField)
    ? filterCleanHashtags(rawField.filter((item): item is string => typeof item === 'string'))
    : [];
  if (storedTags.length > 0) return storedTags;

  const template = TEMPLATE_BY_ID.get(doc.templateId);
  return extractDocumentAutoHashtags(doc, {
    template,
    templateTags: template?.tags,
    corpusFreq,
    level: 2,
    maxTags: 3,
  }).extractedTags;
}

function tierRank(tier: GraphZoomTier): number {
  if (tier === 'macro') return 0;
  if (tier === 'balanced') return 1;
  return 2;
}

/** 1손 드래그(팬) + 2손 핀치 줌 + 웹 휠/트랙패드 핀치 + 더블탭 줌을 한 번에 관리해요. */
function createGestureGraphController() {
  const animX = new Animated.Value(0);
  const animY = new Animated.Value(0);
  const animScale = new Animated.Value(1);
  // 축소 시 라벨과 히트박스가 12px/46dp 이하로 찌그러지지 않게 네이티브 드라이버 역스케일을 공유해요.
  const nodeInvScale = animScale.interpolate({
    inputRange: [0.35, 0.42, 0.5, 0.62, 0.78, 1.0, 1.5, 2.2],
    outputRange: [2.86, 2.38, 2.0, 1.61, 1.28, 1.0, 0.86, 0.74],
    extrapolate: 'clamp',
  });

  let camera: GraphCameraState = { tx: 0, ty: 0, scale: 1 };
  let lastTier: GraphZoomTier = 'balanced';
  let lastZoomPercent = 100;
  let initialized = false;
  let metrics = {
    worldWidth: 0,
    worldHeight: 0,
    viewportWidth: 0,
    viewportHeight: VIEWPORT_HEIGHT,
    pageX: 0,
    pageY: 0,
  };
  let callbacks: {
    onPanActive?: (active: boolean) => void;
    onTierChange?: (tier: GraphZoomTier) => void;
    onZoomPercentChange?: (percent: number) => void;
    onBackgroundTap?: () => void;
    isNodeTouchActive?: () => boolean;
    isReducedMotion?: () => boolean;
  } = {};

  // 제스처 진행 상태
  let mode: 'idle' | 'pan' | 'pinch' = 'idle';
  let panStartTx = 0;
  let panStartTy = 0;
  let panOriginDx = 0;
  let panOriginDy = 0;
  let pinchStartDist = 1;
  let pinchStartScale = 1;
  let pinchWorldX = 0;
  let pinchWorldY = 0;
  let lastTapAt = 0;
  let lastTapX = 0;
  let lastTapY = 0;

  const notifyScale = (scale: number) => {
    const nextTier = resolveGraphZoomTier(scale);
    if (nextTier !== lastTier) {
      lastTier = nextTier;
      callbacks.onTierChange?.(nextTier);
    }
    const nextPercent = Math.max(35, Math.min(220, Math.round((scale * 100) / 5) * 5));
    if (nextPercent !== lastZoomPercent) {
      lastZoomPercent = nextPercent;
      callbacks.onZoomPercentChange?.(nextPercent);
    }
  };

  const getSafeCenter = () => {
    const left = CANVAS_SAFE_INSETS.left ?? 0;
    const right = Math.max(left + 1, metrics.viewportWidth - (CANVAS_SAFE_INSETS.right ?? 0));
    const top = CANVAS_SAFE_INSETS.top ?? 0;
    const bottom = Math.max(top + 1, metrics.viewportHeight - (CANVAS_SAFE_INSETS.bottom ?? 0));
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      w: right - left,
      h: bottom - top,
    };
  };

  const applyImmediate = (next: GraphCameraState) => {
    camera = next;
    const tr = toCenterOriginTranslate(next, metrics.worldWidth, metrics.worldHeight);
    animX.setValue(tr.x);
    animY.setValue(tr.y);
    animScale.setValue(tr.scale);
    notifyScale(next.scale);
  };

  const getEffectiveMinScale = () => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return GRAPH_MIN_SCALE;
    const safe = getSafeCenter();
    const fit = Math.min(safe.w / metrics.worldWidth, safe.h / metrics.worldHeight);
    return Math.max(0.35, Math.min(GRAPH_MIN_SCALE, fit));
  };

  const clampSafe = (tx: number, ty: number, scale: number, minScale = getEffectiveMinScale()) =>
    clampCameraWithSafeInsets(
      tx,
      ty,
      scale,
      metrics.worldWidth,
      metrics.worldHeight,
      metrics.viewportWidth,
      metrics.viewportHeight,
      CANVAS_SAFE_INSETS,
      minScale,
      GRAPH_MAX_SCALE,
    );

  const zoomSafeAtPoint = (focalX: number, focalY: number, nextScale: number) => {
    const minScale = getEffectiveMinScale();
    const targetScale = Math.max(minScale, Math.min(GRAPH_MAX_SCALE, nextScale));
    const curScale = Math.max(0.01, camera.scale);
    const worldX = (focalX - camera.tx) / curScale;
    const worldY = (focalY - camera.ty) / curScale;
    return clampSafe(
      focalX - worldX * targetScale,
      focalY - worldY * targetScale,
      targetScale,
      minScale,
    );
  };

  const animateTo = (target: GraphCameraState, animated: boolean) => {
    const clamped = clampSafe(target.tx, target.ty, target.scale);
    camera = clamped;
    notifyScale(clamped.scale);
    const tr = toCenterOriginTranslate(clamped, metrics.worldWidth, metrics.worldHeight);
    const shouldAnimate = animated && !callbacks.isReducedMotion?.();
    if (!shouldAnimate) {
      animX.stopAnimation();
      animY.stopAnimation();
      animScale.stopAnimation();
      animX.setValue(tr.x);
      animY.setValue(tr.y);
      animScale.setValue(tr.scale);
      return;
    }
    Animated.parallel([
      Animated.spring(animX, {
        toValue: tr.x,
        useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
        speed: 18,
        bounciness: 2,
      }),
      Animated.spring(animY, {
        toValue: tr.y,
        useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
        speed: 18,
        bounciness: 2,
      }),
      Animated.spring(animScale, {
        toValue: tr.scale,
        useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
        speed: 18,
        bounciness: 2,
      }),
    ]).start();
  };

  const beginPinch = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    if (touches.length < 2) return;
    const [t1, t2] = [touches[0], touches[1]];
    mode = 'pinch';
    pinchStartDist = Math.max(12, Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY));
    pinchStartScale = camera.scale;
    const midX = (t1.pageX + t2.pageX) / 2 - metrics.pageX;
    const midY = (t1.pageY + t2.pageY) / 2 - metrics.pageY;
    const clampedMidX = Math.max(0, Math.min(metrics.viewportWidth, midX));
    const clampedMidY = Math.max(0, Math.min(metrics.viewportHeight, midY));
    pinchWorldX = (clampedMidX - camera.tx) / Math.max(0.01, camera.scale);
    pinchWorldY = (clampedMidY - camera.ty) / Math.max(0.01, camera.scale);
  };

  const beginPan = (g: PanResponderGestureState) => {
    mode = 'pan';
    panStartTx = camera.tx;
    panStartTy = camera.ty;
    panOriginDx = g.dx;
    panOriginDy = g.dy;
  };

  const resetOverview = (animated: boolean) => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
    const target = computeOverviewCamera(
      metrics.worldWidth,
      metrics.worldHeight,
      metrics.viewportWidth,
      metrics.viewportHeight,
      CANVAS_SAFE_INSETS,
      getEffectiveMinScale(),
    );
    animateTo(target, animated);
  };

  const endGesture = (e: GestureResponderEvent, g: PanResponderGestureState) => {
    callbacks.onPanActive?.(false);
    const wasTinyTap = mode !== 'pinch' && Math.hypot(g.dx, g.dy) < CANVAS_PAN_SLOP;
    mode = 'idle';
    if (wasTinyTap) {
      const now = Date.now();
      const tapX = Math.max(
        0,
        Math.min(metrics.viewportWidth, e.nativeEvent.pageX - metrics.pageX),
      );
      const tapY = Math.max(
        0,
        Math.min(metrics.viewportHeight, e.nativeEvent.pageY - metrics.pageY),
      );
      if (now - lastTapAt < DOUBLE_TAP_MS && Math.hypot(tapX - lastTapX, tapY - lastTapY) < 36) {
        lastTapAt = 0;
        if (camera.scale >= 1.32) {
          resetOverview(true);
        } else {
          animateTo(zoomSafeAtPoint(tapX, tapY, 1.55), true);
        }
        return;
      }
      lastTapAt = now;
      lastTapX = tapX;
      lastTapY = tapY;
      callbacks.onBackgroundTap?.();
      return;
    }
    animateTo(camera, true);
  };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: (e) => {
      const touches = e.nativeEvent.touches?.length ?? 0;
      if (touches < 2 && callbacks.isNodeTouchActive?.()) return false;
      return true;
    },
    onStartShouldSetPanResponderCapture: (e) => {
      return (e.nativeEvent.touches?.length ?? 0) >= 2;
    },
    onMoveShouldSetPanResponder: (e, g) => {
      const touches = getActiveTouchCount(e, g);
      if (touches < 2 && callbacks.isNodeTouchActive?.()) return false;
      return touches >= 2 || Math.hypot(g.dx, g.dy) >= CANVAS_PAN_SLOP;
    },
    onMoveShouldSetPanResponderCapture: (e, g) => {
      return getActiveTouchCount(e, g) >= 2;
    },
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (e, g) => {
      animX.stopAnimation();
      animY.stopAnimation();
      animScale.stopAnimation();
      callbacks.onPanActive?.(true);
      if ((e.nativeEvent.touches?.length ?? 0) >= 2) {
        beginPinch(e);
      } else {
        mode = 'idle';
        panStartTx = camera.tx;
        panStartTy = camera.ty;
        panOriginDx = g.dx;
        panOriginDy = g.dy;
      }
    },
    onPanResponderMove: (e, g) => {
      const touches = e.nativeEvent.touches;
      if (touches.length >= 2) {
        if (mode !== 'pinch') {
          beginPinch(e);
          return;
        }
        const [t1, t2] = [touches[0], touches[1]];
        const dist = Math.max(12, Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY));
        const minScale = getEffectiveMinScale();
        const nextScale = Math.max(
          minScale,
          Math.min(GRAPH_MAX_SCALE, pinchStartScale * (dist / pinchStartDist)),
        );
        const midX = Math.max(
          0,
          Math.min(metrics.viewportWidth, (t1.pageX + t2.pageX) / 2 - metrics.pageX),
        );
        const midY = Math.max(
          0,
          Math.min(metrics.viewportHeight, (t1.pageY + t2.pageY) / 2 - metrics.pageY),
        );
        const next = clampSafe(
          midX - pinchWorldX * nextScale,
          midY - pinchWorldY * nextScale,
          nextScale,
          minScale,
        );
        applyImmediate(next);
        return;
      }

      if (mode === 'idle') {
        if (Math.hypot(g.dx, g.dy) < CANVAS_PAN_SLOP) return;
        mode = 'pan';
      } else if (mode !== 'pan') {
        beginPan(g);
      }
      const rawTx = panStartTx + (g.dx - panOriginDx);
      const rawTy = panStartTy + (g.dy - panOriginDy);
      const clamped = clampSafe(rawTx, rawTy, camera.scale);
      applyImmediate({
        tx: clamped.tx + (rawTx - clamped.tx) * 0.28,
        ty: clamped.ty + (rawTy - clamped.ty) * 0.28,
        scale: camera.scale,
      });
    },
    onPanResponderRelease: endGesture,
    onPanResponderTerminate: (e, g) => {
      callbacks.onPanActive?.(false);
      const wasActive = mode !== 'idle';
      mode = 'idle';
      if (wasActive || Math.hypot(g.dx, g.dy) >= CANVAS_PAN_SLOP || e.nativeEvent.touches.length >= 2) {
        animateTo(camera, true);
      }
    },
  });

  return {
    animX,
    animY,
    animScale,
    nodeInvScale,
    panHandlers: panResponder.panHandlers,
    syncMetrics(
      next: {
        worldWidth: number;
        worldHeight: number;
        viewportWidth: number;
        viewportHeight: number;
      },
      nextCallbacks: typeof callbacks,
    ) {
      metrics = { ...metrics, ...next };
      callbacks = nextCallbacks;
    },
    setPageOrigin(pageX: number, pageY: number) {
      metrics = { ...metrics, pageX, pageY };
    },
    zoomAtPoint(focalX: number, focalY: number, scaleFactor: number) {
      if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      applyImmediate(zoomSafeAtPoint(focalX, focalY, camera.scale * scaleFactor));
    },
    zoomStep(scaleFactor: number) {
      if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      const safe = getSafeCenter();
      animateTo(zoomSafeAtPoint(safe.x, safe.y, camera.scale * scaleFactor), true);
    },
    centerOn(node: { x: number; y: number } | undefined, preferredScale?: number, force?: boolean) {
      if (!node || metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      const minScale = getEffectiveMinScale();
      const targetScale = Math.max(
        minScale,
        Math.min(GRAPH_MAX_SCALE, preferredScale ?? Math.max(camera.scale, 1)),
      );
      const safe = getSafeCenter();
      const target = clampSafe(
        safe.x - node.x * targetScale,
        safe.y - node.y * targetScale,
        targetScale,
        minScale,
      );
      const shouldAnimate = force ?? initialized;
      initialized = true;
      animateTo(target, shouldAnimate);
    },
    fitOverview(forceAnimated?: boolean) {
      const shouldAnimate = forceAnimated ?? initialized;
      initialized = true;
      resetOverview(shouldAnimate);
    },
    getScale() {
      return camera.scale;
    },
  };
}

function TagPillButton({
  label,
  selected = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={4}
      onPress={onPress}
      className={`min-h-[40px] items-center justify-center rounded-full border px-3.5 ${
        selected ? 'border-foreground bg-foreground' : 'border-border bg-card'
      }`}
    >
      <Text className={`text-xs ${selected ? 'font-bold text-background' : 'font-medium text-foreground'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 캘린더 일정·할 일과 세션 문서가 함께 사용하는 공용 해시태그 연결망 화면이에요.
 * - 직접 1손 드래그, 2손 핀치 줌(웹 휠/트랙패드 핀치), 더블탭으로 자유롭게 탐색해요.
 * - 확대 배율과 선택 태그에 따라 표시 수와 1촌·2촌·배경 깊이를 자동으로 구분해요.
 */
export function HashtagGraphSheet({
  events,
  tasks,
  documents,
  initialSource = 'all',
  initialView = 'tags',
  initialTag,
  onOpenDocument,
  onSelectEvent,
  onSelectTask,
  onClose,
}: {
  events?: readonly CalendarEvent[];
  tasks?: readonly Card[];
  documents?: readonly Document[];
  initialSource?: HashtagGraphSource;
  initialView?: HashtagGraphViewMode;
  initialTag?: string;
  onOpenDocument?: (docId: string) => void;
  onSelectEvent?: (event: CalendarEvent) => void;
  onSelectTask?: (task: Card) => void;
  onClose: () => void;
}) {
  const calendarStore = useCalendar();
  const effectiveEvents = events ?? calendarStore.events;
  const effectiveTasks = tasks ?? calendarStore.tasks;
  const reducedMotion = useReducedMotion() ?? false;
  const dataContextVersion = useDataContextVersion();

  const [loadedDocs, setLoadedDocs] = useState<Document[]>([]);
  useEffect(() => {
    if (documents !== undefined) return;
    let alive = true;
    listAllDocuments()
      .then((list) => {
        if (alive) setLoadedDocs(list);
      })
      .catch(() => {
        if (alive) setLoadedDocs([]);
      });
    return () => {
      alive = false;
    };
  }, [dataContextVersion, documents]);
  const effectiveDocuments = documents ?? loadedDocs;

  const [viewMode, setViewMode] = useState<HashtagGraphViewMode>(initialView);
  const [source, setSource] = useState<HashtagGraphSource>(initialSource);
  const [focusedTag, setFocusedTag] = useState<string | undefined>(initialTag);
  const [canvasLens, setCanvasLens] = useState<HashtagCanvasLens>(initialTag ? 'orbit' : 'map');
  const [crossDomainOnly, setCrossDomainOnly] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeCluster, setActiveCluster] = useState<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [itemFilter, setItemFilter] = useState<InspectedItemFilter>('all');
  const [categoryVersion, setCategoryVersion] = useState(0);
  const [manageOpen, setManageOpen] = useState(false);
  const scrollLockRef = useRef<SheetScrollLockHandle>(null);
  const inspectorYRef = useRef(0);

  // 실기기 ScrollView가 수직/대각선 터치를 가로채기 전에 LockableSheetScrollView 내부에서만 스크롤을 잠가요.
  const handleGraphInteractionLock = useCallback((locked: boolean) => {
    scrollLockRef.current?.setLocked(locked);
  }, []);

  const calendarRawItems = useMemo(
    () => [
      ...effectiveEvents.map((e) => ({
        id: e.id,
        title: e.title,
        kind: 'event' as const,
        startAt: e.startAt,
        endAt: e.endAt,
      })),
      ...effectiveTasks
        .filter((t) => t.status !== 'dismissed')
        .map((t) => ({
          id: t.id,
          title: t.title,
          kind: 'task' as const,
          startAt: t.startAt,
          endAt: t.endAt,
        })),
    ],
    [effectiveEvents, effectiveTasks],
  );

  const { itemsWithTags: calendarTagItems, corpusFreq } = useResolvedCalendarTags(calendarRawItems);

  const combinedCorpusFreq = useMemo(() => {
    const merged = new Map<string, number>(corpusFreq);
    const docFreq = buildCorpusFrequency(
      effectiveDocuments.map((doc) => ({
        title: `${doc.title} ${cleanDocumentBodyExcerpt(doc.body, 320, TEMPLATE_BY_ID.get(doc.templateId))}`,
        tags: doc.tags,
      })),
    );
    for (const [token, count] of docFreq.entries()) {
      merged.set(token, (merged.get(token) ?? 0) + count);
    }
    return merged;
  }, [corpusFreq, effectiveDocuments]);

  const documentTagItems = useMemo<(TagGraphItem & { contextText?: string })[]>(
    () =>
      effectiveDocuments.map((doc) => {
        const template = TEMPLATE_BY_ID.get(doc.templateId);
        const excerpt = cleanDocumentBodyExcerpt(doc.body, 140, template);
        return {
          id: doc.id,
          title: doc.title,
          contextText: excerpt ? `${doc.title} ${excerpt}` : doc.title,
          kind: 'document' as const,
          updatedAt: doc.updatedAt,
          subtitle:
            template?.name ?? (doc.templateId === 'markdown' ? '마크다운 문서' : '세션 문서'),
          tags: resolveSessionDocumentTags(doc, combinedCorpusFreq),
        };
      }),
    [combinedCorpusFreq, effectiveDocuments],
  );

  const items = useMemo<(TagGraphItem & { contextText?: string })[]>(() => {
    const calList: (TagGraphItem & { contextText?: string })[] = calendarTagItems.map((item) => ({
      id: item.id,
      title: item.cleanTitle,
      kind: item.kind,
      startAt: item.startAt,
      endAt: item.endAt,
      tags: item.tags,
    }));
    if (source === 'calendar') return calList;
    if (source === 'sessions') return documentTagItems;
    return [...calList, ...documentTagItems];
  }, [calendarTagItems, documentTagItems, source]);

  const { modelVectors: activeVectors, categories } = useCalendarTagSimilarity(
    items,
    categoryVersion,
  );
  const semanticLinks = useMemo(
    () =>
      computeSemanticLinks(items, {
        vectors: activeVectors ?? undefined,
        categories,
      }),
    [items, activeVectors, categories],
  );

  const graph = useMemo(
    () => buildHashtagGraph(items, { semanticLinks, categories }),
    [items, semanticLinks, categories],
  );

  const crossDomainTags = useMemo(() => {
    const set = new Set<string>();
    for (const node of graph) {
      if (computeDomainArcBreakdown(node.items).isCrossDomain) {
        set.add(node.tag);
      }
    }
    return set;
  }, [graph]);

  const topCrossDomainNode = useMemo(() => {
    let best: TagNode | undefined;
    for (const node of graph) {
      if (!crossDomainTags.has(node.tag)) continue;
      if (!best) {
        best = node;
        continue;
      }
      const candBad = isUnnaturalHashtagToken(node.tag);
      const bestBad = isUnnaturalHashtagToken(best.tag);
      if (candBad !== bestBad) {
        if (!candBad) best = node;
      } else if (node.weight > best.weight) {
        best = node;
      }
    }
    return best;
  }, [crossDomainTags, graph]);

  const topCrossDomainBreakdown = useMemo(
    () => (topCrossDomainNode ? computeDomainArcBreakdown(topCrossDomainNode.items) : undefined),
    [topCrossDomainNode],
  );

  const displayGraph = useMemo(() => {
    if (!crossDomainOnly) return graph;
    return graph.filter((node) => crossDomainTags.has(node.tag));
  }, [crossDomainOnly, crossDomainTags, graph]);

  const focusedNode = useMemo(
    () => (focusedTag ? displayGraph.find((n) => n.tag === focusedTag) : undefined),
    [displayGraph, focusedTag],
  );
  const inspectedNode =
    focusedNode ??
    displayGraph.find((n) => n.links.size > 0 || (n.semanticLinks?.size ?? 0) > 0) ??
    displayGraph[0];

  const stats = useMemo(() => {
    const edges = buildHashtagEdges(displayGraph);
    const calIds = new Set<string>();
    const docIds = new Set<string>();
    for (const node of displayGraph) {
      for (const item of node.items) {
        if (item.kind === 'document') docIds.add(item.id);
        else calIds.add(item.id);
      }
    }
    return {
      nodes: displayGraph.length,
      edges: edges.length,
      crossDomain: crossDomainTags.size,
      calendarItems: calIds.size,
      documentItems: docIds.size,
    };
  }, [crossDomainTags.size, displayGraph]);

  const legend = useMemo(() => {
    const clusters = new Map<number, { rep: TagNode; count: number; categoryName?: string }>();
    const isBetterRep = (cand: TagNode, current: TagNode) => {
      const candBad = isUnnaturalHashtagToken(cand.tag);
      const curBad = isUnnaturalHashtagToken(current.tag);
      if (candBad !== curBad) return !candBad;
      return cand.weight > current.weight;
    };
    for (const node of displayGraph) {
      const existing = clusters.get(node.cluster);
      if (!existing) {
        clusters.set(node.cluster, {
          rep: node,
          count: 1,
          categoryName: node.categoryName,
        });
      } else {
        existing.count += 1;
        if (isBetterRep(node, existing.rep)) existing.rep = node;
        if (!existing.categoryName && node.categoryName) existing.categoryName = node.categoryName;
      }
    }
    return [...clusters.entries()].sort((a, b) => b[1].count - a[1].count || a[0] - b[0]);
  }, [displayGraph]);

  const effectiveCluster =
    activeCluster !== undefined && legend.some(([id]) => id === activeCluster)
      ? activeCluster
      : undefined;

  const related = useMemo(
    () =>
      inspectedNode
        ? [...inspectedNode.links.entries()].sort(
            ([a, ac], [b, bc]) => bc - ac || a.localeCompare(b, 'ko'),
          )
        : [],
    [inspectedNode],
  );
  const relatedSemantic = useMemo(() => {
    if (!inspectedNode?.semanticLinks) return [];
    const directSet = new Set(inspectedNode.links.keys());
    return [...inspectedNode.semanticLinks.entries()]
      .filter(([tag]) => !directSet.has(tag))
      .sort(([a, am], [b, bm]) => bm.similarity - am.similarity || a.localeCompare(b, 'ko'));
  }, [inspectedNode]);

  const inspectedBreakdown = useMemo(() => {
    if (!inspectedNode) {
      return { events: 0, tasks: 0, documents: 0, total: 0, isCrossDomain: false };
    }
    const arc = computeDomainArcBreakdown(inspectedNode.items);
    return {
      events: arc.eventCount,
      tasks: arc.taskCount,
      documents: arc.docCount,
      total: arc.totalCount,
      isCrossDomain: arc.isCrossDomain,
    };
  }, [inspectedNode]);

  const hasMixedInspectedKinds =
    [inspectedBreakdown.events, inspectedBreakdown.tasks, inspectedBreakdown.documents].filter(
      (n) => n > 0,
    ).length >= 2;
  const effectiveItemFilter: InspectedItemFilter = hasMixedInspectedKinds ? itemFilter : 'all';

  const sortedInspectedItems = useMemo(() => {
    if (!inspectedNode) return [];
    const filtered =
      effectiveItemFilter === 'all'
        ? inspectedNode.items
        : inspectedNode.items.filter((item) => item.kind === effectiveItemFilter);
    return [...filtered].sort((a, b) => {
      const aStamp = a.startAt ?? a.updatedAt ?? '';
      const bStamp = b.startAt ?? b.updatedAt ?? '';
      if (aStamp && bStamp && aStamp !== bStamp) return bStamp.localeCompare(aStamp);
      if (aStamp && !bStamp) return -1;
      if (!aStamp && bStamp) return 1;
      return a.title.localeCompare(b.title, 'ko');
    });
  }, [effectiveItemFilter, inspectedNode]);

  const normalizedQuery = query.trim().toLowerCase().replace(/^#+/, '');
  const filteredTags = useMemo(
    () =>
      normalizedQuery
        ? displayGraph.filter(
            (n) =>
              n.tag.slice(1).includes(normalizedQuery) ||
              (n.categoryName?.toLowerCase().includes(normalizedQuery) ?? false),
          )
        : displayGraph,
    [displayGraph, normalizedQuery],
  );
  const matchedTags = useMemo(
    () => (normalizedQuery ? new Set(filteredTags.map((n) => n.tag)) : undefined),
    [filteredTags, normalizedQuery],
  );
  const inspectedStyle = inspectedNode
    ? CLUSTER_STYLES[inspectedNode.cluster % CLUSTER_STYLES.length]
    : CLUSTER_STYLES[0];

  const eventById = useMemo(
    () => new Map(effectiveEvents.map((event) => [event.id, event])),
    [effectiveEvents],
  );
  const taskById = useMemo(
    () => new Map(effectiveTasks.map((task) => [task.id, task])),
    [effectiveTasks],
  );

  const handleOpenDocument = useCallback(
    (docId: string) => {
      onClose();
      if (onOpenDocument) {
        onOpenDocument(docId);
      } else {
        router.push({ pathname: '/editor/[id]', params: { id: docId } });
      }
    },
    [onClose, onOpenDocument],
  );

  const handleOpenCalendarItem = useCallback(
    (item: TagGraphItem) => {
      if (item.kind === 'event' && onSelectEvent) {
        const targetEvent = eventById.get(item.id);
        if (targetEvent) {
          onClose();
          onSelectEvent(targetEvent);
        }
        return;
      }
      if (item.kind === 'task' && onSelectTask) {
        const targetTask = taskById.get(item.id);
        if (targetTask) {
          onClose();
          onSelectTask(targetTask);
        }
      }
    },
    [eventById, onClose, onSelectEvent, onSelectTask, taskById],
  );

  const handleSelectTag = useCallback((tag: string | undefined) => {
    setFocusedTag(tag);
    setCanvasLens((prev) => (prev === 'list' ? 'list' : tag ? 'orbit' : 'map'));
  }, []);

  const handleSelectTagFromList = useCallback(
    (tag: string) => {
      setFocusedTag(tag);
      setTimeout(() => {
        if (inspectorYRef.current > 0) {
          scrollLockRef.current?.scrollTo({
            y: Math.max(0, inspectorYRef.current - 12),
            animated: !reducedMotion,
          });
        }
      }, 40);
    },
    [reducedMotion],
  );

  // 웹 Modal이 열릴 때 dialog 래퍼에 걸린 초기 포커스가 첫 노드 터치 중 blur 종료를 유발하지 않도록 정리해요.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const timer = setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && active.tagName === 'DIV') {
        active.blur();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  const handleJumpToTag = useCallback((tag: string) => {
    setActiveCluster(undefined);
    setFocusedTag(tag);
    setCanvasLens((prev) => (prev === 'list' ? 'list' : 'orbit'));
  }, []);

  const handleSearchSubmit = useCallback(() => {
    if (!normalizedQuery || filteredTags.length === 0) return;
    setActiveCluster(undefined);
    setFocusedTag(filteredTags[0].tag);
    setCanvasLens((prev) => (prev === 'list' ? 'list' : 'orbit'));
  }, [filteredTags, normalizedQuery]);

  const handleSwitchLens = useCallback(
    (nextLens: HashtagCanvasLens) => {
      if (nextLens === 'orbit' && !focusedNode) {
        const autoTarget = topCrossDomainNode?.tag ?? inspectedNode?.tag;
        if (autoTarget) setFocusedTag(autoTarget);
      }
      setCanvasLens(nextLens);
    },
    [focusedNode, inspectedNode?.tag, topCrossDomainNode?.tag],
  );

  const handleToggleCrossDomainOnly = useCallback(() => {
    setCrossDomainOnly((prev) => {
      const next = !prev;
      if (next) {
        setSource('all');
        setActiveCluster(undefined);
      }
      return next;
    });
  }, []);

  return (
    <Modal
      visible
      animationType={reducedMotion ? 'none' : 'slide'}
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView className="flex-1 bg-background">
        <LockableSheetScrollView
          ref={scrollLockRef}
          contentContainerClassName="mx-auto w-full max-w-[960px] gap-2.5 px-4 pb-10 pt-2"
          keyboardShouldPersistTaps="handled"
        >
          {/* 1단: 모드 전환 + 검색 + 닫기 통합 헤더 (중복 타이틀 제거로 캔버스 공간 확보) */}
          <View className="flex-row items-center justify-between gap-2 border-b border-border pb-2">
            <View className="flex-1" accessibilityRole="header">
              <SegmentTabs
                items={VIEW_MODE_TABS.map((tab) => tab.label)}
                active={
                  VIEW_MODE_TABS.find((tab) => tab.key === viewMode)?.label ??
                  VIEW_MODE_TABS[0].label
                }
                onChange={(label) => {
                  const found = VIEW_MODE_TABS.find((tab) => tab.label === label);
                  if (found) setViewMode(found.key);
                }}
              />
            </View>
            <View className="flex-row items-center gap-1">
              {viewMode === 'tags' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="해시태그 검색 열기"
                  accessibilityState={{ expanded: searchOpen || query.length > 0 }}
                  hitSlop={6}
                  onPress={() => {
                    if (searchOpen && query.length === 0) {
                      setSearchOpen(false);
                    } else {
                      setSearchOpen(true);
                    }
                  }}
                  className={`h-10 w-10 items-center justify-center rounded-full border ${
                    searchOpen || query.length > 0
                      ? 'border-primary bg-primary-soft'
                      : 'border-transparent active:bg-muted'
                  }`}
                >
                  <Icon
                    as={SearchIcon}
                    size={18}
                    className={
                      searchOpen || query.length > 0
                        ? 'text-primary-soft-foreground'
                        : 'text-foreground'
                    }
                  />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="닫기"
                hitSlop={6}
                onPress={onClose}
                className="h-10 w-10 items-center justify-center rounded-full active:bg-muted"
              >
                <Icon as={XIcon} size={20} className="text-foreground" />
              </Pressable>
            </View>
          </View>

          {viewMode === 'documents' ? (
            <DocumentClusterView
              documents={effectiveDocuments}
              onOpenDocument={handleOpenDocument}
            />
          ) : (
            <>
              {/* 2단: 출처 + 교차 연결만 + 군집 칩 통합 가로 필터 리본 */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="flex-row items-center gap-1.5 py-0.5"
              >
                <View className="h-10 flex-row items-center rounded-full bg-muted p-1">
                  {SOURCE_TABS.map((tab) => {
                    const active = source === tab.key;
                    return (
                      <Pressable
                        key={tab.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        hitSlop={4}
                        onPress={() => {
                          setSource(tab.key);
                          if (tab.key !== 'all') setCrossDomainOnly(false);
                          setActiveCluster(undefined);
                        }}
                        className={`h-8 items-center justify-center rounded-full px-3 ${
                          active ? 'border border-border/60 bg-card' : 'bg-transparent'
                        }`}
                      >
                        <Text
                          className={`text-xs ${
                            active
                              ? 'font-bold text-foreground'
                              : 'font-medium text-muted-foreground'
                          }`}
                        >
                          {tab.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: crossDomainOnly }}
                  hitSlop={4}
                  onPress={handleToggleCrossDomainOnly}
                  className={`h-10 flex-row items-center gap-1.5 rounded-full border px-3.5 ${
                    crossDomainOnly
                      ? 'border-primary bg-primary-soft'
                      : 'border-border bg-card active:bg-muted'
                  }`}
                >
                  <View
                    className={`h-2 w-2 rotate-45 ${
                      crossDomainOnly ? 'bg-primary' : 'bg-primary/70'
                    }`}
                  />
                  <Text
                    className={`text-xs font-semibold ${
                      crossDomainOnly ? 'text-primary-soft-foreground' : 'text-foreground'
                    }`}
                  >
                    교차 연결만 {stats.crossDomain}
                  </Text>
                </Pressable>

                {legend.length > 1 ? (
                  <>
                    <View className="mx-0.5 h-4 w-px bg-border" />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: effectiveCluster === undefined }}
                      hitSlop={4}
                      onPress={() => {
                        setActiveCluster(undefined);
                        setFocusedTag(undefined);
                        setCanvasLens((prev) => (prev === 'list' ? 'list' : 'map'));
                      }}
                      className={`h-10 flex-row items-center rounded-full border px-3.5 ${
                        effectiveCluster === undefined
                          ? 'border-foreground bg-foreground'
                          : 'border-border bg-card'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          effectiveCluster === undefined ? 'text-background' : 'text-foreground'
                        }`}
                      >
                        전체 군집 ({legend.length})
                      </Text>
                    </Pressable>
                    {legend.map(([clusterId, info]) => {
                      const isActive = effectiveCluster === clusterId;
                      const style = CLUSTER_STYLES[clusterId % CLUSTER_STYLES.length];
                      return (
                        <Pressable
                          key={clusterId}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                          hitSlop={4}
                          onPress={() => {
                            if (isActive) {
                              setActiveCluster(undefined);
                              setCanvasLens((prev) => (prev === 'list' ? 'list' : 'map'));
                            } else {
                              setActiveCluster(clusterId);
                              setFocusedTag(info.rep.tag);
                              setCanvasLens((prev) => (prev === 'list' ? 'list' : 'map'));
                            }
                          }}
                          className={`h-10 flex-row items-center gap-1.5 rounded-full border px-3.5 ${
                            isActive ? `${style.haloBg} ${style.border}` : 'border-border bg-card'
                          }`}
                        >
                          <View className={`h-2.5 w-2.5 rounded-full ${style.bg}`} />
                          <Text
                            className={`text-xs font-semibold ${
                              isActive ? 'text-foreground' : 'text-muted-foreground'
                            }`}
                          >
                            {info.categoryName ?? info.rep.tag} ({info.count})
                          </Text>
                        </Pressable>
                      );
                    })}
                  </>
                ) : null}
              </ScrollView>

          {inspectedNode ? (
            <>
              {searchOpen || query.length > 0 ? (
                <View className="flex-row items-center gap-2">
                  <View className="relative flex-1 justify-center">
                    <View
                      pointerEvents="none"
                      className="absolute left-3 z-10 items-center justify-center"
                    >
                      <Icon as={SearchIcon} size={15} className="text-muted-foreground" />
                    </View>
                    <Input
                      accessibilityLabel="해시태그 검색"
                      value={query}
                      onChangeText={setQuery}
                      onSubmitEditing={handleSearchSubmit}
                      returnKeyType="search"
                      placeholder="태그 또는 카테고리 검색"
                      autoCapitalize="none"
                      autoCorrect={false}
                      className="h-10 pl-9"
                    />
                  </View>
                  {normalizedQuery.length > 0 ? (
                    <View className="rounded-full bg-muted px-2.5 py-1">
                      <Text className="text-xs font-semibold text-muted-foreground">
                        {filteredTags.length}개
                      </Text>
                    </View>
                  ) : null}
                  {query.length > 0 ? (
                    <Button variant="ghost" size="sm" onPress={() => setQuery('')}>
                      <Text>지우기</Text>
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" onPress={() => setSearchOpen(false)}>
                      <Text>닫기</Text>
                    </Button>
                  )}
                </View>
              ) : null}

              {normalizedQuery.length > 0 && (
                <View className="flex-row flex-wrap gap-2">
                  {filteredTags.length > 0 ? (
                    filteredTags.slice(0, 12).map((n) => (
                      <TagPillButton
                        key={n.tag}
                        label={`${n.tag} (${n.items.length})`}
                        selected={n.tag === focusedNode?.tag}
                        onPress={() => handleJumpToTag(n.tag)}
                      />
                    ))
                  ) : (
                    <Text className="text-xs text-muted-foreground">
                      검색 조건에 맞는 해시태그가 없어요.
                    </Text>
                  )}
                </View>
              )}

              {/* 3-렌즈 전환 바 (지도 | 오빗 | 목록) + 전체 조망 복귀 */}
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center rounded-full border border-border bg-card p-0.5">
                  {(
                    [
                      ['map', '지도', MapIcon],
                      ['orbit', '오빗', OrbitIcon],
                      ['list', '목록', ListIcon],
                    ] as const
                  ).map(([lensKey, label, LensIcon]) => {
                    const active = canvasLens === lensKey;
                    return (
                      <Pressable
                        key={lensKey}
                        accessibilityRole="button"
                        accessibilityLabel={`${label} 보기로 전환`}
                        accessibilityState={{ selected: active }}
                        hitSlop={4}
                        onPress={() => handleSwitchLens(lensKey)}
                        className={`min-h-[40px] flex-row items-center justify-center gap-1.5 rounded-full px-3 ${
                          active ? 'bg-foreground' : 'bg-transparent'
                        }`}
                      >
                        <Icon
                          as={LensIcon}
                          size={14}
                          className={active ? 'text-background' : 'text-muted-foreground'}
                        />
                        <Text
                          className={`text-xs ${
                            active ? 'font-bold text-background' : 'font-semibold text-foreground'
                          }`}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {focusedNode ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="선택 해제하고 전체 지도로 돌아가기"
                    hitSlop={4}
                    onPress={() => {
                      setFocusedTag(undefined);
                      setCanvasLens((prev) => (prev === 'list' ? 'list' : 'map'));
                    }}
                    className="h-10 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3.5 active:bg-muted"
                  >
                    <Icon as={RotateCcwIcon} size={13} className="text-foreground" />
                    <Text className="text-xs font-semibold text-foreground">전체 조망</Text>
                  </Pressable>
                ) : null}
              </View>

              {canvasLens === 'list' ? (
                <HashtagListView
                  graph={displayGraph}
                  activeCluster={effectiveCluster}
                  matchedTags={matchedTags}
                  selectedTag={focusedNode?.tag}
                  onSelectTag={handleSelectTagFromList}
                />
              ) : (
                <InteractiveHashtagCanvas
                  source={source}
                  crossDomainOnly={crossDomainOnly}
                  graph={displayGraph}
                  fullGraph={graph}
                  summary={stats}
                  focusedTag={focusedNode?.tag}
                  canvasLens={canvasLens}
                  activeCluster={effectiveCluster}
                  matchedTags={matchedTags}
                  reducedMotion={reducedMotion}
                  onPanActiveChange={handleGraphInteractionLock}
                  onSelect={handleSelectTag}
                />
              )}

              {/* 하단 인스펙터 및 관련 항목 영역 */}
              <View
                className="gap-3.5 pt-1"
                onLayout={(e) => {
                  inspectorYRef.current = e.nativeEvent.layout.y;
                }}
              >
              {/* 전체 조망 상태에서 시간과 생각을 잇는 대표 교차 허브 또는 신규 사용자 온보딩 안내 */}
              {!focusedNode ? (
                topCrossDomainNode && topCrossDomainBreakdown ? (
                  <View className="flex-row items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary-soft/65 px-3.5 py-2.5">
                    <View className="flex-1 gap-0.5">
                      <Text className="text-xs font-bold text-primary-soft-foreground">
                        시간과 생각 교차 허브
                      </Text>
                      <Text className="text-xs font-semibold text-foreground">
                        {topCrossDomainNode.tag}, 일정과 할 일{' '}
                        {topCrossDomainBreakdown.eventCount + topCrossDomainBreakdown.taskCount}건,
                        세션 문서 {topCrossDomainBreakdown.docCount}건
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${topCrossDomainNode.tag} 오빗으로 자세히 보기`}
                      hitSlop={4}
                      onPress={() => {
                        setActiveCluster(undefined);
                        setFocusedTag(topCrossDomainNode.tag);
                        setCanvasLens('orbit');
                      }}
                      className="h-10 items-center justify-center rounded-full bg-primary px-3.5 active:opacity-85"
                    >
                      <Text className="text-xs font-bold text-primary-foreground">오빗 열기</Text>
                    </Pressable>
                  </View>
                ) : stats.calendarItems === 0 && stats.documentItems > 0 ? (
                  <View className="rounded-xl border border-border bg-idea-soft/80 px-3.5 py-2.5">
                    <Text className="text-xs font-semibold text-foreground">
                      일정이나 할 일을 더하면 시간과 생각 교차 고리가 자동으로 연결돼요
                    </Text>
                  </View>
                ) : null
              ) : null}

              {/* 선택 태그 Time-Thought 분할 브리지 헤더 */}
              <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
                <View className={`border-l-4 pl-3 ${inspectedStyle.border}`}>
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <View className="flex-row flex-wrap items-center gap-2">
                      <Text
                        accessibilityRole="header"
                        className="text-xl font-bold text-foreground"
                      >
                        {inspectedNode.tag}
                      </Text>
                      {inspectedBreakdown.isCrossDomain ? (
                        <View className="flex-row items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5">
                          <View className="h-1.5 w-1.5 rotate-45 bg-primary" />
                          <Text className="text-xs font-bold text-primary-soft-foreground">
                            교차 허브
                          </Text>
                        </View>
                      ) : null}
                      {inspectedNode.categoryName ? (
                        <View className="rounded-full border border-border bg-muted px-2 py-0.5">
                          <Text className="text-xs font-semibold text-foreground">
                            {inspectedNode.categoryName}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <View className="flex-row items-center gap-2">
                      <Text className="text-xs font-semibold text-muted-foreground">
                        총 {inspectedBreakdown.total}건
                      </Text>
                      {canvasLens === 'list' ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${inspectedNode.tag} 오빗 보기로 전환`}
                          hitSlop={4}
                          onPress={() => {
                            setFocusedTag(inspectedNode.tag);
                            setCanvasLens('orbit');
                          }}
                          className="h-10 flex-row items-center gap-1 rounded-full border border-primary/40 bg-primary-soft px-3 active:opacity-80"
                        >
                          <Icon
                            as={OrbitIcon}
                            size={13}
                            className="text-primary-soft-foreground"
                          />
                          <Text className="text-xs font-bold text-primary-soft-foreground">
                            오빗 보기
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                </View>

                {inspectedBreakdown.total > 0 ? (
                  <View className="h-2 w-full flex-row overflow-hidden rounded-full bg-muted">
                    {inspectedBreakdown.events > 0 ? (
                      <View
                        className="h-full bg-event"
                        style={{ flex: inspectedBreakdown.events }}
                      />
                    ) : null}
                    {inspectedBreakdown.tasks > 0 ? (
                      <View
                        className="h-full bg-task"
                        style={{ flex: inspectedBreakdown.tasks }}
                      />
                    ) : null}
                    {inspectedBreakdown.documents > 0 ? (
                      <View
                        className="h-full bg-idea"
                        style={{ flex: inspectedBreakdown.documents }}
                      />
                    ) : null}
                  </View>
                ) : null}

                <View className="flex-row gap-2">
                  <View className="flex-1 gap-0.5 rounded-lg border border-border/70 bg-event-soft/75 px-3 py-2">
                    <View className="flex-row items-center gap-1.5">
                      <View className="h-2 w-2 rounded-full bg-event" />
                      {inspectedBreakdown.tasks > 0 ? (
                        <View className="h-2 w-2 rounded-full bg-task" />
                      ) : null}
                      <Text className="text-xs font-semibold text-muted-foreground">
                        캘린더 시간
                      </Text>
                    </View>
                    <Text className="text-xs font-bold text-foreground">
                      일정 {inspectedBreakdown.events}건, 할 일 {inspectedBreakdown.tasks}건
                    </Text>
                  </View>
                  <View className="flex-1 gap-0.5 rounded-lg border border-border/70 bg-idea-soft/80 px-3 py-2">
                    <View className="flex-row items-center gap-1.5">
                      <View className="h-2 w-2 rounded-full bg-idea" />
                      <Text className="text-xs font-semibold text-muted-foreground">
                        세션 생각
                      </Text>
                    </View>
                    <Text className="text-xs font-bold text-foreground">
                      세션 문서 {inspectedBreakdown.documents}건
                    </Text>
                  </View>
                </View>
              </View>

              <DaySectionTitle label="직접 연결된 태그" count={related.length} />
              <View className="flex-row flex-wrap gap-2">
                {related.length ? (
                  related.map(([tag, count]) => (
                    <TagPillButton
                      key={tag}
                      label={`${tag} (${Math.max(1, Math.round(count))})`}
                      selected={tag === focusedNode?.tag}
                      onPress={() => handleJumpToTag(tag)}
                    />
                  ))
                ) : (
                  <Text className="text-xs text-muted-foreground">함께 쓰인 태그가 없어요.</Text>
                )}
              </View>

              {relatedSemantic.length > 0 ? (
                <>
                  <DaySectionTitle label="의미가 비슷한 태그" count={relatedSemantic.length} />
                  <View className="flex-row flex-wrap gap-2">
                    {relatedSemantic.map(([tag, meta]) => (
                      <TagPillButton
                        key={tag}
                        label={`${tag} ${SEMANTIC_REASON_LABEL[meta.reason]} ${Math.round(meta.similarity * 100)}%`}
                        selected={tag === focusedNode?.tag}
                        onPress={() => handleJumpToTag(tag)}
                      />
                    ))}
                  </View>
                </>
              ) : null}

              <DaySectionTitle
                label={`${inspectedNode.tag} 관련 일정, 할 일, 세션 문서`}
                count={sortedInspectedItems.length}
              />
              {hasMixedInspectedKinds ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {(
                    [
                      ['all', `전체 (${inspectedNode.items.length})`],
                      ...(inspectedBreakdown.events > 0
                        ? ([['event', `일정 (${inspectedBreakdown.events})`]] as const)
                        : []),
                      ...(inspectedBreakdown.tasks > 0
                        ? ([['task', `할 일 (${inspectedBreakdown.tasks})`]] as const)
                        : []),
                      ...(inspectedBreakdown.documents > 0
                        ? ([['document', `세션 (${inspectedBreakdown.documents})`]] as const)
                        : []),
                    ] as readonly [InspectedItemFilter, string][]
                  ).map(([key, label]) => (
                    <TagPillButton
                      key={key}
                      label={label}
                      selected={effectiveItemFilter === key}
                      onPress={() => setItemFilter(key)}
                    />
                  ))}
                </View>
              ) : null}
              <View>
                {sortedInspectedItems.map((item, idx) => {
                  if (item.kind === 'document') {
                    const updatedLabel = item.updatedAt ? dayKey(item.updatedAt) : '';
                    return (
                      <View key={`doc:${item.id}`}>
                        {idx > 0 ? <View className="h-px bg-border" /> : null}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${item.title} 세션 문서 열기`}
                          onPress={() => handleOpenDocument(item.id)}
                          className="flex-row items-center gap-3 py-3 active:bg-muted/60"
                        >
                          <View className="h-9 w-9 items-center justify-center rounded-lg bg-idea-soft">
                            <Icon as={FileTextIcon} size={17} className="text-idea" />
                          </View>
                          <View className="flex-1 gap-0.5">
                            <Text className="text-[15px] font-semibold text-foreground">
                              {item.title}
                            </Text>
                            <Text className="text-xs text-muted-foreground">
                              {item.subtitle ?? '세션 문서'}
                              {updatedLabel ? `, ${updatedLabel}` : ''}
                            </Text>
                          </View>
                          <View className="flex-row items-center gap-2">
                            <View className="rounded-full bg-idea-soft px-2 py-0.5">
                              <Text className="text-xs font-bold text-idea">세션 문서</Text>
                            </View>
                            <Icon
                              as={ChevronRightIcon}
                              size={16}
                              className="text-muted-foreground"
                            />
                          </View>
                        </Pressable>
                      </View>
                    );
                  }
                  const startDay = item.startAt ? dayKey(item.startAt) : '';
                  const rangeLabel = formatTimeRangeLabel(item.startAt, item.endAt);
                  const whenText = startDay
                    ? rangeLabel
                      ? `${startDay} (${rangeLabel})`
                      : startDay
                    : '시간 미정';
                  const matchedEvent = item.kind === 'event' ? eventById.get(item.id) : undefined;
                  const matchedTask = item.kind === 'task' ? taskById.get(item.id) : undefined;
                  const canOpen =
                    (item.kind === 'event' && Boolean(onSelectEvent && matchedEvent)) ||
                    (item.kind === 'task' && Boolean(onSelectTask && matchedTask));
                  const cardType = item.kind === 'task' ? 'task' : 'event';
                  const cardTypeLabel = item.kind === 'task' ? '할 일' : '일정';
                  const itemActionLabel = item.kind === 'task' ? '시간 잡기' : '수정';
                  const card = (
                    <RailCard
                      type={cardType}
                      title={item.title}
                      meta={whenText}
                      right={
                        <View className="flex-row items-center gap-2">
                          <TypeChip type={cardType} />
                          {canOpen ? (
                            <View className="flex-row items-center gap-0.5">
                              <Text className="text-xs font-medium text-muted-foreground">
                                {itemActionLabel}
                              </Text>
                              <Icon
                                as={ChevronRightIcon}
                                size={15}
                                className="text-muted-foreground"
                              />
                            </View>
                          ) : null}
                        </View>
                      }
                    />
                  );
                  return (
                    <View key={`cal:${item.id}`}>
                      {idx > 0 ? <View className="h-px bg-border" /> : null}
                      {canOpen ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${cardTypeLabel} ${item.title} ${itemActionLabel}`}
                          onPress={() => handleOpenCalendarItem(item)}
                          className="active:opacity-80"
                        >
                          {card}
                        </Pressable>
                      ) : (
                        card
                      )}
                      <View className="pb-2">
                        <HiddenTagDisclosure
                          itemId={item.id}
                          title={item.title}
                          corpusFreq={corpusFreq}
                          compact
                          onPressTag={handleJumpToTag}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>

              <View className="border-t border-border pt-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: manageOpen }}
                  onPress={() => setManageOpen((open) => !open)}
                  className="flex-row items-center justify-between py-2"
                >
                  <View className="gap-0.5">
                    <Text className="text-sm font-bold text-foreground">
                      태그 카테고리 및 자동 분류 관리
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      묶음 추천, AI 분류, 온디바이스 의미 모델 설정
                    </Text>
                  </View>
                  <Icon
                    as={manageOpen ? ChevronUpIcon : ChevronDownIcon}
                    size={18}
                    className="text-muted-foreground"
                  />
                </Pressable>
                {manageOpen ? (
                  <View className="gap-3 pt-2">
                    <EmbeddingModelCard compact />
                    <TagCategoryPanel
                      tags={graph.map((n) => n.tag)}
                      semanticLinks={semanticLinks}
                      onSelectTag={(tag) => {
                        setActiveCluster(undefined);
                        setFocusedTag(tag);
                      }}
                      onCategoriesChange={() => setCategoryVersion((v) => v + 1)}
                    />
                  </View>
                ) : null}
              </View>
              </View>
            </>
          ) : (
            <View className="items-center gap-3 rounded-xl border border-border bg-card px-5 py-8">
              <View className="h-11 w-11 items-center justify-center rounded-full bg-muted">
                <Icon as={HashIcon} size={20} className="text-muted-foreground" />
              </View>
              <View className="items-center gap-1">
                <Text className="text-center text-sm font-semibold text-foreground">
                  {crossDomainOnly
                    ? '캘린더와 세션 문서에 함께 쓰인 교차 해시태그가 아직 없어요'
                    : source === 'sessions'
                      ? '세션 문서에 연결된 해시태그가 아직 없어요'
                      : source === 'calendar'
                        ? '일정이나 할 일에서 추출된 해시태그가 아직 없어요'
                        : '캘린더와 세션 문서에 연결된 해시태그가 아직 없어요'}
                </Text>
                <Text className="text-center text-xs text-muted-foreground">
                  {crossDomainOnly
                    ? '같은 주제로 일정과 세션 문서를 함께 기록하면 교차 허브가 자동으로 연결돼요.'
                    : '일정을 추가하거나 세션 문서에서 해시태그 자동추출을 실행하면 연결망이 채워져요.'}
                </Text>
              </View>
              {crossDomainOnly ? (
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    setCrossDomainOnly(false);
                    setActiveCluster(undefined);
                  }}
                >
                  <Text>전체 태그 보기</Text>
                </Button>
              ) : source !== 'all' &&
              (calendarTagItems.some((item) => item.tags.length > 0) ||
                documentTagItems.some((item) => (item.tags?.length ?? 0) > 0)) ? (
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    setSource('all');
                    setActiveCluster(undefined);
                  }}
                >
                  <Text>전체 보기</Text>
                </Button>
              ) : null}
            </View>
          )}
            </>
          )}
        </LockableSheetScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** VoiceOver/TalkBack·키보드·빠른 스캔 사용자를 위한 군집별 선형 해시태그 목록 모드예요. */
function HashtagListView({
  graph,
  activeCluster,
  matchedTags,
  selectedTag,
  onSelectTag,
}: {
  graph: readonly TagNode[];
  activeCluster?: number;
  matchedTags?: ReadonlySet<string>;
  selectedTag?: string;
  onSelectTag: (tag: string) => void;
}) {
  const groups = useMemo(() => {
    const filtered = graph.filter((node) => {
      if (activeCluster !== undefined && node.cluster !== activeCluster) return false;
      if (matchedTags && !matchedTags.has(node.tag)) return false;
      return true;
    });
    const byCluster = new Map<number, TagNode[]>();
    for (const node of filtered) {
      const list = byCluster.get(node.cluster) ?? [];
      list.push(node);
      byCluster.set(node.cluster, list);
    }
    return [...byCluster.entries()]
      .map(([clusterId, members]) => {
        const sorted = [...members].sort(
          (a, b) =>
            b.weight - a.weight ||
            b.items.length - a.items.length ||
            a.tag.localeCompare(b.tag, 'ko'),
        );
        const rep =
          sorted.find((n) => !isUnnaturalHashtagToken(n.tag)) ?? sorted[0];
        const categoryName = sorted.find((n) => Boolean(n.categoryName))?.categoryName;
        return {
          clusterId,
          title: categoryName ?? rep.tag,
          members: sorted,
        };
      })
      .sort((a, b) => b.members.length - a.members.length || a.clusterId - b.clusterId);
  }, [activeCluster, graph, matchedTags]);

  const [collapsedByCluster, setCollapsedByCluster] = useState<Record<number, boolean>>({});
  const [expandedLimits, setExpandedLimits] = useState<Record<number, boolean>>({});

  if (groups.length === 0) {
    return (
      <View className="items-center rounded-xl border border-border bg-card px-5 py-8">
        <Text className="text-sm font-semibold text-foreground">
          조건에 맞는 해시태그가 없어요
        </Text>
      </View>
    );
  }

  return (
    <View className="gap-2.5">
      {groups.map((group, groupIndex) => {
        const defaultExpanded =
          Boolean(matchedTags) || activeCluster !== undefined || groupIndex < 3;
        const expanded =
          group.clusterId in collapsedByCluster
            ? !collapsedByCluster[group.clusterId]
            : defaultExpanded;
        const showAll = Boolean(expandedLimits[group.clusterId]);
        const visibleMembers = showAll ? group.members : group.members.slice(0, 8);
        const remaining = group.members.length - visibleMembers.length;
        const style = CLUSTER_STYLES[group.clusterId % CLUSTER_STYLES.length];

        return (
          <View
            key={`list-cluster-${group.clusterId}`}
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${group.title} 군집, 태그 ${group.members.length}개`}
              accessibilityState={{ expanded }}
              onPress={() =>
                setCollapsedByCluster((prev) => ({
                  ...prev,
                  [group.clusterId]: expanded,
                }))
              }
              className="min-h-[48px] flex-row items-center justify-between gap-2 bg-muted/45 px-3.5 py-2.5 active:bg-muted"
            >
              <View className="flex-1 flex-row items-center gap-2">
                <View className={`h-2.5 w-2.5 rounded-full ${style.bg}`} />
                <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
                  {group.title}
                </Text>
                <Text className="text-xs font-semibold text-muted-foreground">
                  {group.members.length}개
                </Text>
              </View>
              <Icon
                as={expanded ? ChevronUpIcon : ChevronDownIcon}
                size={16}
                className="text-muted-foreground"
              />
            </Pressable>

            {expanded ? (
              <View>
                {visibleMembers.map((node, idx) => {
                  const breakdown = computeDomainArcBreakdown(node.items);
                  const isSelected = selectedTag === node.tag;
                  const directNeighbors = [...node.links.entries()]
                    .sort(([, a], [, b]) => b - a)
                    .slice(0, 4);
                  const domainSummary = [
                    breakdown.eventCount > 0 ? `일정 ${breakdown.eventCount}건` : '',
                    breakdown.taskCount > 0 ? `할 일 ${breakdown.taskCount}건` : '',
                    breakdown.docCount > 0 ? `세션 ${breakdown.docCount}건` : '',
                  ]
                    .filter(Boolean)
                    .join(', ');

                  return (
                    <View key={node.tag}>
                      {idx > 0 ? <View className="h-px bg-border" /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={
                          `${node.tag}${breakdown.isCrossDomain ? ', 교차 허브' : ''}, ` +
                          `총 ${breakdown.totalCount}건, ${domainSummary}` +
                          (directNeighbors.length > 0
                            ? `, 직접 연결 ${directNeighbors
                                .slice(0, 3)
                                .map(([t]) => t)
                                .join(', ')}`
                            : '')
                        }
                        accessibilityHint="누르면 아래 상세 패널에서 관련 일정과 문서를 확인합니다"
                        onPress={() => onSelectTag(node.tag)}
                        className={`min-h-[56px] gap-1.5 px-3.5 py-3 active:bg-muted/70 ${
                          isSelected ? 'bg-primary-soft/55' : 'bg-card'
                        }`}
                      >
                        <View className="flex-row items-center justify-between gap-2">
                          <View className="flex-1 flex-row flex-wrap items-center gap-1.5">
                            <Text className="text-sm font-bold text-foreground">{node.tag}</Text>
                            {breakdown.isCrossDomain ? (
                              <View className="flex-row items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5">
                                <View className="h-1.5 w-1.5 rotate-45 bg-primary" />
                                <Text className="text-xs font-semibold text-primary-soft-foreground">
                                  교차 허브
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <View className="flex-row items-center gap-1.5">
                            <View className="rounded-full bg-muted px-2.5 py-0.5">
                              <Text className="text-xs font-bold text-foreground">
                                {breakdown.totalCount}건
                              </Text>
                            </View>
                            <Icon
                              as={ChevronRightIcon}
                              size={16}
                              className="text-muted-foreground"
                            />
                          </View>
                        </View>
                        {domainSummary ? (
                          <Text className="text-xs text-muted-foreground">{domainSummary}</Text>
                        ) : null}
                        {directNeighbors.length > 0 ? (
                          <View className="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                            {directNeighbors.map(([nbTag, weight]) => (
                              <View
                                key={nbTag}
                                className="rounded-full border border-border bg-background px-2 py-0.5"
                              >
                                <Text className="text-xs text-muted-foreground">
                                  {nbTag} {Math.max(1, Math.round(weight))}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ) : null}
                      </Pressable>
                    </View>
                  );
                })}
                {remaining > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${group.title} 군집 태그 ${remaining}개 더 보기`}
                    onPress={() =>
                      setExpandedLimits((prev) => ({
                        ...prev,
                        [group.clusterId]: true,
                      }))
                    }
                    className="min-h-[44px] items-center justify-center border-t border-border bg-muted/30 active:bg-muted"
                  >
                    <Text className="text-xs font-semibold text-primary">
                      {remaining}개 더 보기
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function InteractiveHashtagCanvas({
  source,
  crossDomainOnly,
  graph,
  fullGraph,
  summary,
  focusedTag,
  canvasLens,
  activeCluster,
  matchedTags,
  reducedMotion,
  onPanActiveChange,
  onSelect,
}: {
  source: HashtagGraphSource;
  crossDomainOnly: boolean;
  graph: readonly TagNode[];
  fullGraph: readonly TagNode[];
  summary: { nodes: number; edges: number; calendarItems: number; documentItems: number };
  focusedTag?: string;
  canvasLens: 'map' | 'orbit';
  activeCluster?: number;
  matchedTags?: ReadonlySet<string>;
  reducedMotion: boolean;
  onPanActiveChange: (active: boolean) => void;
  onSelect: (tag: string | undefined) => void;
}) {
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoomTier, setZoomTier] = useState<GraphZoomTier>('balanced');
  const [zoomPercent, setZoomPercent] = useState(100);
  const [controller] = useState(() => createGestureGraphController());
  const [offsetsByContext, setOffsetsByContext] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});
  const [activeDragOffset, setActiveDragOffset] = useState<{
    contextKey: string;
    tag: string;
    x: number;
    y: number;
  } | null>(null);
  const [draggingTag, setDraggingTag] = useState<string | null>(null);
  const activeNodeTouchRef = useRef<string | null>(null);
  const livePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const pendingDragRef = useRef<{ tag: string; x: number; y: number } | null>(null);
  const activeDragPosRef = useRef<{ tag: string; x: number; y: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);

  const hasFocusTarget = Boolean(focusedTag && graph.some((n) => n.tag === focusedTag));
  const effectiveLens: 'map' | 'orbit' =
    canvasLens === 'orbit' && hasFocusTarget ? 'orbit' : 'map';

  // 태그가 100개 이상으로 늘어나도 지도가 과밀해지지 않게 핵심·군집 허브·검색 일치 노드 중심으로 배치 풀을 정해요.
  const layoutPool = useMemo(() => {
    const cap = activeCluster !== undefined ? 40 : 52;
    const base = selectVisibleTagNodes(graph, {
      maxNodes: cap,
      activeCluster,
      matchedTags,
    }).nodes;
    if (!focusedTag || base.some((n) => n.tag === focusedTag)) return base;
    const focusNode = graph.find((n) => n.tag === focusedTag);
    if (!focusNode) return base;
    const extraTags = new Set<string>([
      focusNode.tag,
      ...focusNode.links.keys(),
      ...(focusNode.semanticLinks?.keys() ?? []),
    ]);
    const extras = graph.filter(
      (n) => extraTags.has(n.tag) && !base.some((existing) => existing.tag === n.tag),
    );
    return [...base, ...extras];
  }, [activeCluster, focusedTag, graph, matchedTags]);

  // 지도 모드는 노드 수에 비례하는 컴팩트 월드를, 오빗 모드는 뷰포트 1:1 정중앙 좌표를 써요.
  const mapWorldSize = useMemo(
    () => computeCompactGraphWorldSize(layoutPool.length, viewportWidth, VIEWPORT_HEIGHT),
    [layoutPool.length, viewportWidth],
  );
  const worldWidth = effectiveLens === 'orbit' ? viewportWidth : mapWorldSize.worldWidth;
  const worldHeight = effectiveLens === 'orbit' ? VIEWPORT_HEIGHT : mapWorldSize.worldHeight;

  // 전체 지도 레이아웃은 모드 전환(지도 <-> 오빗)과 무관하게 캐시해 공간 기억을 보존해요.
  const baseMapLayout = useMemo(
    () =>
      mapWorldSize.worldWidth > 0
        ? layoutHashtagGraph(layoutPool, {
            width: mapWorldSize.worldWidth,
            height: mapWorldSize.worldHeight,
            activeCluster,
            backboneOnly: false,
          })
        : { nodes: [], edges: [], clusters: [], totalCount: graph.length, hiddenCount: 0 },
    [layoutPool, graph.length, mapWorldSize.worldWidth, mapWorldSize.worldHeight, activeCluster],
  );

  // 오빗 포커스 레이아웃: 선택 태그 중심 0촌 / 1촌 / 2촌 동심원 궤도
  const orbitLayout = useMemo(() => {
    if (effectiveLens !== 'orbit' || !focusedTag || viewportWidth <= 0) return null;
    const sourceNodes = crossDomainOnly ? graph : fullGraph;
    return layoutEgoOrbit(sourceNodes, focusedTag, {
      width: viewportWidth,
      height: VIEWPORT_HEIGHT,
      maxRing1: 8,
      maxRing2: 10,
    });
  }, [crossDomainOnly, effectiveLens, focusedTag, fullGraph, graph, viewportWidth]);

  const activeBaseNodes = effectiveLens === 'orbit' && orbitLayout ? orbitLayout.nodes : baseMapLayout.nodes;
  const activeBaseEdges = effectiveLens === 'orbit' && orbitLayout ? orbitLayout.edges : baseMapLayout.edges;

  const offsetContextKey =
    effectiveLens === 'orbit'
      ? `orbit:${source}:${crossDomainOnly ? 'x' : 'a'}:${focusedTag ?? ''}`
      : `map:${source}:${crossDomainOnly ? 'x' : 'a'}:${activeCluster ?? 'all'}`;
  const nodeOffsets = offsetsByContext[offsetContextKey] ?? EMPTY_NODE_OFFSETS;

  const committedLayout = useMemo(
    () =>
      applyNodePositionOverrides(
        activeBaseNodes,
        activeBaseEdges,
        nodeOffsets,
        worldWidth,
        worldHeight,
      ),
    [activeBaseEdges, activeBaseNodes, nodeOffsets, worldHeight, worldWidth],
  );

  const overriddenLayout = useMemo(() => {
    if (!activeDragOffset || activeDragOffset.contextKey !== offsetContextKey) {
      return committedLayout;
    }
    return applySingleNodeOverride(
      committedLayout.nodes,
      committedLayout.edges,
      activeDragOffset.tag,
      activeDragOffset.x,
      activeDragOffset.y,
      worldWidth,
      worldHeight,
    );
  }, [activeDragOffset, committedLayout, offsetContextKey, worldHeight, worldWidth]);

  const domainBreakdownByTag = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeDomainArcBreakdown>>();
    for (const node of activeBaseNodes) {
      map.set(node.tag, computeDomainArcBreakdown(node.items));
    }
    return map;
  }, [activeBaseNodes]);

  const overriddenNodesRef = useRef(overriddenLayout.nodes);
  useEffect(() => {
    overriddenNodesRef.current = overriddenLayout.nodes;
  }, [overriddenLayout.nodes]);

  useEffect(() => {
    const nextPositions = new Map<string, { x: number; y: number }>();
    for (const node of committedLayout.nodes) {
      nextPositions.set(node.tag, { x: node.x, y: node.y });
    }
    livePositionsRef.current = nextPositions;
  }, [committedLayout.nodes]);

  useEffect(() => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    pendingDragRef.current = null;
    activeDragPosRef.current = null;
  }, [offsetContextKey]);

  // 선택 태그 기준 촌수(0촌/1촌/2촌/배경)를 드래그 좌표와 독립적으로 계산해요.
  const hops = useMemo(() => {
    if (effectiveLens === 'orbit' && orbitLayout) {
      const map = new Map<string, number>();
      for (const n of orbitLayout.nodes) map.set(n.tag, n.hop);
      return map;
    }
    return computeHopDistances(baseMapLayout.nodes, focusedTag);
  }, [baseMapLayout.nodes, effectiveLens, focusedTag, orbitLayout]);

  const hasFocus = Boolean(focusedTag && activeBaseNodes.some((n) => n.tag === focusedTag));
  const hasCustomOffsets = Object.keys(nodeOffsets).length > 0;

  // 현재 줌 배율(macro / balanced / detail)과 선택 깊이·검색어에 따라 자동으로 표시할 노드를 결정해요.
  const visibleNodeSet = useMemo(() => {
    if (effectiveLens === 'orbit') {
      return new Set(activeBaseNodes.map((n) => n.tag));
    }
    const currentRank = tierRank(zoomTier);
    const effectiveRank = baseMapLayout.nodes.length <= 24 ? Math.max(1, currentRank) : currentRank;
    const set = new Set<string>();
    for (const node of baseMapLayout.nodes) {
      const hop = hops.get(node.tag) ?? Infinity;
      const isMatched = Boolean(matchedTags?.has(node.tag));
      const forceShow =
        isMatched ||
        (hasFocus && hop <= (zoomTier === 'macro' ? 1 : 2)) ||
        node.isHub ||
        tierRank(node.displayTier) <= effectiveRank;
      if (forceShow) set.add(node.tag);
    }
    return set;
  }, [activeBaseNodes, baseMapLayout.nodes, effectiveLens, hasFocus, hops, matchedTags, zoomTier]);

  const visibleNodes = useMemo(
    () => overriddenLayout.nodes.filter((n) => visibleNodeSet.has(n.tag)),
    [overriddenLayout.nodes, visibleNodeSet],
  );

  // committedLayout 기준으로 군집 수채화 윤곽을 계산해 드래그 중 60fps 재계산을 막고, 매크로 단일 허브도 부드러운 오라로 표시해요.
  const clusterHulls = useMemo<SvgClusterHullEntry[]>(() => {
    if (effectiveLens === 'orbit') return [];
    const groups = new Map<number, PositionedTagNode[]>();
    for (const node of committedLayout.nodes) {
      if (!visibleNodeSet.has(node.tag)) continue;
      if (node.links.size === 0 && (node.semanticLinks?.size ?? 0) === 0 && !node.categoryName) {
        continue;
      }
      const arr = groups.get(node.cluster) ?? [];
      arr.push(node);
      groups.set(node.cluster, arr);
    }
    const baseMeta = new Map(baseMapLayout.clusters.map((c) => [c.id, c]));
    return [...groups.entries()]
      .flatMap(([cid, members]) => {
        const meta = baseMeta.get(cid);
        const vis = resolveClusterHullVisibility(
          {
            memberCount: members.length,
            totalClusterCount: meta?.count ?? members.length,
            hasCategoryName: members.some((m) => Boolean(m.categoryName)),
            isFocusedCluster: false,
          },
          { lens: effectiveLens, zoomTier, hasFocus },
        );
        if (!vis.showHull) return [];
        const hub = members.find((n) => n.isHub) ?? members[0];
        const hull = buildOrganicClusterHullPath(
          members.map((m) => ({
            x: m.x,
            y: m.y,
            radius: m.radius,
            labelWidth: m.labelWidth,
          })),
          vis.isSingleHub ? { padX: 20, padY: 18 } : undefined,
        );
        return [
          {
            id: cid,
            label: meta?.label ?? hub.categoryName ?? hub.tag,
            count: meta?.count ?? members.length,
            isSingleHub: vis.isSingleHub,
            hull,
          },
        ];
      })
      .sort((a, b) => b.count - a.count || a.id - b.id);
  }, [baseMapLayout.clusters, committedLayout.nodes, effectiveLens, hasFocus, visibleNodeSet, zoomTier]);

  const dragNeighbors = useMemo(() => {
    if (!draggingTag) return null;
    const node = activeBaseNodes.find((n) => n.tag === draggingTag);
    if (!node) return null;
    return new Set<string>([
      draggingTag,
      ...node.links.keys(),
      ...(node.semanticLinks?.keys() ?? []),
    ]);
  }, [activeBaseNodes, draggingTag]);

  const visibleEdges = useMemo<SvgVisibleEdge[]>(() => {
    const directEdges: SvgVisibleEdge[] = overriddenLayout.edges.flatMap((edge) => {
      if (!visibleNodeSet.has(edge.source) || !visibleNodeSet.has(edge.target)) return [];
      const isDragEdge = Boolean(
        draggingTag && (edge.source === draggingTag || edge.target === draggingTag),
      );
      const sHop = hops.get(edge.source) ?? Infinity;
      const tHop = hops.get(edge.target) ?? Infinity;
      const focusDepth = isDragEdge ? 1 : resolveEdgeFocusDepth(sHop, tHop, hasFocus);
      if (
        !shouldShowGraphEdge(edge, {
          lens: effectiveLens,
          zoomTier,
          hasFocus,
          focusDepth,
          isDragEdge,
        })
      ) {
        return [];
      }
      return [{ ...edge, active: focusDepth === 1, focusDepth, isDragEdge }];
    });

    // 매크로 성단 전체 조망에서 두 군집이 비허브 노드로만 이어진 경우, 대표 허브 간 집계 다리 간선을 보강해 연결망을 선명히 보여줘요.
    if (effectiveLens === 'map' && !hasFocus && zoomTier === 'macro') {
      const visibleByTag = new Map(visibleNodes.map((n) => [n.tag, n]));
      const visibleHubByCluster = new Map<number, PositionedTagNode>();
      for (const node of visibleNodes) {
        const prev = visibleHubByCluster.get(node.cluster);
        if (!prev || (node.isHub && !prev.isHub) || node.weight > prev.weight) {
          visibleHubByCluster.set(node.cluster, node);
        }
      }
      const existingPairKeys = new Set(
        directEdges.map((e) =>
          e.source < e.target ? `${e.source}::${e.target}` : `${e.target}::${e.source}`,
        ),
      );
      const nodeClusterByTag = new Map(overriddenLayout.nodes.map((n) => [n.tag, n.cluster]));
      const bridgeAgg = new Map<
        string,
        {
          cA: number;
          cB: number;
          weight: number;
          hasCo: boolean;
        }
      >();
      for (const edge of overriddenLayout.edges) {
        if (edge.sameCluster) continue;
        const cA = nodeClusterByTag.get(edge.source);
        const cB = nodeClusterByTag.get(edge.target);
        if (cA === undefined || cB === undefined || cA === cB) continue;
        const [lo, hi] = cA < cB ? [cA, cB] : [cB, cA];
        const key = `${lo}::${hi}`;
        const prev = bridgeAgg.get(key);
        if (prev) {
          prev.weight += edge.weight;
          if (edge.kind !== 'semantic') prev.hasCo = true;
        } else {
          bridgeAgg.set(key, {
            cA: lo,
            cB: hi,
            weight: edge.weight,
            hasCo: edge.kind !== 'semantic',
          });
        }
      }

      const synthesized: SvgVisibleEdge[] = [];
      for (const [pairKey, info] of bridgeAgg.entries()) {
        if (info.weight < 0.75) continue;
        const hubA = visibleHubByCluster.get(info.cA);
        const hubB = visibleHubByCluster.get(info.cB);
        if (!hubA || !hubB || !visibleByTag.has(hubA.tag) || !visibleByTag.has(hubB.tag)) continue;
        const edgePair = hubA.tag < hubB.tag ? `${hubA.tag}::${hubB.tag}` : `${hubB.tag}::${hubA.tag}`;
        if (existingPairKeys.has(edgePair)) continue;
        existingPairKeys.add(edgePair);
        synthesized.push({
          key: `macro-bridge:${pairKey}`,
          source: hubA.tag,
          target: hubB.tag,
          weight: info.weight,
          kind: info.hasCo ? 'cooccurrence' : 'semantic',
          x1: hubA.x,
          y1: hubA.y,
          x2: hubB.x,
          y2: hubB.y,
          active: false,
          backbone: true,
          sameCluster: false,
          focusDepth: 0,
          isDragEdge: Boolean(draggingTag && (hubA.tag === draggingTag || hubB.tag === draggingTag)),
          isMacroBridge: true,
        });
      }

      const combined = [...directEdges, ...synthesized];
      const rankScore = (edge: SvgVisibleEdge) =>
        (edge.isDragEdge ? 500 : 0) +
        (!edge.sameCluster && edge.kind !== 'semantic' ? 100 : 0) +
        (edge.sameCluster && edge.backbone ? 75 : 0) +
        (!edge.sameCluster && edge.kind === 'semantic' ? 45 : 0) +
        edge.weight * 10;
      return combined.sort((a, b) => rankScore(b) - rankScore(a)).slice(0, MACRO_MAX_EDGES);
    }

    return directEdges;
  }, [
    draggingTag,
    effectiveLens,
    hasFocus,
    hops,
    overriddenLayout.edges,
    overriddenLayout.nodes,
    visibleNodeSet,
    visibleNodes,
    zoomTier,
  ]);

  const focusedNode = useMemo(
    () => (focusedTag ? overriddenLayout.nodes.find((n) => n.tag === focusedTag) : undefined),
    [overriddenLayout.nodes, focusedTag],
  );

  const handleBackgroundTap = useCallback(() => {
    if (focusedTag) onSelect(undefined);
  }, [focusedTag, onSelect]);

  useEffect(() => {
    controller.syncMetrics(
      { worldWidth, worldHeight, viewportWidth, viewportHeight: VIEWPORT_HEIGHT },
      {
        onPanActive: onPanActiveChange,
        onTierChange: setZoomTier,
        onZoomPercentChange: setZoomPercent,
        onBackgroundTap: handleBackgroundTap,
        isNodeTouchActive: () => activeNodeTouchRef.current !== null,
        isReducedMotion: () => reducedMotion,
      },
    );
  }, [
    controller,
    handleBackgroundTap,
    onPanActiveChange,
    reducedMotion,
    viewportWidth,
    worldHeight,
    worldWidth,
  ]);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      onPanActiveChange(false);
    };
  }, [onPanActiveChange]);

  // 웹: 마우스 휠과 트랙패드 두 손 핀치(ctrlKey)를 커서 기준 부드러운 확대·축소로 연결해요.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = viewportRef.current as unknown as HTMLElement | null;
    if (!el || typeof el.addEventListener !== 'function') return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const fx = event.clientX - rect.left;
      const fy = event.clientY - rect.top;
      const sensitivity = event.ctrlKey ? 0.0085 : 0.0018;
      const factor = Math.exp(-event.deltaY * sensitivity);
      controller.zoomAtPoint(fx, fy, factor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [controller, viewportWidth]);

  // 선택 태그 또는 지도/오빗 렌즈 전환에 맞춰 안전 영역 안에 카메라를 부드럽게 정렬해요.
  useEffect(() => {
    if (viewportWidth <= 0 || worldWidth <= 0 || activeNodeTouchRef.current !== null) return;
    if (effectiveLens === 'orbit' && orbitLayout) {
      const safeH =
        VIEWPORT_HEIGHT - (CANVAS_SAFE_INSETS.top ?? 0) - (CANVAS_SAFE_INSETS.bottom ?? 0);
      const safeW = Math.max(
        120,
        viewportWidth - (CANVAS_SAFE_INSETS.left ?? 0) - (CANVAS_SAFE_INSETS.right ?? 0),
      );
      // 2촌 최하단 노드 라벨(+34px)과 12시 캡션(-20px)까지 하단 줌 독과 겹치지 않게 여유폭을 확보해요.
      const orbitSpanH = orbitLayout.rings.r2 * 2 + 128;
      const orbitSpanW = orbitLayout.rings.r2 * 2 + 124;
      const orbitScale = Math.min(1, safeH / orbitSpanH, safeW / orbitSpanW);
      controller.centerOn({ x: worldWidth / 2, y: worldHeight / 2 }, orbitScale, false);
      return;
    }
    const targetNode = focusedTag
      ? overriddenNodesRef.current.find((n) => n.tag === focusedTag)
      : undefined;
    if (targetNode) {
      controller.centerOn(targetNode);
    } else {
      controller.fitOverview();
    }
  }, [controller, effectiveLens, focusedTag, orbitLayout, viewportWidth, worldWidth, worldHeight]);

  const handleNodeTouchStart = useCallback(
    (tag: string) => {
      activeNodeTouchRef.current = tag;
      onPanActiveChange(true);
    },
    [onPanActiveChange],
  );

  const handleDragStart = useCallback((tag: string) => {
    setDraggingTag(tag);
  }, []);

  // 120Hz 기기에서도 프레임당 1회만 단일 드래그 레이어만 갱신해 나머지 N-1개 노드의 React.memo를 보존해요.
  const handleDragMove = useCallback(
    (tag: string, x: number, y: number) => {
      livePositionsRef.current.set(tag, { x, y });
      pendingDragRef.current = { tag, x, y };
      activeDragPosRef.current = { tag, x, y };
      if (dragRafRef.current !== null) return;
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        const pending = pendingDragRef.current;
        if (!pending) return;
        pendingDragRef.current = null;
        setActiveDragOffset((prev) =>
          prev &&
          prev.contextKey === offsetContextKey &&
          prev.tag === pending.tag &&
          prev.x === pending.x &&
          prev.y === pending.y
            ? prev
            : { contextKey: offsetContextKey, tag: pending.tag, x: pending.x, y: pending.y },
        );
      });
    },
    [offsetContextKey],
  );

  const handleNodeTouchEnd = useCallback(
    (tag: string) => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      const finalDrag =
        pendingDragRef.current?.tag === tag
          ? pendingDragRef.current
          : activeDragPosRef.current?.tag === tag
            ? activeDragPosRef.current
            : null;
      pendingDragRef.current = null;
      if (activeDragPosRef.current?.tag === tag) {
        activeDragPosRef.current = null;
      }
      if (finalDrag) {
        setOffsetsByContext((prev) => {
          const current = prev[offsetContextKey]?.[finalDrag.tag];
          if (current && current.x === finalDrag.x && current.y === finalDrag.y) return prev;
          return {
            ...prev,
            [offsetContextKey]: {
              ...(prev[offsetContextKey] ?? {}),
              [finalDrag.tag]: { x: finalDrag.x, y: finalDrag.y },
            },
          };
        });
      }
      setActiveDragOffset(null);
      if (activeNodeTouchRef.current === tag) {
        activeNodeTouchRef.current = null;
      }
      setDraggingTag((prev) => (prev === tag ? null : prev));
      onPanActiveChange(false);
    },
    [offsetContextKey, onPanActiveChange],
  );

  const getNodePosition = useCallback(
    (tag: string, fallback: { x: number; y: number }) =>
      livePositionsRef.current.get(tag) ?? fallback,
    [],
  );

  const handleResetOffsets = useCallback(() => {
    setOffsetsByContext((prev) => {
      if (!(offsetContextKey in prev)) return prev;
      const next = { ...prev };
      delete next[offsetContextKey];
      return next;
    });
  }, [offsetContextKey]);

  const getScale = useCallback(() => controller.getScale(), [controller]);

  const measureViewportOrigin = useCallback(() => {
    const node = viewportRef.current as unknown as {
      measureInWindow?: (cb: (x: number, y: number) => void) => void;
    } | null;
    node?.measureInWindow?.((x, y) => controller.setPageOrigin(x, y));
  }, [controller]);

  const handleNodePress = useCallback(
    (tag: string) => {
      onSelect(focusedTag === tag ? undefined : tag);
    },
    [focusedTag, onSelect],
  );

  const orbitRings: SvgOrbitRings | undefined = orbitLayout?.rings;

  const stageHint = draggingTag
    ? `${draggingTag} 이동 중`
    : effectiveLens === 'orbit' && orbitLayout
      ? `오빗 1촌 ${orbitLayout.ring1Count}, 2촌 ${orbitLayout.ring2Count}`
      : hasFocus
        ? '성단 맥락 보기'
        : visibleNodes.length >= graph.length
          ? '모든 태그 표시'
          : zoomTier === 'macro'
            ? '성단 전체 조망'
            : zoomTier === 'detail'
              ? '세부 태그 표시'
              : '확대하면 세부 태그 표시';

  return (
    <View className="gap-2">
      <View
        ref={viewportRef}
        className="relative overflow-hidden rounded-xl border border-border bg-card"
        style={{ height: VIEWPORT_HEIGHT }}
        onLayout={(e) => {
          setViewportWidth(e.nativeEvent.layout.width);
          measureViewportOrigin();
        }}
      >
        <View
          collapsable={false}
          className="h-full w-full web:cursor-grab web:select-none"
          style={
            Platform.OS === 'web'
              ? ({ touchAction: 'none', userSelect: 'none' } as unknown as Record<string, string>)
              : undefined
          }
          onTouchStart={() => {
            measureViewportOrigin();
            onPanActiveChange(true);
          }}
          onTouchEnd={(e) => {
            if ((e.nativeEvent.touches?.length ?? 0) === 0 && activeNodeTouchRef.current === null) {
              onPanActiveChange(false);
            }
          }}
          onTouchCancel={() => {
            activeNodeTouchRef.current = null;
            setDraggingTag(null);
            onPanActiveChange(false);
          }}
          {...controller.panHandlers}
        >
          {worldWidth > 0 && (
            <Animated.View
              accessibilityLabel={
                effectiveLens === 'orbit' ? '해시태그 오빗 집중 지도' : '해시태그 연결망 지도'
              }
              style={{
                position: 'relative',
                width: worldWidth,
                height: worldHeight,
                transform: [
                  { translateX: controller.animX },
                  { translateY: controller.animY },
                  { scale: controller.animScale },
                ],
              }}
            >
              {/* 1~3a층 통합 SVG: 장식 레이어는 스크린 리더에서 숨겨 노드 탐색 잡음을 없애요. */}
              <View
                pointerEvents="none"
                accessible={false}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
                style={{ position: 'absolute', left: 0, top: 0, width: worldWidth, height: worldHeight }}
              >
                <HashtagGraphSvgLayer
                  worldWidth={worldWidth}
                  worldHeight={worldHeight}
                  mode={effectiveLens}
                  zoomTier={zoomTier}
                  orbitRings={orbitRings}
                  clusterHulls={clusterHulls}
                  edges={visibleEdges}
                  nodes={visibleNodes}
                  hops={hops}
                  focusedTag={focusedTag}
                  focusedCluster={focusedNode?.cluster}
                  draggingTag={draggingTag}
                  dragNeighbors={dragNeighbors}
                  matchedTags={matchedTags}
                />
              </View>

              {/* 1b층: 지도 모드 군집 능선 라벨 (매크로 조망에서 허브 태그명과 동일한 중복 능선은 생략해 시야를 정돈해요) */}
              {effectiveLens === 'map'
                ? clusterHulls.map((entry) => {
                    if (entry.isSingleHub) return null;
                    if (zoomTier === 'macro' && !hasFocus && entry.label.startsWith('#')) {
                      return null;
                    }
                    const style = CLUSTER_STYLES[entry.id % CLUSTER_STYLES.length];
                    const isFocusedGroup = focusedNode?.cluster === entry.id;
                    const crestOpacity = hasFocus ? (isFocusedGroup ? 0.96 : 0.34) : 0.92;
                    const crestW = 164;
                    const clampedLeft = Math.max(
                      12,
                      Math.min(worldWidth - crestW - 12, entry.hull.topAnchor.x - crestW / 2),
                    );
                    const clampedTop = Math.max(
                      10,
                      Math.min(worldHeight - 28, entry.hull.topAnchor.y - 16),
                    );
                    return (
                      <Animated.View
                        key={`crest-${entry.id}`}
                        pointerEvents="none"
                        accessibilityElementsHidden={true}
                        importantForAccessibility="no-hide-descendants"
                        style={{
                          position: 'absolute',
                          alignItems: 'center',
                          justifyContent: 'center',
                          left: clampedLeft,
                          top: clampedTop,
                          width: crestW,
                          opacity: crestOpacity,
                          zIndex: 6,
                          transform: [{ scale: controller.nodeInvScale }],
                        }}
                      >
                        <View className="flex-row items-center gap-1 rounded-full border border-border bg-card/95 px-2.5 py-0.5">
                          <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                          <Text numberOfLines={1} className="text-xs font-bold text-foreground">
                            {entry.label} {entry.count}
                          </Text>
                        </View>
                      </Animated.View>
                    );
                  })
                : null}

              {/* 1c층: 오빗 모드 1촌/2촌 동심원 12시 캡션 */}
              {effectiveLens === 'orbit' && orbitRings ? (
                <>
                  <View
                    pointerEvents="none"
                    accessibilityElementsHidden={true}
                    importantForAccessibility="no-hide-descendants"
                    className="absolute items-center"
                    style={{
                      left: orbitRings.cx - 56,
                      top: Math.max(40, orbitRings.cy - orbitRings.r1 - 11),
                      width: 112,
                    }}
                  >
                    <View className="rounded-full border border-primary/30 bg-card/95 px-2 py-0.5">
                      <Text className="text-xs font-bold text-primary-soft-foreground">
                        직접 연결 1촌
                      </Text>
                    </View>
                  </View>
                  {orbitLayout && orbitLayout.ring2Count > 0 ? (
                    <View
                      pointerEvents="none"
                      accessibilityElementsHidden={true}
                      importantForAccessibility="no-hide-descendants"
                      className="absolute items-center"
                      style={{
                        left: orbitRings.cx - 56,
                        top: Math.max(12, orbitRings.cy - orbitRings.r2 - 11),
                        width: 112,
                      }}
                    >
                      <View className="rounded-full border border-border bg-card/95 px-2 py-0.5">
                        <Text className="text-xs font-semibold text-muted-foreground">
                          간접 연결 2촌
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </>
              ) : null}

              {/* 3b층: 스크린 공간 >= 46dp 한 손 드래그 히트 타깃 + >= 12px 가독 라벨 */}
              {visibleNodes.map((node) => {
                const style = CLUSTER_STYLES[node.cluster % CLUSTER_STYLES.length];
                const hop = hops.get(node.tag) ?? Infinity;
                const isSelected =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 0 : hop === 0);
                const isDirect =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 1 : hop === 1);
                const isSecondHop =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 2 : hop === 2);
                const isSearchMatch = Boolean(matchedTags?.has(node.tag));
                const isDragHighlighted = Boolean(dragNeighbors?.has(node.tag));
                const breakdown =
                  domainBreakdownByTag.get(node.tag) ?? computeDomainArcBreakdown(node.items);

                const nodeOpacity = dragNeighbors
                  ? isDragHighlighted
                    ? 1
                    : 0.34
                  : matchedTags
                    ? isSearchMatch || isSelected
                      ? 1
                      : 0.32
                    : effectiveLens === 'orbit'
                      ? isSelected || isDirect
                        ? 1
                        : 0.92
                      : hasFocus
                        ? isSelected || isDirect
                          ? 1
                          : isSecondHop
                            ? 0.84
                            : 0.42
                        : node.isHub
                          ? 1
                          : 0.94;

                const showLabel =
                  effectiveLens === 'orbit' ||
                  visibleNodes.length <= 12 ||
                  draggingTag === node.tag ||
                  isDragHighlighted ||
                  isSelected ||
                  isDirect ||
                  isSecondHop ||
                  isSearchMatch ||
                  node.isHub ||
                  zoomTier !== 'macro';

                return (
                  <DraggableTagNode
                    key={node.tag}
                    node={node}
                    style={style}
                    isSelected={isSelected}
                    isDirect={isDirect || (Boolean(dragNeighbors) && isDragHighlighted)}
                    isDragging={draggingTag === node.tag}
                    nodeOpacity={nodeOpacity}
                    showLabel={showLabel}
                    zoomTier={zoomTier}
                    effectiveLens={effectiveLens}
                    nodeInvScale={controller.nodeInvScale}
                    isCrossDomain={breakdown.isCrossDomain}
                    eventCount={breakdown.eventCount}
                    taskCount={breakdown.taskCount}
                    docCount={breakdown.docCount}
                    isMatched={isSearchMatch}
                    hasMatchedFilter={Boolean(matchedTags)}
                    worldWidth={worldWidth}
                    worldHeight={worldHeight}
                    getScale={getScale}
                    getNodePosition={getNodePosition}
                    onTouchStart={handleNodeTouchStart}
                    onDragStart={handleDragStart}
                    onDragMove={handleDragMove}
                    onTouchEnd={handleNodeTouchEnd}
                    onPressTag={handleNodePress}
                  />
                );
              })}
            </Animated.View>
          )}
        </View>

        {/* 상단 좌측 상태 및 요약 수치 HUD (안전 여백 top 64px 내 완전 수용) */}
        <View pointerEvents="none" className="absolute left-3 top-2.5 right-3">
          <View className="self-start gap-1 rounded-xl border border-border bg-card/95 px-2.5 py-1.5 dark:bg-muted/95">
            <View className="flex-row items-center gap-1.5">
              <Text className="text-xs font-bold text-foreground">
                {effectiveLens === 'orbit'
                  ? `${focusedTag ?? ''}`
                  : `${visibleNodes.length}/${graph.length} 표시`}
              </Text>
              <View className="h-3 w-px bg-border" />
              <Text className="text-xs text-muted-foreground">{stageHint}</Text>
            </View>
            {!hasFocus && effectiveLens === 'map' ? (
              <View className="flex-row flex-wrap items-center gap-1.5">
                {[
                  ['태그', `${summary.nodes}`],
                  ['연결', `${summary.edges}`],
                  ['일정, 할 일', `${summary.calendarItems}`],
                  ['세션', `${summary.documentItems}`],
                ].map(([label, value], i) => (
                  <View key={label} className="flex-row items-center gap-1">
                    {i > 0 ? <View className="mr-0.5 h-2.5 w-px bg-border" /> : null}
                    <Text className="text-xs text-muted-foreground">{label}</Text>
                    <Text className="text-xs font-bold text-foreground">{value}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>

        {/* 하단 중앙 1행 줌 독 (44dp 엄지 존, 안전 여백 bottom 68px 내 격리해 노드 겹침 0%) */}
        <View
          pointerEvents="box-none"
          className="absolute inset-x-0 bottom-3 flex-row items-center justify-center gap-2 px-3"
        >
          <View className="h-11 flex-row items-center rounded-full border border-border bg-card/95 shadow-sm shadow-black/10 dark:bg-muted/95">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="지도 축소"
              onPress={() => controller.zoomStep(0.78)}
              className="h-11 w-11 items-center justify-center rounded-l-full active:bg-muted"
            >
              <Icon as={MinusIcon} size={16} className="text-foreground" />
            </Pressable>

            <View className="h-5 w-px bg-border" />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`전체 지도에 맞추기, 현재 배율 ${zoomPercent}%`}
              accessibilityHint="누르면 모든 태그가 가림 없이 한눈에 보이도록 맞춥니다"
              onPress={() => controller.fitOverview(true)}
              className="h-11 min-w-[92px] flex-row items-center justify-center gap-1.5 px-3 active:bg-muted"
            >
              <Icon as={Maximize2Icon} size={13} className="text-muted-foreground" />
              <Text className="text-xs font-bold text-foreground">{zoomPercent}%</Text>
              <Text className="text-xs font-medium text-muted-foreground">맞춤</Text>
            </Pressable>

            <View className="h-5 w-px bg-border" />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="지도 확대"
              onPress={() => controller.zoomStep(1.28)}
              className="h-11 w-11 items-center justify-center rounded-r-full active:bg-muted"
            >
              <Icon as={PlusIcon} size={16} className="text-foreground" />
            </Pressable>
          </View>

          {hasCustomOffsets ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="옮긴 해시태그 위치 초기화"
              onPress={handleResetOffsets}
              className="h-11 w-11 items-center justify-center rounded-full border border-primary/40 bg-primary-soft active:opacity-85"
            >
              <Icon as={RotateCcwIcon} size={16} className="text-primary-soft-foreground" />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* 지도 아래 시각 범례: Dual-Arc 링 도메인 색 + 교차 허브 + 의미 유사 점선 */}
      <View className="flex-row flex-wrap items-center justify-between gap-2 px-1">
        <View className="flex-row flex-wrap items-center gap-3">
          <View className="flex-row items-center gap-1.5">
            <View className="h-2.5 w-2.5 rounded-full border-2 border-event bg-card" />
            <Text className="text-xs font-medium text-muted-foreground">일정</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="h-2.5 w-2.5 rounded-full border-2 border-task bg-card" />
            <Text className="text-xs font-medium text-muted-foreground">할 일</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="h-2.5 w-2.5 rounded-full border-2 border-idea bg-card" />
            <Text className="text-xs font-medium text-muted-foreground">세션</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="h-2 w-2 rotate-45 bg-primary" />
            <Text className="text-xs font-medium text-muted-foreground">교차 허브</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="w-3.5 border-t border-dashed border-ai" />
            <Text className="text-xs font-medium text-muted-foreground">의미 유사</Text>
          </View>
        </View>
        <Text className="text-xs text-muted-foreground">탭해 오빗 탐색, 드래그로 이동</Text>
      </View>
    </View>
  );
}

type NodeDragProps = {
  node: PositionedTagNode;
  worldWidth: number;
  worldHeight: number;
  getScale: () => number;
  getNodePosition: (tag: string, fallback: { x: number; y: number }) => { x: number; y: number };
  onTouchStart: (tag: string) => void;
  onDragStart: (tag: string) => void;
  onDragMove: (tag: string, x: number, y: number) => void;
  onTouchEnd: (tag: string) => void;
  onPressTag: (tag: string) => void;
};

/** React 렌더 중 ref 접근 제약을 피하면서 실기기 한 손 터치 드래그·탭을 처리해요. */
function createNodeDragController(initial: NodeDragProps) {
  let latest = initial;
  const gesture = { startX: 0, startY: 0, didDrag: false };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: (e) => (e.nativeEvent.touches?.length ?? 0) <= 1,
    onStartShouldSetPanResponderCapture: (e) => (e.nativeEvent.touches?.length ?? 0) <= 1,
    onMoveShouldSetPanResponder: (e, g) => getActiveTouchCount(e, g) <= 1,
    onMoveShouldSetPanResponderCapture: (e, g) => getActiveTouchCount(e, g) <= 1,
    onPanResponderTerminationRequest: (e, g) => getActiveTouchCount(e, g) >= 2,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: () => {
      const startPos = latest.getNodePosition(latest.node.tag, {
        x: latest.node.x,
        y: latest.node.y,
      });
      gesture.startX = startPos.x;
      gesture.startY = startPos.y;
      gesture.didDrag = false;
      latest.onTouchStart(latest.node.tag);
    },
    onPanResponderMove: (e, g) => {
      if (getActiveTouchCount(e, g) >= 2) {
        gesture.didDrag = false;
        latest.onTouchEnd(latest.node.tag);
        return;
      }
      const update = resolveNodeDragUpdate(
        { x: gesture.startX, y: gesture.startY },
        { dx: g.dx, dy: g.dy },
        latest.getScale(),
        gesture.didDrag,
        {
          worldWidth: latest.worldWidth,
          worldHeight: latest.worldHeight,
          labelWidth: latest.node.labelWidth,
          radius: latest.node.radius,
        },
      );
      if (!update.isDragging || !update.position) return;
      if (!gesture.didDrag) {
        gesture.didDrag = true;
        latest.onDragStart(latest.node.tag);
      }
      latest.onDragMove(latest.node.tag, update.position.x, update.position.y);
    },
    onPanResponderRelease: () => {
      const wasTap = !gesture.didDrag;
      gesture.didDrag = false;
      latest.onTouchEnd(latest.node.tag);
      if (wasTap) latest.onPressTag(latest.node.tag);
    },
    onPanResponderTerminate: () => {
      gesture.didDrag = false;
      latest.onTouchEnd(latest.node.tag);
    },
  });

  return {
    panHandlers: panResponder.panHandlers,
    sync(next: NodeDragProps) {
      latest = next;
    },
  };
}

/** 누르고 드래그해서 위치를 옮길 수 있고, 짧게 누르면 해당 해시태그를 선택하는 그래프 노드예요. */
const DraggableTagNode = memo(function DraggableTagNode({
  node,
  style,
  isSelected,
  isDirect,
  isDragging,
  nodeOpacity,
  showLabel,
  zoomTier,
  effectiveLens,
  nodeInvScale,
  isCrossDomain,
  eventCount,
  taskCount,
  docCount,
  isMatched,
  hasMatchedFilter,
  worldWidth,
  worldHeight,
  getScale,
  getNodePosition,
  onTouchStart,
  onDragStart,
  onDragMove,
  onTouchEnd,
  onPressTag,
}: {
  node: PositionedTagNode;
  style: (typeof CLUSTER_STYLES)[number];
  isSelected: boolean;
  isDirect: boolean;
  isDragging: boolean;
  nodeOpacity: number;
  showLabel: boolean;
  zoomTier: GraphZoomTier;
  effectiveLens: 'map' | 'orbit';
  nodeInvScale: Animated.AnimatedInterpolation<number>;
  isCrossDomain: boolean;
  eventCount: number;
  taskCount: number;
  docCount: number;
  isMatched: boolean;
  hasMatchedFilter: boolean;
  worldWidth: number;
  worldHeight: number;
  getScale: () => number;
  getNodePosition: (tag: string, fallback: { x: number; y: number }) => { x: number; y: number };
  onTouchStart: (tag: string) => void;
  onDragStart: (tag: string) => void;
  onDragMove: (tag: string, x: number, y: number) => void;
  onTouchEnd: (tag: string) => void;
  onPressTag: (tag: string) => void;
}) {
  const [dragController] = useState(() =>
    createNodeDragController({
      node,
      worldWidth,
      worldHeight,
      getScale,
      getNodePosition,
      onTouchStart,
      onDragStart,
      onDragMove,
      onTouchEnd,
      onPressTag,
    }),
  );

  useEffect(() => {
    dragController.sync({
      node,
      worldWidth,
      worldHeight,
      getScale,
      getNodePosition,
      onTouchStart,
      onDragStart,
      onDragMove,
      onTouchEnd,
      onPressTag,
    });
  }, [
    dragController,
    getNodePosition,
    getScale,
    node,
    onDragMove,
    onDragStart,
    onPressTag,
    onTouchEnd,
    onTouchStart,
    worldHeight,
    worldWidth,
  ]);

  // SVG 도넛 중심(node.x, node.y)에 대칭 정렬해 순수 scale(nodeInvScale)만으로 0px 오차·>= 46dp 히트박스·>= 12px 라벨을 유지해요.
  const isMacroMap = zoomTier === 'macro' && effectiveLens === 'map';
  const ringR = node.radius + (isDragging ? 2.5 : 1.5);
  const haloBox = Math.max(46, Math.ceil((ringR + 6) * 2));
  const outerRingExtent = ringR + (isSelected || isDragging ? 7 : isCrossDomain ? 4 : 2);
  const labelGap = isMacroMap ? 12 : Math.round(outerRingExtent + 4);
  const labelH = 22;
  const boxW = Math.max(46, Math.min(isSelected || isDirect ? 148 : 124, node.labelWidth + 32));
  const boxH = showLabel ? Math.max(haloBox, (labelGap + labelH) * 2) : haloBox;

  return (
    <Animated.View
      {...dragController.panHandlers}
      collapsable={false}
      pointerEvents="box-only"
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessible={true}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${node.tag}${isCrossDomain ? ', 교차 허브' : ''}, 총 ${node.items.length}건, 일정 ${eventCount}건, 할 일 ${taskCount}건, 세션 문서 ${docCount}건`}
      accessibilityHint={
        isSelected
          ? '두 번 탭하면 선택을 해제합니다. 상단 목록 탭에서 목록 형태로 탐색할 수 있습니다.'
          : '두 번 탭하면 이 태그의 연결과 관련 항목을 봅니다.'
      }
      accessibilityActions={[{ name: 'activate', label: `${node.tag} 선택` }]}
      onAccessibilityTap={() => onPressTag(node.tag)}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate') onPressTag(node.tag);
      }}
      style={{
        position: 'absolute',
        alignItems: 'center',
        left: node.x - boxW / 2,
        top: node.y - boxH / 2,
        width: boxW,
        height: boxH,
        opacity: nodeOpacity,
        transform: [{ scale: nodeInvScale }],
        ...(Platform.OS === 'web'
          ? ({
              touchAction: 'none',
              userSelect: 'none',
              cursor: isDragging ? 'grabbing' : 'grab',
            } as unknown as Record<string, string>)
          : null),
        zIndex: isDragging
          ? 50
          : isSelected
            ? 35
            : isDirect
              ? 25
              : node.isHub
                ? 20
                : 10,
      }}
    >
      <View
        className="items-center justify-center"
        style={{
          position: 'absolute',
          top: (boxH - haloBox) / 2,
          width: haloBox,
          height: haloBox,
        }}
      >
        {!isMacroMap ? (
          <Text
            className={`text-xs font-bold ${
              isSelected ? 'text-primary-soft-foreground' : 'text-foreground'
            }`}
          >
            {node.items.length}
          </Text>
        ) : null}
      </View>
      {showLabel ? (
        <View
          style={{ position: 'absolute', top: boxH / 2 + labelGap }}
          className={`rounded-full px-2 py-0.5 ${
            isSelected
              ? 'bg-primary'
              : isDirect || node.isHub
                ? `border bg-card ${isCrossDomain ? 'border-primary/60' : style.border}`
                : `border bg-card/95 ${isMatched && hasMatchedFilter ? style.border : 'border-border'}`
          }`}
        >
          <Text
            numberOfLines={1}
            className={`text-xs ${
              isSelected
                ? 'font-bold text-primary-foreground'
                : isDirect || node.isHub
                  ? 'font-bold text-foreground'
                  : 'font-semibold text-foreground'
            }`}
          >
            {isMacroMap ? `${node.tag} ${node.items.length}` : node.tag}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
});
