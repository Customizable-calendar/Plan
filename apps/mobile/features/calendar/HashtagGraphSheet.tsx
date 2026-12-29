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
  SparklesIcon,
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
  aggregateTopicPlanets,
  type AmbientNebulaWash,
  applyNodePositionOverrides,
  buildHashtagGraph,
  buildSvgArcPath,
  clampNodePosition,
  computeActiveEdgeTransform,
  computeDomainArcBreakdown,
  type GoldenConstellationNode,
  layoutGoldenConstellation,
  layoutTopicPlanets,
  type PositionedTagEdge,
  type PositionedTopicPlanet,
  resolveNodeDragUpdate,
  type TagGraphItem,
  type TagNode,
  type TopicPlanet,
} from './hashtags';
import { HashtagGraphSvgLayer, type KickStageMode } from './HashtagGraphSvgLayer';
import { dayKey, formatTimeRangeLabel } from './model';
import { useResolvedCalendarTags } from './tagStore';

const STAGE_HEIGHT = 336;
const USE_NATIVE_GESTURE_DRIVER = Platform.OS !== 'web';
const MAX_ACTIVE_DRAG_EDGES = 12;
const ACTIVE_EDGE_BASE_LENGTH = 100;
const MAX_STAGE_SATELLITES = 6;
const MAX_TOPIC_PLANETS = 6;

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

type InspectedItemFilter = 'all' | 'event' | 'task' | 'document';

type IncidentPeer = {
  id: string;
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

function planetNodeKey(clusterId: number): string {
  return `planet:${clusterId}`;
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

/**
 * Noteapp KICK 2.0 ("Kinetic Nebula") 해시태그 연결망 화면이에요.
 * - 1:1 리빙 별자리 스테이지(중앙 히어로 태양 1개 + 일체형 주얼 캡슐 최대 6개 + 경계 없는 3단계 수채화 성운)와
 *   '전체' 주제 행성 은하 뷰를 엄지 영역 주제 레일 하나로 전환해요.
 * - 하단 범례·줌 독·지도/오빗 전환·모델 선택·ML 수치를 모두 없애고, 히어로 링 바로 아래 3색 필터 칩으로
 *   일정/할 일/세션 색상을 2초 안에 직관적으로 익힐 수 있어요.
 * - 드래그 이동 프레임 동안 React 리렌더 0회 · SVG 비트맵 재할당 0회를 유지해요.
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
  const [stageView, setStageView] = useState<KickStageMode>('constellation');
  const [selectedTag, setSelectedTag] = useState<string | undefined>(initialTag);
  const [previousHeroTag, setPreviousHeroTag] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [itemFilter, setItemFilter] = useState<InspectedItemFilter>('all');
  const scrollLockRef = useRef<LockableScrollHandle>(null);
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

  const topicPlanets = useMemo(
    () =>
      aggregateTopicPlanets(graph, {
        maxPlanets: MAX_TOPIC_PLANETS,
        minClusterSize: 2,
        isBadLabel: isUnnaturalHashtagToken,
      }),
    [graph],
  );

  const hasMultipleTopics = topicPlanets.length >= 2;

  const sortedGraphTags = useMemo(
    () =>
      [...graph].sort(
        (a, b) =>
          b.items.length - a.items.length ||
          b.links.size + (b.semanticLinks?.size ?? 0) - (a.links.size + (a.semanticLinks?.size ?? 0)) ||
          b.weight - a.weight ||
          a.tag.localeCompare(b.tag, 'ko'),
      ),
    [graph],
  );

  const defaultHeroTag = topicPlanets[0]?.hubTag ?? sortedGraphTags[0]?.tag;

  const effectiveHeroTag = useMemo(() => {
    if (selectedTag && graph.some((n) => n.tag === selectedTag)) return selectedTag;
    return defaultHeroTag;
  }, [defaultHeroTag, graph, selectedTag]);

  const effectiveStageView: KickStageMode =
    stageView === 'galaxy' && hasMultipleTopics ? 'galaxy' : 'constellation';

  const focusedNode = useMemo(
    () => (effectiveHeroTag ? graph.find((n) => n.tag === effectiveHeroTag) : undefined),
    [effectiveHeroTag, graph],
  );

  const activeTopicCluster =
    effectiveStageView === 'constellation' ? focusedNode?.cluster : undefined;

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

  // 전체 그래프 고유 항목 요약 ('전체' 은하 뷰에서 3색 링을 범례 없이 자연스럽게 설명해요)
  const galaxyDomainSummary = useMemo(() => {
    const dedup = new Map<string, TagGraphItem>();
    for (const node of graph) {
      for (const item of node.items) {
        const key = `${item.kind ?? 'event'}:${item.id}`;
        if (!dedup.has(key)) dedup.set(key, item);
      }
    }
    return computeDomainArcBreakdown([...dedup.values()]);
  }, [graph]);

  // 현재 히어로 태그의 전체 연결 이웃 목록(스테이지 6개 초과 시 하단 보조 탐색용)
  const allHeroNeighbors = useMemo(() => {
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
    return list;
  }, [focusedNode]);

  const overflowNeighbors = useMemo(
    () => allHeroNeighbors.slice(MAX_STAGE_SATELLITES, MAX_STAGE_SATELLITES + 12),
    [allHeroNeighbors],
  );

  const fallbackExploreTags = useMemo(() => {
    if (!focusedNode || allHeroNeighbors.length > 0) return [];
    return sortedGraphTags.filter((n) => n.tag !== focusedNode.tag).slice(0, 8);
  }, [allHeroNeighbors.length, focusedNode, sortedGraphTags]);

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

  const canFilterByKind = focusedBreakdown.mixedKindCount >= 2;
  const effectiveItemFilter: InspectedItemFilter = useMemo(() => {
    if (!canFilterByKind) return 'all';
    if (itemFilter === 'event' && focusedBreakdown.events === 0) return 'all';
    if (itemFilter === 'task' && focusedBreakdown.tasks === 0) return 'all';
    if (itemFilter === 'document' && focusedBreakdown.documents === 0) return 'all';
    return itemFilter;
  }, [
    canFilterByKind,
    focusedBreakdown.documents,
    focusedBreakdown.events,
    focusedBreakdown.tasks,
    itemFilter,
  ]);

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

  const handlePromoteTag = useCallback(
    (tag: string) => {
      if (effectiveHeroTag && effectiveHeroTag !== tag) {
        setPreviousHeroTag(effectiveHeroTag);
      }
      setSelectedTag(tag);
      setStageView('constellation');
      setItemFilter('all');
    },
    [effectiveHeroTag],
  );

  const handleSelectTopicPlanet = useCallback(
    (planet: TopicPlanet) => {
      setPreviousHeroTag(undefined);
      setSelectedTag(planet.hubTag);
      setStageView('constellation');
      setItemFilter('all');
    },
    [],
  );

  const handleSelectGalaxy = useCallback(() => {
    setStageView('galaxy');
    setItemFilter('all');
  }, []);

  const handleToggleItemKind = useCallback(
    (kind: 'event' | 'task' | 'document') => {
      if (!canFilterByKind) return;
      setItemFilter((prev) => (prev === kind ? 'all' : kind));
    },
    [canFilterByKind],
  );

  const focusedStyle = focusedNode
    ? CLUSTER_STYLES[Math.abs(focusedNode.cluster) % CLUSTER_STYLES.length]
    : CLUSTER_STYLES[0];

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
                    const active =
                      effectiveStageView === 'constellation' && effectiveHeroTag === node.tag;
                    const style = CLUSTER_STYLES[Math.abs(node.cluster) % CLUSTER_STYLES.length];
                    return (
                      <Pressable
                        key={node.tag}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          handlePromoteTag(node.tag);
                          setSearchOpen(false);
                          setQuery('');
                        }}
                        className={`min-h-[36px] flex-row items-center gap-1.5 rounded-full border px-3 py-1 ${
                          active
                            ? 'border-primary bg-primary'
                            : 'border-border bg-card dark:bg-muted'
                        }`}
                      >
                        {!active ? <View className={`h-2 w-2 rounded-full ${style.bg}`} /> : null}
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
          contentContainerClassName="mx-auto w-full max-w-[960px] gap-3 px-4 pb-8 pt-2.5"
        >
          {viewMode === 'documents' ? (
            <DocumentClusterView
              documents={effectiveDocuments}
              onOpenDocument={handleOpenDocument}
            />
          ) : graph.length === 0 ? (
            <View className="items-center gap-3 rounded-2xl border border-border bg-card px-5 py-10">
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
              {/* KICK 2.0 1:1 리빙 스테이지 (줌 독·하단 범례·군집 테두리 없이 60fps 1손 드래그) */}
              <KineticNebulaStage
                source={effectiveSource}
                mode={effectiveStageView}
                graph={graph}
                heroTag={effectiveHeroTag}
                previousHeroTag={previousHeroTag}
                topicPlanets={topicPlanets}
                matchedTags={matchedTags}
                onScrollLockChange={handleGraphInteractionLock}
                onPromoteTag={handlePromoteTag}
                onSelectPlanet={handleSelectTopicPlanet}
              />

              {/* 엄지 영역 주제 전환 레일: 스테이지 바로 아래에서 한 손으로 '전체' 은하와 각 주제를 전환해요 */}
              {hasMultipleTopics ? (
                <ScrollView
                  horizontal
                  nestedScrollEnabled
                  showsHorizontalScrollIndicator={false}
                  contentContainerClassName="flex-row items-center gap-2 py-0.5"
                >
                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: effectiveStageView === 'galaxy' }}
                    onPress={handleSelectGalaxy}
                    className={`min-h-[38px] flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                      effectiveStageView === 'galaxy'
                        ? 'border-foreground bg-foreground'
                        : 'border-border bg-card dark:bg-muted'
                    }`}
                  >
                    <Icon
                      as={SparklesIcon}
                      size={13}
                      className={
                        effectiveStageView === 'galaxy'
                          ? 'text-background'
                          : 'text-muted-foreground'
                      }
                    />
                    <Text
                      className={`text-xs ${
                        effectiveStageView === 'galaxy'
                          ? 'font-bold text-background'
                          : 'font-semibold text-foreground'
                      }`}
                    >
                      전체
                    </Text>
                  </Pressable>

                  {topicPlanets.map((planet) => {
                    const active =
                      effectiveStageView === 'constellation' &&
                      activeTopicCluster === planet.clusterId;
                    const style =
                      CLUSTER_STYLES[Math.abs(planet.clusterId) % CLUSTER_STYLES.length];
                    return (
                      <Pressable
                        key={`topic-rail-${planet.clusterId}`}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        onPress={() => handleSelectTopicPlanet(planet)}
                        className={`min-h-[38px] flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                          active
                            ? `${style.border} ${style.soft}`
                            : 'border-border bg-card dark:bg-muted'
                        }`}
                      >
                        <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                        <Text
                          className={`text-xs ${
                            active
                              ? 'font-bold text-foreground'
                              : 'font-semibold text-foreground'
                          }`}
                        >
                          {planet.label}
                        </Text>
                        <Text className="text-xs font-medium tabular-nums text-muted-foreground">
                          {planet.tagCount}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {/* 하단 컨텍스트 패널: 별자리 뷰 = 즉시 항목 + 3색 디코더/필터 칩, '전체' 은하 뷰 = 1줄 요약 + 주제 프리뷰 */}
              {effectiveStageView === 'galaxy' ? (
                <View className="gap-2.5">
                  {/* 1줄 라이브 도메인 요약 (범례 없이 주제 행성 Dual-Arc 3색을 즉시 이해시켜요) */}
                  <View className="flex-row flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3">
                    <Text className="text-sm font-bold text-foreground">
                      주제 {topicPlanets.length}개
                    </Text>
                    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                      {galaxyDomainSummary.eventCount > 0 ? (
                        <View className="flex-row items-center gap-1.5">
                          <View className="h-2 w-2 rounded-full bg-event" />
                          <Text className="text-xs font-semibold tabular-nums text-foreground">
                            일정 {galaxyDomainSummary.eventCount}
                          </Text>
                        </View>
                      ) : null}
                      {galaxyDomainSummary.taskCount > 0 ? (
                        <View className="flex-row items-center gap-1.5">
                          <View className="h-2 w-2 rounded-full bg-task" />
                          <Text className="text-xs font-semibold tabular-nums text-foreground">
                            할 일 {galaxyDomainSummary.taskCount}
                          </Text>
                        </View>
                      ) : null}
                      {galaxyDomainSummary.docCount > 0 ? (
                        <View className="flex-row items-center gap-1.5">
                          <View className="h-2 w-2 rounded-full bg-idea" />
                          <Text className="text-xs font-semibold tabular-nums text-foreground">
                            세션 {galaxyDomainSummary.docCount}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>

                  {/* 주제별 컴팩트 프리뷰 카드 (행성 펼치기 또는 개별 태그 1탭 이동) */}
                  {topicPlanets.map((planet) => {
                    const style =
                      CLUSTER_STYLES[Math.abs(planet.clusterId) % CLUSTER_STYLES.length];
                    return (
                      <View
                        key={`planet-card-${planet.clusterId}`}
                        className="gap-2.5 rounded-2xl border border-border bg-card p-3.5"
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${planet.label} 주제 별자리 열기`}
                          onPress={() => handleSelectTopicPlanet(planet)}
                          className="min-h-[36px] flex-row items-center justify-between gap-2 active:opacity-75"
                        >
                          <View className="flex-1 flex-row items-center gap-2">
                            <View className={`h-2.5 w-2.5 rounded-full ${style.bg}`} />
                            <Text
                              numberOfLines={1}
                              className="text-sm font-bold text-foreground"
                            >
                              {planet.label}
                            </Text>
                            <Text className="text-xs font-medium tabular-nums text-muted-foreground">
                              태그 {planet.tagCount}개, {planet.itemCount}건
                            </Text>
                          </View>
                          <Icon
                            as={ChevronRightIcon}
                            size={16}
                            className="text-muted-foreground"
                          />
                        </Pressable>

                        <View className="flex-row flex-wrap gap-1.5">
                          {planet.tags.slice(0, 4).map((tag) => (
                            <Pressable
                              key={`preview-${planet.clusterId}-${tag}`}
                              accessibilityRole="button"
                              onPress={() => handlePromoteTag(tag)}
                              className="min-h-[34px] justify-center rounded-full border border-border bg-background px-3 py-1 active:bg-muted dark:bg-muted/80"
                            >
                              <Text className="text-xs font-semibold text-foreground">{tag}</Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : focusedNode ? (
                <View className="gap-3 rounded-2xl border border-border bg-card p-4">
                  {/* 히어로 태그 헤더 + 히어로 링과 1:1 대응하는 3색 디코더/필터 칩 */}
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
                      </View>
                      <Text className="text-xs font-semibold tabular-nums text-muted-foreground">
                        총 {focusedBreakdown.total}건
                      </Text>
                    </View>

                    {/* 별도 범례 없이 히어로 태양 3색 링을 즉시 해독하면서 목록 필터까지 겸하는 1줄 칩 */}
                    {focusedBreakdown.total > 0 ? (
                      <ScrollView
                        horizontal
                        nestedScrollEnabled
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row items-center gap-1.5"
                      >
                        {canFilterByKind ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: effectiveItemFilter === 'all' }}
                            onPress={() => setItemFilter('all')}
                            className={`min-h-[34px] justify-center rounded-full border px-3 py-1 ${
                              effectiveItemFilter === 'all'
                                ? 'border-foreground bg-foreground'
                                : 'border-border bg-background dark:bg-muted'
                            }`}
                          >
                            <Text
                              className={`text-xs font-semibold tabular-nums ${
                                effectiveItemFilter === 'all'
                                  ? 'text-background'
                                  : 'text-foreground'
                              }`}
                            >
                              전체 {focusedBreakdown.total}
                            </Text>
                          </Pressable>
                        ) : null}

                        {focusedBreakdown.events > 0 ? (
                          <Pressable
                            accessibilityRole={canFilterByKind ? 'button' : 'text'}
                            accessibilityState={
                              canFilterByKind
                                ? { selected: effectiveItemFilter === 'event' }
                                : undefined
                            }
                            onPress={() => handleToggleItemKind('event')}
                            className={`min-h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 py-1 ${
                              effectiveItemFilter === 'event'
                                ? 'border-event bg-event-soft'
                                : 'border-border bg-background dark:bg-muted'
                            }`}
                          >
                            <View className="h-2 w-2 rounded-full bg-event" />
                            <Text className="text-xs font-semibold tabular-nums text-foreground">
                              일정 {focusedBreakdown.events}
                            </Text>
                          </Pressable>
                        ) : null}

                        {focusedBreakdown.tasks > 0 ? (
                          <Pressable
                            accessibilityRole={canFilterByKind ? 'button' : 'text'}
                            accessibilityState={
                              canFilterByKind
                                ? { selected: effectiveItemFilter === 'task' }
                                : undefined
                            }
                            onPress={() => handleToggleItemKind('task')}
                            className={`min-h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 py-1 ${
                              effectiveItemFilter === 'task'
                                ? 'border-task bg-task-soft'
                                : 'border-border bg-background dark:bg-muted'
                            }`}
                          >
                            <View className="h-2 w-2 rounded-full bg-task" />
                            <Text className="text-xs font-semibold tabular-nums text-foreground">
                              할 일 {focusedBreakdown.tasks}
                            </Text>
                          </Pressable>
                        ) : null}

                        {focusedBreakdown.documents > 0 ? (
                          <Pressable
                            accessibilityRole={canFilterByKind ? 'button' : 'text'}
                            accessibilityState={
                              canFilterByKind
                                ? { selected: effectiveItemFilter === 'document' }
                                : undefined
                            }
                            onPress={() => handleToggleItemKind('document')}
                            className={`min-h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 py-1 ${
                              effectiveItemFilter === 'document'
                                ? 'border-idea bg-idea-soft'
                                : 'border-border bg-background dark:bg-muted'
                            }`}
                          >
                            <View className="h-2 w-2 rounded-full bg-idea" />
                            <Text className="text-xs font-semibold tabular-nums text-foreground">
                              세션 {focusedBreakdown.documents}
                            </Text>
                          </Pressable>
                        ) : null}
                      </ScrollView>
                    ) : null}
                  </View>

                  {/* 첫 화면 스크롤 없이 바로 보이는 관련 일정·할 일·세션 목록 */}
                  <View className="border-t border-border pt-2">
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

                  {/* 스테이지 6개를 넘는 추가 연결 태그 또는 고립 태그일 때의 다른 태그 탐색 */}
                  {overflowNeighbors.length > 0 ? (
                    <View className="gap-2 border-t border-border pt-3">
                      <Text className="text-xs font-bold text-muted-foreground">
                        더 연결된 태그 {overflowNeighbors.length}개
                      </Text>
                      <ScrollView
                        horizontal
                        nestedScrollEnabled
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row gap-1.5"
                      >
                        {overflowNeighbors.map((entry) => (
                          <Pressable
                            key={`overflow-${entry.tag}`}
                            accessibilityRole="button"
                            onPress={() => handlePromoteTag(entry.tag)}
                            className={`min-h-[34px] justify-center rounded-full border px-3 py-1 active:opacity-80 ${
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
                    </View>
                  ) : fallbackExploreTags.length > 0 ? (
                    <View className="gap-2 border-t border-border pt-3">
                      <Text className="text-xs font-bold text-muted-foreground">다른 태그</Text>
                      <View className="flex-row flex-wrap gap-1.5">
                        {fallbackExploreTags.map((node) => {
                          const style =
                            CLUSTER_STYLES[Math.abs(node.cluster) % CLUSTER_STYLES.length];
                          return (
                            <Pressable
                              key={`explore-${node.tag}`}
                              accessibilityRole="button"
                              onPress={() => handlePromoteTag(node.tag)}
                              className="min-h-[34px] flex-row items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 active:bg-muted dark:bg-muted"
                            >
                              <View className={`h-2 w-2 rounded-full ${style.bg}`} />
                              <Text className="text-xs font-semibold text-foreground">
                                {node.tag}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </>
          )}
        </LockableSheetScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** 정적 KICK 2.0 배경 `<Svg>`(경계 없는 수채화 성운·별빛·곡선 리본)를 격리해 드래그 중 리렌더 0회로 동결해요. */
const EdgeLayerHost = forwardRef<
  EdgeLayerHostHandle,
  {
    worldWidth: number;
    worldHeight: number;
    mode: KickStageMode;
    washes: readonly AmbientNebulaWash[];
    edges: readonly PositionedTagEdge[];
    activeCluster?: number;
  }
>(function EdgeLayerHost({ worldWidth, worldHeight, mode, washes, edges, activeCluster }, ref) {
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
        washes={washes}
        edges={edges}
        activeCluster={activeCluster}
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
 * 드래그 이동 프레임 동안 `Animated.Value.setValue`만 호출해 비트맵 재할당 0바이트 · 0-리렌더 60fps를 유지해요.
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
                  opacity: 0.2,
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

/**
 * KICK 2.0 1:1 리빙 스테이지예요.
 * - 별자리 모드: 중앙 통합 히어로 태양 1개 + 최대 6개 일체형 위성 주얼 캡슐 + 경계 없는 수채화 성운
 * - 은하('전체') 모드: 최대 6개 비례 주제 행성 + 교차 다리 리본
 * - 빈 배경 스와이프는 시트 스크롤을 막지 않고, 노드를 잡았을 때만 1손 0-리렌더 60fps 드래그를 실행해요.
 */
function KineticNebulaStage({
  source,
  mode,
  graph,
  heroTag,
  previousHeroTag,
  topicPlanets,
  matchedTags,
  onScrollLockChange,
  onPromoteTag,
  onSelectPlanet,
}: {
  source: HashtagGraphSource;
  mode: KickStageMode;
  graph: readonly TagNode[];
  heroTag?: string;
  previousHeroTag?: string;
  topicPlanets: readonly TopicPlanet[];
  matchedTags?: ReadonlySet<string>;
  onScrollLockChange: (locked: boolean) => void;
  onPromoteTag: (tag: string) => void;
  onSelectPlanet: (planet: TopicPlanet) => void;
}) {
  const { colors } = useThemeColors();
  const edgeLayerRef = useRef<EdgeLayerHostHandle>(null);
  const activeEdgePoolRef = useRef<ActiveEdgePoolHandle>(null);

  const [stageWidth, setStageWidth] = useState(0);
  const [offsetsByContext, setOffsetsByContext] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});

  const activeNodeTouchRef = useRef<string | null>(null);
  const livePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const nodeVisualHandlesRef = useRef<Map<string, NodeVisualHandle>>(new Map());
  const pendingEdgeHideRafRef = useRef<number | null>(null);

  const offsetContextKey =
    mode === 'galaxy' ? `kick2-galaxy:${source}` : `kick2-constellation:${source}:${heroTag ?? ''}`;
  const nodeOffsets = offsetsByContext[offsetContextKey] ?? EMPTY_NODE_OFFSETS;
  const hasCustomOffsets = Object.keys(nodeOffsets).length > 0;

  // 1) 별자리 기본 레이아웃
  const baseConstellation = useMemo(() => {
    if (mode !== 'constellation' || stageWidth <= 0) return null;
    return layoutGoldenConstellation(graph, {
      width: stageWidth,
      height: STAGE_HEIGHT,
      heroTag,
      previousHeroTag,
      maxSatellites: MAX_STAGE_SATELLITES,
      heroRadius: 38,
      satelliteShape: 'jewel-capsule',
    });
  }, [graph, heroTag, mode, previousHeroTag, stageWidth]);

  // 2) '전체' 주제 행성 은하 기본 레이아웃
  const baseGalaxy = useMemo(() => {
    if (mode !== 'galaxy' || stageWidth <= 0) return null;
    return layoutTopicPlanets(topicPlanets, {
      width: stageWidth,
      height: STAGE_HEIGHT,
      minRadius: 30,
      maxRadius: 40,
      gap: 22,
      padX: 18,
      padY: 18,
      maxEdges: 7,
    });
  }, [mode, stageWidth, topicPlanets]);

  // 3) 드래그 커밋 좌표 반영 (히어로·캡슐·행성별 정확한 padX/padY로 0.000px 점프 방지)
  const constellationPadMap = useMemo(() => {
    const map = new Map<string, { padX: number; padY: number }>();
    if (!baseConstellation) return map;
    for (const node of baseConstellation.nodes) {
      map.set(node.tag, {
        padX: node.boxWidth / 2 + 8,
        padY: node.boxHeight / 2 + 8,
      });
    }
    return map;
  }, [baseConstellation]);

  const committedConstellation = useMemo(() => {
    if (!baseConstellation) return null;
    const applied = applyNodePositionOverrides(
      baseConstellation.nodes,
      baseConstellation.edges,
      nodeOffsets,
      stageWidth,
      STAGE_HEIGHT,
      constellationPadMap,
    );
    return {
      nodes: applied.nodes as GoldenConstellationNode[],
      edges: applied.edges,
      washes: baseConstellation.washes,
      heroCluster: baseConstellation.hero?.cluster ?? 0,
    };
  }, [baseConstellation, constellationPadMap, nodeOffsets, stageWidth]);

  const committedGalaxy = useMemo(() => {
    if (!baseGalaxy) return null;
    const nextPlanets: PositionedTopicPlanet[] = baseGalaxy.planets.map((planet) => {
      const key = planetNodeKey(planet.clusterId);
      const custom = nodeOffsets[key];
      if (!custom) return planet;
      const clamped = clampNodePosition(custom.x, custom.y, {
        worldWidth: stageWidth,
        worldHeight: STAGE_HEIGHT,
        labelWidth: planet.radius * 2,
        radius: planet.radius,
        padX: planet.radius + 12,
        padY: planet.radius + 12,
      });
      return clamped.x === planet.x && clamped.y === planet.y
        ? planet
        : { ...planet, x: clamped.x, y: clamped.y };
    });
    const byCluster = new Map(nextPlanets.map((p) => [p.clusterId, p]));
    const nextEdges: PositionedTagEdge[] = baseGalaxy.edges.flatMap((edge) => {
      const s = byCluster.get(edge.sourceClusterId);
      const t = byCluster.get(edge.targetClusterId);
      if (!s || !t) return [];
      return [
        {
          key: edge.key,
          source: planetNodeKey(edge.sourceClusterId),
          target: planetNodeKey(edge.targetClusterId),
          weight: edge.weight,
          kind: 'cooccurrence',
          x1: s.x,
          y1: s.y,
          x2: t.x,
          y2: t.y,
          active: true,
          backbone: true,
          sameCluster: false,
          focusDepth: 1,
        },
      ];
    });
    return {
      planets: nextPlanets,
      edges: nextEdges,
      washes: baseGalaxy.washes,
    };
  }, [baseGalaxy, nodeOffsets, stageWidth]);

  const stageEdges = useMemo<readonly PositionedTagEdge[]>(() => {
    if (mode === 'galaxy') return committedGalaxy?.edges ?? [];
    return committedConstellation?.edges ?? [];
  }, [committedConstellation, committedGalaxy, mode]);

  const stageWashes = useMemo<readonly AmbientNebulaWash[]>(() => {
    if (mode === 'galaxy') return committedGalaxy?.washes ?? [];
    return committedConstellation?.washes ?? [];
  }, [committedConstellation, committedGalaxy, mode]);

  const activeCluster =
    mode === 'constellation' ? committedConstellation?.heroCluster : undefined;

  // 인접 간선 및 노드 색상을 미리 인덱싱해 드래그 시작 시 O(1) 조회로 써요.
  const incidentEdgesById = useMemo(() => {
    const map = new Map<string, { peerId: string; isSemantic: boolean }[]>();
    for (const edge of stageEdges) {
      const isSemantic = edge.kind === 'semantic';
      const sList = map.get(edge.source) ?? [];
      sList.push({ peerId: edge.target, isSemantic });
      map.set(edge.source, sList);
      const tList = map.get(edge.target) ?? [];
      tList.push({ peerId: edge.source, isSemantic });
      map.set(edge.target, tList);
    }
    return map;
  }, [stageEdges]);
  const incidentEdgesRef = useRef(incidentEdgesById);

  const accentColorById = useMemo(() => {
    const map = new Map<string, string>();
    if (mode === 'galaxy' && committedGalaxy) {
      for (const planet of committedGalaxy.planets) {
        const style = CLUSTER_STYLES[Math.abs(planet.clusterId) % CLUSTER_STYLES.length];
        map.set(planetNodeKey(planet.clusterId), colors[style.accentKey]);
      }
    } else if (committedConstellation) {
      for (const node of committedConstellation.nodes) {
        const style = CLUSTER_STYLES[Math.abs(node.cluster) % CLUSTER_STYLES.length];
        map.set(node.tag, colors[style.accentKey]);
      }
    }
    return map;
  }, [colors, committedConstellation, committedGalaxy, mode]);
  const accentColorByIdRef = useRef(accentColorById);

  useEffect(() => {
    incidentEdgesRef.current = incidentEdgesById;
    accentColorByIdRef.current = accentColorById;
  }, [accentColorById, incidentEdgesById]);

  useEffect(() => {
    const nextPositions = new Map<string, { x: number; y: number }>();
    if (mode === 'galaxy' && committedGalaxy) {
      for (const planet of committedGalaxy.planets) {
        nextPositions.set(planetNodeKey(planet.clusterId), { x: planet.x, y: planet.y });
      }
    } else if (committedConstellation) {
      for (const node of committedConstellation.nodes) {
        nextPositions.set(node.tag, { x: node.x, y: node.y });
      }
    }
    livePositionsRef.current = nextPositions;
  }, [committedConstellation, committedGalaxy, mode]);

  // 드롭 직후 정적 SVG 곡선이 새 좌표로 커밋된 다음 프레임에 액티브 드래그 선을 숨겨 깜빡임 0프레임을 보장해요.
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
  }, [committedConstellation, committedGalaxy]);

  useEffect(() => {
    return () => {
      if (pendingEdgeHideRafRef.current !== null) {
        cancelAnimationFrame(pendingEdgeHideRafRef.current);
        pendingEdgeHideRafRef.current = null;
      }
      onScrollLockChange(false);
    };
  }, [onScrollLockChange]);

  const registerNodeVisual = useCallback((id: string, handle: NodeVisualHandle | null) => {
    if (handle) nodeVisualHandlesRef.current.set(id, handle);
    else nodeVisualHandlesRef.current.delete(id);
  }, []);

  const getNodePosition = useCallback(
    (id: string, fallback: { x: number; y: number }) => livePositionsRef.current.get(id) ?? fallback,
    [],
  );

  const getIncidentPeers = useCallback((id: string): IncidentPeer[] => {
    const entries = incidentEdgesRef.current.get(id) ?? [];
    const peers: IncidentPeer[] = [];
    for (const entry of entries) {
      const pos = livePositionsRef.current.get(entry.peerId);
      if (pos) {
        peers.push({ id: entry.peerId, x: pos.x, y: pos.y, isSemantic: entry.isSemantic });
      }
      if (peers.length >= MAX_ACTIVE_DRAG_EDGES) break;
    }
    return peers;
  }, []);

  const handleNodeTouchStart = useCallback(
    (id: string) => {
      activeNodeTouchRef.current = id;
      onScrollLockChange(true);
    },
    [onScrollLockChange],
  );

  const handleNodeDragStart = useCallback(
    (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => {
      livePositionsRef.current.set(id, { x, y });
      const accent = accentColorByIdRef.current.get(id) ?? colors.primary;
      activeEdgePoolRef.current?.begin(x, y, peers, accent);
      edgeLayerRef.current?.setHiddenTag(id);

      const highlighted = new Set<string>([id, ...peers.map((p) => p.id)]);
      for (const [nodeId, handle] of nodeVisualHandlesRef.current.entries()) {
        handle.setDragDim(highlighted.has(nodeId) ? 1 : 0.36);
        handle.setDragReticle(nodeId === id ? 1 : 0);
      }
    },
    [colors.primary],
  );

  const handleNodeDragMove = useCallback(
    (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => {
      livePositionsRef.current.set(id, { x, y });
      activeEdgePoolRef.current?.update(x, y, peers);
    },
    [],
  );

  const handleNodeDragEnd = useCallback(
    (id: string, finalPos: { x: number; y: number } | null) => {
      if (activeNodeTouchRef.current === id) {
        activeNodeTouchRef.current = null;
      }
      onScrollLockChange(false);

      for (const handle of nodeVisualHandlesRef.current.values()) {
        handle.setDragDim(1);
        handle.setDragReticle(0);
      }

      edgeLayerRef.current?.setHiddenTag(null);

      if (finalPos) {
        livePositionsRef.current.set(id, finalPos);
        let didChange = false;
        setOffsetsByContext((prev) => {
          const current = prev[offsetContextKey]?.[id];
          if (current && current.x === finalPos.x && current.y === finalPos.y) {
            return prev;
          }
          didChange = true;
          return {
            ...prev,
            [offsetContextKey]: {
              ...(prev[offsetContextKey] ?? {}),
              [id]: finalPos,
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
    [offsetContextKey, onScrollLockChange],
  );

  const handleResetOffsets = useCallback(() => {
    setOffsetsByContext((prev) => {
      if (!(offsetContextKey in prev)) return prev;
      const next = { ...prev };
      delete next[offsetContextKey];
      return next;
    });
  }, [offsetContextKey]);

  return (
    <View
      className="relative overflow-hidden rounded-2xl border border-border bg-muted dark:bg-background"
      style={{ height: STAGE_HEIGHT }}
      accessibilityLabel={
        mode === 'galaxy' ? '주제별 해시태그 은하 지도' : '해시태그 별자리 스테이지'
      }
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        setStageWidth((prev) => (prev === w ? prev : w));
      }}
    >
      {stageWidth > 0 ? (
        <View style={{ position: 'relative', width: stageWidth, height: STAGE_HEIGHT }}>
          {/* 1~2층: 경계 없는 수채화 성운 + 미세 별빛 + 곡선 베지어 리본 (드래그 중 0-리렌더 동결) */}
          <EdgeLayerHost
            ref={edgeLayerRef}
            worldWidth={stageWidth}
            worldHeight={STAGE_HEIGHT}
            mode={mode}
            washes={stageWashes}
            edges={stageEdges}
            activeCluster={activeCluster}
          />

          {/* 2b층: 드래그 중인 노드의 글로우 연결선 (0-리렌더 GPU 변환 풀) */}
          <ActiveDragEdgePool ref={activeEdgePoolRef} />

          {/* 3층: 별자리 모드(히어로 태양 + 주얼 캡슐) 또는 은하 모드(주제 행성) */}
          {mode === 'galaxy' && committedGalaxy
            ? committedGalaxy.planets.map((planet) => {
                const style = CLUSTER_STYLES[Math.abs(planet.clusterId) % CLUSTER_STYLES.length];
                const isSearchMatch = matchedTags
                  ? planet.tags.some((t) => matchedTags.has(t))
                  : true;
                return (
                  <DraggableTopicPlanet
                    key={planetNodeKey(planet.clusterId)}
                    planet={planet}
                    style={style}
                    baseOpacity={matchedTags ? (isSearchMatch ? 1 : 0.28) : 1}
                    stageWidth={stageWidth}
                    stageHeight={STAGE_HEIGHT}
                    getNodePosition={getNodePosition}
                    getIncidentPeers={getIncidentPeers}
                    registerVisual={registerNodeVisual}
                    onTouchStart={handleNodeTouchStart}
                    onDragStart={handleNodeDragStart}
                    onDragMove={handleNodeDragMove}
                    onDragEnd={handleNodeDragEnd}
                    onSelectPlanet={onSelectPlanet}
                  />
                );
              })
            : committedConstellation
              ? committedConstellation.nodes.map((node) => {
                  const style = CLUSTER_STYLES[Math.abs(node.cluster) % CLUSTER_STYLES.length];
                  const isSearchMatch = Boolean(matchedTags?.has(node.tag));
                  const baseOpacity = matchedTags
                    ? isSearchMatch || node.role === 'hero'
                      ? 1
                      : 0.28
                    : 1;

                  if (node.role === 'hero') {
                    return (
                      <DraggableHeroSun
                        key={`hero-${node.tag}`}
                        node={node}
                        style={style}
                        baseOpacity={baseOpacity}
                        stageWidth={stageWidth}
                        stageHeight={STAGE_HEIGHT}
                        getNodePosition={getNodePosition}
                        getIncidentPeers={getIncidentPeers}
                        registerVisual={registerNodeVisual}
                        onTouchStart={handleNodeTouchStart}
                        onDragStart={handleNodeDragStart}
                        onDragMove={handleNodeDragMove}
                        onDragEnd={handleNodeDragEnd}
                        onPressTag={onPromoteTag}
                      />
                    );
                  }

                  return (
                    <DraggableJewelCapsule
                      key={`sat-${node.tag}`}
                      node={node}
                      style={style}
                      baseOpacity={baseOpacity}
                      isSearchMatch={isSearchMatch}
                      stageWidth={stageWidth}
                      stageHeight={STAGE_HEIGHT}
                      getNodePosition={getNodePosition}
                      getIncidentPeers={getIncidentPeers}
                      registerVisual={registerNodeVisual}
                      onTouchStart={handleNodeTouchStart}
                      onDragStart={handleNodeDragStart}
                      onDragMove={handleNodeDragMove}
                      onDragEnd={handleNodeDragEnd}
                      onPressTag={onPromoteTag}
                    />
                  );
                })
              : null}
        </View>
      ) : null}

      {/* 사용자가 노드를 직접 옮겼을 때만 우상단에 조용히 나타나는 위치 초기화 버튼 (평소 크롬 0개) */}
      {hasCustomOffsets ? (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', top: 10, right: 10, zIndex: 40 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="옮긴 위치 초기화"
            onPress={handleResetOffsets}
            className="h-9 w-9 items-center justify-center rounded-full border border-border bg-card/95 shadow-sm shadow-black/10 active:opacity-80 dark:bg-muted/95"
          >
            <Icon as={RotateCcwIcon} size={15} className="text-foreground" />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

type StageNodeDragProps = {
  id: string;
  x: number;
  y: number;
  boxW: number;
  boxH: number;
  padX: number;
  padY: number;
  posX: Animated.Value;
  posY: Animated.Value;
  dragScale: Animated.Value;
  stageWidth: number;
  stageHeight: number;
  getNodePosition: (id: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (id: string) => IncidentPeer[];
  onTouchStart: (id: string) => void;
  onDragStart: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (id: string, finalPos: { x: number; y: number } | null) => void;
  onTap: () => void;
};

/**
 * 실기기 1손 터치 드래그와 탭을 0-리렌더로 처리해요.
 * - `NODE_DRAG_SLOP = 8` 임계값과 정확한 per-node `padX/padY`로 0.000px 드롭 정합성을 보장해요.
 */
function createStageNodeDragController(initial: StageNodeDragProps) {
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
      const startPos = latest.getNodePosition(latest.id, { x: latest.x, y: latest.y });
      gesture.startX = startPos.x;
      gesture.startY = startPos.y;
      gesture.didDrag = false;
      gesture.lastPos = null;
      gesture.peers = latest.getIncidentPeers(latest.id);
      latest.onTouchStart(latest.id);
    },
    onPanResponderMove: (e, g) => {
      if (getActiveTouchCount(e, g) >= 2) {
        const finalPos = gesture.didDrag ? gesture.lastPos : null;
        gesture.didDrag = false;
        gesture.lastPos = null;
        latest.dragScale.setValue(1);
        latest.onDragEnd(latest.id, finalPos);
        return;
      }
      const update = resolveNodeDragUpdate(
        { x: gesture.startX, y: gesture.startY },
        { dx: g.dx, dy: g.dy },
        1,
        gesture.didDrag,
        {
          worldWidth: latest.stageWidth,
          worldHeight: latest.stageHeight,
          labelWidth: latest.boxW,
          radius: latest.boxH / 2,
          padX: latest.padX,
          padY: latest.padY,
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
        latest.onDragStart(latest.id, x, y, gesture.peers);
      } else {
        latest.onDragMove(latest.id, x, y, gesture.peers);
      }
    },
    onPanResponderRelease: () => {
      const wasTap = !gesture.didDrag;
      const finalPos = gesture.didDrag ? gesture.lastPos : null;
      gesture.didDrag = false;
      gesture.lastPos = null;
      latest.dragScale.setValue(1);
      latest.onDragEnd(latest.id, finalPos);
      if (wasTap) latest.onTap();
    },
    onPanResponderTerminate: () => {
      const finalPos = gesture.didDrag ? gesture.lastPos : null;
      gesture.didDrag = false;
      gesture.lastPos = null;
      latest.dragScale.setValue(1);
      latest.onDragEnd(latest.id, finalPos);
    },
  });

  return {
    panHandlers: panResponder.panHandlers,
    sync(next: StageNodeDragProps) {
      latest = next;
    },
  };
}

/**
 * 중앙 통합 히어로 태양 노드:
 * - `#태그`와 `N건`을 도넛 내부에 품어 매달린 알약 라벨 없이 단일 주얼 오브로 읽혀요.
 * - 자체 캐시 고정 짝수 `<Svg>` + 네이티브 `Animated.Value`로 드래그 중 리렌더 0회 · 비트맵 재할당 0바이트.
 */
const DraggableHeroSun = memo(function DraggableHeroSun({
  node,
  style,
  baseOpacity,
  stageWidth,
  stageHeight,
  getNodePosition,
  getIncidentPeers,
  registerVisual,
  onTouchStart,
  onDragStart,
  onDragMove,
  onDragEnd,
  onPressTag,
}: {
  node: GoldenConstellationNode;
  style: (typeof CLUSTER_STYLES)[number];
  baseOpacity: number;
  stageWidth: number;
  stageHeight: number;
  getNodePosition: (id: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (id: string) => IncidentPeer[];
  registerVisual: (id: string, handle: NodeVisualHandle | null) => void;
  onTouchStart: (id: string) => void;
  onDragStart: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (id: string, finalPos: { x: number; y: number } | null) => void;
  onPressTag: (tag: string) => void;
}) {
  const { colors, dark } = useThemeColors();
  const breakdown = useMemo(() => computeDomainArcBreakdown(node.items), [node.items]);

  const boxSize = node.boxWidth; // 짝수 고정 (96px)
  const center = boxSize / 2;
  const coreR = node.radius; // 38
  const ringR = coreR + 1.5; // 39.5
  const haloR = coreR + 7; // 45
  const padX = boxSize / 2 + 8;
  const padY = boxSize / 2 + 8;

  const [motion] = useState(() => {
    const posX = new Animated.Value(node.x - boxSize / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const posY = new Animated.Value(node.y - boxSize / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const dragScale = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragDimOpacity = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragReticleOpacity = new Animated.Value(0, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    return { posX, posY, dragScale, dragDimOpacity, dragReticleOpacity };
  });

  const handleTap = useCallback(() => onPressTag(node.tag), [node.tag, onPressTag]);

  const [dragController] = useState(() =>
    createStageNodeDragController({
      id: node.tag,
      x: node.x,
      y: node.y,
      boxW: boxSize,
      boxH: boxSize,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    }),
  );

  useLayoutEffect(() => {
    motion.posX.setValue(node.x - boxSize / 2);
    motion.posY.setValue(node.y - boxSize / 2);
  }, [boxSize, motion.posX, motion.posY, node.x, node.y]);

  useEffect(() => {
    registerVisual(node.tag, {
      setDragDim: (v: number) => motion.dragDimOpacity.setValue(v),
      setDragReticle: (v: number) => motion.dragReticleOpacity.setValue(v),
    });
    return () => registerVisual(node.tag, null);
  }, [motion.dragDimOpacity, motion.dragReticleOpacity, node.tag, registerVisual]);

  useEffect(() => {
    dragController.sync({
      id: node.tag,
      x: node.x,
      y: node.y,
      boxW: boxSize,
      boxH: boxSize,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    });
  }, [
    boxSize,
    dragController,
    getIncidentPeers,
    getNodePosition,
    handleTap,
    motion.dragScale,
    motion.posX,
    motion.posY,
    node.tag,
    node.x,
    node.y,
    onDragEnd,
    onDragMove,
    onDragStart,
    onTouchStart,
    padX,
    padY,
    stageHeight,
    stageWidth,
  ]);

  const accentColor = colors[style.accentKey];
  const softColor = colors[style.softKey];
  const coreFill = dark ? colors.muted : colors.card;
  const trackStroke = dark ? colors.border : colors.muted;
  const domainColor = (kind: 'event' | 'task' | 'document') =>
    kind === 'document' ? colors.idea : kind === 'task' ? colors.task : colors.event;

  const diamondY = center - ringR - 5.5;
  const diamondSize = 3.8;
  const webInteractiveStyle =
    Platform.OS === 'web'
      ? ({ cursor: 'grab', touchAction: 'none', userSelect: 'none' } as unknown as Record<
          string,
          string
        >)
      : undefined;

  return (
    <Animated.View
      collapsable={false}
      pointerEvents="box-only"
      accessibilityRole="button"
      accessibilityLabel={`중심 해시태그 ${node.tag}, 총 ${node.items.length}건`}
      accessibilityState={{ selected: true }}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: boxSize,
        height: boxSize,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 30,
        opacity: motion.dragDimOpacity,
        transform: [
          { translateX: motion.posX },
          { translateY: motion.posY },
          { scale: motion.dragScale },
        ],
        ...webInteractiveStyle,
      }}
      {...dragController.panHandlers}
    >
      {/* 드래그 활성 점선 레티클 (SVG 밖 네이티브 오퍼시티 토글) */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 1,
          top: 1,
          width: boxSize - 2,
          height: boxSize - 2,
          borderRadius: (boxSize - 2) / 2,
          borderWidth: 1.5,
          borderStyle: 'dashed',
          borderColor: accentColor,
          opacity: motion.dragReticleOpacity,
        }}
      />

      <View
        pointerEvents="none"
        style={{
          width: boxSize,
          height: boxSize,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: baseOpacity,
        }}
      >
        <Svg
          width={boxSize}
          height={boxSize}
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <G>
            {/* 은은한 태양 코로나 링 */}
            <Circle
              cx={center}
              cy={center}
              r={haloR}
              fill={breakdown.isCrossDomain ? colors.primarySoft : softColor}
              fillOpacity={dark ? 0.45 : 0.72}
              stroke={breakdown.isCrossDomain ? colors.primary : accentColor}
              strokeWidth={1.15}
              strokeOpacity={dark ? 0.48 : 0.34}
            />
            {/* 도자기/다크글래스 코어 */}
            <Circle cx={center} cy={center} r={coreR} fill={coreFill} />
            {/* 미세 내부 워시 */}
            <Circle
              cx={center}
              cy={center}
              r={coreR - 3.5}
              fill={softColor}
              fillOpacity={dark ? 0.24 : 0.28}
            />
            {/* 도메인 링 베이스 트랙 */}
            <Circle
              cx={center}
              cy={center}
              r={ringR}
              fill="none"
              stroke={trackStroke}
              strokeWidth={4.5}
            />
            {/* 3색 비례 Dual-Arc */}
            {breakdown.segments.length === 1 ? (
              <Circle
                cx={center}
                cy={center}
                r={ringR}
                fill="none"
                stroke={domainColor(breakdown.segments[0].kind)}
                strokeWidth={4.5}
              />
            ) : (
              breakdown.segments.map((seg) => {
                const arcD = buildSvgArcPath(center, center, ringR, seg.startDeg, seg.endDeg);
                if (!arcD) return null;
                return (
                  <Path
                    key={`hero-arc-${seg.kind}`}
                    d={arcD}
                    fill="none"
                    stroke={domainColor(seg.kind)}
                    strokeWidth={4.5}
                    strokeLinecap="round"
                  />
                );
              })
            )}
            {/* 12시 교차 도메인 다이아몬드 */}
            {breakdown.isCrossDomain ? (
              <Path
                d={`M ${center} ${diamondY - diamondSize} L ${center + diamondSize} ${diamondY} L ${center} ${diamondY + diamondSize} L ${center - diamondSize} ${diamondY} Z`}
                fill={colors.primary}
                stroke={coreFill}
                strokeWidth={1.4}
              />
            ) : null}
          </G>
        </Svg>

        {/* 코어 내부 통합 타이포그래피 (매달린 알약 0개) */}
        <View
          pointerEvents="none"
          className="items-center justify-center px-2"
          style={{ maxWidth: coreR * 1.78 }}
        >
          <Text
            numberOfLines={1}
            className="text-center text-[13px] font-bold tracking-tight text-foreground"
          >
            {node.tag}
          </Text>
          <Text className="text-center text-[11px] font-semibold tabular-nums text-muted-foreground">
            {node.items.length}건
          </Text>
        </View>
      </View>
    </Animated.View>
  );
});

/**
 * 일체형 위성 주얼 캡슐 노드:
 * - 왼쪽 `22×22` 미니 Dual-Arc `<Svg>` + `#태그` + 건수를 하나의 36px 알약에 통합해
 *   구 UI의 버섯형(원+매달린 라벨) 충돌을 100% 없앴어요.
 * - `hitSlop` 포함 48dp 터치 영역 + 0-리렌더 60fps 1손 드래그.
 */
const DraggableJewelCapsule = memo(function DraggableJewelCapsule({
  node,
  style,
  baseOpacity,
  isSearchMatch,
  stageWidth,
  stageHeight,
  getNodePosition,
  getIncidentPeers,
  registerVisual,
  onTouchStart,
  onDragStart,
  onDragMove,
  onDragEnd,
  onPressTag,
}: {
  node: GoldenConstellationNode;
  style: (typeof CLUSTER_STYLES)[number];
  baseOpacity: number;
  isSearchMatch: boolean;
  stageWidth: number;
  stageHeight: number;
  getNodePosition: (id: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (id: string) => IncidentPeer[];
  registerVisual: (id: string, handle: NodeVisualHandle | null) => void;
  onTouchStart: (id: string) => void;
  onDragStart: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (id: string, finalPos: { x: number; y: number } | null) => void;
  onPressTag: (tag: string) => void;
}) {
  const { colors, dark } = useThemeColors();
  // 22x22 초소형 링에서는 gapDeg=30으로 라운드 캡 겹침을 방지해요.
  const breakdown = useMemo(
    () => computeDomainArcBreakdown(node.items, { gapDeg: 30, minSweep: 24 }),
    [node.items],
  );

  const boxW = node.boxWidth;
  const boxH = node.boxHeight; // 36
  const padX = boxW / 2 + 8;
  const padY = boxH / 2 + 8;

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
    return { posX, posY, dragScale, dragDimOpacity, dragReticleOpacity };
  });

  const handleTap = useCallback(() => onPressTag(node.tag), [node.tag, onPressTag]);

  const [dragController] = useState(() =>
    createStageNodeDragController({
      id: node.tag,
      x: node.x,
      y: node.y,
      boxW,
      boxH,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    }),
  );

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
      id: node.tag,
      x: node.x,
      y: node.y,
      boxW,
      boxH,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    });
  }, [
    boxH,
    boxW,
    dragController,
    getIncidentPeers,
    getNodePosition,
    handleTap,
    motion.dragScale,
    motion.posX,
    motion.posY,
    node.tag,
    node.x,
    node.y,
    onDragEnd,
    onDragMove,
    onDragStart,
    onTouchStart,
    padX,
    padY,
    stageHeight,
    stageWidth,
  ]);

  const accentColor = colors[style.accentKey];
  const coreFill = dark ? colors.muted : colors.card;
  const trackStroke = dark ? colors.border : colors.muted;
  const domainColor = (kind: 'event' | 'task' | 'document') =>
    kind === 'document' ? colors.idea : kind === 'task' ? colors.task : colors.event;

  const isSemantic = node.linkKind === 'semantic';
  const borderColor = isSearchMatch
    ? colors.primary
    : node.isCrossTopicBridge
      ? accentColor
      : isSemantic
        ? colors.ai
        : colors.border;

  const webInteractiveStyle =
    Platform.OS === 'web'
      ? ({ cursor: 'grab', touchAction: 'none', userSelect: 'none' } as unknown as Record<
          string,
          string
        >)
      : undefined;

  return (
    <Animated.View
      collapsable={false}
      pointerEvents="box-only"
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`연결 태그 ${node.tag}, ${node.items.length}건`}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: boxW,
        height: boxH,
        zIndex: 20,
        opacity: motion.dragDimOpacity,
        transform: [
          { translateX: motion.posX },
          { translateY: motion.posY },
          { scale: motion.dragScale },
        ],
        ...webInteractiveStyle,
      }}
      {...dragController.panHandlers}
    >
      {/* 드래그 활성 점선 레티클 */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: -3,
          top: -3,
          width: boxW + 6,
          height: boxH + 6,
          borderRadius: (boxH + 6) / 2,
          borderWidth: 1.5,
          borderStyle: 'dashed',
          borderColor: accentColor,
          opacity: motion.dragReticleOpacity,
        }}
      />

      <View
        pointerEvents="none"
        className="h-full w-full flex-row items-center gap-1.5 rounded-full bg-card pl-2 pr-2.5 shadow-sm shadow-black/5 dark:bg-muted"
        style={{
          opacity: baseOpacity,
          borderWidth: node.isCrossTopicBridge || isSearchMatch ? 1.4 : 1,
          borderStyle: isSemantic && !isSearchMatch ? 'dashed' : 'solid',
          borderColor,
        }}
      >
        {/* 고정 22x22 미니 Dual-Arc 주얼 */}
        <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
          <Svg width={22} height={22} pointerEvents="none">
            <Circle cx={11} cy={11} r={8.2} fill={coreFill} />
            <Circle
              cx={11}
              cy={11}
              r={8.2}
              fill="none"
              stroke={trackStroke}
              strokeWidth={2.5}
            />
            {breakdown.segments.length === 1 ? (
              <Circle
                cx={11}
                cy={11}
                r={8.2}
                fill="none"
                stroke={domainColor(breakdown.segments[0].kind)}
                strokeWidth={2.5}
              />
            ) : (
              breakdown.segments.map((seg) => {
                const arcD = buildSvgArcPath(11, 11, 8.2, seg.startDeg, seg.endDeg);
                if (!arcD) return null;
                return (
                  <Path
                    key={`sat-arc-${seg.kind}`}
                    d={arcD}
                    fill="none"
                    stroke={domainColor(seg.kind)}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                );
              })
            )}
            {node.isCrossTopicBridge ? (
              <Circle cx={11} cy={11} r={2.8} fill={accentColor} />
            ) : breakdown.isCrossDomain ? (
              <Circle cx={11} cy={11} r={2.5} fill={colors.primary} />
            ) : null}
          </Svg>
        </View>

        <Text
          numberOfLines={1}
          className="flex-1 text-xs font-semibold text-foreground"
        >
          {node.tag}
        </Text>
        <Text className="text-[11px] font-bold tabular-nums text-muted-foreground">
          {node.items.length}
        </Text>
      </View>
    </Animated.View>
  );
});

const PLANET_PREVIEW_ANGLES = [-0.55, 2.15, 0.72] as const;

/**
 * '전체' 은하 뷰의 주제 행성 노드:
 * - 주제명과 중복 제거 항목 수를 행성 안에 통합하고, 주변에 2~3개의 작은 위성 점으로 하위 태그를 암시해요.
 * - 탭하면 해당 주제의 별자리로 펼쳐지고, 1손으로 0-리렌더 60fps 드래그할 수 있어요.
 */
const DraggableTopicPlanet = memo(function DraggableTopicPlanet({
  planet,
  style,
  baseOpacity,
  stageWidth,
  stageHeight,
  getNodePosition,
  getIncidentPeers,
  registerVisual,
  onTouchStart,
  onDragStart,
  onDragMove,
  onDragEnd,
  onSelectPlanet,
}: {
  planet: PositionedTopicPlanet;
  style: (typeof CLUSTER_STYLES)[number];
  baseOpacity: number;
  stageWidth: number;
  stageHeight: number;
  getNodePosition: (id: string, fallback: { x: number; y: number }) => { x: number; y: number };
  getIncidentPeers: (id: string) => IncidentPeer[];
  registerVisual: (id: string, handle: NodeVisualHandle | null) => void;
  onTouchStart: (id: string) => void;
  onDragStart: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragMove: (id: string, x: number, y: number, peers: readonly IncidentPeer[]) => void;
  onDragEnd: (id: string, finalPos: { x: number; y: number } | null) => void;
  onSelectPlanet: (planet: TopicPlanet) => void;
}) {
  const { colors, dark } = useThemeColors();
  const nodeId = planetNodeKey(planet.clusterId);
  const coreR = planet.radius;
  const ringR = coreR + 1.5;
  const boxSize = evenCeil((coreR + 12) * 2);
  const center = boxSize / 2;
  const padX = coreR + 12;
  const padY = coreR + 12;

  const [motion] = useState(() => {
    const posX = new Animated.Value(planet.x - boxSize / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const posY = new Animated.Value(planet.y - boxSize / 2, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    const dragScale = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragDimOpacity = new Animated.Value(1, { useNativeDriver: USE_NATIVE_GESTURE_DRIVER });
    const dragReticleOpacity = new Animated.Value(0, {
      useNativeDriver: USE_NATIVE_GESTURE_DRIVER,
    });
    return { posX, posY, dragScale, dragDimOpacity, dragReticleOpacity };
  });

  const handleTap = useCallback(() => onSelectPlanet(planet), [onSelectPlanet, planet]);

  const [dragController] = useState(() =>
    createStageNodeDragController({
      id: nodeId,
      x: planet.x,
      y: planet.y,
      boxW: boxSize,
      boxH: boxSize,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    }),
  );

  useLayoutEffect(() => {
    motion.posX.setValue(planet.x - boxSize / 2);
    motion.posY.setValue(planet.y - boxSize / 2);
  }, [boxSize, motion.posX, motion.posY, planet.x, planet.y]);

  useEffect(() => {
    registerVisual(nodeId, {
      setDragDim: (v: number) => motion.dragDimOpacity.setValue(v),
      setDragReticle: (v: number) => motion.dragReticleOpacity.setValue(v),
    });
    return () => registerVisual(nodeId, null);
  }, [motion.dragDimOpacity, motion.dragReticleOpacity, nodeId, registerVisual]);

  useEffect(() => {
    dragController.sync({
      id: nodeId,
      x: planet.x,
      y: planet.y,
      boxW: boxSize,
      boxH: boxSize,
      padX,
      padY,
      posX: motion.posX,
      posY: motion.posY,
      dragScale: motion.dragScale,
      stageWidth,
      stageHeight,
      getNodePosition,
      getIncidentPeers,
      onTouchStart,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTap: handleTap,
    });
  }, [
    boxSize,
    dragController,
    getIncidentPeers,
    getNodePosition,
    handleTap,
    motion.dragScale,
    motion.posX,
    motion.posY,
    nodeId,
    onDragEnd,
    onDragMove,
    onDragStart,
    onTouchStart,
    padX,
    padY,
    planet.x,
    planet.y,
    stageHeight,
    stageWidth,
  ]);

  const accentColor = colors[style.accentKey];
  const softColor = colors[style.softKey];
  const coreFill = dark ? colors.muted : colors.card;
  const trackStroke = dark ? colors.border : colors.muted;
  const domainColor = (kind: 'event' | 'task' | 'document') =>
    kind === 'document' ? colors.idea : kind === 'task' ? colors.task : colors.event;

  const previewCount = Math.min(3, Math.max(1, planet.tagCount - 1));
  const orbitR = coreR + 8.5;
  const diamondY = center - ringR - 5.2;
  const diamondSize = 3.4;

  const webInteractiveStyle =
    Platform.OS === 'web'
      ? ({ cursor: 'grab', touchAction: 'none', userSelect: 'none' } as unknown as Record<
          string,
          string
        >)
      : undefined;

  return (
    <Animated.View
      collapsable={false}
      pointerEvents="box-only"
      accessibilityRole="button"
      accessibilityLabel={`주제 ${planet.label}, 태그 ${planet.tagCount}개, ${planet.itemCount}건`}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: boxSize,
        height: boxSize,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 25,
        opacity: motion.dragDimOpacity,
        transform: [
          { translateX: motion.posX },
          { translateY: motion.posY },
          { scale: motion.dragScale },
        ],
        ...webInteractiveStyle,
      }}
      {...dragController.panHandlers}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 2,
          top: 2,
          width: boxSize - 4,
          height: boxSize - 4,
          borderRadius: (boxSize - 4) / 2,
          borderWidth: 1.5,
          borderStyle: 'dashed',
          borderColor: accentColor,
          opacity: motion.dragReticleOpacity,
        }}
      />

      <View
        pointerEvents="none"
        style={{
          width: boxSize,
          height: boxSize,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: baseOpacity,
        }}
      >
        <Svg
          width={boxSize}
          height={boxSize}
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <G>
            {/* 은은한 행성 오라 */}
            <Circle
              cx={center}
              cy={center}
              r={coreR + 5.5}
              fill={softColor}
              fillOpacity={dark ? 0.36 : 0.65}
            />
            <Circle cx={center} cy={center} r={coreR} fill={coreFill} />
            <Circle
              cx={center}
              cy={center}
              r={coreR - 3}
              fill={softColor}
              fillOpacity={dark ? 0.22 : 0.28}
            />
            <Circle
              cx={center}
              cy={center}
              r={ringR}
              fill="none"
              stroke={trackStroke}
              strokeWidth={3.8}
            />
            {planet.breakdown.segments.length === 1 ? (
              <Circle
                cx={center}
                cy={center}
                r={ringR}
                fill="none"
                stroke={domainColor(planet.breakdown.segments[0].kind)}
                strokeWidth={3.8}
              />
            ) : (
              planet.breakdown.segments.map((seg) => {
                const arcD = buildSvgArcPath(center, center, ringR, seg.startDeg, seg.endDeg);
                if (!arcD) return null;
                return (
                  <Path
                    key={`planet-arc-${seg.kind}`}
                    d={arcD}
                    fill="none"
                    stroke={domainColor(seg.kind)}
                    strokeWidth={3.8}
                    strokeLinecap="round"
                  />
                );
              })
            )}
            {/* 하위 태그를 암시하는 작은 궤도 위성 점 2~3개 */}
            {PLANET_PREVIEW_ANGLES.slice(0, previewCount).map((angle, idx) => (
              <Circle
                key={`orbit-dot-${idx}`}
                cx={Math.round((center + Math.cos(angle) * orbitR) * 10) / 10}
                cy={Math.round((center + Math.sin(angle) * orbitR) * 10) / 10}
                r={2.5}
                fill={accentColor}
                fillOpacity={dark ? 0.85 : 0.72}
              />
            ))}
            {planet.breakdown.isCrossDomain ? (
              <Path
                d={`M ${center} ${diamondY - diamondSize} L ${center + diamondSize} ${diamondY} L ${center} ${diamondY + diamondSize} L ${center - diamondSize} ${diamondY} Z`}
                fill={colors.primary}
                stroke={coreFill}
                strokeWidth={1.3}
              />
            ) : null}
          </G>
        </Svg>

        <View
          pointerEvents="none"
          className="items-center justify-center px-1.5"
          style={{ maxWidth: coreR * 1.76 }}
        >
          <Text
            numberOfLines={1}
            className="text-center text-xs font-bold tracking-tight text-foreground"
          >
            {planet.label}
          </Text>
          <Text className="text-center text-[11px] font-semibold tabular-nums text-muted-foreground">
            {planet.itemCount}건
          </Text>
        </View>
      </View>
    </Animated.View>
  );
});
