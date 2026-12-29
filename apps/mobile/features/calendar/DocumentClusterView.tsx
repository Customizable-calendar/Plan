import { type Document, templates as sharedTemplates } from '@noteapp/shared';
import { Button, DaySectionTitle, Icon, Text } from '@noteapp/ui';
import {
  CheckIcon,
  ChevronRightIcon,
  FileTextIcon,
  LayersIcon,
  RefreshCwIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { useDataContextVersion } from '@/lib/local-first';

import {
  canNameDocumentClustersWithAi,
  suggestDocumentClusterNamesWithAi,
} from './documentClusterNamingAi';
import {
  clusterDocuments,
  type DocumentClusterGroup,
  type DocumentClusterInput,
  type DocumentClusterSnapshot,
} from './documentClustering';
import {
  clearDocumentClusterSnapshot,
  loadDocumentClusterSnapshot,
  saveDocumentClusterSnapshot,
} from './documentClusterStore';
import { useLocalDocumentEmbeddings } from './embeddingEngine';
import { EmbeddingModelCard } from './EmbeddingModelCard';
import { dayKey } from './model';

const TEMPLATE_BY_ID = new Map(sharedTemplates.map((t) => [t.id, t]));

const CLUSTER_ACCENTS = [
  { dot: 'bg-primary', soft: 'bg-primary-soft', text: 'text-primary-soft-foreground', border: 'border-primary/30' },
  { dot: 'bg-cal-1', soft: 'bg-cal-1-soft', text: 'text-cal-1', border: 'border-cal-1/30' },
  { dot: 'bg-cal-2', soft: 'bg-cal-2-soft', text: 'text-cal-2', border: 'border-cal-2/30' },
  { dot: 'bg-event', soft: 'bg-event-soft', text: 'text-event', border: 'border-event/30' },
  { dot: 'bg-person', soft: 'bg-person-soft', text: 'text-person', border: 'border-person/30' },
  { dot: 'bg-idea', soft: 'bg-idea-soft', text: 'text-idea', border: 'border-idea/30' },
] as const;

/**
 * 해시태그 없이 세션 문서 본문만으로 주제를 묶어 보여주는 화면이에요.
 * - 기본 Tier-0: 0 MB 로컬 3-구역 BM25 + CSLS + Queue Leiden
 * - 로컬 Model2Vec 설치 시 Tier-1: DualView RRF Leiden (문서 전용 ABTT k_pcs=0)
 * - 라이브 UX 보호: Frozen Incremental Assign(기존 문서 이동 0%) + 수동 전체 다시 묶기
 * - 선택적 Tier-2: 팀 AI에 상위 5어 키워드와 대표 제목만 보내 한국어 이름 제안 받기
 */
export function DocumentClusterView({
  documents,
  onOpenDocument,
}: {
  documents: readonly Document[];
  onOpenDocument: (docId: string) => void;
}) {
  const dataContextVersion = useDataContextVersion();
  return (
    <DocumentClusterViewContent
      key={dataContextVersion}
      documents={documents}
      onOpenDocument={onOpenDocument}
    />
  );
}

function DocumentClusterViewContent({
  documents,
  onOpenDocument,
}: {
  documents: readonly Document[];
  onOpenDocument: (docId: string) => void;
}) {
  const [savedSnapshot, setSavedSnapshot] = useState<DocumentClusterSnapshot | null>(null);
  const [snapshotLoaded, setSnapshotLoaded] = useState(false);
  const [reclusterNonce, setReclusterNonce] = useState(0);
  const [selectedClusterId, setSelectedClusterId] = useState<string | undefined>(undefined);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiNaming, setAiNaming] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, string> | null>(null);
  const [aiNotice, setAiNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadDocumentClusterSnapshot().then((snap) => {
      if (!alive) return;
      setSavedSnapshot(snap);
      setSnapshotLoaded(true);
    });
    void canNameDocumentClustersWithAi().then((ok) => {
      if (alive) setAiAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const docInputs = useMemo<DocumentClusterInput[]>(
    () =>
      documents.map((doc) => {
        const template = TEMPLATE_BY_ID.get(doc.templateId);
        return {
          id: doc.id,
          title: doc.title,
          body: doc.body,
          template,
          updatedAt: doc.updatedAt,
          subtitle:
            template?.name ?? (doc.templateId === 'markdown' ? '마크다운 문서' : '세션 문서'),
        };
      }),
    [documents],
  );

  const docById = useMemo(
    () => new Map(documents.map((doc) => [doc.id, doc])),
    [documents],
  );

  const { embeddings, loading: embeddingLoading } = useLocalDocumentEmbeddings(docInputs);

  const denseVectors = useMemo(() => {
    if (!embeddings || embeddings.size < 2) return null;
    const map = new Map<string, Float32Array>();
    for (const [id, entry] of embeddings.entries()) {
      map.set(id, entry.vec);
    }
    return map;
  }, [embeddings]);

  const result = useMemo(() => {
    if (!snapshotLoaded || docInputs.length === 0) return null;
    return clusterDocuments(docInputs, {
      denseVectors,
      previousSnapshot: reclusterNonce > 0 ? null : savedSnapshot,
      forceRecluster: reclusterNonce > 0,
    });
  }, [denseVectors, docInputs, reclusterNonce, savedSnapshot, snapshotLoaded]);

  useEffect(() => {
    if (!snapshotLoaded || !result || docInputs.length === 0) return;
    void saveDocumentClusterSnapshot(result.snapshot);
  }, [docInputs.length, result, snapshotLoaded]);

  const handleFullRecluster = useCallback(() => {
    setAiSuggestions(null);
    setAiNotice(null);
    setSelectedClusterId(undefined);
    setSavedSnapshot(null);
    void clearDocumentClusterSnapshot();
    setReclusterNonce((n) => n + 1);
  }, []);

  const handleRequestAiNames = useCallback(async () => {
    if (aiNaming || !result || result.clusters.length === 0) return;
    setAiNaming(true);
    setAiNotice(null);
    try {
      const names = await suggestDocumentClusterNamesWithAi(result.clusters);
      if (Object.keys(names).length === 0) {
        setAiNotice({ text: '추천할 새 군집 이름이 없어요.', tone: 'ok' });
        return;
      }
      setAiSuggestions(names);
    } catch (err) {
      setAiNotice({
        text: err instanceof Error ? err.message : 'AI 이름 추천을 불러오지 못했어요.',
        tone: 'error',
      });
    } finally {
      setAiNaming(false);
    }
  }, [aiNaming, result]);

  const handleApplyAiNames = useCallback(() => {
    if (!aiSuggestions || !result) return;
    const mergedLabels = {
      ...result.snapshot.customLabels,
      ...aiSuggestions,
    };
    const nextSnapshot: DocumentClusterSnapshot = {
      ...result.snapshot,
      customLabels: mergedLabels,
      centroids: result.snapshot.centroids.map((c) => ({
        ...c,
        label: mergedLabels[c.id] ?? c.label,
      })),
    };
    setSavedSnapshot(nextSnapshot);
    setReclusterNonce(0);
    setAiSuggestions(null);
    setAiNotice({ text: '추천된 군집 이름을 반영했어요.', tone: 'ok' });
    void saveDocumentClusterSnapshot(nextSnapshot);
  }, [aiSuggestions, result]);

  const activeCluster =
    selectedClusterId && result?.clusters.some((c) => c.id === selectedClusterId)
      ? selectedClusterId
      : undefined;

  const clusterIndexById = useMemo(
    () => new Map((result?.clusters ?? []).map((c, idx) => [c.id, idx])),
    [result],
  );

  const visibleClusters = useMemo(() => {
    if (!result) return [];
    return activeCluster
      ? result.clusters.filter((c) => c.id === activeCluster)
      : result.clusters;
  }, [activeCluster, result]);

  if (documents.length === 0) {
    return (
      <View className="items-center gap-3 rounded-xl border border-border bg-card px-5 py-8">
        <View className="h-11 w-11 items-center justify-center rounded-full bg-muted">
          <Icon as={LayersIcon} size={20} className="text-muted-foreground" />
        </View>
        <View className="items-center gap-1">
          <Text className="text-center text-sm font-semibold text-foreground">
            아직 분석할 세션 문서가 없어요
          </Text>
          <Text className="text-center text-xs text-muted-foreground">
            세션 글을 작성하거나 마크다운 파일을 가져오면 해시태그 없이도 본문 주제별로 묶어 드려요.
          </Text>
        </View>
      </View>
    );
  }

  if (!snapshotLoaded || !result) {
    return (
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="문서 주제 묶음을 불러오는 중이에요"
        className="items-center gap-3 rounded-xl border border-border bg-card px-5 py-8"
      >
        <ActivityIndicator size="small" />
        <View className="items-center gap-1">
          <Text className="text-center text-sm font-semibold text-foreground">
            문서 주제 묶음을 준비하고 있어요
          </Text>
          <Text className="text-center text-xs text-muted-foreground">
            저장된 군집 기록을 확인한 뒤 비슷한 주제의 세션 글을 묶어 보여 드려요.
          </Text>
        </View>
      </View>
    );
  }

  const engineLabel =
    result.mode === 'dual_view_rrf'
      ? '이중뷰 분석 (BM25, 로컬 모델)'
      : embeddingLoading
        ? '로컬 모델 계산 중'
        : '로컬 본문 분석 (BM25)';

  return (
    <View className="gap-4">
      <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <View className="rounded-full bg-primary-soft px-2.5 py-1">
            <Text className="text-xs font-bold text-primary-soft-foreground">{engineLabel}</Text>
          </View>
          <Text className="text-xs font-semibold text-muted-foreground">
            주제 묶음 {result.clusters.length}개, 전체 문서 {documents.length}건
            {result.incrementalAddedCount > 0 ? `, 신규 ${result.incrementalAddedCount}건 고정` : ''}
          </Text>
        </View>

        <Text className="text-xs leading-5 text-muted-foreground">
          해시태그 없이 제목과 본문 전체를 분석해 비슷한 주제의 세션 글을 자동으로 묶어요. 기존
          문서는 고정 유지되고, 필요할 때 전체 다시 묶기를 실행할 수 있어요.
        </Text>

        <View className="flex-row flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            hitSlop={4}
            className="min-h-[40px]"
            onPress={handleFullRecluster}
          >
            <View className="flex-row items-center gap-1.5">
              <Icon as={RefreshCwIcon} size={13} className="text-foreground" />
              <Text>전체 다시 묶기</Text>
            </View>
          </Button>
          {aiAvailable && result.clusters.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              hitSlop={4}
              className="min-h-[40px]"
              disabled={aiNaming}
              onPress={() => void handleRequestAiNames()}
            >
              <View className="flex-row items-center gap-1.5">
                <Icon as={SparklesIcon} size={13} className="text-ai" />
                <Text>{aiNaming ? 'AI 이름 만드는 중' : 'AI 이름 추천'}</Text>
              </View>
            </Button>
          ) : null}
        </View>
      </View>

      {aiNotice ? (
        <View className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
          <Text
            className={`flex-1 text-xs font-medium ${aiNotice.tone === 'error' ? 'text-destructive' : 'text-primary'}`}
          >
            {aiNotice.text}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="알림 닫기"
            onPress={() => setAiNotice(null)}
            hitSlop={8}
          >
            <Icon as={XIcon} size={15} className="text-muted-foreground" />
          </Pressable>
        </View>
      ) : null}

      {aiSuggestions ? (
        <View className="gap-2.5 rounded-xl border border-primary/30 bg-primary-soft/40 p-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-1.5">
              <Icon as={SparklesIcon} size={14} className="text-ai" />
              <Text className="text-xs font-bold text-foreground">AI 주제 이름 제안</Text>
            </View>
            <Text className="text-xs text-muted-foreground">
              확인 후 적용해야 저장돼요
            </Text>
          </View>
          <View className="gap-1.5">
            {result.clusters
              .filter((c) => Boolean(aiSuggestions[c.id]))
              .map((c) => (
                <View
                  key={c.id}
                  className="flex-row items-center justify-between gap-2 rounded-lg bg-card px-3 py-2"
                >
                  <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={1}>
                    {c.label}
                  </Text>
                  <Icon as={ChevronRightIcon} size={14} className="text-muted-foreground" />
                  <Text className="flex-1 text-right text-xs font-bold text-foreground" numberOfLines={1}>
                    {aiSuggestions[c.id]}
                  </Text>
                </View>
              ))}
          </View>
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" size="sm" onPress={() => setAiSuggestions(null)}>
              <Text>닫기</Text>
            </Button>
            <Button size="sm" onPress={handleApplyAiNames}>
              <View className="flex-row items-center gap-1">
                <Icon as={CheckIcon} size={13} className="text-primary-foreground" />
                <Text>제안 적용</Text>
              </View>
            </Button>
          </View>
        </View>
      ) : null}

      {result.clusters.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row items-center gap-2 py-0.5"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: activeCluster === undefined }}
            hitSlop={4}
            onPress={() => setSelectedClusterId(undefined)}
            className={`min-h-[38px] items-center justify-center rounded-full border px-3.5 ${
              activeCluster === undefined
                ? 'border-foreground bg-foreground'
                : 'border-border bg-card'
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                activeCluster === undefined ? 'text-background' : 'text-foreground'
              }`}
            >
              전체 묶음 ({result.clusters.length})
            </Text>
          </Pressable>
          {result.clusters.map((cluster, idx) => {
            const isActive = activeCluster === cluster.id;
            const accent = CLUSTER_ACCENTS[idx % CLUSTER_ACCENTS.length];
            return (
              <Pressable
                key={cluster.id}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                hitSlop={4}
                onPress={() => setSelectedClusterId(isActive ? undefined : cluster.id)}
                className={`min-h-[38px] flex-row items-center gap-1.5 rounded-full border px-3.5 ${
                  isActive ? `${accent.soft} ${accent.border}` : 'border-border bg-card'
                }`}
              >
                <View className={`h-2 w-2 rounded-full ${accent.dot}`} />
                <Text
                  className={`text-xs font-semibold ${
                    isActive ? accent.text : 'text-foreground'
                  }`}
                >
                  {cluster.label} ({cluster.docIds.length})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {visibleClusters.length > 0 ? (
        <View className="gap-3">
          <DaySectionTitle label="본문 주제 묶음" count={visibleClusters.length} />
          {visibleClusters.map((cluster, idx) => (
            <ClusterGroupCard
              key={cluster.id}
              cluster={cluster}
              accentIndex={clusterIndexById.get(cluster.id) ?? idx}
              docById={docById}
              onOpenDocument={onOpenDocument}
            />
          ))}
        </View>
      ) : null}

      {!activeCluster && result.standaloneDocs.length > 0 ? (
        <View className="gap-2">
          <DaySectionTitle label="독립 주제 문서" count={result.standaloneDocs.length} />
          <View className="rounded-xl border border-border bg-card px-3.5 py-1">
            {result.standaloneDocs.map((item, idx) => {
              const doc = docById.get(item.medoidDocId);
              if (!doc) return null;
              const template = TEMPLATE_BY_ID.get(doc.templateId);
              const sub =
                template?.name ?? (doc.templateId === 'markdown' ? '마크다운 문서' : '세션 문서');
              return (
                <View key={doc.id}>
                  {idx > 0 ? <View className="h-px bg-border" /> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${doc.title} 문서 열기`}
                    onPress={() => onOpenDocument(doc.id)}
                    className="flex-row items-center gap-3 py-3 active:bg-muted/60"
                  >
                    <View className="h-8 w-8 items-center justify-center rounded-lg bg-idea-soft">
                      <Icon as={FileTextIcon} size={15} className="text-idea" />
                    </View>
                    <View className="flex-1 gap-0.5">
                      <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                        {doc.title}
                      </Text>
                      <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                        {sub}, {dayKey(doc.updatedAt)}
                      </Text>
                    </View>
                    <View className="flex-row items-center gap-1.5">
                      <View className="rounded-full bg-idea-soft px-2 py-0.5">
                        <Text className="text-xs font-bold text-idea">세션 문서</Text>
                      </View>
                      <Icon as={ChevronRightIcon} size={15} className="text-muted-foreground" />
                    </View>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      <EmbeddingModelCard compact />
    </View>
  );
}

function ClusterGroupCard({
  cluster,
  accentIndex,
  docById,
  onOpenDocument,
}: {
  cluster: DocumentClusterGroup;
  accentIndex: number;
  docById: ReadonlyMap<string, Document>;
  onOpenDocument: (docId: string) => void;
}) {
  const accent = CLUSTER_ACCENTS[accentIndex % CLUSTER_ACCENTS.length];
  return (
    <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-1 flex-row items-center gap-2">
          <View className={`h-3 w-3 rounded-full ${accent.dot}`} />
          <Text className="flex-1 text-base font-bold text-foreground" numberOfLines={1}>
            {cluster.label}
          </Text>
        </View>
        <View className={`rounded-full px-2.5 py-0.5 ${accent.soft}`}>
          <Text className={`text-xs font-bold ${accent.text}`}>{cluster.docIds.length}건</Text>
        </View>
      </View>

      {cluster.keywords.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {cluster.keywords.map((kw) => (
            <View
              key={kw}
              className="rounded-full border border-border/70 bg-muted/70 px-2.5 py-1"
            >
              <Text className="text-xs font-medium text-foreground">{kw}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View className="pt-0.5">
        {cluster.docIds.map((docId, idx) => {
          const doc = docById.get(docId);
          if (!doc) return null;
          const isMedoid = docId === cluster.medoidDocId;
          const template = TEMPLATE_BY_ID.get(doc.templateId);
          const sub =
            template?.name ?? (doc.templateId === 'markdown' ? '마크다운 문서' : '세션 문서');
          return (
            <View key={docId}>
              {idx > 0 ? <View className="h-px bg-border" /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${doc.title} 세션 문서 열기`}
                onPress={() => onOpenDocument(docId)}
                className="flex-row items-center gap-3 py-2.5 active:bg-muted/60"
              >
                <View className="h-8 w-8 items-center justify-center rounded-lg bg-idea-soft">
                  <Icon as={FileTextIcon} size={15} className="text-idea" />
                </View>
                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <Text className="flex-1 text-sm font-semibold text-foreground" numberOfLines={1}>
                      {doc.title}
                    </Text>
                    {isMedoid ? (
                      <View className="rounded-full bg-primary-soft px-2 py-0.5">
                        <Text className="text-xs font-bold text-primary-soft-foreground">대표</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                    {sub}, {dayKey(doc.updatedAt)}
                  </Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <View className="rounded-full bg-idea-soft px-2 py-0.5">
                    <Text className="text-xs font-bold text-idea">세션 문서</Text>
                  </View>
                  <Icon as={ChevronRightIcon} size={15} className="text-muted-foreground" />
                </View>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
