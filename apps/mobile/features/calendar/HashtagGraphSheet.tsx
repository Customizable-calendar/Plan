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
import { useThemeColors } from '@/lib/theme';

import {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
  filterCleanHashtags,
} from './autoTags';
import { useCalendar } from './data';
import { DocumentClusterView } from './DocumentClusterView';
import { useCalendarTagSimilarity } from './embeddingEngine';
import { computeSemanticLinks } from './embeddingMath';
import {
  applyNodePositionOverrides,
  buildHashtagGraph,
  CANVAS_PAN_SLOP,
  clampCameraWithSafeInsets,
  computeActiveEdgeTransform,
  computeOverviewCamera,
  GRAPH_MAX_SCALE,
  GRAPH_MIN_SCALE,
  type GraphCameraSafeInsets,
  type GraphCameraState,
  layoutHashtagGraph,
  type PositionedTagEdge,
  type PositionedTagNode,
  resolveNodeDragUpdate,
  selectConnectedTopTagNodes,
  separatePillCollisions,
  type TagGraphItem,
  type TagNode,
  toCenterOriginTranslate,
} from './hashtags';
import { HashtagGraphSvgLayer } from './HashtagGraphSvgLayer';
import { dayKey, formatTimeRangeLabel } from './model';
import { useResolvedCalendarTags } from './tagStore';

const CANVAS_HEIGHT = 380;
const DOUBLE_TAP_MS = 320;
const USE_NATIVE_GESTURE_DRIVER = Platform.OS !== 'web';
const CANVAS_SAFE_INSETS: GraphCameraSafeInsets = { top: 14, bottom: 14, left: 10, right: 10 };
const MAX_CANVAS_NODES = 14;
const MAX_CANVAS_EDGES = 28;
const MAX_ACTIVE_DRAG_EDGES = 12;
const ACTIVE_EDGE_BASE_LENGTH = 100;
const DEFAULT_DISCOVERY_TAG_LIMIT = 12;
const PILL_BOX_HEIGHT = 40;

const EMPTY_NODE_OFFSETS: Record<string, { x: number; y: number }> = {};
const TEMPLATE_BY_ID = new Map(sharedTemplates.map((template) => [template.id, template]));

export type HashtagGraphSource = 'all' | 'calendar' | 'sessions';
export type HashtagGraphViewMode = 'tags' | 'documents';

type InspectedItemFilter = 'all' | 'event' | 'task' | 'document';

type IncidentPeer = {
  tag: string;
  x: number;
  y: number;
  isSemantic: boolean;
};

type ActiveEdgePoolHandle = {
  begin: (x: number, y: number, peers: readonly IncidentPeer[]) => void;
  update: (x: number, y: number, peers: readonly IncidentPeer[]) => void;
  end: () => void;
};

type EdgeLayerHostHandle = {
  setHiddenTag: (tag: string | null) => void;
};

type ResetPillHandle = {
  setVisible: (visible: boolean) => void;
};

function getActiveTouchCount(e: GestureResponderEvent, g: PanResponderGestureState): number {
  const nativeTouches = e.nativeEvent.touches?.length ?? 0;
  return Math.max(nativeTouches, g.numberActiveTouches || 0);
}

/** 드래그 중 스크롤 잠금 상태만 국소 리렌더해 상위 HashtagGraphSheet 전체 리렌더를 막아요. */
type LockableScrollHandle = { setLocked: (locked: boolean) => void };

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

/**
 * 16개 이하 태그 필이 0.80~1.0배 자연 배율로 여유 있게 배치되는 컴팩트 월드 크기를 계산해요.
 * 별도의 역스케일(nodeInvScale) 없이도 12px 이상 텍스트와 46dp 이상 터치 영역을 유지해요.
 */
function computeSimpleCanvasWorldSize(
  nodeCount: number,
  viewportWidth: number,
  viewportHeight: number,
): { worldWidth: number; worldHeight: number } {
  if (viewportWidth <= 0) return { worldWidth: 0, worldHeight: viewportHeight };
  if (nodeCount <= 8) {
    return { worldWidth: viewportWidth, worldHeight: viewportHeight };
  }
  const extraRatio = Math.min(1, (nodeCount - 8) / 6);
  return {
    worldWidth: Math.round(Math.max(viewportWidth, 400 + extraRatio * 68)),
    worldHeight: Math.round(Math.max(viewportHeight, 380 + extraRatio * 50)),
  };
}

/** 1손 팬 + 2손 핀치 줌 + 웹 휠/트랙패드 핀치 + 더블탭 줌을 0-리렌더로 처리해요. */
function createGestureGraphController() {
  const animX = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const animY = new Animated.Value(0, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
  const animScale = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });

  let camera: GraphCameraState = { tx: 0, ty: 0, scale: 1 };
  let overviewCamera: GraphCameraState = { tx: 0, ty: 0, scale: 1 };
  let initialized = false;
  let lastMovedCamera = false;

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
    onCameraMovedChange?: (moved: boolean) => void;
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

  const notifyMoved = (next: GraphCameraState) => {
    const moved =
      Math.abs(next.scale - overviewCamera.scale) > 0.04 ||
      Math.abs(next.tx - overviewCamera.tx) > 16 ||
      Math.abs(next.ty - overviewCamera.ty) > 16;
    if (moved !== lastMovedCamera) {
      lastMovedCamera = moved;
      callbacks.onCameraMovedChange?.(moved);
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

  const getEffectiveMinScale = () => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return GRAPH_MIN_SCALE;
    const safe = getSafeCenter();
    const fit = Math.min(safe.w / metrics.worldWidth, safe.h / metrics.worldHeight);
    return Math.max(0.55, Math.min(GRAPH_MIN_SCALE, fit));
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

  const applyImmediate = (next: GraphCameraState) => {
    camera = next;
    const tr = toCenterOriginTranslate(next, metrics.worldWidth, metrics.worldHeight);
    animX.setValue(tr.x);
    animY.setValue(tr.y);
    animScale.setValue(tr.scale);
    notifyMoved(next);
  };

  const animateTo = (target: GraphCameraState, animated: boolean) => {
    const clamped = clampSafe(target.tx, target.ty, target.scale);
    camera = clamped;
    notifyMoved(clamped);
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
      CANVAS_SAFE_INSETS,
      getEffectiveMinScale(),
    );
    overviewCamera = target;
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
          animateTo(zoomSafeAtPoint(tapX, tapY, 1.45), true);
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
    centerOn(node: { x: number; y: number } | undefined, forceAnimated?: boolean) {
      if (!node || metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      const minScale = getEffectiveMinScale();
      const targetScale = Math.max(minScale, Math.min(GRAPH_MAX_SCALE, Math.max(camera.scale, 1)));
      const safe = getSafeCenter();
      const shouldAnimate = forceAnimated ?? initialized;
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
 * 캘린더 일정·할 일과 세션 문서의 해시태그를 한눈에 보고 드래그로 정리하는 단순한 태그 지도 화면이에요.
 * - 과한 HUD·오빗·군집 블롭·다중 필터를 제거하고 1줄 헤더 + 380px 태그 지도 + 하단 상세로 구성했어요.
 * - 드래그 중에는 노드와 연결선 모두 네이티브 `Animated.Value`로 직접 이동해 React 리렌더 0회를 유지해요.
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
  const [loadedDocuments, setLoadedDocuments] = useState<Document[]>([]);
  const [focusedTag, setFocusedTag] = useState<string | undefined>(initialTag);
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

  const effectiveDocuments = documents ?? loadedDocuments;
  const effectiveEvents = events ?? calendar.events;
  const effectiveTasks = tasks ?? calendar.tasks;
  const source = initialSource;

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

  // 문서 본문 요약은 문서당 1회만 추출해 코퍼스 빈도와 컨텍스트 텍스트에서 재사용해요.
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
    if (source === 'calendar') return calList;
    if (source === 'sessions') return documentTagItems;
    return [...calList, ...documentTagItems];
  }, [calendarTagItems, documentTagItems, source]);

  // computeSemanticLinks가 유사도를 직접 계산하므로 훅 내부 중복 PCA(createHybridTagSimilarity)를 건너뛰어요.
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

  const sortedGraphTags = useMemo(
    () =>
      [...graph].sort(
        (a, b) =>
          b.items.length - a.items.length ||
          b.weight - a.weight ||
          a.tag.localeCompare(b.tag, 'ko'),
      ),
    [graph],
  );

  const focusedNode = useMemo(
    () => (focusedTag ? graph.find((n) => n.tag === focusedTag) : undefined),
    [graph, focusedTag],
  );

  const normalizedQuery = query.trim().toLowerCase().replace(/^#+/, '');
  const matchedNodes = useMemo(
    () =>
      normalizedQuery
        ? sortedGraphTags.filter(
            (n) =>
              n.tag.slice(1).includes(normalizedQuery) ||
              (n.categoryName?.toLowerCase().includes(normalizedQuery) ?? false),
          )
        : [],
    [normalizedQuery, sortedGraphTags],
  );
  const matchedTags = useMemo(
    () => (normalizedQuery ? new Set(matchedNodes.map((n) => n.tag)) : undefined),
    [matchedNodes, normalizedQuery],
  );

  // 선택 태그와 연결된 태그를 직접 연결 우선, 의미 연결 후순으로 1줄 통합해요(ML 수치·용어 노출 없음).
  const unifiedNeighbors = useMemo(() => {
    if (!focusedNode) return [];
    const seen = new Set<string>([focusedNode.tag]);
    const list: string[] = [];
    const direct = [...focusedNode.links.entries()].sort(
      ([a, ac], [b, bc]) => bc - ac || a.localeCompare(b, 'ko'),
    );
    for (const [tag] of direct) {
      if (!seen.has(tag)) {
        seen.add(tag);
        list.push(tag);
      }
    }
    if (focusedNode.semanticLinks) {
      const semantic = [...focusedNode.semanticLinks.entries()].sort(
        ([a, am], [b, bm]) => bm.similarity - am.similarity || a.localeCompare(b, 'ko'),
      );
      for (const [tag] of semantic) {
        if (!seen.has(tag)) {
          seen.add(tag);
          list.push(tag);
        }
      }
    }
    return list.slice(0, 8);
  }, [focusedNode]);

  const focusedKindCounts = useMemo(() => {
    let eventsCount = 0;
    let tasksCount = 0;
    let docsCount = 0;
    for (const item of focusedNode?.items ?? []) {
      if (item.kind === 'document') docsCount += 1;
      else if (item.kind === 'task') tasksCount += 1;
      else eventsCount += 1;
    }
    return {
      events: eventsCount,
      tasks: tasksCount,
      documents: docsCount,
      total: eventsCount + tasksCount + docsCount,
      mixedKindCount: [eventsCount, tasksCount, docsCount].filter((n) => n > 0).length,
    };
  }, [focusedNode]);

  const showItemKindFilters = focusedKindCounts.mixedKindCount >= 2 && focusedKindCounts.total > 4;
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

  const handleSelectTag = useCallback((tag: string | undefined) => {
    setItemFilter('all');
    setFocusedTag(tag);
  }, []);

  // `initialView === 'documents'` 호출부(SessionsListScreen) 호환성을 1줄 깔끔한 헤더로 유지해요.
  if (initialView === 'documents') {
    return (
      <Modal
        visible
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}
      >
        <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
          <View className="min-h-[52px] flex-row items-center justify-between border-b border-border px-4 py-2">
            <Text accessibilityRole="header" className="text-lg font-bold text-foreground">
              문서 주제 묶음
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={onClose}
              className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
            >
              <Icon as={XIcon} size={20} className="text-foreground" />
            </Pressable>
          </View>
          <ScrollView
            className="flex-1"
            contentContainerClassName="mx-auto w-full max-w-[960px] gap-4 px-4 pb-8 pt-4"
            keyboardShouldPersistTaps="handled"
          >
            <DocumentClusterView
              documents={effectiveDocuments}
              onOpenDocument={handleOpenDocument}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    );
  }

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
        {/* 1줄 상단 헤더: 제목 + 검색 + 닫기 */}
        <View className="min-h-[52px] flex-row items-center justify-between border-b border-border px-4 py-1.5">
          <Text
            accessibilityRole="header"
            className="text-lg font-bold tracking-tight text-foreground"
          >
            해시태그
          </Text>
          <View className="flex-row items-center gap-1">
            {graph.length > 0 ? (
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
        {searchOpen && graph.length > 0 ? (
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
          contentContainerClassName="mx-auto w-full max-w-[960px] gap-4 px-4 pb-8 pt-3"
        >
          {graph.length === 0 ? (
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
              {/* 380px 태그 지도 캔버스 (HUD·범례·블롭·오빗 없음) */}
              <InteractiveHashtagCanvas
                source={source}
                graph={graph}
                focusedTag={focusedTag}
                matchedTags={matchedTags}
                reducedMotion={reducedMotion}
                onPanActiveChange={handleGraphInteractionLock}
                onSelect={handleSelectTag}
              />

              {/* 하단 영역: 미선택 시 '자주 쓴 태그', 선택 시 '#태그 + 연결된 태그 + 관련 항목' */}
              {!focusedNode ? (
                <View className="gap-3 rounded-xl border border-border bg-card p-4">
                  <View className="gap-1">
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
                    {discoveryTags.map((node) => (
                      <Pressable
                        key={node.tag}
                        accessibilityRole="button"
                        accessibilityLabel={`${node.tag}, ${node.items.length}건`}
                        onPress={() => handleSelectTag(node.tag)}
                        className="min-h-[38px] flex-row items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 active:bg-muted"
                      >
                        <Text className="text-xs font-semibold text-foreground">{node.tag}</Text>
                        <Text className="text-xs font-medium tabular-nums text-muted-foreground">
                          {node.items.length}
                        </Text>
                      </Pressable>
                    ))}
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
                <View className="gap-4 rounded-xl border border-border bg-card p-4">
                  {/* 선택 태그 1줄 요약 헤더 */}
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-1 flex-row items-baseline gap-2">
                      <Text
                        numberOfLines={1}
                        className="text-lg font-bold tracking-tight text-foreground"
                      >
                        {focusedNode.tag}
                      </Text>
                      <Text className="text-xs font-semibold tabular-nums text-muted-foreground">
                        총 {focusedKindCounts.total}건
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="태그 선택 해제"
                      onPress={() => handleSelectTag(undefined)}
                      className="min-h-[36px] justify-center rounded-full border border-border bg-background px-3 py-1 active:bg-muted"
                    >
                      <Text className="text-xs font-semibold text-muted-foreground">선택 해제</Text>
                    </Pressable>
                  </View>

                  {/* 1줄 연결된 태그 칩 */}
                  <View className="gap-2">
                    <Text className="text-xs font-bold text-muted-foreground">연결된 태그</Text>
                    {unifiedNeighbors.length > 0 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row gap-1.5"
                      >
                        {unifiedNeighbors.map((neighborTag) => (
                          <Pressable
                            key={neighborTag}
                            accessibilityRole="button"
                            accessibilityLabel={`${neighborTag} 태그로 이동`}
                            onPress={() => handleSelectTag(neighborTag)}
                            className="min-h-[36px] justify-center rounded-full border border-primary/35 bg-primary-soft px-3 py-1 active:opacity-80"
                          >
                            <Text className="text-xs font-semibold text-primary-soft-foreground">
                              {neighborTag}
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

                  {/* 관련 일정·할 일·세션 문서 목록 */}
                  <View className="gap-2 border-t border-border pt-3">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-xs font-bold text-muted-foreground">
                        관련 항목 {sortedFocusedItems.length}
                      </Text>
                    </View>

                    {showItemKindFilters ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row gap-1.5 pb-1"
                      >
                        {(
                          [
                            ['all', `전체 ${focusedKindCounts.total}`],
                            ...(focusedKindCounts.events > 0
                              ? [['event', `일정 ${focusedKindCounts.events}`] as const]
                              : []),
                            ...(focusedKindCounts.tasks > 0
                              ? [['task', `할 일 ${focusedKindCounts.tasks}`] as const]
                              : []),
                            ...(focusedKindCounts.documents > 0
                              ? [['document', `세션 ${focusedKindCounts.documents}`] as const]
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
                                  : 'border-border bg-background'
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
                                  <View className="rounded-full bg-idea-soft px-2 py-0.5">
                                    <Text className="text-xs font-semibold text-idea">세션</Text>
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

/**
 * 정적 SVG 배경 간선 레이어를 격리해 드래그 시작 시 `hiddenTag` 1회만 숨기고
 * 상위 `InteractiveHashtagCanvas`와 모든 노드가 단 1회도 리렌더되지 않게 보호해요.
 */
const EdgeLayerHost = forwardRef<
  EdgeLayerHostHandle,
  {
    worldWidth: number;
    worldHeight: number;
    edges: readonly PositionedTagEdge[];
    focusedTag?: string;
  }
>(function EdgeLayerHost({ worldWidth, worldHeight, edges, focusedTag }, ref) {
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
        edges={edges}
        focusedTag={focusedTag}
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
 * 사전 마운트된 12개 네이티브 `<Animated.View>` 직선 풀이에요.
 * 드래그 중에는 `Animated.Value.setValue`만 호출해 React 리렌더 0회 · `<Svg>` 비트맵 재할당 0회로
 * 연결된 선들이 손가락을 60fps로 따라오게 해요.
 */
const ActiveDragEdgePool = memo(
  forwardRef<ActiveEdgePoolHandle>(function ActiveDragEdgePool(_props, ref) {
    const { colors } = useThemeColors();
    const [slots] = useState<ActiveEdgeSlot[]>(() =>
      Array.from({ length: MAX_ACTIVE_DRAG_EDGES }, createActiveEdgeSlot),
    );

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
            slot.opacity.setValue(tr.visible ? (peer.isSemantic ? 0.65 : 0.88) : 0);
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
        begin(x, y, peers) {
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
        style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1 }}
      >
        {slots.map((slot, idx) => (
          <Animated.View
            key={`active-edge-${idx}`}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: -ACTIVE_EDGE_BASE_LENGTH / 2,
              top: -1.25,
              width: ACTIVE_EDGE_BASE_LENGTH,
              height: 2.5,
              borderRadius: 2,
              backgroundColor: colors.primary,
              opacity: slot.opacity,
              transform: [
                { translateX: slot.mx },
                { translateY: slot.my },
                { rotate: slot.angleStr },
                { scaleX: slot.scaleX },
              ],
            }}
          />
        ))}
      </View>
    );
  }),
);

/** 팬·줌·노드 이동이 발생했을 때만 우하단에 조용히 나타나는 독립 초기화 버튼이에요. */
const ConditionalResetPill = forwardRef<ResetPillHandle, { onReset: () => void }>(
  function ConditionalResetPill({ onReset }, ref) {
    const [visible, setVisible] = useState(false);

    useImperativeHandle(
      ref,
      () => ({
        setVisible(next: boolean) {
          setVisible((prev) => (prev === next ? prev : next));
        },
      }),
      [],
    );

    if (!visible) return null;

    return (
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', right: 12, bottom: 12, zIndex: 40 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="지도 위치 초기화"
          onPress={onReset}
          className="h-10 flex-row items-center gap-1.5 rounded-full border border-border bg-card/95 px-3.5 shadow-sm shadow-black/10 active:bg-muted dark:bg-muted/95"
        >
          <Icon as={RotateCcwIcon} size={14} className="text-foreground" />
          <Text className="text-xs font-semibold text-foreground">초기화</Text>
        </Pressable>
      </View>
    );
  },
);

function InteractiveHashtagCanvas({
  source,
  graph,
  focusedTag,
  matchedTags,
  reducedMotion,
  onPanActiveChange,
  onSelect,
}: {
  source: HashtagGraphSource;
  graph: readonly TagNode[];
  focusedTag?: string;
  matchedTags?: ReadonlySet<string>;
  reducedMotion: boolean;
  onPanActiveChange: (active: boolean) => void;
  onSelect: (tag: string | undefined) => void;
}) {
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const edgeLayerRef = useRef<EdgeLayerHostHandle>(null);
  const activeEdgePoolRef = useRef<ActiveEdgePoolHandle>(null);
  const resetPillRef = useRef<ResetPillHandle>(null);

  const [viewportWidth, setViewportWidth] = useState(0);
  const [controller] = useState(() => createGestureGraphController());
  const [offsetsByContext, setOffsetsByContext] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});

  const activeNodeTouchRef = useRef<string | null>(null);
  const cameraMovedRef = useRef(false);
  const hasCustomOffsetsRef = useRef(false);
  const livePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const pendingEdgeHideRafRef = useRef<number | null>(null);

  // 상위 핵심 허브와 연결된 이웃 14개를 고정 선별해 고립 점 쏠림 없이 주제 연결망을 한눈에 보여줘요.
  const baseTopNodes = useMemo(
    () => selectConnectedTopTagNodes(graph, MAX_CANVAS_NODES),
    [graph],
  );
  const baseTopTagSet = useMemo(() => new Set(baseTopNodes.map((n) => n.tag)), [baseTopNodes]);

  // 검색 일치 태그나 초기 진입 태그가 상위 14개 밖에 있을 때만 최소한으로 합류시켜요.
  const extraTagKey = useMemo(() => {
    const extras: string[] = [];
    if (focusedTag && !baseTopTagSet.has(focusedTag)) extras.push(focusedTag);
    if (matchedTags) {
      for (const tag of matchedTags) {
        if (!baseTopTagSet.has(tag) && extras.length < 4 && !extras.includes(tag)) {
          extras.push(tag);
        }
      }
    }
    return extras.sort().join('\0');
  }, [baseTopTagSet, focusedTag, matchedTags]);

  const layoutPool = useMemo(() => {
    if (!extraTagKey) return baseTopNodes;
    const extraSet = new Set(extraTagKey.split('\0'));
    const extras = graph.filter((n) => extraSet.has(n.tag));
    return [...baseTopNodes, ...extras];
  }, [baseTopNodes, extraTagKey, graph]);

  const { worldWidth, worldHeight } = useMemo(
    () => computeSimpleCanvasWorldSize(layoutPool.length, viewportWidth, CANVAS_HEIGHT),
    [layoutPool.length, viewportWidth],
  );

  const baseLayout = useMemo(() => {
    if (worldWidth <= 0) {
      return { nodes: [], edges: [], clusters: [], totalCount: graph.length, hiddenCount: 0 };
    }
    const raw = layoutHashtagGraph(layoutPool, {
      width: worldWidth,
      height: worldHeight,
      backboneOnly: false,
    });
    const separated = separatePillCollisions(raw.nodes, raw.edges, worldWidth, worldHeight, {
      pillHeight: PILL_BOX_HEIGHT,
      gap: 10,
      extraWidth: 42,
    });
    return { ...raw, nodes: separated.nodes, edges: separated.edges };
  }, [graph.length, layoutPool, worldHeight, worldWidth]);

  const offsetContextKey = `simple:${source}`;
  const nodeOffsets = offsetsByContext[offsetContextKey] ?? EMPTY_NODE_OFFSETS;

  const committedLayout = useMemo(
    () =>
      applyNodePositionOverrides(
        baseLayout.nodes,
        baseLayout.edges,
        nodeOffsets,
        worldWidth,
        worldHeight,
      ),
    [baseLayout.edges, baseLayout.nodes, nodeOffsets, worldHeight, worldWidth],
  );

  // 간선 수 상한(28개)으로 캔버스를 깔끔하게 유지하고 포커스 간선은 항상 포함해요.
  const visibleEdges = useMemo(() => {
    const all = committedLayout.edges;
    if (all.length <= MAX_CANVAS_EDGES) return all;
    return [...all]
      .sort((a, b) => {
        const aFocus = focusedTag && (a.source === focusedTag || a.target === focusedTag) ? 1 : 0;
        const bFocus = focusedTag && (b.source === focusedTag || b.target === focusedTag) ? 1 : 0;
        if (bFocus !== aFocus) return bFocus - aFocus;
        const aCo = a.kind === 'semantic' ? 0 : 1;
        const bCo = b.kind === 'semantic' ? 0 : 1;
        if (bCo !== aCo) return bCo - aCo;
        return b.weight - a.weight;
      })
      .slice(0, MAX_CANVAS_EDGES);
  }, [committedLayout.edges, focusedTag]);

  // 인접 간선 목록을 노드별로 미리 인덱싱해 드래그 시작 시 O(1) 조회로 바로 써요.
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

  // 상위 4~5개 핵심 태그에만 은은한 강조 테두리를 부여해요.
  const topHubTags = useMemo(() => {
    const ranked = [...committedLayout.nodes].sort(
      (a, b) => b.items.length - a.items.length || b.weight - a.weight,
    );
    const limit = Math.min(5, Math.max(2, Math.ceil(ranked.length * 0.25)));
    return new Set(ranked.slice(0, limit).map((n) => n.tag));
  }, [committedLayout.nodes]);

  const directNeighborsOfFocus = useMemo(() => {
    if (!focusedTag) return null;
    const set = new Set<string>();
    for (const edge of visibleEdges) {
      if (edge.source === focusedTag) set.add(edge.target);
      else if (edge.target === focusedTag) set.add(edge.source);
    }
    return set;
  }, [focusedTag, visibleEdges]);

  const hasCustomOffsets = Object.keys(nodeOffsets).length > 0;

  useEffect(() => {
    incidentEdgesRef.current = incidentEdgesByTag;
  }, [incidentEdgesByTag]);

  useEffect(() => {
    hasCustomOffsetsRef.current = hasCustomOffsets;
    resetPillRef.current?.setVisible(hasCustomOffsets || cameraMovedRef.current);
  }, [hasCustomOffsets]);

  useEffect(() => {
    const nextPositions = new Map<string, { x: number; y: number }>();
    for (const node of committedLayout.nodes) {
      nextPositions.set(node.tag, { x: node.x, y: node.y });
    }
    livePositionsRef.current = nextPositions;
  }, [committedLayout.nodes]);

  // 드롭 직후 정적 SVG 라인이 새 좌표에 커밋된 다음 프레임에 액티브 드래그 라인을 숨겨 깜빡임 0프레임을 보장해요.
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

  const handleCameraMovedChange = useCallback((moved: boolean) => {
    cameraMovedRef.current = moved;
    resetPillRef.current?.setVisible(moved || hasCustomOffsetsRef.current);
  }, []);

  useEffect(() => {
    controller.syncMetrics(
      { worldWidth, worldHeight, viewportWidth, viewportHeight: CANVAS_HEIGHT },
      {
        onPanActive: onPanActiveChange,
        onCameraMovedChange: handleCameraMovedChange,
        onBackgroundTap: handleBackgroundTap,
        isNodeTouchActive: () => activeNodeTouchRef.current !== null,
        isReducedMotion: () => reducedMotion,
      },
    );
  }, [
    controller,
    handleBackgroundTap,
    handleCameraMovedChange,
    onPanActiveChange,
    reducedMotion,
    viewportWidth,
    worldHeight,
    worldWidth,
  ]);

  // 초기 로드 또는 월드 크기 변경 시 안전 영역 안에 부드럽게 맞춰요.
  useEffect(() => {
    if (viewportWidth <= 0 || worldWidth <= 0 || activeNodeTouchRef.current !== null) return;
    controller.fitOverview(false);
  }, [controller, viewportWidth, worldHeight, worldWidth]);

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
      activeEdgePoolRef.current?.begin(x, y, peers);
      edgeLayerRef.current?.setHiddenTag(tag);
    },
    [],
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
      edgeLayerRef.current?.setHiddenTag(null);

      if (finalPos) {
        livePositionsRef.current.set(tag, finalPos);
        setOffsetsByContext((prev) => {
          const current = prev[offsetContextKey]?.[tag];
          if (current && current.x === finalPos.x && current.y === finalPos.y) {
            activeEdgePoolRef.current?.end();
            return prev;
          }
          return {
            ...prev,
            [offsetContextKey]: {
              ...(prev[offsetContextKey] ?? {}),
              [tag]: finalPos,
            },
          };
        });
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

  const handleResetAll = useCallback(() => {
    setOffsetsByContext((prev) => {
      if (!(offsetContextKey in prev)) return prev;
      const next = { ...prev };
      delete next[offsetContextKey];
      return next;
    });
    controller.fitOverview(true);
  }, [controller, offsetContextKey]);

  const measureViewportOrigin = useCallback(() => {
    const node = viewportRef.current as unknown as {
      measureInWindow?: (cb: (x: number, y: number) => void) => void;
    } | null;
    node?.measureInWindow?.((x, y) => controller.setPageOrigin(x, y));
  }, [controller]);

  const hasFocus = Boolean(focusedTag && committedLayout.nodes.some((n) => n.tag === focusedTag));

  return (
    <View
      ref={viewportRef}
      className="relative overflow-hidden rounded-xl border border-border bg-muted/40 dark:bg-card"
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
          edgeLayerRef.current?.setHiddenTag(null);
          activeEdgePoolRef.current?.end();
          onPanActiveChange(false);
        }}
        {...controller.panHandlers}
      >
        {worldWidth > 0 ? (
          <Animated.View
            accessibilityLabel="해시태그 지도"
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
            {/* 1층: 정적 배경 직선 간선 (드래그 프레임 중 0-리렌더 · 0-비트맵 재할당) */}
            <EdgeLayerHost
              ref={edgeLayerRef}
              worldWidth={worldWidth}
              worldHeight={worldHeight}
              edges={visibleEdges}
              focusedTag={hasFocus ? focusedTag : undefined}
            />

            {/* 2층: 드래그 중인 노드의 연결선만 60fps 네이티브 GPU 변환으로 렌더링 */}
            <ActiveDragEdgePool ref={activeEdgePoolRef} />

            {/* 3층: 순수 네이티브 태그 필 노드 (개별 Animated.Value로 0-리렌더 드래그) */}
            {committedLayout.nodes.map((node) => {
              const isSelected = hasFocus && node.tag === focusedTag;
              const isNeighbor = Boolean(hasFocus && directNeighborsOfFocus?.has(node.tag));
              const isSearchMatch = Boolean(matchedTags?.has(node.tag));
              const isDimmed = matchedTags
                ? !isSearchMatch && !isSelected
                : hasFocus
                  ? !isSelected && !isNeighbor
                  : false;

              return (
                <DraggableTagNode
                  key={node.tag}
                  node={node}
                  isTopHub={topHubTags.has(node.tag)}
                  isSelected={isSelected}
                  isNeighbor={isNeighbor || isSearchMatch}
                  isDimmed={isDimmed}
                  worldWidth={worldWidth}
                  worldHeight={worldHeight}
                  getScale={getScale}
                  getNodePosition={getNodePosition}
                  getIncidentPeers={getIncidentPeers}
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

      {/* 팬·줌·노드 이동이 있을 때만 조용히 뜨는 초기화 버튼 */}
      <ConditionalResetPill ref={resetPillRef} onReset={handleResetAll} />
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
 * - `24b7ada` 불변조건(NODE_DRAG_SLOP=8, 2손 핀치 양보, 경계 보정, 탭/드래그 분리)을 그대로 유지해요.
 * - 드래그 이동 프레임 동안 React `setState`를 전혀 호출하지 않고 네이티브 `Animated.Value`만 갱신해요.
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
          labelWidth: latest.boxW,
          radius: latest.boxH / 2,
        },
      );
      if (!update.isDragging || !update.position) return;

      const { x, y } = update.position;
      gesture.lastPos = update.position;
      latest.posX.setValue(x - latest.boxW / 2);
      latest.posY.setValue(y - latest.boxH / 2);

      if (!gesture.didDrag) {
        gesture.didDrag = true;
        latest.dragScale.setValue(1.07);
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
 * 순수 네이티브 태그 필 노드예요.
 * `left: 0, top: 0` 고정 배치 + `translateX/translateY` GPU 변환으로 드래그 중 Yoga 레이아웃 재계산과
 * React 리렌더를 완전히 없앴어요.
 */
const DraggableTagNode = memo(function DraggableTagNode({
  node,
  isTopHub,
  isSelected,
  isNeighbor,
  isDimmed,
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
}: {
  node: PositionedTagNode;
  isTopHub: boolean;
  isSelected: boolean;
  isNeighbor: boolean;
  isDimmed: boolean;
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
}) {
  const boxW = Math.max(84, Math.min(152, Math.ceil(node.labelWidth) + 42));
  const boxH = PILL_BOX_HEIGHT;

  const [motion] = useState(() => ({
    posX: new Animated.Value(node.x - boxW / 2, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER }),
    posY: new Animated.Value(node.y - boxH / 2, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER }),
    dragScale: new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER }),
  }));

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

  // 초기화·레이아웃 변경 시 커밋 좌표와 네이티브 Animated 좌표를 동기화해요(드래그 프레임 중에는 실행 안 됨).
  useEffect(() => {
    motion.posX.setValue(node.x - boxW / 2);
    motion.posY.setValue(node.y - boxH / 2);
  }, [boxH, boxW, motion.posX, motion.posY, node.x, node.y]);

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
      justifyContent: 'center' as const,
      opacity: isDimmed ? 0.25 : 1,
      zIndex: isSelected ? 30 : isNeighbor ? 20 : isTopHub ? 15 : 10,
      transform: [
        { translateX: motion.posX },
        { translateY: motion.posY },
        { scale: motion.dragScale },
      ],
      ...(Platform.OS === 'web'
        ? ({ touchAction: 'none', userSelect: 'none', cursor: 'grab' } as unknown as Record<
            string,
            string
          >)
        : null),
    }),
    [boxH, boxW, isDimmed, isNeighbor, isSelected, isTopHub, motion.dragScale, motion.posX, motion.posY],
  );

  const pillClasses = isSelected
    ? 'border-2 border-primary bg-primary shadow-md shadow-black/15'
    : isNeighbor
      ? 'border border-primary/50 bg-primary-soft'
      : isTopHub
        ? 'border border-primary/40 bg-card shadow-sm shadow-black/10 dark:bg-muted'
        : 'border border-border bg-card shadow-sm shadow-black/5 dark:bg-muted';

  return (
    <Animated.View
      {...dragController.panHandlers}
      collapsable={false}
      pointerEvents="box-only"
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessible={true}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${node.tag}, ${node.items.length}건`}
      accessibilityHint={
        isSelected
          ? '두 번 탭하면 선택을 해제합니다.'
          : '두 번 탭하면 관련 일정과 문서를 봅니다.'
      }
      accessibilityActions={[{ name: 'activate', label: `${node.tag} 선택` }]}
      onAccessibilityTap={() => onPressTag(node.tag)}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate') onPressTag(node.tag);
      }}
      style={animatedContainerStyle}
    >
      <View
        className={`flex-row items-center gap-1.5 rounded-full px-3.5 py-2 ${pillClasses}`}
        style={{ maxWidth: boxW }}
      >
        <Text
          numberOfLines={1}
          className={`shrink text-sm ${
            isSelected
              ? 'font-bold text-primary-foreground'
              : isNeighbor
                ? 'font-bold text-primary-soft-foreground'
                : isTopHub
                  ? 'font-bold text-foreground'
                  : 'font-semibold text-foreground'
          }`}
        >
          {node.tag}
        </Text>
        <Text
          className={`text-xs tabular-nums ${
            isSelected
              ? 'font-semibold text-primary-foreground/80'
              : isNeighbor
                ? 'font-semibold text-primary-soft-foreground/80'
                : isTopHub
                  ? 'font-bold text-primary'
                  : 'font-medium text-muted-foreground'
          }`}
        >
          {node.items.length}
        </Text>
      </View>
    </Animated.View>
  );
});
