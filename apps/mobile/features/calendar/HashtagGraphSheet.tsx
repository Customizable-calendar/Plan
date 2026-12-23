import {
  type CalendarEvent,
  type Card,
  type Document,
  templates as sharedTemplates,
} from '@noteapp/shared';
import { Button, DaySectionTitle, Icon, Input, RailCard, SegmentTabs, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileTextIcon,
  HashIcon,
  Maximize2Icon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react-native';
import { type ComponentRef, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { SafeAreaView } from 'react-native-safe-area-context';

import { listAllDocuments } from '@/lib/documents';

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
  buildHashtagEdges,
  buildHashtagGraph,
  CANVAS_PAN_SLOP,
  centerCameraOnNodeScaled,
  clampScaledGraphCamera,
  computeCompactGraphWorldSize,
  computeHopDistances,
  GRAPH_MAX_SCALE,
  GRAPH_MIN_SCALE,
  type GraphCameraState,
  type GraphZoomTier,
  layoutHashtagGraph,
  type PositionedClusterRegion,
  type PositionedTagNode,
  resolveEdgeFocusDepth,
  resolveGraphZoomTier,
  resolveNodeDragUpdate,
  selectVisibleTagNodes,
  type TagGraphItem,
  type TagNode,
  toCenterOriginTranslate,
  zoomGraphCameraAtPoint,
} from './hashtags';
import { dayKey, formatTimeRangeLabel } from './model';
import { TagCategoryPanel } from './TagCategoryPanel';
import { useResolvedCalendarTags } from './tagStore';

const VIEWPORT_HEIGHT = 480;
const USE_NATIVE_GESTURE_DRIVER = Platform.OS !== 'web';
const DOUBLE_TAP_MS = 280;
const EMPTY_NODE_OFFSETS: Record<string, { x: number; y: number }> = {};

function getActiveTouchCount(
  e: GestureResponderEvent,
  g?: PanResponderGestureState,
): number {
  return Math.max(e.nativeEvent.touches?.length ?? 0, g?.numberActiveTouches ?? 0);
}

export type HashtagGraphSource = 'all' | 'calendar' | 'sessions';
export type HashtagGraphViewMode = 'tags' | 'documents';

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

  let camera: GraphCameraState = { tx: 0, ty: 0, scale: 1 };
  let lastTier: GraphZoomTier = 'balanced';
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
    onBackgroundTap?: () => void;
    isNodeTouchActive?: () => boolean;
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

  const notifyTier = (scale: number) => {
    const nextTier = resolveGraphZoomTier(scale);
    if (nextTier !== lastTier) {
      lastTier = nextTier;
      callbacks.onTierChange?.(nextTier);
    }
  };

  const applyImmediate = (next: GraphCameraState) => {
    camera = next;
    const tr = toCenterOriginTranslate(next, metrics.worldWidth, metrics.worldHeight);
    animX.setValue(tr.x);
    animY.setValue(tr.y);
    animScale.setValue(tr.scale);
    notifyTier(next.scale);
  };

  const getEffectiveMinScale = () => {
    if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return GRAPH_MIN_SCALE;
    const fit = Math.min(
      (metrics.viewportWidth * 0.94) / metrics.worldWidth,
      (metrics.viewportHeight * 0.94) / metrics.worldHeight,
    );
    return Math.max(0.35, Math.min(GRAPH_MIN_SCALE, fit));
  };

  const animateTo = (target: GraphCameraState, animated: boolean) => {
    const clamped = clampScaledGraphCamera(
      target.tx,
      target.ty,
      target.scale,
      metrics.worldWidth,
      metrics.worldHeight,
      metrics.viewportWidth,
      metrics.viewportHeight,
      getEffectiveMinScale(),
    );
    camera = clamped;
    notifyTier(clamped.scale);
    const tr = toCenterOriginTranslate(clamped, metrics.worldWidth, metrics.worldHeight);
    if (!animated) {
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
    const minScale = getEffectiveMinScale();
    const fitScale = Math.max(
      minScale,
      Math.min(
        1,
        (metrics.viewportWidth * 0.94) / metrics.worldWidth,
        (metrics.viewportHeight * 0.94) / metrics.worldHeight,
      ),
    );
    const target = clampScaledGraphCamera(
      (metrics.viewportWidth - metrics.worldWidth * fitScale) / 2,
      (metrics.viewportHeight - metrics.worldHeight * fitScale) / 2,
      fitScale,
      metrics.worldWidth,
      metrics.worldHeight,
      metrics.viewportWidth,
      metrics.viewportHeight,
      minScale,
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
          const zoomed = zoomGraphCameraAtPoint(
            camera,
            tapX,
            tapY,
            1.55,
            metrics.worldWidth,
            metrics.worldHeight,
            metrics.viewportWidth,
            metrics.viewportHeight,
          );
          animateTo(zoomed, true);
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
        const next = clampScaledGraphCamera(
          midX - pinchWorldX * nextScale,
          midY - pinchWorldY * nextScale,
          nextScale,
          metrics.worldWidth,
          metrics.worldHeight,
          metrics.viewportWidth,
          metrics.viewportHeight,
          minScale,
        );
        applyImmediate(next);
        return;
      }

      // 배경 탭의 미세 흔들림은 무시하고 임계값을 넘었을 때 1손 팬을 시작해요.
      if (mode === 'idle') {
        if (Math.hypot(g.dx, g.dy) < CANVAS_PAN_SLOP) return;
        mode = 'pan';
      } else if (mode !== 'pan') {
        // 두 손 핀치에서 한 손을 떼면 현재 카메라 좌표 기준으로 부드럽게 팬으로 전환해요.
        beginPan(g);
      }
      const rawTx = panStartTx + (g.dx - panOriginDx);
      const rawTy = panStartTy + (g.dy - panOriginDy);
      const clamped = clampScaledGraphCamera(
        rawTx,
        rawTy,
        camera.scale,
        metrics.worldWidth,
        metrics.worldHeight,
        metrics.viewportWidth,
        metrics.viewportHeight,
        getEffectiveMinScale(),
      );
      // 경계 바깥으로 끌 때는 부드러운 탄성(0.28x)을 줘요.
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
      const next = zoomGraphCameraAtPoint(
        camera,
        focalX,
        focalY,
        camera.scale * scaleFactor,
        metrics.worldWidth,
        metrics.worldHeight,
        metrics.viewportWidth,
        metrics.viewportHeight,
        getEffectiveMinScale(),
      );
      applyImmediate(next);
    },
    zoomStep(scaleFactor: number) {
      if (metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      const next = zoomGraphCameraAtPoint(
        camera,
        metrics.viewportWidth / 2,
        metrics.viewportHeight / 2,
        camera.scale * scaleFactor,
        metrics.worldWidth,
        metrics.worldHeight,
        metrics.viewportWidth,
        metrics.viewportHeight,
        getEffectiveMinScale(),
      );
      animateTo(next, true);
    },
    centerOn(node: { x: number; y: number } | undefined, preferredScale?: number, force?: boolean) {
      if (!node || metrics.viewportWidth <= 0 || metrics.worldWidth <= 0) return;
      const targetScale = preferredScale ?? Math.max(camera.scale, 1);
      const target = centerCameraOnNodeScaled(
        node,
        targetScale,
        metrics.worldWidth,
        metrics.worldHeight,
        metrics.viewportWidth,
        metrics.viewportHeight,
        getEffectiveMinScale(),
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
      onPress={onPress}
      className={`h-8 items-center justify-center rounded-full border px-3 ${
        selected ? 'border-foreground bg-foreground' : 'border-border bg-background'
      }`}
    >
      <Text className={`text-[13px] ${selected ? 'font-bold text-background' : 'text-foreground'}`}>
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
  }, [documents]);
  const effectiveDocuments = documents ?? loadedDocs;

  const [viewMode, setViewMode] = useState<HashtagGraphViewMode>(initialView);
  const [source, setSource] = useState<HashtagGraphSource>(initialSource);
  const [focusedTag, setFocusedTag] = useState<string | undefined>(initialTag);
  const [activeCluster, setActiveCluster] = useState<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [itemFilter, setItemFilter] = useState<InspectedItemFilter>('all');
  const [categoryVersion, setCategoryVersion] = useState(0);
  const [panningGraph, setPanningGraph] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollLockRef = useRef(false);

  // 실기기 ScrollView가 수직/대각선 터치를 가로채기 전에 네이티브 레벨에서 즉시 스크롤을 잠가요.
  const handleGraphInteractionLock = useCallback((locked: boolean) => {
    const node = scrollViewRef.current as unknown as {
      setNativeProps?: (props: { scrollEnabled: boolean }) => void;
    } | null;
    node?.setNativeProps?.({ scrollEnabled: !locked });
    if (scrollLockRef.current !== locked) {
      scrollLockRef.current = locked;
      setPanningGraph(locked);
    }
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

  const focusedNode = useMemo(
    () => (focusedTag ? graph.find((n) => n.tag === focusedTag) : undefined),
    [focusedTag, graph],
  );
  const inspectedNode =
    focusedNode ??
    graph.find((n) => n.links.size > 0 || (n.semanticLinks?.size ?? 0) > 0) ??
    graph[0];

  const stats = useMemo(() => {
    const edges = buildHashtagEdges(graph);
    const calIds = new Set<string>();
    const docIds = new Set<string>();
    for (const node of graph) {
      for (const item of node.items) {
        if (item.kind === 'document') docIds.add(item.id);
        else calIds.add(item.id);
      }
    }
    return {
      nodes: graph.length,
      edges: edges.length,
      calendarItems: calIds.size,
      documentItems: docIds.size,
    };
  }, [graph]);

  const legend = useMemo(() => {
    const clusters = new Map<number, { rep: TagNode; count: number; categoryName?: string }>();
    const isBetterRep = (cand: TagNode, current: TagNode) => {
      const candBad = isUnnaturalHashtagToken(cand.tag);
      const curBad = isUnnaturalHashtagToken(current.tag);
      if (candBad !== curBad) return !candBad;
      return cand.weight > current.weight;
    };
    for (const node of graph) {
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
  }, [graph]);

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
    if (!inspectedNode) return { events: 0, tasks: 0, documents: 0 };
    let ev = 0;
    let tk = 0;
    let dc = 0;
    for (const item of inspectedNode.items) {
      if (item.kind === 'document') dc += 1;
      else if (item.kind === 'task') tk += 1;
      else ev += 1;
    }
    return { events: ev, tasks: tk, documents: dc };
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
        ? graph.filter(
            (n) =>
              n.tag.slice(1).includes(normalizedQuery) ||
              (n.categoryName?.toLowerCase().includes(normalizedQuery) ?? false),
          )
        : graph,
    [graph, normalizedQuery],
  );
  const matchedTags = useMemo(
    () => (normalizedQuery ? new Set(filteredTags.map((n) => n.tag)) : undefined),
    [filteredTags, normalizedQuery],
  );
  const inspectedStyle = inspectedNode
    ? CLUSTER_STYLES[inspectedNode.cluster % CLUSTER_STYLES.length]
    : CLUSTER_STYLES[0];
  const activeSourceLabel =
    SOURCE_TABS.find((tab) => tab.key === source)?.label ?? SOURCE_TABS[0].label;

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
  }, []);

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
  }, []);

  const handleSearchSubmit = useCallback(() => {
    if (!normalizedQuery || filteredTags.length === 0) return;
    setActiveCluster(undefined);
    setFocusedTag(filteredTags[0].tag);
  }, [filteredTags, normalizedQuery]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-background">
        <ScrollView
          ref={scrollViewRef}
          scrollEnabled={!panningGraph}
          contentContainerClassName="mx-auto w-full max-w-[960px] gap-4 p-5 pb-10"
          keyboardShouldPersistTaps="handled"
        >
          <View className="flex-row items-center justify-between gap-3 border-b border-border pb-3">
            <View className="gap-0.5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">
                {viewMode === 'documents' ? '긴 글 주제 군집' : '해시태그 연결망'}
              </Text>
              <Text className="text-xs text-muted-foreground">
                {viewMode === 'documents'
                  ? '해시태그 없이 세션 문서 본문을 분석해 주제별로 자동 묶어요'
                  : '캘린더와 세션 문서의 태그를 한 지도에서 함께 탐색해요'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={onClose}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
            >
              <Icon as={XIcon} size={20} className="text-foreground" />
            </Pressable>
          </View>

          <SegmentTabs
            items={VIEW_MODE_TABS.map((tab) => tab.label)}
            active={
              VIEW_MODE_TABS.find((tab) => tab.key === viewMode)?.label ?? VIEW_MODE_TABS[0].label
            }
            onChange={(label) => {
              const found = VIEW_MODE_TABS.find((tab) => tab.label === label);
              if (found) setViewMode(found.key);
            }}
          />

          {viewMode === 'documents' ? (
            <DocumentClusterView
              documents={effectiveDocuments}
              onOpenDocument={handleOpenDocument}
            />
          ) : (
            <>
              <View className="flex-row flex-wrap items-center justify-between gap-2">
            <SegmentTabs
              items={SOURCE_TABS.map((tab) => tab.label)}
              active={activeSourceLabel}
              onChange={(label) => {
                const found = SOURCE_TABS.find((tab) => tab.label === label);
                if (found) {
                  setSource(found.key);
                  setActiveCluster(undefined);
                }
              }}
            />
            <View className="flex-row flex-wrap gap-1.5">
              {[
                ['태그', `${stats.nodes}`],
                ['연결', `${stats.edges}`],
                ['일정, 할 일', `${stats.calendarItems}`],
                ['세션 문서', `${stats.documentItems}`],
              ].map(([label, value]) => (
                <View
                  key={label}
                  className="flex-row items-center gap-1 rounded-full bg-muted px-2.5 py-1"
                >
                  <Text className="text-[11px] text-muted-foreground">{label}</Text>
                  <Text className="text-[11px] font-bold text-foreground">{value}</Text>
                </View>
              ))}
            </View>
          </View>

          {inspectedNode ? (
            <>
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
                {query.length > 0 && (
                  <Button variant="ghost" size="sm" onPress={() => setQuery('')}>
                    <Text>지우기</Text>
                  </Button>
                )}
              </View>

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

              {legend.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerClassName="flex-row items-center gap-2 py-0.5"
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: effectiveCluster === undefined }}
                    onPress={() => {
                      setActiveCluster(undefined);
                      setFocusedTag(undefined);
                    }}
                    className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${
                      effectiveCluster === undefined
                        ? 'border-foreground bg-foreground'
                        : 'border-border bg-muted'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        effectiveCluster === undefined ? 'text-background' : 'text-muted-foreground'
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
                        onPress={() => {
                          if (isActive) {
                            setActiveCluster(undefined);
                          } else {
                            setActiveCluster(clusterId);
                            setFocusedTag(info.rep.tag);
                          }
                        }}
                        className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${
                          isActive ? `${style.haloBg} ${style.border}` : 'border-border bg-muted'
                        }`}
                      >
                        <View className={`h-2.5 w-2.5 rounded-full ${style.bg}`} />
                        <Text
                          className={`text-xs font-semibold ${
                            isActive ? style.haloText : 'text-muted-foreground'
                          }`}
                        >
                          {info.categoryName ?? info.rep.tag} ({info.count})
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              <InteractiveHashtagCanvas
                source={source}
                graph={graph}
                focusedTag={focusedNode?.tag}
                activeCluster={effectiveCluster}
                matchedTags={matchedTags}
                onPanActiveChange={handleGraphInteractionLock}
                onSelect={handleSelectTag}
              />

              <View className={`border-l-4 pl-3 ${inspectedStyle.border}`}>
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Text accessibilityRole="header" className="text-2xl font-bold text-foreground">
                      {inspectedNode.tag}
                    </Text>
                    {inspectedNode.categoryName ? (
                      <View className={`rounded-full px-2 py-0.5 ${inspectedStyle.haloBg}`}>
                        <Text className={`text-[11px] font-semibold ${inspectedStyle.haloText}`}>
                          {inspectedNode.categoryName}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text className="text-xs font-semibold text-muted-foreground">
                    일정 {inspectedBreakdown.events}, 할 일 {inspectedBreakdown.tasks}, 세션 문서{' '}
                    {inspectedBreakdown.documents}
                  </Text>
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
                          <Icon as={ChevronRightIcon} size={16} className="text-muted-foreground" />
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
                  const itemActionLabel = item.kind === 'task' ? '시간 잡기' : '수정';
                  const card = (
                    <RailCard
                      type={item.kind === 'task' ? 'task' : 'event'}
                      title={item.title}
                      meta={whenText}
                      right={
                        canOpen ? (
                          <View className="flex-row items-center gap-1">
                            <Text className="text-xs text-muted-foreground">
                              {itemActionLabel}
                            </Text>
                            <Icon
                              as={ChevronRightIcon}
                              size={16}
                              className="text-muted-foreground"
                            />
                          </View>
                        ) : undefined
                      }
                    />
                  );
                  return (
                    <View key={`cal:${item.id}`}>
                      {idx > 0 ? <View className="h-px bg-border" /> : null}
                      {canOpen ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${item.title} ${itemActionLabel}`}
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
            </>
          ) : (
            <View className="items-center gap-3 rounded-xl border border-border bg-card px-5 py-8">
              <View className="h-11 w-11 items-center justify-center rounded-full bg-muted">
                <Icon as={HashIcon} size={20} className="text-muted-foreground" />
              </View>
              <View className="items-center gap-1">
                <Text className="text-center text-sm font-semibold text-foreground">
                  {source === 'sessions'
                    ? '세션 문서에 연결된 해시태그가 아직 없어요'
                    : source === 'calendar'
                      ? '일정이나 할 일에서 추출된 해시태그가 아직 없어요'
                      : '캘린더와 세션 문서에 연결된 해시태그가 아직 없어요'}
                </Text>
                <Text className="text-center text-xs text-muted-foreground">
                  일정을 추가하거나 세션 문서에서 해시태그 자동추출을 실행하면 연결망이 채워져요.
                </Text>
              </View>
              {source !== 'all' &&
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
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function InteractiveHashtagCanvas({
  source,
  graph,
  focusedTag,
  activeCluster,
  matchedTags,
  onPanActiveChange,
  onSelect,
}: {
  source: HashtagGraphSource;
  graph: readonly TagNode[];
  focusedTag?: string;
  activeCluster?: number;
  matchedTags?: ReadonlySet<string>;
  onPanActiveChange: (active: boolean) => void;
  onSelect: (tag: string | undefined) => void;
}) {
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoomTier, setZoomTier] = useState<GraphZoomTier>('balanced');
  const [controller] = useState(() => createGestureGraphController());
  const [offsetsByContext, setOffsetsByContext] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});
  const [draggingTag, setDraggingTag] = useState<string | null>(null);
  const activeNodeTouchRef = useRef<string | null>(null);
  const livePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());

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

  // 노드 수에 비례하는 컴팩트 가상 월드를 계산해 소규모 그래프도 한 화면에 자연스럽게 담아요.
  const { worldWidth, worldHeight } = useMemo(
    () => computeCompactGraphWorldSize(layoutPool.length, viewportWidth, VIEWPORT_HEIGHT),
    [layoutPool.length, viewportWidth],
  );

  // 좌표 레이아웃은 데이터나 군집 필터가 바뀔 때만 1회 계산해 공간 기억을 유지해요.
  const baseLayout = useMemo(
    () =>
      worldWidth > 0
        ? layoutHashtagGraph(layoutPool, {
            width: worldWidth,
            height: worldHeight,
            activeCluster,
            backboneOnly: false,
          })
        : { nodes: [], edges: [], clusters: [], totalCount: graph.length, hiddenCount: 0 },
    [layoutPool, graph.length, worldWidth, worldHeight, activeCluster],
  );

  const offsetContextKey = `${source}:${activeCluster ?? 'all'}`;
  const nodeOffsets = offsetsByContext[offsetContextKey] ?? EMPTY_NODE_OFFSETS;

  const overriddenLayout = useMemo(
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
  const overriddenNodesRef = useRef(overriddenLayout.nodes);
  useEffect(() => {
    overriddenNodesRef.current = overriddenLayout.nodes;
    const nextPositions = new Map<string, { x: number; y: number }>();
    for (const node of overriddenLayout.nodes) {
      nextPositions.set(node.tag, { x: node.x, y: node.y });
    }
    livePositionsRef.current = nextPositions;
  }, [overriddenLayout.nodes]);

  // 선택 태그 기준 촌수(0촌/1촌/2촌/배경)는 드래그 좌표와 무관하므로 baseLayout 기준으로 계산해 프레임을 보존해요.
  const hops = useMemo(
    () => computeHopDistances(baseLayout.nodes, focusedTag),
    [baseLayout.nodes, focusedTag],
  );
  const hasFocus = Boolean(focusedTag && baseLayout.nodes.some((n) => n.tag === focusedTag));
  const hasCustomOffsets = Object.keys(nodeOffsets).length > 0;

  // 현재 줌 배율(macro / balanced / detail)과 선택 깊이·검색어에 따라 자동으로 표시할 노드를 결정해요.
  const visibleNodeSet = useMemo(() => {
    const currentRank = tierRank(zoomTier);
    const set = new Set<string>();
    for (const node of baseLayout.nodes) {
      const hop = hops.get(node.tag) ?? Infinity;
      const isMatched = Boolean(matchedTags?.has(node.tag));
      const forceShow =
        isMatched ||
        (hasFocus && hop <= (zoomTier === 'macro' ? 1 : 2)) ||
        node.isHub ||
        tierRank(node.displayTier) <= currentRank;
      if (forceShow) set.add(node.tag);
    }
    return set;
  }, [baseLayout.nodes, hasFocus, hops, matchedTags, zoomTier]);

  const visibleNodes = useMemo(
    () => overriddenLayout.nodes.filter((n) => visibleNodeSet.has(n.tag)),
    [overriddenLayout.nodes, visibleNodeSet],
  );

  // 현재 줌 단계에서 실제로 보이는 노드만 감싸도록 군집 배경 영역을 맞추되, 드래그 중인 노드가 헤일로를 과도하게 늘리지 않게 해요.
  const visibleClusters = useMemo<PositionedClusterRegion[]>(() => {
    const baseByTag = new Map(baseLayout.nodes.map((n) => [n.tag, n]));
    const groups = new Map<number, typeof visibleNodes>();
    for (const node of visibleNodes) {
      if (node.links.size === 0 && (node.semanticLinks?.size ?? 0) === 0 && !node.categoryName) {
        continue;
      }
      const arr = groups.get(node.cluster) ?? [];
      arr.push(draggingTag === node.tag ? (baseByTag.get(node.tag) ?? node) : node);
      groups.set(node.cluster, arr);
    }
    const baseMeta = new Map(baseLayout.clusters.map((c) => [c.id, c]));
    return [...groups.entries()]
      .map(([cid, members]) => {
        const meta = baseMeta.get(cid);
        const hub = members.find((n) => n.isHub) ?? members[0];
        const cMinX = Math.min(...members.map((n) => n.x - n.labelWidth / 2));
        const cMaxX = Math.max(...members.map((n) => n.x + n.labelWidth / 2));
        const cMinY = Math.min(...members.map((n) => n.y - n.radius - 10));
        const cMaxY = Math.max(...members.map((n) => n.y + n.radius + 26));
        return {
          id: cid,
          label: meta?.label ?? hub.categoryName ?? hub.tag,
          hubTag: meta?.hubTag ?? hub.tag,
          ...(meta?.categoryName ? { categoryName: meta.categoryName } : {}),
          x: (cMinX + cMaxX) / 2,
          y: (cMinY + cMaxY) / 2,
          rx: Math.max(58, (cMaxX - cMinX) / 2 + 20),
          ry: Math.max(48, (cMaxY - cMinY) / 2 + 20),
          count: meta?.count ?? members.length,
        };
      })
      .sort((a, b) => b.count - a.count || a.id - b.id);
  }, [baseLayout.clusters, baseLayout.nodes, draggingTag, visibleNodes]);

  const dragNeighbors = useMemo(() => {
    if (!draggingTag) return null;
    const node = baseLayout.nodes.find((n) => n.tag === draggingTag);
    if (!node) return null;
    return new Set<string>([
      draggingTag,
      ...node.links.keys(),
      ...(node.semanticLinks?.keys() ?? []),
    ]);
  }, [baseLayout.nodes, draggingTag]);

  const visibleEdges = useMemo(() => {
    return overriddenLayout.edges.flatMap((edge) => {
      if (!visibleNodeSet.has(edge.source) || !visibleNodeSet.has(edge.target)) return [];
      const isDragEdge = Boolean(
        draggingTag && (edge.source === draggingTag || edge.target === draggingTag),
      );
      const sHop = hops.get(edge.source) ?? Infinity;
      const tHop = hops.get(edge.target) ?? Infinity;
      const focusDepth = isDragEdge ? 1 : resolveEdgeFocusDepth(sHop, tHop, hasFocus);
      // 축소(macro)에서는 군집 핵심선·선택 직접선만, 기본(balanced)에서는 핵심선+1·2촌선, 확대(detail)에서는 모든 선을 자동 표시해요.
      const keep =
        isDragEdge ||
        focusDepth === 1 ||
        (focusDepth === 2 && zoomTier !== 'macro') ||
        (zoomTier === 'detail' && (!hasFocus || edge.backbone)) ||
        (!hasFocus && zoomTier === 'balanced' && (edge.backbone || edge.sameCluster)) ||
        (!hasFocus && zoomTier === 'macro' && edge.backbone && edge.sameCluster);
      if (!keep) return [];
      return [{ ...edge, active: focusDepth === 1, focusDepth, isDragEdge }];
    });
  }, [draggingTag, overriddenLayout.edges, hasFocus, hops, visibleNodeSet, zoomTier]);

  const focusedNode = useMemo(
    () => (focusedTag ? overriddenLayout.nodes.find((n) => n.tag === focusedTag) : undefined),
    [overriddenLayout.nodes, focusedTag],
  );
  const draggingNode = useMemo(
    () => (draggingTag ? overriddenLayout.nodes.find((n) => n.tag === draggingTag) : undefined),
    [draggingTag, overriddenLayout.nodes],
  );

  const activeStyle = draggingNode
    ? CLUSTER_STYLES[draggingNode.cluster % CLUSTER_STYLES.length]
    : focusedNode
      ? CLUSTER_STYLES[focusedNode.cluster % CLUSTER_STYLES.length]
      : CLUSTER_STYLES[0];

  const handleBackgroundTap = useCallback(() => {
    if (focusedTag) onSelect(undefined);
  }, [focusedTag, onSelect]);

  useEffect(() => {
    controller.syncMetrics(
      { worldWidth, worldHeight, viewportWidth, viewportHeight: VIEWPORT_HEIGHT },
      {
        onPanActive: onPanActiveChange,
        onTierChange: setZoomTier,
        onBackgroundTap: handleBackgroundTap,
        isNodeTouchActive: () => activeNodeTouchRef.current !== null,
      },
    );
  }, [controller, handleBackgroundTap, onPanActiveChange, viewportWidth, worldHeight, worldWidth]);

  useEffect(() => () => onPanActiveChange(false), [onPanActiveChange]);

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

  // 드래그로 노드 좌표가 바뀔 때 카메라가 따라 움직이지 않도록 focusedTag 변화에만 맞춰 중앙 정렬해요.
  useEffect(() => {
    if (viewportWidth <= 0 || worldWidth <= 0 || activeNodeTouchRef.current !== null) return;
    const targetNode = focusedTag
      ? overriddenNodesRef.current.find((n) => n.tag === focusedTag)
      : undefined;
    if (targetNode) {
      controller.centerOn(targetNode);
    } else {
      controller.fitOverview();
    }
  }, [controller, focusedTag, viewportWidth, worldWidth, worldHeight]);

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

  const handleDragMove = useCallback(
    (tag: string, x: number, y: number) => {
      livePositionsRef.current.set(tag, { x, y });
      setOffsetsByContext((prev) => ({
        ...prev,
        [offsetContextKey]: {
          ...(prev[offsetContextKey] ?? {}),
          [tag]: { x, y },
        },
      }));
    },
    [offsetContextKey],
  );

  const handleNodeTouchEnd = useCallback(
    (tag: string) => {
      if (activeNodeTouchRef.current === tag) {
        activeNodeTouchRef.current = null;
      }
      setDraggingTag((prev) => (prev === tag ? null : prev));
      onPanActiveChange(false);
    },
    [onPanActiveChange],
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

  const stageHint = draggingTag
    ? `${draggingTag} 이동 중`
    : hasFocus
      ? '연결 깊이 구분 중'
      : visibleNodes.length >= graph.length
        ? '모든 태그 표시 중'
        : zoomTier === 'macro'
          ? '별자리 전체 조망'
          : zoomTier === 'detail'
            ? '세부 태그 모두 표시'
            : '확대하면 세부 태그 표시';

  return (
    <View className="gap-2">
      <View
        ref={viewportRef}
        className="relative overflow-hidden rounded-xl border border-border bg-muted/20"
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
          accessibilityLabel="해시태그 연결망 지도"
          className="relative"
          style={{
            width: worldWidth,
            height: worldHeight,
            transform: [
              { translateX: controller.animX },
              { translateY: controller.animY },
              { scale: controller.animScale },
            ],
          }}
        >
          {/* 1층: 군집 별자리 영역과 대표 이름 */}
          {visibleClusters.map((region) => {
            if (region.count < 2 && !region.categoryName) return null;
            const style = CLUSTER_STYLES[region.id % CLUSTER_STYLES.length];
            const isFocusedCluster = focusedNode?.cluster === region.id;
            const haloOpacity = hasFocus ? (isFocusedCluster ? 0.92 : 0.28) : 0.78;
            return (
              <View
                key={`cluster-${region.id}`}
                pointerEvents="none"
                className={`absolute rounded-3xl border ${style.haloBg} ${style.haloBorder}`}
                style={{
                  left: region.x - region.rx,
                  top: region.y - region.ry,
                  width: region.rx * 2,
                  height: region.ry * 2,
                  opacity: haloOpacity,
                }}
              >
                <View className="self-start px-2.5 pt-2">
                  <View className="flex-row items-center gap-1 rounded-full border border-border/60 bg-background/90 px-2 py-0.5">
                    <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                    <Text className={`text-[10px] font-bold ${style.haloText}`}>
                      {region.label} {region.count}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}

          {/* 2층: 자동 깊이 구분 연결선 (1촌 강조 -> 2촌 보조 -> 배경 은은함, 의미 유사 점선) */}
          {visibleEdges.map((edge) => {
            const dx = edge.x2 - edge.x1;
            const dy = edge.y2 - edge.y1;
            const length = Math.hypot(dx, dy);
            if (length <= 0) return null;
            const isSemantic = edge.kind === 'semantic';
            const thickness =
              edge.focusDepth === 1
                ? 2.4 + Math.min(2, edge.weight * 0.45)
                : edge.focusDepth === 2
                  ? 1.5
                  : edge.sameCluster
                    ? 1.4
                    : 1;
            const opacity = draggingTag
              ? edge.isDragEdge
                ? 0.96
                : 0.14
              : edge.focusDepth === 1
                ? 0.94
                : edge.focusDepth === 2
                  ? 0.56
                  : hasFocus
                    ? 0.14
                    : isSemantic
                      ? 0.45
                      : edge.sameCluster
                        ? 0.36
                        : 0.2;
            return (
              <View
                key={edge.key}
                pointerEvents="none"
                className={
                  isSemantic
                    ? edge.focusDepth === 1
                      ? 'absolute border-t-2 border-dashed border-ai'
                      : 'absolute border-t border-dashed border-ai/60'
                    : edge.focusDepth === 1
                      ? `absolute ${activeStyle.bg}`
                      : 'absolute bg-muted-foreground'
                }
                style={{
                  height: isSemantic ? 2 : thickness,
                  width: length,
                  left: (edge.x1 + edge.x2) / 2 - length / 2,
                  top: (edge.y1 + edge.y2) / 2 - (isSemantic ? 1 : thickness / 2),
                  opacity,
                  transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
                }}
              />
            );
          })}

          {/* 3층: 자동 계층 노드 (선택 0촌 > 직접 1촌 > 간접 2촌 > 배경, 캘린더+세션 공유 표시) */}
          {visibleNodes.map((node) => {
            const style = CLUSTER_STYLES[node.cluster % CLUSTER_STYLES.length];
            const hop = hops.get(node.tag) ?? Infinity;
            const isSelected = hasFocus && hop === 0;
            const isDirect = hasFocus && hop === 1;
            const isSecondHop = hasFocus && hop === 2;
            const isSearchMatch = Boolean(matchedTags?.has(node.tag));
            const isDragHighlighted = Boolean(dragNeighbors?.has(node.tag));
            const hasSessionDocs = node.items.some((item) => item.kind === 'document');
            const hasCalendar = node.items.some((item) => item.kind !== 'document');
            const isCrossDomain = hasSessionDocs && hasCalendar;

            const nodeOpacity = dragNeighbors
              ? isDragHighlighted
                ? 1
                : 0.28
              : matchedTags
                ? isSearchMatch || isSelected
                  ? 1
                  : 0.22
                : hasFocus
                  ? isSelected || isDirect
                    ? 1
                    : isSecondHop
                      ? 0.76
                      : 0.26
                  : node.isHub
                    ? 1
                    : 0.88;

            const dotSize = node.radius * 2;
            const haloSize = dotSize + (isSelected ? 12 : isDirect || node.isHub ? 6 : 0);
            const pillBoxW = Math.max(96, node.labelWidth + 20);
            const showLabel =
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
                dotSize={dotSize}
                haloSize={haloSize}
                pillBoxW={pillBoxW}
                showLabel={showLabel}
                isCrossDomain={isCrossDomain}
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

      {/* 상단 좌측 상태 안내: 자동 표시 개수 + 현재 줌/초점/드래그 단계 */}
      <View
        pointerEvents="none"
        className="absolute left-3 top-3 flex-row flex-wrap items-center gap-1.5 pr-14"
      >
        <View className="flex-row items-center gap-1.5 rounded-full border border-border bg-card/95 px-2.5 py-1">
          <Text className="text-[11px] font-bold text-foreground">
            {visibleNodes.length}/{graph.length} 표시
          </Text>
          <Text className="text-[11px] text-muted-foreground">{stageHint}</Text>
        </View>
      </View>

      {/* 우측 한 손 확대/축소/전체 맞춤 컨트롤 */}
      <View className="absolute right-3 top-3 gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="지도 확대"
          onPress={() => controller.zoomStep(1.28)}
          className="h-10 w-10 items-center justify-center rounded-full border border-border bg-card/95 active:bg-muted"
        >
          <Icon as={PlusIcon} size={16} className="text-foreground" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="지도 축소"
          onPress={() => controller.zoomStep(0.78)}
          className="h-10 w-10 items-center justify-center rounded-full border border-border bg-card/95 active:bg-muted"
        >
          <Icon as={MinusIcon} size={16} className="text-foreground" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="전체 지도에 맞추기"
          onPress={() => controller.fitOverview(true)}
          className="h-10 w-10 items-center justify-center rounded-full border border-border bg-card/95 active:bg-muted"
        >
          <Icon as={Maximize2Icon} size={15} className="text-foreground" />
        </Pressable>
      </View>

      {/* 선택 집중 복귀 및 직접 옮긴 노드 위치 초기화 버튼 */}
      {hasFocus || hasCustomOffsets ? (
        <View className="absolute bottom-3 right-3 flex-row items-center gap-1.5">
          {hasCustomOffsets ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="옮긴 해시태그 위치 초기화"
              onPress={handleResetOffsets}
              className="flex-row items-center gap-1 rounded-full border border-border bg-card/95 px-3 py-1.5 active:bg-muted"
            >
              <Icon as={RotateCcwIcon} size={12} className="text-foreground" />
              <Text className="text-xs font-semibold text-foreground">위치 초기화</Text>
            </Pressable>
          ) : null}
          {hasFocus ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="선택 해제하고 전체 지도로 돌아가기"
              onPress={() => {
                onSelect(undefined);
                controller.fitOverview(true);
              }}
              className="flex-row items-center gap-1 rounded-full border border-border bg-card/95 px-3 py-1.5 active:bg-muted"
            >
              <Icon as={RotateCcwIcon} size={12} className="text-foreground" />
              <Text className="text-xs font-semibold text-foreground">전체 조망</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      </View>

      {/* 지도 아래 시각 범례 (좁은 모바일 화면에서 지도 버튼과 겹치지 않도록 바깥에 배치) */}
      <View className="flex-row flex-wrap items-center justify-between gap-2 px-1">
        <View className="flex-row flex-wrap items-center gap-3">
          <View className="flex-row items-center gap-1.5">
            <View className="h-0.5 w-3.5 bg-muted-foreground" />
            <Text className="text-xs text-muted-foreground">함께 쓰임</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="w-3.5 border-t border-dashed border-ai" />
            <Text className="text-xs text-muted-foreground">의미 유사</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <View className="h-2.5 w-2.5 rounded-full border border-background bg-foreground" />
            <Text className="text-xs text-muted-foreground">캘린더, 세션 공통</Text>
          </View>
        </View>
        <Text className="text-xs text-muted-foreground">노드 드래그로 위치 이동</Text>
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
  dotSize,
  haloSize,
  pillBoxW,
  showLabel,
  isCrossDomain,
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
  dotSize: number;
  haloSize: number;
  pillBoxW: number;
  showLabel: boolean;
  isCrossDomain: boolean;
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

  // 실기기 한 손 엄지 터치 미스 방지를 위해 원 중심(node.y)을 유지하면서 최소 44dp 히트 박스를 보장해요.
  const haloBox = Math.max(44, haloSize);

  return (
    <View
      {...dragController.panHandlers}
      collapsable={false}
      pointerEvents="box-only"
      hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${node.tag}, 연결 ${node.links.size + (node.semanticLinks?.size ?? 0)}개, 항목 ${node.items.length}개`}
      className={`absolute items-center ${isDragging ? 'web:cursor-grabbing' : 'web:cursor-grab'}`}
      style={{
        left: node.x - pillBoxW / 2,
        top: node.y - haloBox / 2,
        width: pillBoxW,
        opacity: nodeOpacity,
        transform: isDragging ? [{ scale: 1.08 }] : undefined,
        ...(Platform.OS === 'web'
          ? ({ touchAction: 'none', userSelect: 'none' } as unknown as Record<string, string>)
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
        style={{ width: haloBox, height: haloBox }}
      >
        <View
          className="items-center justify-center"
          style={{ width: haloSize, height: haloSize }}
        >
          {isSelected ? (
            <View
              pointerEvents="none"
              className={`absolute rounded-full border-2 bg-background ${style.border}`}
              style={{ width: haloSize, height: haloSize }}
            />
          ) : isDirect || node.isHub ? (
            <View
              pointerEvents="none"
              className={`absolute rounded-full border ${isDirect ? style.border : style.haloBorder} bg-background/85`}
              style={{ width: haloSize, height: haloSize }}
            />
          ) : null}
          <View
            className={`items-center justify-center rounded-full border border-background ${style.bg}`}
            style={{ width: dotSize, height: dotSize }}
          >
            <Text className="text-[11px] font-bold text-primary-foreground">
              {node.items.length}
            </Text>
          </View>
          {isCrossDomain ? (
            <View
              pointerEvents="none"
              className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border border-background bg-foreground"
            />
          ) : null}
        </View>
      </View>
      {showLabel ? (
        <View
          className={`${haloBox > haloSize ? '-mt-1' : 'mt-1'} rounded-full px-2 py-0.5 ${
            isSelected
              ? style.bg
              : isDirect || node.isHub
                ? `border bg-card ${style.border}`
                : `border bg-card/95 ${isMatched && hasMatchedFilter ? style.border : 'border-border'}`
          }`}
        >
          <Text
            numberOfLines={1}
            className={`text-[11px] ${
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
      ) : null}
    </View>
  );
});
