import {
  type CalendarEvent,
  type Card,
  type Document,
  templates as sharedTemplates,
} from '@noteapp/shared';
import { Icon, Input, RailCard, Text, TypeChip } from '@noteapp/ui';
import { router } from 'expo-router';
import {
  ChevronRightIcon,
  FileTextIcon,
  HashIcon,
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
  useLayoutEffect,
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
import Svg, { Circle, G, Path } from 'react-native-svg';

import { listAllDocuments } from '@/lib/documents';
import { useDataContextVersion } from '@/lib/local-first';
import { useThemeColors } from '@/lib/theme';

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
import {
  applyNodePositionOverrides,
  buildHashtagGraph,
  buildOrganicClusterHullPath,
  buildSvgArcPath,
  CANVAS_PAN_SLOP,
  clampCameraWithSafeInsets,
  computeActiveEdgeTransform,
  computeDomainArcBreakdown,
  computeHopDistances,
  computeKickMapWorldSize,
  computeOverviewCamera,
  GRAPH_MAX_SCALE,
  GRAPH_MIN_SCALE,
  type GraphCameraSafeInsets,
  type GraphCameraState,
  layoutEgoOrbit,
  layoutHashtagGraph,
  type PositionedTagEdge,
  type PositionedTagNode,
  resolveClusterHullVisibility,
  resolveEdgeFocusDepth,
  resolveNodeDragUpdate,
  selectClusterBalancedNodes,
  separateDonutNodeCollisions,
  type TagGraphItem,
  type TagNode,
  toCenterOriginTranslate,
} from './hashtags';
import {
  HashtagGraphSvgLayer,
  type SvgClusterHullEntry,
  type SvgOrbitRings,
} from './HashtagGraphSvgLayer';
import { dayKey, formatTimeRangeLabel } from './model';
import { useResolvedCalendarTags } from './tagStore';

const CANVAS_HEIGHT = 444;
const DOUBLE_TAP_MS = 320;
const USE_NATIVE_GESTURE_DRIVER = Platform.OS !== 'web';
const MAX_CANVAS_NODES = 20;
const MAX_CANVAS_EDGES = 42;
const MAX_ACTIVE_DRAG_EDGES = 12;
const ACTIVE_EDGE_BASE_LENGTH = 100;
const DEFAULT_DISCOVERY_TAG_LIMIT = 12;

const EMPTY_NODE_OFFSETS: Record<string, { x: number; y: number }> = {};
const TEMPLATE_BY_ID = new Map(sharedTemplates.map((template) => [template.id, template]));

const CLUSTER_STYLES = [
  {
    bg: 'bg-primary',
    border: 'border-primary',
    borderLeft: 'border-l-primary',
    soft: 'bg-primary-soft',
    accentKey: 'primary' as const,
    softKey: 'primarySoft' as const,
  },
  {
    bg: 'bg-cal-1',
    border: 'border-cal-1',
    borderLeft: 'border-l-cal-1',
    soft: 'bg-cal-1-soft',
    accentKey: 'cal1' as const,
    softKey: 'cal1Soft' as const,
  },
  {
    bg: 'bg-cal-2',
    border: 'border-cal-2',
    borderLeft: 'border-l-cal-2',
    soft: 'bg-cal-2-soft',
    accentKey: 'cal2' as const,
    softKey: 'cal2Soft' as const,
  },
  {
    bg: 'bg-event',
    border: 'border-event',
    borderLeft: 'border-l-event',
    soft: 'bg-event-soft',
    accentKey: 'event' as const,
    softKey: 'eventSoft' as const,
  },
  {
    bg: 'bg-person',
    border: 'border-person',
    borderLeft: 'border-l-person',
    soft: 'bg-person-soft',
    accentKey: 'person' as const,
    softKey: 'personSoft' as const,
  },
  {
    bg: 'bg-idea',
    border: 'border-idea',
    borderLeft: 'border-l-idea',
    soft: 'bg-idea-soft',
    accentKey: 'idea' as const,
    softKey: 'ideaSoft' as const,
  },
] as const;

export type HashtagGraphSource = 'all' | 'calendar' | 'sessions';
export type HashtagGraphViewMode = 'tags' | 'documents';

type CanvasLens = 'map' | 'orbit';
type InspectedItemFilter = 'all' | 'event' | 'task' | 'document';

type IncidentPeer = {
  tag: string;
  x: number;
  y: number;
  isSemantic: boolean;
};

type ActiveEdgePoolHandle = {
  begin: (x: number, y: number, peers: readonly IncidentPeer[], accentColor: string) => void;
  update: (x: number, y: number, peers: readonly IncidentPeer[]) => void;
  end: () => void;
};

type EdgeLayerHostHandle = {
  setHiddenTag: (tag: string | null) => void;
};

type ZoomDockHandle = {
  setZoomPercent: (percent: number) => void;
};

type NodeVisualHandle = {
  setDragDim: (opacity: number) => void;
  setDragReticle: (opacity: number) => void;
};

type LockableScrollHandle = { setLocked: (locked: boolean) => void };

function evenCeil(value: number): number {
  return Math.ceil(value / 2) * 2;
}

function getActiveTouchCount(e: GestureResponderEvent, g: PanResponderGestureState): number {
  const nativeTouches = e.nativeEvent.touches?.length ?? 0;
  return Math.max(nativeTouches, g.numberActiveTouches || 0);
}

/** 드래그 중 스크롤 잠금 상태만 국소 리렌더해 상위 HashtagGraphSheet 전체 리렌더를 막아요. */
const LockableSheetScrollView = forwardRef<
  LockableScrollHandle,
  { children: ReactNode; className?: string; contentContainerClassName?: string }
>(function LockableSheetScrollView({ children, className, contentContainerClassName }, ref) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [locked, setLockedState] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      setLocked(next: boolean) {
        scrollRef.current?.setNativeProps?.({ scrollEnabled: !next });
        setLockedState((prev) => (prev === next ? prev : next));
      },
    }),
    [],
  );

  return (
    <ScrollView
      ref={scrollRef}
      scrollEnabled={!locked}
      className={className}
      contentContainerClassName={contentContainerClassName}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
});

/** DB의 Document.tags에서 서술어·조사 누수 태그를 정리해 쓰고, 없으면 자동추출 결과를 써요. */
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

/** 1손 팬 + 2손 핀치 줌 + 웹 휠/트랙패드 핀치 + 더블탭 줌을 0-리렌더 네이티브 드라이버로 처리해요. */
function createGestureGraphController() {
  const animX = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const animY = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const animScale = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  // 축소 시에도 Dual-Arc 도넛과 `#태그` 필이 11.5~12px / >= 46dp로 유지되면서 인접 도넛에 닿지 않는 완만한 역스케일
  const nodeInvScale = animScale.interpolate({
    inputRange: [0.5, 0.62, 0.82, 1.0, 1.45, 2.2],
    outputRange: [1.38, 1.28, 1.04, 1.0, 0.88, 0.78],
    extrapolate: 'clamp',
  });

  let camera: GraphCameraState = { tx: 0, ty: 0, scale: 1 };
  let lastZoomPercent = 100;
  let initialized = false;
  let safeInsets: GraphCameraSafeInsets = { top: 14, bottom: 56, left: 10, right: 10 };

  let metrics = {
    worldWidth: 0,
    worldHeight: 0,
    viewportWidth: 0,
    viewportHeight: CANVAS_HEIGHT,
    pageX: 0,
    pageY: 0,
  };
  let callbacks: {
    onPanActive?: (active: boolean) => void;
    onZoomPercentChange?: (percent: number) => void;
    onBackgroundTap?: () => void;
    isNodeTouchActive?: () => boolean;
    isReducedMotion?: () => boolean;
  } = {};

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
    const nextPercent = Math.max(50, Math.min(220, Math.round((scale * 100) / 5) * 5));
    if (nextPercent !== lastZoomPercent) {
      lastZoomPercent = nextPercent;
      callbacks.onZoomPercentChange?.(nextPercent);
    }
  };

  const getSafeCenter = () => {
    const left = safeInsets.left ?? 0;
    const right = Math.max(left + 1, metrics.viewportWidth - (safeInsets.right ?? 0));
    const top = safeInsets.top ?? 0;
    const bottom = Math.max(top + 1, metrics.viewportHeight - (safeInsets.bottom ?? 0));
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      w: right - left,
      h: bottom - top,
    };
  };

  const getEffectiveMinScale = () => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return GRAPH_MIN_SCALE;
    const safe = getSafeCenter();
    const fit = Math.min(safe.w / metrics.worldWidth, safe.h / metrics.worldHeight);
    return Math.max(0.48, Math.min(GRAPH_MIN_SCALE, fit));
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
      safeInsets,
      minScale,
      GRAPH_MAX_SCALE,
    );

  const applyImmediate = (next: GraphCameraState) => {
    camera = next;
    const tr = toCenterOriginTranslate(next, metrics.worldWidth, metrics.worldHeight);
    animX.setValue(tr.x);
    animY.setValue(tr.y);
    animScale.setValue(tr.scale);
    notifyScale(next.scale);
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

  const resetOverview = (animated: boolean) => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
    const target = computeOverviewCamera(
      metrics.worldWidth,
      metrics.worldHeight,
      metrics.viewportWidth,
      metrics.viewportHeight,
      safeInsets,
      getEffectiveMinScale(),
    );
    animateTo(target, animated);
  };

  const beginPinch = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    if (touches.length < 2) return;
    const [t1, t2] = [touches[0], touches[1]];
    mode = 'pinch';
    pinchStartDist = Math.max(12, Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY));
    pinchStartScale = camera.scale;
    const midX = Math.max(
      0,
      Math.min(metrics.viewportWidth, (t1.pageX + t2.pageX) / 2 - metrics.pageX),
    );
    const midY = Math.max(
      0,
      Math.min(metrics.viewportHeight, (t1.pageY + t2.pageY) / 2 - metrics.pageY),
    );
    pinchWorldX = (midX - camera.tx) / Math.max(0.01, camera.scale);
    pinchWorldY = (midY - camera.ty) / Math.max(0.01, camera.scale);
  };

  const beginPan = (g: PanResponderGestureState) => {
    mode = 'pan';
    panStartTx = camera.tx;
    panStartTy = camera.ty;
    panOriginDx = g.dx;
    panOriginDy = g.dy;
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
          animateTo(zoomSafeAtPoint(tapX, tapY, 1.48), true);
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
    onStartShouldSetPanResponderCapture: (e) => (e.nativeEvent.touches?.length ?? 0) >= 2,
    onMoveShouldSetPanResponder: (e, g) => {
      const touches = getActiveTouchCount(e, g);
      if (touches < 2 && callbacks.isNodeTouchActive?.()) return false;
      return touches >= 2 || Math.hypot(g.dx, g.dy) >= CANVAS_PAN_SLOP;
    },
    onMoveShouldSetPanResponderCapture: (e, g) => getActiveTouchCount(e, g) >= 2,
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
        applyImmediate(
          clampSafe(
            midX - pinchWorldX * nextScale,
            midY - pinchWorldY * nextScale,
            nextScale,
            minScale,
          ),
        );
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
        tx: clamped.tx + (rawTx - clamped.tx) * 0.25,
        ty: clamped.ty + (rawTy - clamped.ty) * 0.25,
        scale: camera.scale,
      });
    },
    onPanResponderRelease: endGesture,
    onPanResponderTerminate: (e, g) => {
      callbacks.onPanActive?.(false);
      const wasActive = mode !== 'idle';
      mode = 'idle';
      if (
        wasActive ||
        Math.hypot(g.dx, g.dy) >= CANVAS_PAN_SLOP ||
        e.nativeEvent.touches.length >= 2
      ) {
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
        insets: GraphCameraSafeInsets;
      },
      nextCallbacks: typeof callbacks,
    ) {
      metrics = {
        ...metrics,
        worldWidth: next.worldWidth,
        worldHeight: next.worldHeight,
        viewportWidth: next.viewportWidth,
        viewportHeight: next.viewportHeight,
      };
      safeInsets = next.insets;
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
      const shouldAnimate = force ?? initialized;
      initialized = true;
      animateTo(
        clampSafe(
          safe.x - node.x * targetScale,
          safe.y - node.y * targetScale,
          targetScale,
          minScale,
        ),
        shouldAnimate,
      );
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

/**
 * Noteapp KICK 시그니처 해시태그 연결망 화면이에요.
 * - 유기적 수채화 군집 섬, 곡선 베지어 별자리, Dual-Arc 도넛 노드, 오빗 집중 뷰를 모두 살리면서
 *   모델 선택(142MB)·카테고리 관리·ML 수치·과한 상단 텔레메트리 같은 불필요한 기능만 제거했어요.
 * - 드래그 이동 프레임 동안 React 리렌더 0회 · 전체 `<Svg>` 비트맵 재할당 0회를 유지해요.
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
  const calendar = useCalendar();
  const [viewMode, setViewMode] = useState<HashtagGraphViewMode>(initialView);
  const [loadedDocuments, setLoadedDocuments] = useState<Document[]>([]);
  const [focusedTag, setFocusedTag] = useState<string | undefined>(initialTag);
  const [canvasLens, setCanvasLens] = useState<CanvasLens>(initialTag ? 'orbit' : 'map');
  const [activeCluster, setActiveCluster] = useState<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [itemFilter, setItemFilter] = useState<InspectedItemFilter>('all');
  const [showAllDiscoveryTags, setShowAllDiscoveryTags] = useState(false);
  const scrollLockRef = useRef<LockableScrollHandle>(null);
  const reducedMotion = useReducedMotion();
  const dataContextVersion = useDataContextVersion();

  useEffect(() => {
    if (documents !== undefined) return;
    let alive = true;
    void listAllDocuments().then((docs) => {
      if (alive) setLoadedDocuments(docs);
    });
    return () => {
      alive = false;
    };
  }, [documents, dataContextVersion]);

  // 웹에서 Modal 오픈 직후 포커스가 남아 첫 드래그를 가로채는 현상을 방지해요.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const timer = setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.getAttribute('role') === 'dialog' && typeof active.blur === 'function') {
        active.blur();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  const effectiveDocuments = documents ?? loadedDocuments;
  const effectiveEvents = events ?? calendar.events;
  const effectiveTasks = tasks ?? calendar.tasks;
  // Sessions의 '문서 주제' 버튼이 initialSource="sessions"로 열었을 때도 해시태그 탭으로 바꾸면 전체 연결망을 보여줘요.
  const effectiveSource: HashtagGraphSource =
    initialView === 'documents' ? 'all' : initialSource;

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

  const preparedDocs = useMemo(
    () =>
      effectiveDocuments.map((doc) => {
        const template = TEMPLATE_BY_ID.get(doc.templateId);
        const excerpt320 = cleanDocumentBodyExcerpt(doc.body, 320, template);
        return { doc, template, excerpt320 };
      }),
    [effectiveDocuments],
  );

  const combinedCorpusFreq = useMemo(() => {
    const merged = new Map<string, number>(corpusFreq);
    const docFreq = buildCorpusFrequency(
      preparedDocs.map(({ doc, excerpt320 }) => ({
        title: `${doc.title} ${excerpt320}`,
        tags: doc.tags,
      })),
    );
    for (const [token, count] of docFreq.entries()) {
      merged.set(token, (merged.get(token) ?? 0) + count);
    }
    return merged;
  }, [corpusFreq, preparedDocs]);

  const documentTagItems = useMemo<(TagGraphItem & { contextText?: string })[]>(
    () =>
      preparedDocs.map(({ doc, template, excerpt320 }) => {
        const excerpt140 = excerpt320.slice(0, 140);
        return {
          id: doc.id,
          title: doc.title,
          contextText: excerpt140 ? `${doc.title} ${excerpt140}` : doc.title,
          kind: 'document' as const,
          updatedAt: doc.updatedAt,
          subtitle:
            template?.name ?? (doc.templateId === 'markdown' ? '마크다운 문서' : '세션 문서'),
          tags: resolveSessionDocumentTags(doc, combinedCorpusFreq),
        };
      }),
    [combinedCorpusFreq, preparedDocs],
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
    if (effectiveSource === 'calendar') return calList;
    if (effectiveSource === 'sessions') return documentTagItems;
    return [...calList, ...documentTagItems];
  }, [calendarTagItems, documentTagItems, effectiveSource]);

  // 중복 PCA를 건너뛰고 저장된 카테고리·임베딩 벡터만 조용히 활용해요(모델 다운로드 UI 제거).
  const { modelVectors: activeVectors, categories } = useCalendarTagSimilarity(items, 0, {
    includeSimilarityFn: false,
  });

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

  // 군집 필터 칩(수채화 섬 색감과 1:1 매칭 — 연결된 다중 태그 군집 위주)
  const clusterLegend = useMemo(() => {
    const clusters = new Map<
      number,
      { rep: TagNode; count: number; totalItems: number; categoryName?: string }
    >();
    const isBetterRep = (cand: TagNode, current: TagNode) => {
      const candBad = isUnnaturalHashtagToken(cand.tag);
      const curBad = isUnnaturalHashtagToken(current.tag);
      if (candBad !== curBad) return !candBad;
      return cand.items.length > current.items.length || cand.weight > current.weight;
    };
    for (const node of graph) {
      const existing = clusters.get(node.cluster);
      if (!existing) {
        clusters.set(node.cluster, {
          rep: node,
          count: 1,
          totalItems: node.items.length,
          categoryName: node.categoryName,
        });
      } else {
        existing.count += 1;
        existing.totalItems += node.items.length;
        if (isBetterRep(node, existing.rep)) existing.rep = node;
        if (!existing.categoryName && node.categoryName) existing.categoryName = node.categoryName;
      }
    }
    return [...clusters.entries()]
      .filter(([, meta]) => meta.count >= 2)
      .sort(
        (a, b) =>
          b[1].count - a[1].count || b[1].totalItems - a[1].totalItems || a[0] - b[0],
      );
  }, [graph]);

  const effectiveCluster =
    activeCluster !== undefined && clusterLegend.some(([id]) => id === activeCluster)
      ? activeCluster
      : undefined;

  const sortedGraphTags = useMemo(
    () =>
      [...graph]
        .filter((n) => effectiveCluster === undefined || n.cluster === effectiveCluster)
        .sort(
          (a, b) =>
            b.items.length - a.items.length ||
            b.weight - a.weight ||
            a.tag.localeCompare(b.tag, 'ko'),
        ),
    [effectiveCluster, graph],
  );

  const focusedNode = useMemo(
    () => (focusedTag ? graph.find((n) => n.tag === focusedTag) : undefined),
    [graph, focusedTag],
  );

  const focusedNodeHasNeighbors = Boolean(
    focusedNode &&
      (focusedNode.links.size > 0 || (focusedNode.semanticLinks?.size ?? 0) > 0),
  );

  const normalizedQuery = query.trim().toLowerCase().replace(/^#+/, '');
  const matchedNodes = useMemo(
    () =>
      normalizedQuery
        ? graph
            .filter(
              (n) =>
                n.tag.slice(1).includes(normalizedQuery) ||
                (n.categoryName?.toLowerCase().includes(normalizedQuery) ?? false),
            )
            .sort(
              (a, b) =>
                b.items.length - a.items.length ||
                b.weight - a.weight ||
                a.tag.localeCompare(b.tag, 'ko'),
            )
        : [],
    [graph, normalizedQuery],
  );
  const matchedTags = useMemo(
    () => (normalizedQuery ? new Set(matchedNodes.map((n) => n.tag)) : undefined),
    [matchedNodes, normalizedQuery],
  );

  // 직접 연결 + 비슷한 주제 태그를 1줄로 통합해요(ML 퍼센트·임베딩·문맥 용어 제거).
  const unifiedNeighbors = useMemo(() => {
    if (!focusedNode) return [];
    const seen = new Set<string>([focusedNode.tag]);
    const list: { tag: string; isSemantic: boolean }[] = [];
    const direct = [...focusedNode.links.entries()].sort(
      ([a, ac], [b, bc]) => bc - ac || a.localeCompare(b, 'ko'),
    );
    for (const [tag] of direct) {
      if (!seen.has(tag)) {
        seen.add(tag);
        list.push({ tag, isSemantic: false });
      }
    }
    if (focusedNode.semanticLinks) {
      const semantic = [...focusedNode.semanticLinks.entries()].sort(
        ([a, am], [b, bm]) => bm.similarity - am.similarity || a.localeCompare(b, 'ko'),
      );
      for (const [tag] of semantic) {
        if (!seen.has(tag)) {
          seen.add(tag);
          list.push({ tag, isSemantic: true });
        }
      }
    }
    return list.slice(0, 10);
  }, [focusedNode]);

  const focusedBreakdown = useMemo(() => {
    if (!focusedNode) {
      return { events: 0, tasks: 0, documents: 0, total: 0, isCrossDomain: false, mixedKindCount: 0 };
    }
    const arc = computeDomainArcBreakdown(focusedNode.items);
    return {
      events: arc.eventCount,
      tasks: arc.taskCount,
      documents: arc.docCount,
      total: arc.totalCount,
      isCrossDomain: arc.isCrossDomain,
      mixedKindCount: [arc.eventCount, arc.taskCount, arc.docCount].filter((n) => n > 0).length,
    };
  }, [focusedNode]);

  const showItemKindFilters = focusedBreakdown.mixedKindCount >= 2 && focusedBreakdown.total > 4;
  const effectiveItemFilter: InspectedItemFilter = showItemKindFilters ? itemFilter : 'all';

  const sortedFocusedItems = useMemo(() => {
    if (!focusedNode) return [];
    const filtered =
      effectiveItemFilter === 'all'
        ? focusedNode.items
        : focusedNode.items.filter((item) => item.kind === effectiveItemFilter);
    return [...filtered].sort((a, b) => {
      const aStamp = a.startAt ?? a.updatedAt ?? '';
      const bStamp = b.startAt ?? b.updatedAt ?? '';
      if (aStamp && bStamp && aStamp !== bStamp) return bStamp.localeCompare(aStamp);
      if (aStamp && !bStamp) return -1;
      if (!aStamp && bStamp) return 1;
      return a.title.localeCompare(b.title, 'ko');
    });
  }, [effectiveItemFilter, focusedNode]);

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

  const handleSelectTag = useCallback(
    (tag: string | undefined, preferredLens?: CanvasLens) => {
      setItemFilter('all');
      setFocusedTag(tag);
      if (!tag) {
        setCanvasLens('map');
        return;
      }
      if (preferredLens) {
        setCanvasLens(preferredLens);
        return;
      }
      // 연결이 있는 태그를 고르면 시그니처 오빗 집중 뷰로 자연스럽게 전환하고, 고립 태그는 지도에서 강조해요.
      const target = graph.find((n) => n.tag === tag);
      const hasLinks = Boolean(
        target && (target.links.size > 0 || (target.semanticLinks?.size ?? 0) > 0),
      );
      setCanvasLens(hasLinks ? 'orbit' : 'map');
    },
    [graph],
  );

  const handleSelectCluster = useCallback((clusterId: number | undefined) => {
    setActiveCluster(clusterId);
    setFocusedTag(undefined);
    setCanvasLens('map');
  }, []);

  const focusedStyle = focusedNode
    ? CLUSTER_STYLES[focusedNode.cluster % CLUSTER_STYLES.length]
    : CLUSTER_STYLES[0];
  const discoveryTags = showAllDiscoveryTags
    ? sortedGraphTags
    : sortedGraphTags.slice(0, DEFAULT_DISCOVERY_TAG_LIMIT);

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
        {/* 1줄 상단 헤더: 컴팩트 '해시태그 | 문서 주제' 전환 + 검색 + 닫기 */}
        <View className="min-h-[52px] flex-row items-center justify-between gap-2 border-b border-border px-4 py-1.5">
          <View className="flex-row items-center rounded-full bg-muted p-0.5">
            {(
              [
                ['tags', '해시태그'],
                ['documents', '문서 주제'],
              ] as const
            ).map(([key, label]) => {
              const active = viewMode === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setViewMode(key)}
                  className={`min-h-[36px] justify-center rounded-full px-3.5 py-1 ${
                    active ? 'bg-card shadow-sm shadow-black/5 dark:bg-background' : ''
                  }`}
                >
                  <Text
                    className={`text-xs ${
                      active ? 'font-bold text-foreground' : 'font-semibold text-muted-foreground'
                    }`}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View className="flex-row items-center gap-1">
            {viewMode === 'tags' && graph.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={searchOpen ? '검색 닫기' : '해시태그 검색'}
                accessibilityState={{ expanded: searchOpen }}
                onPress={() => {
                  setSearchOpen((prev) => {
                    if (prev) setQuery('');
                    return !prev;
                  });
                }}
                className={`h-11 w-11 items-center justify-center rounded-full ${
                  searchOpen || normalizedQuery ? 'bg-primary-soft' : 'active:bg-muted'
                }`}
              >
                <Icon
                  as={SearchIcon}
                  size={19}
                  className={
                    searchOpen || normalizedQuery
                      ? 'text-primary-soft-foreground'
                      : 'text-foreground'
                  }
                />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={onClose}
              className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
            >
              <Icon as={XIcon} size={20} className="text-foreground" />
            </Pressable>
          </View>
        </View>

        {/* 접힘형 1줄 검색 바 */}
        {viewMode === 'tags' && searchOpen && graph.length > 0 ? (
          <View className="gap-2 border-b border-border px-4 py-2.5">
            <View className="flex-row items-center gap-2">
              <View className="flex-1">
                <Input
                  value={query}
                  onChangeText={setQuery}
                  placeholder="태그 검색"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  className="h-10 rounded-full px-3.5 text-sm"
                />
              </View>
              {query.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="검색어 지우기"
                  onPress={() => setQuery('')}
                  className="h-10 w-10 items-center justify-center rounded-full bg-muted active:opacity-80"
                >
                  <Icon as={XIcon} size={16} className="text-foreground" />
                </Pressable>
              ) : null}
            </View>
            {normalizedQuery ? (
              matchedNodes.length > 0 ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {matchedNodes.slice(0, 6).map((node) => {
                    const active = focusedTag === node.tag;
                    return (
                      <Pressable
                        key={node.tag}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => handleSelectTag(node.tag)}
                        className={`min-h-[36px] flex-row items-center gap-1 rounded-full border px-3 py-1 ${
                          active ? 'border-primary bg-primary' : 'border-border bg-card'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-primary-foreground' : 'text-foreground'
                          }`}
                        >
                          {node.tag}
                        </Text>
                        <Text
                          className={`text-xs tabular-nums ${
                            active ? 'text-primary-foreground/80' : 'text-muted-foreground'
                          }`}
                        >
                          {node.items.length}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text className="text-xs text-muted-foreground">일치하는 태그가 없어요.</Text>
              )
            ) : null}
          </View>
        ) : null}

        <LockableSheetScrollView
          ref={scrollLockRef}
          className="flex-1"
          contentContainerClassName="mx-auto w-full max-w-[960px] gap-3.5 px-4 pb-8 pt-3"
        >
          {viewMode === 'documents' ? (
            <DocumentClusterView
              documents={effectiveDocuments}
              onOpenDocument={handleOpenDocument}
            />
          ) : graph.length === 0 ? (
            <View className="items-center gap-3 rounded-xl border border-border bg-card px-5 py-10">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Icon as={HashIcon} size={22} className="text-muted-foreground" />
              </View>
              <View className="items-center gap-1">
                <Text className="text-center text-sm font-bold text-foreground">
                  아직 해시태그가 없어요
                </Text>
                <Text className="text-center text-xs text-muted-foreground">
                  일정이나 문서를 추가하면 주제별로 자동 연결돼요.
                </Text>
              </View>
            </View>
          ) : (
            <>
              {/* 수채화 군집 색감과 1:1로 이어지는 1줄 군집 필터 칩 (군집 2개 이상일 때만) */}
              {clusterLegend.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerClassName="flex-row items-center gap-1.5"
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: effectiveCluster === undefined }}
                    onPress={() => handleSelectCluster(undefined)}
                    className={`min-h-[36px] justify-center rounded-full border px-3.5 py-1 ${
                      effectiveCluster === undefined
                        ? 'border-foreground bg-foreground'
                        : 'border-border bg-card dark:bg-muted'
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        effectiveCluster === undefined ? 'text-background' : 'text-foreground'
                      }`}
                    >
                      전체
                    </Text>
                  </Pressable>
                  {clusterLegend.slice(0, 8).map(([cid, meta]) => {
                    const active = effectiveCluster === cid;
                    const style = CLUSTER_STYLES[cid % CLUSTER_STYLES.length];
                    const cleanLabel = meta.categoryName ?? meta.rep.tag.replace(/^#/, '');
                    return (
                      <Pressable
                        key={`cluster-chip-${cid}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => handleSelectCluster(active ? undefined : cid)}
                        className={`min-h-[36px] flex-row items-center gap-1.5 rounded-full border px-3 py-1 ${
                          active
                            ? 'border-foreground bg-foreground'
                            : 'border-border bg-card dark:bg-muted'
                        }`}
                      >
                        <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-background' : 'text-foreground'
                          }`}
                        >
                          {cleanLabel}
                        </Text>
                        <Text
                          className={`text-xs tabular-nums ${
                            active ? 'text-background/75' : 'text-muted-foreground'
                          }`}
                        >
                          {meta.count}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {/* KICK 히어로 캔버스 (수채화 군집 + 곡선 베지어 + Dual-Arc 도넛 + 오빗 + 0-리렌더 드래그) */}
              <InteractiveKickCanvas
                source={effectiveSource}
                graph={graph}
                focusedTag={focusedTag}
                focusedNodeHasNeighbors={focusedNodeHasNeighbors}
                canvasLens={canvasLens}
                activeCluster={effectiveCluster}
                matchedTags={matchedTags}
                reducedMotion={reducedMotion}
                onChangeLens={setCanvasLens}
                onPanActiveChange={handleGraphInteractionLock}
                onSelect={handleSelectTag}
              />

              {/* 하단 영역: 미선택 시 '자주 쓴 태그', 선택 시 KICK 3색 비율 스트립 상세 카드 */}
              {!focusedNode ? (
                <View className="gap-3 rounded-xl border border-border bg-card p-4">
                  <View className="gap-0.5">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-sm font-bold text-foreground">자주 쓴 태그</Text>
                      <Text className="text-xs font-medium tabular-nums text-muted-foreground">
                        총 {sortedGraphTags.length}개
                      </Text>
                    </View>
                    <Text className="text-xs text-muted-foreground">
                      태그를 누르면 연결된 일정과 문서를 바로 볼 수 있어요.
                    </Text>
                  </View>

                  <View className="flex-row flex-wrap gap-2">
                    {discoveryTags.map((node) => {
                      const style = CLUSTER_STYLES[node.cluster % CLUSTER_STYLES.length];
                      return (
                        <Pressable
                          key={node.tag}
                          accessibilityRole="button"
                          accessibilityLabel={`${node.tag}, ${node.items.length}건`}
                          onPress={() => handleSelectTag(node.tag)}
                          className="min-h-[38px] flex-row items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 active:bg-muted dark:bg-muted/70"
                        >
                          <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                          <Text className="text-xs font-semibold text-foreground">{node.tag}</Text>
                          <Text className="text-xs font-medium tabular-nums text-muted-foreground">
                            {node.items.length}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {sortedGraphTags.length > DEFAULT_DISCOVERY_TAG_LIMIT ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowAllDiscoveryTags((prev) => !prev)}
                      className="min-h-[40px] items-center justify-center rounded-lg border border-border bg-muted/40 active:bg-muted"
                    >
                      <Text className="text-xs font-semibold text-primary">
                        {showAllDiscoveryTags
                          ? '간단히 보기'
                          : `전체 ${sortedGraphTags.length}개 태그 보기`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <View className="gap-3.5 rounded-xl border border-border bg-card p-4">
                  {/* KICK 선택 태그 헤더 (군집 좌측 강조 바 + 함께 연결 배지 + 선택 해제) */}
                  <View className={`gap-2.5 border-l-4 pl-3 ${focusedStyle.borderLeft}`}>
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-1 flex-row flex-wrap items-center gap-2">
                        <Text
                          numberOfLines={1}
                          className="text-lg font-bold tracking-tight text-foreground"
                        >
                          {focusedNode.tag}
                        </Text>
                        {focusedBreakdown.isCrossDomain ? (
                          <View
                            accessibilityLabel="일정과 문서에 함께 쓰인 태그"
                            className="flex-row items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5"
                          >
                            <View className="h-1.5 w-1.5 rotate-45 bg-primary" />
                            <Text className="text-xs font-bold text-primary-soft-foreground">
                              함께 연결
                            </Text>
                          </View>
                        ) : null}
                        <Text className="text-xs font-semibold tabular-nums text-muted-foreground">
                          총 {focusedBreakdown.total}건
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="태그 선택 해제"
                        onPress={() => handleSelectTag(undefined)}
                        className="min-h-[34px] justify-center rounded-full border border-border bg-background px-3 py-1 active:bg-muted dark:bg-muted"
                      >
                        <Text className="text-xs font-semibold text-muted-foreground">
                          선택 해제
                        </Text>
                      </Pressable>
                    </View>

                    {/* 시그니처 3색 도메인 비율 스트립 + WCAG 대비 안전 1줄 요약 */}
                    {focusedBreakdown.total > 0 ? (
                      <View className="gap-1.5">
                        <View className="h-2 w-full flex-row overflow-hidden rounded-full bg-muted">
                          {focusedBreakdown.events > 0 ? (
                            <View
                              className="bg-event"
                              style={{ flex: focusedBreakdown.events }}
                            />
                          ) : null}
                          {focusedBreakdown.tasks > 0 ? (
                            <View
                              className="bg-task"
                              style={{ flex: focusedBreakdown.tasks }}
                            />
                          ) : null}
                          {focusedBreakdown.documents > 0 ? (
                            <View
                              className="bg-idea"
                              style={{ flex: focusedBreakdown.documents }}
                            />
                          ) : null}
                        </View>
                        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                          {focusedBreakdown.events > 0 ? (
                            <View className="flex-row items-center gap-1">
                              <View className="h-2 w-2 rounded-full bg-event" />
                              <Text className="text-xs font-medium text-foreground">
                                일정 {focusedBreakdown.events}건
                              </Text>
                            </View>
                          ) : null}
                          {focusedBreakdown.tasks > 0 ? (
                            <View className="flex-row items-center gap-1">
                              <View className="h-2 w-2 rounded-full bg-task" />
                              <Text className="text-xs font-medium text-foreground">
                                할 일 {focusedBreakdown.tasks}건
                              </Text>
                            </View>
                          ) : null}
                          {focusedBreakdown.documents > 0 ? (
                            <View className="flex-row items-center gap-1">
                              <View className="h-2 w-2 rounded-full bg-idea" />
                              <Text className="text-xs font-medium text-foreground">
                                세션 문서 {focusedBreakdown.documents}건
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                    ) : null}
                  </View>

                  {/* 1줄 연결된 태그 칩 (직접 연결=실선, 비슷한 주제=은은한 점선, ML 수치 없음) */}
                  <View className="gap-2">
                    <Text className="text-xs font-bold text-muted-foreground">연결된 태그</Text>
                    {unifiedNeighbors.length > 0 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row gap-1.5"
                      >
                        {unifiedNeighbors.map((entry) => (
                          <Pressable
                            key={entry.tag}
                            accessibilityRole="button"
                            accessibilityLabel={`${entry.tag} 태그로 이동`}
                            onPress={() => handleSelectTag(entry.tag)}
                            className={`min-h-[36px] justify-center rounded-full border px-3 py-1 active:opacity-80 ${
                              entry.isSemantic
                                ? 'border-dashed border-ai/55 bg-background dark:bg-muted'
                                : 'border-primary/35 bg-primary-soft'
                            }`}
                          >
                            <Text
                              className={`text-xs font-semibold ${
                                entry.isSemantic
                                  ? 'text-foreground'
                                  : 'text-primary-soft-foreground'
                              }`}
                            >
                              {entry.tag}
                            </Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    ) : (
                      <Text className="text-xs text-muted-foreground">
                        연결된 태그가 아직 없어요.
                      </Text>
                    )}
                  </View>

                  {/* 관련 항목 목록 */}
                  <View className="gap-2 border-t border-border pt-3">
                    <Text className="text-xs font-bold text-muted-foreground">
                      관련 항목 {sortedFocusedItems.length}
                    </Text>

                    {showItemKindFilters ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row gap-1.5 pb-1"
                      >
                        {(
                          [
                            ['all', `전체 ${focusedBreakdown.total}`],
                            ...(focusedBreakdown.events > 0
                              ? [['event', `일정 ${focusedBreakdown.events}`] as const]
                              : []),
                            ...(focusedBreakdown.tasks > 0
                              ? [['task', `할 일 ${focusedBreakdown.tasks}`] as const]
                              : []),
                            ...(focusedBreakdown.documents > 0
                              ? [['document', `세션 ${focusedBreakdown.documents}`] as const]
                              : []),
                          ] as const
                        ).map(([key, label]) => {
                          const active = effectiveItemFilter === key;
                          return (
                            <Pressable
                              key={key}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => setItemFilter(key)}
                              className={`min-h-[34px] justify-center rounded-full border px-3 py-1 ${
                                active
                                  ? 'border-foreground bg-foreground'
                                  : 'border-border bg-background dark:bg-muted'
                              }`}
                            >
                              <Text
                                className={`text-xs font-semibold ${
                                  active ? 'text-background' : 'text-foreground'
                                }`}
                              >
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    ) : null}

                    <View>
                      {sortedFocusedItems.map((item, idx) => {
                        if (item.kind === 'document') {
                          const dateStr = item.updatedAt ? dayKey(item.updatedAt) : '';
                          const metaText = dateStr
                            ? `${item.subtitle ?? '세션 문서'}, ${dateStr}`
                            : (item.subtitle ?? '세션 문서');
                          return (
                            <View key={`doc:${item.id}`}>
                              {idx > 0 ? <View className="h-px bg-border" /> : null}
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`세션 문서 ${item.title} 열기`}
                                onPress={() => handleOpenDocument(item.id)}
                                className="min-h-[56px] flex-row items-center gap-3 py-2.5 active:opacity-75"
                              >
                                <View className="h-9 w-9 items-center justify-center rounded-lg bg-idea-soft">
                                  <Icon as={FileTextIcon} size={16} className="text-idea" />
                                </View>
                                <View className="flex-1 gap-0.5">
                                  <Text
                                    numberOfLines={1}
                                    className="text-sm font-semibold text-foreground"
                                  >
                                    {item.title}
                                  </Text>
                                  <Text
                                    numberOfLines={1}
                                    className="text-xs text-muted-foreground"
                                  >
                                    {metaText}
                                  </Text>
                                </View>
                                <View className="flex-row items-center gap-1.5">
                                  <View className="rounded-full border border-idea/35 bg-idea-soft px-2 py-0.5">
                                    <Text className="text-xs font-semibold text-foreground">
                                      세션
                                    </Text>
                                  </View>
                                  <Icon
                                    as={ChevronRightIcon}
                                    size={15}
                                    className="text-muted-foreground"
                                  />
                                </View>
                              </Pressable>
                            </View>
                          );
                        }

                        const cardType = item.kind === 'task' ? 'task' : 'event';
                        const cardTypeLabel = item.kind === 'task' ? '할 일' : '일정';
                        const dateStr = item.startAt ? dayKey(item.startAt) : '';
                        const timeRange = formatTimeRangeLabel(item.startAt, item.endAt);
                        const metaText = dateStr
                          ? timeRange
                            ? `${dateStr} (${timeRange})`
                            : dateStr
                          : '시간 미정';
                        const canOpen =
                          (item.kind === 'event' && Boolean(onSelectEvent)) ||
                          (item.kind === 'task' && Boolean(onSelectTask));
                        const actionLabel = item.kind === 'event' ? '수정' : '시간 잡기';

                        const rowCard = (
                          <RailCard
                            type={cardType}
                            title={item.title}
                            meta={metaText}
                            right={
                              <View className="flex-row items-center gap-1.5">
                                <TypeChip type={cardType} />
                                {canOpen ? (
                                  <View className="flex-row items-center gap-0.5">
                                    <Text className="text-xs font-semibold text-primary">
                                      {actionLabel}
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
                                accessibilityLabel={`${cardTypeLabel} ${item.title} ${actionLabel}`}
                                onPress={() => handleOpenCalendarItem(item)}
                                className="active:opacity-80"
                              >
                                {rowCard}
                              </Pressable>
                            ) : (
                              rowCard
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                </View>
              )}
            </>
          )}
        </LockableSheetScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** 정적 KICK 배경 `<Svg>`(군집 블롭·오빗 레이더·곡선 간선)를 격리해 드래그 중 리렌더 0회로 동결해요. */
const EdgeLayerHost = forwardRef<
  EdgeLayerHostHandle,
  {
    worldWidth: number;
    worldHeight: number;
    mode: CanvasLens;
    orbitRings?: SvgOrbitRings;
    clusterHulls: readonly SvgClusterHullEntry[];
    edges: readonly PositionedTagEdge[];
    nodes: readonly PositionedTagNode[];
    focusedTag?: string;
    focusedCluster?: number;
  }
>(function EdgeLayerHost(
  {
    worldWidth,
    worldHeight,
    mode,
    orbitRings,
    clusterHulls,
    edges,
    nodes,
    focusedTag,
    focusedCluster,
  },
  ref,
) {
  const [hiddenTag, setHiddenTag] = useState<string | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      setHiddenTag(tag: string | null) {
        setHiddenTag((prev) => (prev === tag ? prev : tag));
      },
    }),
    [],
  );

  return (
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
        mode={mode}
        orbitRings={orbitRings}
        clusterHulls={clusterHulls}
        edges={edges}
        nodes={nodes}
        focusedTag={focusedTag}
        focusedCluster={focusedCluster}
        hiddenTag={hiddenTag}
      />
    </View>
  );
});

type ActiveEdgeSlot = {
  mx: Animated.Value;
  my: Animated.Value;
  scaleX: Animated.Value;
  angleDeg: Animated.Value;
  opacity: Animated.Value;
  angleStr: Animated.AnimatedInterpolation<string>;
};

function createActiveEdgeSlot(): ActiveEdgeSlot {
  const mx = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const my = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const scaleX = new Animated.Value(0.001, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const angleDeg = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const opacity = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const angleStr = angleDeg.interpolate({
    inputRange: [-180, 180],
    outputRange: ['-180deg', '180deg'],
  });
  return { mx, my, scaleX, angleDeg, opacity, angleStr };
}

/**
 * 사전 마운트된 12슬롯 글로우 네이티브 `<Animated.View>` 연결선 풀이에요.
 * 드래그 이동 프레임 동안 `Animated.Value.setValue`만 호출해 KICK 글로우 연출을 0-리렌더 60fps로 그려요.
 */
const ActiveDragEdgePool = memo(
  forwardRef<ActiveEdgePoolHandle>(function ActiveDragEdgePool(_props, ref) {
    const { colors } = useThemeColors();
    const [slots] = useState<ActiveEdgeSlot[]>(() =>
      Array.from({ length: MAX_ACTIVE_DRAG_EDGES }, createActiveEdgeSlot),
    );
    const [tintConfig, setTintConfig] = useState<{ accent: string; semanticMask: number }>({
      accent: colors.primary,
      semanticMask: 0,
    });

    const applyPositions = useCallback(
      (x: number, y: number, peers: readonly IncidentPeer[], show: boolean) => {
        const count = Math.min(slots.length, peers.length);
        for (let i = 0; i < count; i += 1) {
          const peer = peers[i];
          const tr = computeActiveEdgeTransform(x, y, peer.x, peer.y, ACTIVE_EDGE_BASE_LENGTH);
          const slot = slots[i];
          slot.mx.setValue(tr.mx);
          slot.my.setValue(tr.my);
          slot.scaleX.setValue(tr.scaleX);
          slot.angleDeg.setValue(tr.angleDeg);
          if (show) {
            slot.opacity.setValue(tr.visible ? (peer.isSemantic ? 0.72 : 0.92) : 0);
          }
        }
        if (show) {
          for (let i = count; i < slots.length; i += 1) {
            slots[i].opacity.setValue(0);
          }
        }
      },
      [slots],
    );

    useImperativeHandle(
      ref,
      () => ({
        begin(x, y, peers, accentColor) {
          let mask = 0;
          const count = Math.min(slots.length, peers.length);
          for (let i = 0; i < count; i += 1) {
            if (peers[i].isSemantic) mask |= 1 << i;
          }
          setTintConfig((prev) =>
            prev.accent === accentColor && prev.semanticMask === mask
              ? prev
              : { accent: accentColor, semanticMask: mask },
          );
          applyPositions(x, y, peers, true);
        },
        update(x, y, peers) {
          applyPositions(x, y, peers, false);
        },
        end() {
          for (const slot of slots) {
            slot.opacity.setValue(0);
          }
        },
      }),
      [applyPositions, slots],
    );

    return (
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, zIndex: 5 }}
      >
        {slots.map((slot, idx) => {
          const isSemanticSlot = Boolean(tintConfig.semanticMask & (1 << idx));
          const slotColor = isSemanticSlot ? colors.ai : tintConfig.accent;
          return (
            <Animated.View
              key={`active-edge-${idx}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: -ACTIVE_EDGE_BASE_LENGTH / 2,
                top: -3.5,
                width: ACTIVE_EDGE_BASE_LENGTH,
                height: 7,
                opacity: slot.opacity,
                transform: [
                  { translateX: slot.mx },
                  { translateY: slot.my },
                  { rotate: slot.angleStr },
                  { scaleX: slot.scaleX },
                ],
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 0,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: slotColor,
                  opacity: 0.18,
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 2.25,
                  height: 2.5,
                  borderRadius: 2,
                  backgroundColor: slotColor,
                }}
              />
            </Animated.View>
          );
        })}
      </View>
    );
  }),
);

/** 우하단 컴팩트 줌 캡슐(`- | 맞춤 | +`) + 조건부 위치 초기화 버튼 (독립 리프로 캔버스 리렌더 0회). */
const ZoomDock = memo(
  forwardRef<
    ZoomDockHandle,
    {
      hasCustomOffsets: boolean;
      onZoomOut: () => void;
      onFitOverview: () => void;
      onZoomIn: () => void;
      onResetOffsets: () => void;
    }
  >(function ZoomDock(
    { hasCustomOffsets, onZoomOut, onFitOverview, onZoomIn, onResetOffsets },
    ref,
  ) {
    const [zoomPercent, setZoomPercent] = useState(100);

    useImperativeHandle(
      ref,
      () => ({
        setZoomPercent(next: number) {
          setZoomPercent((prev) => (prev === next ? prev : next));
        },
      }),
      [],
    );

    return (
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          right: 12,
          bottom: 12,
          zIndex: 40,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {hasCustomOffsets ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="옮긴 해시태그 위치 초기화"
            onPress={onResetOffsets}
            className="h-10 w-10 items-center justify-center rounded-full border border-primary/40 bg-primary-soft shadow-sm shadow-black/10 active:opacity-85"
          >
            <Icon as={RotateCcwIcon} size={15} className="text-primary-soft-foreground" />
          </Pressable>
        ) : null}

        <View className="h-10 flex-row items-center rounded-full border border-border bg-card/95 shadow-sm shadow-black/10 dark:bg-muted/95">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="지도 축소"
            onPress={onZoomOut}
            className="h-10 w-10 items-center justify-center rounded-l-full active:bg-muted"
          >
            <Icon as={MinusIcon} size={15} className="text-foreground" />
          </Pressable>
          <View className="h-4 w-px bg-border" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`전체 지도에 맞추기, 현재 배율 ${zoomPercent}%`}
            onPress={onFitOverview}
            className="h-10 flex-row items-center justify-center gap-1 px-2.5 active:bg-muted"
          >
            <Icon as={Maximize2Icon} size={12} className="text-muted-foreground" />
            <Text className="text-xs font-semibold text-foreground">맞춤</Text>
          </Pressable>
          <View className="h-4 w-px bg-border" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="지도 확대"
            onPress={onZoomIn}
            className="h-10 w-10 items-center justify-center rounded-r-full active:bg-muted"
          >
            <Icon as={PlusIcon} size={15} className="text-foreground" />
          </Pressable>
        </View>
      </View>
    );
  }),
);

function InteractiveKickCanvas({
  source,
  graph,
  focusedTag,
  focusedNodeHasNeighbors,
  canvasLens,
  activeCluster,
  matchedTags,
  reducedMotion,
  onChangeLens,
  onPanActiveChange,
  onSelect,
}: {
  source: HashtagGraphSource;
  graph: readonly TagNode[];
  focusedTag?: string;
  focusedNodeHasNeighbors: boolean;
  canvasLens: CanvasLens;
  activeCluster?: number;
  matchedTags?: ReadonlySet<string>;
  reducedMotion: boolean;
  onChangeLens: (lens: CanvasLens) => void;
  onPanActiveChange: (active: boolean) => void;
  onSelect: (tag: string | undefined, preferredLens?: CanvasLens) => void;
}) {
  const { colors } = useThemeColors();
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const edgeLayerRef = useRef<EdgeLayerHostHandle>(null);
  const activeEdgePoolRef = useRef<ActiveEdgePoolHandle>(null);
  const zoomDockRef = useRef<ZoomDockHandle>(null);

  const [viewportWidth, setViewportWidth] = useState(0);
  const [controller] = useState(() => createGestureGraphController());
  const [offsetsByContext, setOffsetsByContext] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});

  const activeNodeTouchRef = useRef<string | null>(null);
  const livePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const nodeVisualHandlesRef = useRef<Map<string, NodeVisualHandle>>(new Map());
  const pendingEdgeHideRafRef = useRef<number | null>(null);

  const hasFocusTarget = Boolean(focusedTag && graph.some((n) => n.tag === focusedTag));
  const effectiveLens: CanvasLens =
    canvasLens === 'orbit' && hasFocusTarget && focusedNodeHasNeighbors ? 'orbit' : 'map';

  const safeInsets = useMemo<GraphCameraSafeInsets>(
    () => ({
      top: hasFocusTarget ? 54 : 16,
      bottom: 58,
      left: 10,
      right: 10,
    }),
    [hasFocusTarget],
  );

  // 군집 필터가 없을 때는 여러 연결 군집의 허브·이웃 20개를 균형 선별해 풍성한 수채화 섬을 만들어요.
  const baseClusterPool = useMemo(() => {
    const filtered =
      activeCluster !== undefined ? graph.filter((n) => n.cluster === activeCluster) : graph;
    return selectClusterBalancedNodes(filtered, MAX_CANVAS_NODES);
  }, [activeCluster, graph]);

  const basePoolTagSet = useMemo(() => new Set(baseClusterPool.map((n) => n.tag)), [baseClusterPool]);

  // 검색 일치 태그나 초기 진입 태그가 기본 20개 밖에 있을 때만 최소한으로 합류시켜요(탭마다 레이아웃 재계산 방지).
  const extraTagKey = useMemo(() => {
    const extras: string[] = [];
    if (focusedTag && !basePoolTagSet.has(focusedTag)) extras.push(focusedTag);
    if (matchedTags) {
      for (const tag of matchedTags) {
        if (!basePoolTagSet.has(tag) && extras.length < 4 && !extras.includes(tag)) {
          extras.push(tag);
        }
      }
    }
    return extras.sort().join('\0');
  }, [basePoolTagSet, focusedTag, matchedTags]);

  const layoutPool = useMemo(() => {
    if (!extraTagKey) return baseClusterPool;
    const extraSet = new Set(extraTagKey.split('\0'));
    const extras = graph.filter((n) => extraSet.has(n.tag));
    return [...baseClusterPool, ...extras];
  }, [baseClusterPool, extraTagKey, graph]);

  const mapWorldSize = useMemo(
    () => computeKickMapWorldSize(layoutPool.length, viewportWidth, CANVAS_HEIGHT),
    [layoutPool.length, viewportWidth],
  );
  const worldWidth = effectiveLens === 'orbit' ? viewportWidth : mapWorldSize.worldWidth;
  const worldHeight = effectiveLens === 'orbit' ? CANVAS_HEIGHT : mapWorldSize.worldHeight;

  const baseMapLayout = useMemo(() => {
    if (mapWorldSize.worldWidth <= 0) {
      return { nodes: [], edges: [], clusters: [], totalCount: graph.length, hiddenCount: 0 };
    }
    const raw = layoutHashtagGraph(layoutPool, {
      width: mapWorldSize.worldWidth,
      height: mapWorldSize.worldHeight,
      activeCluster,
      backboneOnly: false,
    });
    const separated = separateDonutNodeCollisions(
      raw.nodes,
      raw.edges,
      mapWorldSize.worldWidth,
      mapWorldSize.worldHeight,
      { gap: 16 },
    );
    return { ...raw, nodes: separated.nodes, edges: separated.edges };
  }, [activeCluster, graph.length, layoutPool, mapWorldSize.worldHeight, mapWorldSize.worldWidth]);

  const orbitLayout = useMemo(() => {
    if (effectiveLens !== 'orbit' || !focusedTag || viewportWidth <= 0) return null;
    const compact = viewportWidth < 420;
    return layoutEgoOrbit(graph, focusedTag, {
      width: viewportWidth,
      height: CANVAS_HEIGHT,
      maxRing1: compact ? 6 : 8,
      maxRing2: compact ? 8 : 10,
    });
  }, [effectiveLens, focusedTag, graph, viewportWidth]);

  const activeBaseNodes =
    effectiveLens === 'orbit' && orbitLayout ? orbitLayout.nodes : baseMapLayout.nodes;
  const activeBaseEdges =
    effectiveLens === 'orbit' && orbitLayout ? orbitLayout.edges : baseMapLayout.edges;

  const offsetContextKey =
    effectiveLens === 'orbit'
      ? `kick-orbit:${source}:${focusedTag ?? ''}`
      : `kick-map:${source}:${activeCluster ?? 'all'}`;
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

  // 간선 수 상한(42개)으로 별자리 선명도를 유지하고 포커스·교차 간선을 우선 포함해요.
  const visibleEdges = useMemo<PositionedTagEdge[]>(() => {
    const decorated = committedLayout.edges.map((edge) => {
      const sHop = hops.get(edge.source) ?? Infinity;
      const tHop = hops.get(edge.target) ?? Infinity;
      const focusDepth = resolveEdgeFocusDepth(sHop, tHop, hasFocus);
      return { ...edge, active: focusDepth === 1, focusDepth };
    });
    if (effectiveLens === 'orbit' || decorated.length <= MAX_CANVAS_EDGES) {
      return decorated;
    }
    return [...decorated]
      .sort((a, b) => {
        const score = (e: PositionedTagEdge) =>
          (e.focusDepth === 1 ? 500 : 0) +
          (e.focusDepth === 2 ? 200 : 0) +
          (!e.sameCluster && e.kind !== 'semantic' ? 90 : 0) +
          (e.sameCluster && e.backbone ? 65 : 0) +
          (!e.sameCluster && e.kind === 'semantic' ? 40 : 0) +
          e.weight * 10;
        return score(b) - score(a);
      })
      .slice(0, MAX_CANVAS_EDGES);
  }, [committedLayout.edges, effectiveLens, hasFocus, hops]);

  const hasSemanticEdge = useMemo(
    () => visibleEdges.some((e) => e.kind === 'semantic'),
    [visibleEdges],
  );

  // 유기적 수채화 군집 섬 윤곽 (committedLayout 기준 1회 계산 -> 드래그 이동 중 재계산 0회!)
  const clusterHulls = useMemo<SvgClusterHullEntry[]>(() => {
    if (effectiveLens === 'orbit') return [];
    const groups = new Map<number, PositionedTagNode[]>();
    for (const node of committedLayout.nodes) {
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
          { lens: effectiveLens, zoomTier: 'balanced', hasFocus },
        );
        if (!vis.showHull) return [];
        const hub =
          [...members].sort((a, b) => b.items.length - a.items.length || b.weight - a.weight)[0] ??
          members[0];
        const hull = buildOrganicClusterHullPath(
          members.map((m) => ({
            x: m.x,
            y: m.y,
            radius: m.radius,
            labelWidth: m.labelWidth,
          })),
          vis.isSingleHub ? { padX: 18, padY: 16 } : { padX: 24, padY: 26 },
        );
        const rawLabel = meta?.label ?? hub.categoryName ?? hub.tag;
        // 허브 태그(#백엔드)와 시각 중복을 줄이기 위해 군집 능선 라벨은 '#'을 뗀 주제명으로 표기해요.
        const cleanLabel = rawLabel.replace(/^#/, '');
        return [
          {
            id: cid,
            label: cleanLabel,
            count: meta?.count ?? members.length,
            isSingleHub: vis.isSingleHub,
            hull,
          },
        ];
      })
      .sort((a, b) => b.count - a.count || a.id - b.id);
  }, [baseMapLayout.clusters, committedLayout.nodes, effectiveLens, hasFocus]);

  // 군집 능선 라벨이 노드 도넛·필과 겹치지 않게 위치 검증 후 깔끔히 배치해요.
  const placedClusterCrests = useMemo(() => {
    if (effectiveLens !== 'map') return [];
    const nodeRects = committedLayout.nodes.map((n) => {
      const ringR = n.radius + 1.5;
      const halfW = Math.max(ringR + 8, Math.ceil(n.labelWidth) / 2 + 12);
      return {
        left: n.x - halfW,
        right: n.x + halfW,
        top: n.y - (ringR + 10),
        bottom: n.y + ringR + 30,
      };
    });
    const overlapsAnyNode = (left: number, top: number, width: number, height: number) => {
      const right = left + width;
      const bottom = top + height;
      return nodeRects.some(
        (r) => !(right < r.left || left > r.right || bottom < r.top || top > r.bottom),
      );
    };

    const result: { entry: SvgClusterHullEntry; left: number; top: number; width: number }[] = [];
    for (const entry of clusterHulls) {
      if (entry.isSingleHub) continue;
      const estW = Math.max(66, Math.min(126, (entry.label.length + 3) * 10 + 26));
      const crestH = 22;
      const left = Math.max(10, Math.min(worldWidth - estW - 10, entry.hull.topAnchor.x - estW / 2));
      let top = Math.max(8, Math.min(worldHeight - crestH - 8, entry.hull.topAnchor.y - 12));
      if (overlapsAnyNode(left, top, estW, crestH)) {
        const nudgedTop = Math.max(6, top - 12);
        if (!overlapsAnyNode(left, nudgedTop, estW, crestH)) {
          top = nudgedTop;
        } else {
          continue;
        }
      }
      result.push({ entry, left, top, width: estW });
    }
    return result;
  }, [clusterHulls, committedLayout.nodes, effectiveLens, worldHeight, worldWidth]);

  // 인접 간선 및 노드 색상을 미리 인덱싱해 드래그 시작 시 O(1) 조회로 써요.
  const incidentEdgesByTag = useMemo(() => {
    const map = new Map<string, { peerTag: string; isSemantic: boolean }[]>();
    for (const edge of visibleEdges) {
      const isSemantic = edge.kind === 'semantic';
      const sList = map.get(edge.source) ?? [];
      sList.push({ peerTag: edge.target, isSemantic });
      map.set(edge.source, sList);
      const tList = map.get(edge.target) ?? [];
      tList.push({ peerTag: edge.source, isSemantic });
      map.set(edge.target, tList);
    }
    return map;
  }, [visibleEdges]);
  const incidentEdgesRef = useRef(incidentEdgesByTag);

  const accentColorByTag = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of committedLayout.nodes) {
      const style = CLUSTER_STYLES[node.cluster % CLUSTER_STYLES.length];
      map.set(node.tag, effectiveLens === 'orbit' ? colors.primary : colors[style.accentKey]);
    }
    return map;
  }, [colors, committedLayout.nodes, effectiveLens]);
  const accentColorByTagRef = useRef(accentColorByTag);

  const focusedNode = useMemo(
    () => (focusedTag ? committedLayout.nodes.find((n) => n.tag === focusedTag) : undefined),
    [committedLayout.nodes, focusedTag],
  );
  const committedNodesRef = useRef(committedLayout.nodes);

  useEffect(() => {
    incidentEdgesRef.current = incidentEdgesByTag;
    accentColorByTagRef.current = accentColorByTag;
    committedNodesRef.current = committedLayout.nodes;
  }, [accentColorByTag, committedLayout.nodes, incidentEdgesByTag]);

  useEffect(() => {
    const nextPositions = new Map<string, { x: number; y: number }>();
    for (const node of committedLayout.nodes) {
      nextPositions.set(node.tag, { x: node.x, y: node.y });
    }
    livePositionsRef.current = nextPositions;
  }, [committedLayout.nodes]);

  // 드롭 직후 정적 SVG 곡선·군집 윤곽이 새 좌표에 커밋된 다음 프레임에 액티브 드래그 선을 숨겨 깜빡임 0프레임을 보장해요.
  useEffect(() => {
    if (pendingEdgeHideRafRef.current !== null) {
      cancelAnimationFrame(pendingEdgeHideRafRef.current);
      pendingEdgeHideRafRef.current = null;
    }
    if (activeNodeTouchRef.current === null) {
      pendingEdgeHideRafRef.current = requestAnimationFrame(() => {
        pendingEdgeHideRafRef.current = null;
        if (activeNodeTouchRef.current === null) {
          activeEdgePoolRef.current?.end();
        }
      });
    }
  }, [committedLayout]);

  useEffect(() => {
    return () => {
      if (pendingEdgeHideRafRef.current !== null) {
        cancelAnimationFrame(pendingEdgeHideRafRef.current);
        pendingEdgeHideRafRef.current = null;
      }
      onPanActiveChange(false);
    };
  }, [onPanActiveChange]);

  const handleBackgroundTap = useCallback(() => {
    if (focusedTag) onSelect(undefined);
  }, [focusedTag, onSelect]);

  const handleZoomPercentChange = useCallback((percent: number) => {
    zoomDockRef.current?.setZoomPercent(percent);
  }, []);

  useEffect(() => {
    controller.syncMetrics(
      {
        worldWidth,
        worldHeight,
        viewportWidth,
        viewportHeight: CANVAS_HEIGHT,
        insets: safeInsets,
      },
      {
        onPanActive: onPanActiveChange,
        onZoomPercentChange: handleZoomPercentChange,
        onBackgroundTap: handleBackgroundTap,
        isNodeTouchActive: () => activeNodeTouchRef.current !== null,
        isReducedMotion: () => reducedMotion,
      },
    );
  }, [
    controller,
    handleBackgroundTap,
    handleZoomPercentChange,
    onPanActiveChange,
    reducedMotion,
    safeInsets,
    viewportWidth,
    worldHeight,
    worldWidth,
  ]);

  // 지도/오빗 전환 또는 선택 태그 변경 시 안전 영역 안에 부드럽게 정렬해요.
  useEffect(() => {
    if (viewportWidth <= 0 || worldWidth <= 0 || activeNodeTouchRef.current !== null) return;
    if (effectiveLens === 'orbit' && orbitLayout) {
      const safeH = CANVAS_HEIGHT - (safeInsets.top ?? 0) - (safeInsets.bottom ?? 0);
      const safeW = Math.max(120, viewportWidth - (safeInsets.left ?? 0) - (safeInsets.right ?? 0));
      const orbitSpanH = orbitLayout.rings.r2 * 2 + 124;
      const orbitSpanW = orbitLayout.rings.r2 * 2 + 116;
      const orbitScale = Math.min(1, safeH / orbitSpanH, safeW / orbitSpanW);
      controller.centerOn({ x: worldWidth / 2, y: worldHeight / 2 }, orbitScale, false);
      return;
    }
    const targetNode = focusedTag
      ? committedNodesRef.current.find((n) => n.tag === focusedTag)
      : undefined;
    if (targetNode) {
      controller.centerOn(targetNode, 1.05);
    } else {
      controller.fitOverview();
    }
  }, [
    controller,
    effectiveLens,
    focusedTag,
    orbitLayout,
    safeInsets.bottom,
    safeInsets.left,
    safeInsets.right,
    safeInsets.top,
    viewportWidth,
    worldHeight,
    worldWidth,
  ]);

  // 웹: 마우스 휠과 트랙패드 핀치(ctrlKey)를 커서 기준 부드러운 확대·축소로 연결해요.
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
      controller.zoomAtPoint(fx, fy, Math.exp(-event.deltaY * sensitivity));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [controller, viewportWidth]);

  const registerNodeVisual = useCallback((tag: string, handle: NodeVisualHandle | null) => {
    if (handle) nodeVisualHandlesRef.current.set(tag, handle);
    else nodeVisualHandlesRef.current.delete(tag);
  }, []);

  const getScale = useCallback(() => controller.getScale(), [controller]);

  const getNodePosition = useCallback(
    (tag: string, fallback: { x: number; y: number }) =>
      livePositionsRef.current.get(tag) ?? fallback,
    [],
  );

  const getIncidentPeers = useCallback((tag: string): IncidentPeer[] => {
    const entries = incidentEdgesRef.current.get(tag) ?? [];
    const peers: IncidentPeer[] = [];
    for (const entry of entries) {
      const pos = livePositionsRef.current.get(entry.peerTag);
      if (pos) {
        peers.push({ tag: entry.peerTag, x: pos.x, y: pos.y, isSemantic: entry.isSemantic });
      }
      if (peers.length >= MAX_ACTIVE_DRAG_EDGES) break;
    }
    return peers;
  }, []);

  const handleNodeTouchStart = useCallback(
    (tag: string) => {
      activeNodeTouchRef.current = tag;
      onPanActiveChange(true);
    },
    [onPanActiveChange],
  );

  const handleNodeDragStart = useCallback(
    (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => {
      livePositionsRef.current.set(tag, { x, y });
      const accent = accentColorByTagRef.current.get(tag) ?? colors.primary;
      activeEdgePoolRef.current?.begin(x, y, peers, accent);
      edgeLayerRef.current?.setHiddenTag(tag);

      // 0-리렌더 네이티브 스포트라이트: 드래그 노드와 직접 연결 이웃만 100%, 나머지는 부드럽게 36%로 낮춰요.
      const highlighted = new Set<string>([tag, ...peers.map((p) => p.tag)]);
      for (const [nodeTag, handle] of nodeVisualHandlesRef.current.entries()) {
        handle.setDragDim(highlighted.has(nodeTag) ? 1 : 0.36);
        handle.setDragReticle(nodeTag === tag ? 1 : 0);
      }
    },
    [colors.primary],
  );

  const handleNodeDragMove = useCallback(
    (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => {
      livePositionsRef.current.set(tag, { x, y });
      activeEdgePoolRef.current?.update(x, y, peers);
    },
    [],
  );

  const handleNodeDragEnd = useCallback(
    (tag: string, finalPos: { x: number; y: number } | null) => {
      if (activeNodeTouchRef.current === tag) {
        activeNodeTouchRef.current = null;
      }
      onPanActiveChange(false);

      for (const handle of nodeVisualHandlesRef.current.values()) {
        handle.setDragDim(1);
        handle.setDragReticle(0);
      }

      edgeLayerRef.current?.setHiddenTag(null);

      if (finalPos) {
        livePositionsRef.current.set(tag, finalPos);
        let didChange = false;
        setOffsetsByContext((prev) => {
          const current = prev[offsetContextKey]?.[tag];
          if (current && current.x === finalPos.x && current.y === finalPos.y) {
            return prev;
          }
          didChange = true;
          return {
            ...prev,
            [offsetContextKey]: {
              ...(prev[offsetContextKey] ?? {}),
              [tag]: finalPos,
            },
          };
        });
        if (!didChange) {
          requestAnimationFrame(() => {
            if (activeNodeTouchRef.current === null) {
              activeEdgePoolRef.current?.end();
            }
          });
        }
      } else {
        activeEdgePoolRef.current?.end();
      }
    },
    [offsetContextKey, onPanActiveChange],
  );

  const handleNodePress = useCallback(
    (tag: string) => {
      onSelect(focusedTag === tag ? undefined : tag);
    },
    [focusedTag, onSelect],
  );

  const handleResetOffsets = useCallback(() => {
    setOffsetsByContext((prev) => {
      if (!(offsetContextKey in prev)) return prev;
      const next = { ...prev };
      delete next[offsetContextKey];
      return next;
    });
  }, [offsetContextKey]);

  const handleZoomOut = useCallback(() => controller.zoomStep(0.78), [controller]);
  const handleZoomIn = useCallback(() => controller.zoomStep(1.28), [controller]);
  const handleFitOverview = useCallback(() => controller.fitOverview(true), [controller]);

  const measureViewportOrigin = useCallback(() => {
    const node = viewportRef.current as unknown as {
      measureInWindow?: (cb: (x: number, y: number) => void) => void;
    } | null;
    node?.measureInWindow?.((x, y) => controller.setPageOrigin(x, y));
  }, [controller]);

  const orbitRings: SvgOrbitRings | undefined = orbitLayout?.rings;

  return (
    <View className="gap-2">
      <View
        ref={viewportRef}
        className="relative overflow-hidden rounded-xl border border-border bg-card dark:bg-background"
        style={{ height: CANVAS_HEIGHT }}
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
            for (const handle of nodeVisualHandlesRef.current.values()) {
              handle.setDragDim(1);
              handle.setDragReticle(0);
            }
            edgeLayerRef.current?.setHiddenTag(null);
            activeEdgePoolRef.current?.end();
            onPanActiveChange(false);
          }}
          {...controller.panHandlers}
        >
          {worldWidth > 0 ? (
            <Animated.View
              accessibilityLabel={
                effectiveLens === 'orbit' ? '해시태그 오빗 지도' : '해시태그 연결망 지도'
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
              {/* 1~2층: 수채화 군집 블롭 / 오빗 레이더 + 곡선 베지어 간선 (드래그 중 0-리렌더 동결) */}
              <EdgeLayerHost
                ref={edgeLayerRef}
                worldWidth={worldWidth}
                worldHeight={worldHeight}
                mode={effectiveLens}
                orbitRings={orbitRings}
                clusterHulls={clusterHulls}
                edges={visibleEdges}
                nodes={committedLayout.nodes}
                focusedTag={hasFocus ? focusedTag : undefined}
                focusedCluster={focusedNode?.cluster}
              />

              {/* 1b층: 지도 모드 비겹침 군집 능선 라벨 */}
              {effectiveLens === 'map'
                ? placedClusterCrests.map(({ entry, left, top, width }) => {
                    const style = CLUSTER_STYLES[entry.id % CLUSTER_STYLES.length];
                    const isFocusedGroup = focusedNode?.cluster === entry.id;
                    const crestOpacity = hasFocus ? (isFocusedGroup ? 0.96 : 0.3) : 0.9;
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
                          left,
                          top,
                          width,
                          opacity: crestOpacity,
                          zIndex: 4,
                          transform: [{ scale: controller.nodeInvScale }],
                        }}
                      >
                        <View className="flex-row items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-0.5 dark:bg-muted/95">
                          <View className={`h-1.5 w-1.5 rounded-full ${style.bg}`} />
                          <Text numberOfLines={1} className="text-[11px] font-bold text-foreground">
                            {entry.label}
                          </Text>
                          <Text className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                            {entry.count}
                          </Text>
                        </View>
                      </Animated.View>
                    );
                  })
                : null}

              {/* 1c층: 오빗 모드 12시 동심원 캡션 (쉬운 한국어: 직접 연결 / 확장 연결) */}
              {effectiveLens === 'orbit' && orbitRings ? (
                <>
                  <View
                    pointerEvents="none"
                    accessibilityElementsHidden={true}
                    importantForAccessibility="no-hide-descendants"
                    style={{
                      position: 'absolute',
                      alignItems: 'center',
                      left: orbitRings.cx - 48,
                      top: Math.max(46, orbitRings.cy - orbitRings.r1 - 11),
                      width: 96,
                      zIndex: 4,
                    }}
                  >
                    <View className="rounded-full border border-primary/35 bg-card/95 px-2 py-0.5 dark:bg-muted/95">
                      <Text className="text-[11px] font-bold text-primary-soft-foreground">
                        직접 연결
                      </Text>
                    </View>
                  </View>
                  {orbitLayout && orbitLayout.ring2Count > 0 ? (
                    <View
                      pointerEvents="none"
                      accessibilityElementsHidden={true}
                      importantForAccessibility="no-hide-descendants"
                      style={{
                        position: 'absolute',
                        alignItems: 'center',
                        left: orbitRings.cx - 48,
                        top: Math.max(12, orbitRings.cy - orbitRings.r2 - 11),
                        width: 96,
                        zIndex: 4,
                      }}
                    >
                      <View className="rounded-full border border-border bg-card/95 px-2 py-0.5 dark:bg-muted/95">
                        <Text className="text-[11px] font-semibold text-muted-foreground">
                          확장 연결
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </>
              ) : null}

              {/* 2b층: 드래그 중인 노드의 글로우 연결선 (0-리렌더 GPU 변환 풀) */}
              <ActiveDragEdgePool ref={activeEdgePoolRef} />

              {/* 3층: 노드별 자체 캐시 Dual-Arc 미니 SVG 도넛 + 0-리렌더 GPU 드래그 노드 */}
              {committedLayout.nodes.map((node) => {
                const style = CLUSTER_STYLES[node.cluster % CLUSTER_STYLES.length];
                const hop = hops.get(node.tag) ?? Infinity;
                const isSelected =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 0 : hop === 0);
                const isDirect =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 1 : hop === 1);
                const isSecondHop =
                  hasFocus && (effectiveLens === 'orbit' ? node.hop === 2 : hop === 2);
                const isSearchMatch = Boolean(matchedTags?.has(node.tag));

                const nodeOpacity = matchedTags
                  ? isSearchMatch || isSelected
                    ? 1
                    : 0.28
                  : effectiveLens === 'orbit'
                    ? isSelected || isDirect
                      ? 1
                      : 0.92
                    : hasFocus
                      ? isSelected || isDirect
                        ? 1
                        : isSecondHop
                          ? 0.84
                          : 0.36
                      : 1;

                return (
                  <DraggableKickNode
                    key={node.tag}
                    node={node}
                    style={style}
                    isSelected={isSelected}
                    isDirect={isDirect}
                    isMatched={isSearchMatch}
                    hasMatchedFilter={Boolean(matchedTags)}
                    nodeOpacity={nodeOpacity}
                    nodeInvScale={controller.nodeInvScale}
                    worldWidth={worldWidth}
                    worldHeight={worldHeight}
                    getScale={getScale}
                    getNodePosition={getNodePosition}
                    getIncidentPeers={getIncidentPeers}
                    registerVisual={registerNodeVisual}
                    onTouchStart={handleNodeTouchStart}
                    onDragStart={handleNodeDragStart}
                    onDragMove={handleNodeDragMove}
                    onDragEnd={handleNodeDragEnd}
                    onPressTag={handleNodePress}
                  />
                );
              })}
            </Animated.View>
          ) : null}
        </View>

        {/* 태그를 선택했을 때만 캔버스 상단에 조용히 뜨는 '전체 보기' + '지도 | 오빗' 전환 */}
        {hasFocusTarget ? (
          <View
            pointerEvents="box-none"
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              right: 12,
              zIndex: 40,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="전체 지도로 돌아가기"
              onPress={() => onSelect(undefined)}
              className="h-9 flex-row items-center gap-1 rounded-full border border-border bg-card/95 px-3 shadow-sm shadow-black/10 active:bg-muted dark:bg-muted/95"
            >
              <Icon as={RotateCcwIcon} size={13} className="text-foreground" />
              <Text className="text-xs font-semibold text-foreground">전체 보기</Text>
            </Pressable>

            {focusedNodeHasNeighbors ? (
              <View className="h-9 flex-row items-center rounded-full border border-border bg-card/95 p-0.5 shadow-sm shadow-black/10 dark:bg-muted/95">
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: effectiveLens === 'map' }}
                  onPress={() => onChangeLens('map')}
                  className={`h-8 flex-row items-center gap-1 rounded-full px-2.5 ${
                    effectiveLens === 'map' ? 'bg-foreground' : ''
                  }`}
                >
                  <Icon
                    as={MapIcon}
                    size={13}
                    className={effectiveLens === 'map' ? 'text-background' : 'text-foreground'}
                  />
                  <Text
                    className={`text-xs ${
                      effectiveLens === 'map'
                        ? 'font-bold text-background'
                        : 'font-semibold text-foreground'
                    }`}
                  >
                    지도
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: effectiveLens === 'orbit' }}
                  onPress={() => onChangeLens('orbit')}
                  className={`h-8 flex-row items-center gap-1 rounded-full px-2.5 ${
                    effectiveLens === 'orbit' ? 'bg-foreground' : ''
                  }`}
                >
                  <Icon
                    as={OrbitIcon}
                    size={13}
                    className={effectiveLens === 'orbit' ? 'text-background' : 'text-foreground'}
                  />
                  <Text
                    className={`text-xs ${
                      effectiveLens === 'orbit'
                        ? 'font-bold text-background'
                        : 'font-semibold text-foreground'
                    }`}
                  >
                    오빗
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 우하단 컴팩트 줌 캡슐 + 조건부 위치 초기화 */}
        <ZoomDock
          ref={zoomDockRef}
          hasCustomOffsets={hasCustomOffsets}
          onZoomOut={handleZoomOut}
          onFitOverview={handleFitOverview}
          onZoomIn={handleZoomIn}
          onResetOffsets={handleResetOffsets}
        />
      </View>

      {/* 1줄 컴팩트 시각 범례 (일정 · 할 일 · 세션 · 함께 연결 · 비슷한 주제) */}
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-1">
        <View className="flex-row items-center gap-1">
          <View className="h-2.5 w-2.5 rounded-full border-2 border-event bg-card dark:bg-muted" />
          <Text className="text-xs font-medium text-muted-foreground">일정</Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View className="h-2.5 w-2.5 rounded-full border-2 border-task bg-card dark:bg-muted" />
          <Text className="text-xs font-medium text-muted-foreground">할 일</Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View className="h-2.5 w-2.5 rounded-full border-2 border-idea bg-card dark:bg-muted" />
          <Text className="text-xs font-medium text-muted-foreground">세션</Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View className="h-2 w-2 rotate-45 bg-primary" />
          <Text className="text-xs font-medium text-muted-foreground">함께 연결</Text>
        </View>
        {hasSemanticEdge ? (
          <View className="flex-row items-center gap-1">
            <View className="w-3.5 border-t border-dashed border-ai" />
            <Text className="text-xs font-medium text-muted-foreground">비슷한 주제</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

type NodeDragProps = {
  node: PositionedTagNode;
  boxW: number;
  boxH: number;
  posX: Animated.Value;
  posY: Animated.Value;
  dragScale: Animated.Value;
  worldWidth: number;
  worldHeight: number;
  getScale: () => number;
  getNodePosition: (tag: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (tag: string) => IncidentPeer[];
  onTouchStart: (tag: string) => void;
  onDragStart: (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (tag: string, finalPos: { x: number; y: number } | null) => void;
  onPressTag: (tag: string) => void;
};

/**
 * 실기기 1손 터치 드래그와 탭을 0-리렌더로 처리해요.
 * - `24b7ada` 불변조건(NODE_DRAG_SLOP=8, 2손 핀치 양보, 경계 보정, 탭/드래그 분리)을 100% 유지해요.
 * - `labelWidth: node.labelWidth, radius: node.radius`로 `applyNodePositionOverrides`와 경계 보정을 1:1 일치시켜요.
 */
function createNodeDragController(initial: NodeDragProps) {
  let latest = initial;
  const gesture: {
    startX: number;
    startY: number;
    didDrag: boolean;
    lastPos: { x: number; y: number } | null;
    peers: IncidentPeer[];
  } = {
    startX: 0,
    startY: 0,
    didDrag: false,
    lastPos: null,
    peers: [],
  };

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
      gesture.lastPos = null;
      gesture.peers = latest.getIncidentPeers(latest.node.tag);
      latest.onTouchStart(latest.node.tag);
    },
    onPanResponderMove: (e, g) => {
      if (getActiveTouchCount(e, g) >= 2) {
        const finalPos = gesture.didDrag ? gesture.lastPos : null;
        gesture.didDrag = false;
        gesture.lastPos = null;
        latest.dragScale.setValue(1);
        latest.onDragEnd(latest.node.tag, finalPos);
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

      const { x, y } = update.position;
      gesture.lastPos = update.position;
      latest.posX.setValue(x - latest.boxW / 2);
      latest.posY.setValue(y - latest.boxH / 2);

      if (!gesture.didDrag) {
        gesture.didDrag = true;
        latest.dragScale.setValue(1.09);
        latest.onDragStart(latest.node.tag, x, y, gesture.peers);
      } else {
        latest.onDragMove(latest.node.tag, x, y, gesture.peers);
      }
    },
    onPanResponderRelease: () => {
      const wasTap = !gesture.didDrag;
      const finalPos = gesture.didDrag ? gesture.lastPos : null;
      gesture.didDrag = false;
      gesture.lastPos = null;
      latest.dragScale.setValue(1);
      latest.onDragEnd(latest.node.tag, finalPos);
      if (wasTap) latest.onPressTag(latest.node.tag);
    },
    onPanResponderTerminate: () => {
      const finalPos = gesture.didDrag ? gesture.lastPos : null;
      gesture.didDrag = false;
      gesture.lastPos = null;
      latest.dragScale.setValue(1);
      latest.onDragEnd(latest.node.tag, finalPos);
    },
  });

  return {
    panHandlers: panResponder.panHandlers,
    sync(next: NodeDragProps) {
      latest = next;
    },
  };
}

/**
 * 노드별 자체 캐시 Dual-Arc 미니 `<Svg>` + 0-리렌더 GPU 드래그 KICK 노드예요.
 * - `left: 0, top: 0` + 네이티브 `translateX/translateY/scale`로 드래그 중 리렌더 0회 · 비트맵 재할당 0바이트.
 * - 미니 `<Svg>`와 `#태그` 필이 하나의 대칭 중심 박스에 묶여 모든 배율에서 0.000px 오차로 정렬돼요.
 */
const DraggableKickNode = memo(function DraggableKickNode({
  node,
  style,
  isSelected,
  isDirect,
  isMatched,
  hasMatchedFilter,
  nodeOpacity,
  nodeInvScale,
  worldWidth,
  worldHeight,
  getScale,
  getNodePosition,
  getIncidentPeers,
  registerVisual,
  onTouchStart,
  onDragStart,
  onDragMove,
  onDragEnd,
  onPressTag,
}: {
  node: PositionedTagNode;
  style: (typeof CLUSTER_STYLES)[number];
  isSelected: boolean;
  isDirect: boolean;
  isMatched: boolean;
  hasMatchedFilter: boolean;
  nodeOpacity: number;
  nodeInvScale: Animated.AnimatedInterpolation<number>;
  worldWidth: number;
  worldHeight: number;
  getScale: () => number;
  getNodePosition: (tag: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (tag: string) => IncidentPeer[];
  registerVisual: (tag: string, handle: NodeVisualHandle | null) => void;
  onTouchStart: (tag: string) => void;
  onDragStart: (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (tag: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (tag: string, finalPos: { x: number; y: number } | null) => void;
  onPressTag: (tag: string) => void;
}) {
  const { colors, dark } = useThemeColors();
  const breakdown = useMemo(() => computeDomainArcBreakdown(node.items), [node.items]);

  // 모든 치수를 짝수 정수로 고정하고 선택·드래그 상태와 무관하게 유지해 1프레임 점프나 SvgView.onSizeChanged를 막아요.
  const ringR = node.radius + 1.5;
  const svgSize = evenCeil((ringR + 10) * 2);
  const svgCenter = svgSize / 2;
  const labelGap = Math.round(ringR + (breakdown.isCrossDomain ? 8.5 : 6));
  const labelH = 22;
  const boxW = evenCeil(Math.max(svgSize, Math.min(144, Math.ceil(node.labelWidth) + 28)));
  const boxH = evenCeil(Math.max(svgSize, (labelGap + labelH) * 2));
  const reticleD = evenCeil((ringR + 7.5) * 2);

  const [motion] = useState(() => {
    const posX = new Animated.Value(node.x - boxW / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const posY = new Animated.Value(node.y - boxH / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const dragScale = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragDimOpacity = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragReticleOpacity = new Animated.Value(0, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const combinedScale = Animated.multiply(nodeInvScale, dragScale);
    return { posX, posY, dragScale, dragDimOpacity, dragReticleOpacity, combinedScale };
  });

  const [dragController] = useState(() =>
    createNodeDragController({
      node,
      boxW,
      boxH,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      worldWidth,
      worldHeight,
      getScale,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onPressTag,
    }),
  );

  // useLayoutEffect로 커밋/초기화 시 1프레임 잔상 없이 네이티브 좌표를 동기화해요.
  useLayoutEffect(() => {
    motion.posX.setValue(node.x - boxW / 2);
    motion.posY.setValue(node.y - boxH / 2);
  }, [boxH, boxW, motion.posX, motion.posY, node.x, node.y]);

  useEffect(() => {
    registerVisual(node.tag, {
      setDragDim: (v: number) => motion.dragDimOpacity.setValue(v),
      setDragReticle: (v: number) => motion.dragReticleOpacity.setValue(v),
    });
    return () => registerVisual(node.tag, null);
  }, [motion.dragDimOpacity, motion.dragReticleOpacity, node.tag, registerVisual]);

  useEffect(() => {
    dragController.sync({
      node,
      boxW,
      boxH,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      worldWidth,
      worldHeight,
      getScale,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onPressTag,
    });
  }, [
    boxH,
    boxW,
    dragController,
    getIncidentPeers,
    getNodePosition,
    getScale,
    motion.dragScale,
    motion.posX,
    motion.posY,
    node,
    onDragEnd,
    onDragMove,
    onDragStart,
    onPressTag,
    onTouchStart,
    worldHeight,
    worldWidth,
  ]);

  const animatedContainerStyle = useMemo(
    () => ({
      position: 'absolute' as const,
      left: 0,
      top: 0,
      width: boxW,
      height: boxH,
      alignItems: 'center' as const,
      opacity: motion.dragDimOpacity,
      zIndex: isSelected ? 35 : isDirect ? 25 : node.isHub ? 20 : 10,
      transform: [
        { translateX: motion.posX },
        { translateY: motion.posY },
        { scale: motion.combinedScale },
      ],
      ...(Platform.OS === 'web'
        ? ({ touchAction: 'none', userSelect: 'none', cursor: 'grab' } as unknown as Record<
            string,
            string
          >)
        : null),
    }),
    [
      boxH,
      boxW,
      isDirect,
      isSelected,
      motion.combinedScale,
      motion.dragDimOpacity,
      motion.posX,
      motion.posY,
      node.isHub,
    ],
  );

  // Dual-Arc 도넛 링 색상 (다크 모드에서는 colors.muted로 다크 배경과 선명한 깊이 분리)
  const coreFill = dark ? colors.muted : colors.card;
  const trackStroke = dark ? colors.border : colors.muted;
  const ringW = isSelected ? 4.0 : isDirect || node.isHub ? 3.4 : 2.9;
  const crossHaloR = ringR + 4.2;
  const diamondTopY = svgCenter - crossHaloR;
  const diamondSize = 3.5;
  const clusterAccent = colors[style.accentKey];
  const clusterSoft = colors[style.softKey];

  const domainStrokeColor = (kind: 'event' | 'task' | 'document') =>
    kind === 'document' ? colors.idea : kind === 'task' ? colors.task : colors.event;

  return (
    <Animated.View
      {...dragController.panHandlers}
      collapsable={false}
      pointerEvents="box-only"
      hitSlop={{ top: 2, bottom: 4, left: 4, right: 4 }}
      accessible={true}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${node.tag}${breakdown.isCrossDomain ? ', 함께 연결' : ''}, 총 ${node.items.length}건`}
      accessibilityHint={
        isSelected
          ? '두 번 탭하면 선택을 해제합니다.'
          : '두 번 탭하면 연결된 태그와 관련 항목을 봅니다.'
      }
      accessibilityActions={[{ name: 'activate', label: `${node.tag} 선택` }]}
      onAccessibilityTap={() => onPressTag(node.tag)}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate') onPressTag(node.tag);
      }}
      style={animatedContainerStyle}
    >
      <View
        pointerEvents="none"
        style={{
          flex: 1,
          width: '100%',
          alignItems: 'center',
          opacity: nodeOpacity,
        }}
      >
        {/* 0-리렌더 드래그 레티클 오라 (사전 마운트, 드래그 중에만 네이티브 opacity=1) */}
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: (boxW - reticleD) / 2,
            top: (boxH - reticleD) / 2,
            width: reticleD,
            height: reticleD,
            borderRadius: reticleD / 2,
            borderWidth: 1.5,
            borderStyle: 'dashed',
            borderColor: clusterAccent,
            backgroundColor: clusterSoft,
            opacity: motion.dragReticleOpacity,
          }}
        />

        {/* 노드별 자체 캐시 Dual-Arc 미니 <Svg> (드래그 중 무효화 0회!) */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: (boxW - svgSize) / 2,
            top: (boxH - svgSize) / 2,
            width: svgSize,
            height: svgSize,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Svg
            width={svgSize}
            height={svgSize}
            pointerEvents="none"
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            <G>
              {/* 선택 포커스 점선 레티클 */}
              {isSelected ? (
                <Circle
                  cx={svgCenter}
                  cy={svgCenter}
                  r={ringR + 6.5}
                  fill={colors.primarySoft}
                  fillOpacity={dark ? 0.45 : 0.4}
                  stroke={colors.primary}
                  strokeWidth={1.5}
                  strokeOpacity={0.78}
                  strokeDasharray="3.5 3"
                />
              ) : null}

              {/* 일정+세션 함께 연결(교차 허브) 오라 + 12시 보라 다이아몬드 */}
              {breakdown.isCrossDomain ? (
                <G>
                  <Circle
                    cx={svgCenter}
                    cy={svgCenter}
                    r={crossHaloR}
                    fill={colors.primarySoft}
                    fillOpacity={dark ? 0.42 : 0.3}
                    stroke={colors.primary}
                    strokeWidth={1.2}
                    strokeOpacity={dark ? 0.66 : 0.48}
                  />
                  <Path
                    d={`M ${svgCenter} ${diamondTopY - diamondSize} L ${svgCenter + diamondSize} ${diamondTopY} L ${svgCenter} ${diamondTopY + diamondSize} L ${svgCenter - diamondSize} ${diamondTopY} Z`}
                    fill={colors.primary}
                    stroke={coreFill}
                    strokeWidth={1.1}
                  />
                </G>
              ) : null}

              {/* 코어 원 + 베이스 트랙 */}
              <Circle
                cx={svgCenter}
                cy={svgCenter}
                r={ringR}
                fill={coreFill}
                stroke={trackStroke}
                strokeWidth={ringW}
              />

              {/* 일정(파랑) / 할 일(초록) / 세션(황금) 비례 Dual-Arc 원호 */}
              {breakdown.segments.length === 1 ? (
                <Circle
                  cx={svgCenter}
                  cy={svgCenter}
                  r={ringR}
                  fill="none"
                  stroke={domainStrokeColor(breakdown.segments[0].kind)}
                  strokeWidth={ringW}
                />
              ) : (
                breakdown.segments.map((seg) => (
                  <Path
                    key={seg.kind}
                    d={buildSvgArcPath(svgCenter, svgCenter, ringR, seg.startDeg, seg.endDeg)}
                    fill="none"
                    stroke={domainStrokeColor(seg.kind)}
                    strokeWidth={ringW}
                    strokeLinecap="round"
                  />
                ))
              )}
            </G>
          </Svg>

          {/* 도넛 정중앙 건수 배지 */}
          <Text
            className={`text-xs font-bold tabular-nums ${
              isSelected ? 'text-primary-soft-foreground' : 'text-foreground'
            }`}
          >
            {node.items.length}
          </Text>
        </View>

        {/* 도넛 바로 아래 선명한 #태그 캡슐 */}
        <View
          pointerEvents="none"
          style={{ position: 'absolute', top: boxH / 2 + labelGap }}
          className={`rounded-full px-2.5 py-0.5 ${
            isSelected
              ? 'bg-primary shadow-sm shadow-black/15'
              : isDirect || node.isHub
                ? `border bg-card dark:bg-muted ${
                    breakdown.isCrossDomain ? 'border-primary/60' : style.border
                  }`
                : `border bg-card/95 dark:bg-muted/95 ${
                    isMatched && hasMatchedFilter ? style.border : 'border-border'
                  }`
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
            {node.tag}
          </Text>
        </View>
      </View>
    </Animated.View>
  );
});
