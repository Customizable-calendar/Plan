import {
  normalizeHashtagList,
  type Session,
  type Template,
  type TemplateCategory,
} from '@noteapp/shared';
import { DaySectionTitle, Icon, palette, ScrollChips, Text, TreeRow } from '@noteapp/ui';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  FileDownIcon,
  FileTextIcon,
  FileUpIcon,
  FolderIcon,
  FolderOpenIcon,
  HashIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
  HashtagGraphSheet,
  useCalendar,
} from '@/features/calendar';
import { useDataContextVersion } from '@/lib/local-first';
import { importMarkdownFiles } from '@/lib/markdown-io';
import { listTagCategories } from '@/lib/tag-categories';

import { ConfirmDialog } from './ConfirmDialog';
import {
  type DocumentItem,
  deleteDocument,
  listDocuments,
  listDraftSessions,
  listRecentTemplates,
  listTemplates,
  removeDraftSession,
  saveDocumentTags,
} from './data';
import { shortDate } from './format';
import { GROUPS, groupOf } from './groups';
import { BatchMarkdownExportSheet, DocumentActionsSheet } from './MarkdownActionsSheet';
import { NewSessionSheet, type NewSessionWay } from './NewSessionSheet';

const CATEGORIES: { key: string; value: TemplateCategory | undefined; label: string }[] = [
  { key: 'all', value: undefined, label: '전체' },
  { key: 'work', value: 'work', label: '업무일지' },
  { key: 'blog', value: 'blog', label: '블로그' },
  { key: 'meeting', value: 'meeting', label: '회의록' },
  { key: 'research', value: 'research', label: '연구논문' },
];

/** 세션 자료함: 검색 + 분류 칩 + 양식 폴더 트리(TreeRow) + 새 세션 버튼 */
export function SessionsListScreen() {
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<TemplateCategory>();
  const [selectedTag, setSelectedTag] = useState<string>();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<DocumentItem[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [recent, setRecent] = useState<Template[]>([]);
  // 왼쪽 메뉴 「새 세션」은 /sessions?new=<누른 시각>으로 와서 시트를 바로 열어요.
  const { new: openNew } = useLocalSearchParams<{ new?: string }>();
  // 새 문서 시트. draft가 있으면 미완성 세션을 이어 쓰는 중이에요.
  const [choosing, setChoosing] = useState<{ draft?: Session } | null>(openNew ? {} : null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Session[]>([]);
  const [removingDraft, setRemovingDraft] = useState<Session | null>(null);
  const [actionTarget, setActionTarget] = useState<DocumentItem | null>(null);
  const [deleting, setDeleting] = useState<DocumentItem | null>(null);
  const [importing, setImporting] = useState(false);
  const [autoExtracting, setAutoExtracting] = useState(false);
  const [batchExporting, setBatchExporting] = useState(false);
  const [graphView, setGraphView] = useState<'tags' | 'documents' | null>(null);
  const [mdNotice, setMdNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [reload, setReload] = useState(0);
  const dataVersion = useDataContextVersion();
  const calendar = useCalendar();

  useFocusEffect(useCallback(() => setReload((n) => n + 1), []));

  useEffect(() => {
    listTemplates().then(setTemplates);
  }, []);

  useEffect(() => {
    listRecentTemplates()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, [reload, dataVersion]);

  // 세션 화면에 있는 채로 「새 세션」을 또 누르면 값이 바뀌어서 다시 열어요.
  // (렌더 중에 바로 맞추는 방식이라 effect가 필요 없어요)
  const [seenNew, setSeenNew] = useState(openNew);
  if (openNew !== seenNew) {
    setSeenNew(openNew);
    if (openNew) setChoosing({});
  }

  useEffect(() => {
    listDraftSessions()
      .then(setDrafts)
      .catch(() => setDrafts([]));
  }, [reload, dataVersion]);

  useEffect(() => {
    let alive = true;
    listDocuments({ category, query })
      .then((list) => alive && setItems(list))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [category, query, reload, dataVersion]);

  const availableTags = useMemo(() => {
    if (!items) return [];
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const tag of item.document.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([tag]) => tag);
  }, [items]);

  const effectiveTag = selectedTag && availableTags.includes(selectedTag) ? selectedTag : undefined;

  const visibleItems = useMemo(() => {
    if (!items) return null;
    if (!effectiveTag) return items;
    return items.filter((item) => item.document.tags?.includes(effectiveTag));
  }, [effectiveTag, items]);

  // 양식별로 문서를 묶어 폴더 트리로 보여 줘요.
  // 블로그처럼 형식이 여러 개인 분류는 '블로그' 폴더 하나 아래에 형식별 폴더(블로그 글, 사진 포스트)로 넣어요.
  const groups = useMemo(() => {
    if (!visibleItems) return [];
    const map = new Map<string, Folder>();
    for (const item of visibleItems) {
      const template = item.template;
      const isMarkdown = item.document.templateId === 'markdown';
      const id = template?.id ?? (isMarkdown ? 'markdown' : 'other');
      const name = template?.name ?? (isMarkdown ? '마크다운 문서' : '기타 문서');
      const category = groupOf(template);
      if (category) {
        const parent = map.get(category) ?? {
          id: category,
          name: GROUPS[category]?.name ?? name,
          docs: [],
          subs: [],
        };
        let sub = parent.subs?.find((s) => s.id === id);
        if (!sub) {
          sub = { id, name, template, docs: [] };
          parent.subs?.push(sub);
        }
        sub.docs.push(item);
        map.set(category, parent);
        continue;
      }
      const group = map.get(id) ?? { id, name, template, docs: [] };
      group.docs.push(item);
      map.set(id, group);
    }
    return [...map.values()];
  }, [visibleItems]);

  const confirmDelete = async () => {
    if (!deleting) return;
    await deleteDocument(deleting.document.id);
    setDeleting(null);
    setReload((n) => n + 1);
  };

  // 양식을 고르면 새 문서로. 미완성 세션을 이어 쓰는 중이면 그 메모를 문서 본문 씨앗으로 넘겨요.
  const startNew = async (t: Template) => {
    const draft = choosing?.draft;
    setChoosing(null);
    if (!draft) {
      router.push({ pathname: '/editor/[id]', params: { id: 'new', templateId: t.id } });
      return;
    }
    const seed = draft.source?.text ?? draft.title;
    await removeDraftSession(draft.id);
    router.push({ pathname: '/editor/[id]', params: { id: 'new', templateId: t.id, seed } });
  };

  // 양식 말고 다른 시작 방법: AI 초안은 줄글 화면으로, .md는 파일 고르기로 가요.
  const startWith = (way: NewSessionWay) => {
    const draft = choosing?.draft;
    setChoosing(null);
    if (way === 'ai') {
      router.push({
        pathname: '/draft',
        params: draft ? { mode: 'free', draftSessionId: draft.id } : { mode: 'free' },
      });
    } else {
      void handleImportMarkdown();
    }
  };

  const confirmRemoveDraft = async () => {
    if (!removingDraft) return;
    await removeDraftSession(removingDraft.id);
    setRemovingDraft(null);
    setReload((n) => n + 1);
  };

  const handleImportMarkdown = async () => {
    if (importing) return;
    setImporting(true);
    setMdNotice(null);
    try {
      const result = await importMarkdownFiles({ multiple: true });
      if (result.canceled) return;
      if (result.documents.length === 0) {
        const reason = result.skipped[0]?.reason ?? '가져올 수 있는 마크다운 파일이 없어요.';
        setMdNotice({ text: reason, tone: 'error' });
        return;
      }
      setReload((n) => n + 1);
      if (result.documents.length === 1 && result.skipped.length === 0) {
        router.push({ pathname: '/editor/[id]', params: { id: result.documents[0].id } });
        return;
      }
      const skippedText =
        result.skipped.length > 0 ? ` (${result.skipped.length}개는 건너뛰었어요)` : '';
      setMdNotice({
        text: `마크다운 문서 ${result.documents.length}개를 가져왔어요.${skippedText}`,
        tone: 'ok',
      });
    } catch {
      setMdNotice({ text: '마크다운 파일을 가져오지 못했어요. 다시 해 볼까요?', tone: 'error' });
    } finally {
      setImporting(false);
    }
  };

  /** 보이는 세션 글에서 로컬 규칙으로 해시태그를 자동 추출해 DB(docs_documents.tags)에 저장해요. */
  const handleAutoExtractSessionTags = async () => {
    const targets = visibleItems ?? [];
    if (autoExtracting || targets.length === 0) return;
    setAutoExtracting(true);
    setMdNotice(null);
    try {
      const categories = await listTagCategories().catch(() => []);
      const preferredTags = normalizeHashtagList(categories.flatMap((c) => c.tags));
      const corpusDocs = items ?? targets;
      const corpusFreq = buildCorpusFrequency(
        corpusDocs.map(({ document, template }) => ({
          title: `${document.title} ${cleanDocumentBodyExcerpt(document.body, 320, template)}`,
          tags: document.tags,
        })),
      );
      let updatedCount = 0;
      let totalAdded = 0;
      let totalRemoved = 0;
      let anyExtracted = false;

      try {
        for (const { document, template } of targets) {
          const result = extractDocumentAutoHashtags(document, {
            template,
            templateTags: template?.tags,
            preferredTags,
            corpusFreq,
            corpusDocCount: corpusDocs.length,
          });
          if (result.extractedTags.length > 0) anyExtracted = true;
          const nextTags = normalizeHashtagList(result.mergedTags);
          const currentTags = normalizeHashtagList(document.tags);
          const currentSet = new Set(currentTags);
          const nextSet = new Set(nextTags);
          const added = nextTags.filter((tag) => !currentSet.has(tag));
          const removed = currentTags.filter((tag) => !nextSet.has(tag));
          if (added.length > 0 || removed.length > 0) {
            await saveDocumentTags(document, nextTags);
            updatedCount += 1;
            totalAdded += added.length;
            totalRemoved += removed.length;
          }
        }
      } finally {
        if (updatedCount > 0) {
          setReload((n) => n + 1);
        }
      }

      if (updatedCount > 0) {
        const cleanText =
          totalRemoved > 0 && totalAdded > 0
            ? `세션 문서 ${updatedCount}건에 해시태그 ${totalAdded}개를 추가하고 불필요한 태그 ${totalRemoved}개를 정리했어요.`
            : totalRemoved > 0
              ? `세션 문서 ${updatedCount}건에서 불필요한 해시태그 ${totalRemoved}개를 정리했어요.`
              : `세션 문서 ${updatedCount}건에 해시태그 ${totalAdded}개를 자동 추출해 저장했어요.`;
        setMdNotice({
          text: cleanText,
          tone: 'ok',
        });
      } else if (!anyExtracted) {
        setMdNotice({
          text: '제목이나 본문 내용이 부족해 추출할 해시태그가 없어요.',
          tone: 'error',
        });
      } else {
        setMdNotice({
          text: '모든 세션 문서에 이미 적절한 해시태그가 반영되어 있어요.',
          tone: 'ok',
        });
      }
    } catch {
      setMdNotice({
        text: '세션 해시태그 자동추출에 실패했어요. 잠시 후 다시 해 볼까요?',
        tone: 'error',
      });
    } finally {
      setAutoExtracting(false);
    }
  };

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen
        options={{
          title: '세션',
          headerRight: () => (
            <View className="mr-2 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="해시태그 연결망 열기"
                onPress={() => setGraphView('tags')}
                hitSlop={8}
                className="h-8 w-8 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
              >
                <Icon as={HashIcon} size={15} className="text-primary" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="마크다운 파일 가져오기"
                accessibilityState={{ disabled: importing }}
                disabled={importing}
                onPress={() => void handleImportMarkdown()}
                hitSlop={6}
                className="h-8 flex-row items-center gap-1 rounded-full border border-border bg-card px-2.5 active:bg-muted"
              >
                <Icon as={FileUpIcon} size={15} className="text-primary" />
                <Text className="text-xs font-semibold text-foreground">
                  {importing ? '읽는 중' : '.md 가져오기'}
                </Text>
              </Pressable>
              {items && items.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="전체 문서 마크다운으로 내보내기"
                  onPress={() => setBatchExporting(true)}
                  hitSlop={8}
                  className="h-8 w-8 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
                >
                  <Icon as={FileDownIcon} size={15} className="text-foreground" />
                </Pressable>
              ) : null}
            </View>
          ),
        }}
      />

      <View className="gap-3 border-b border-border pb-3 pt-3">
        <View className="mx-5 h-11 flex-row items-center gap-2 rounded-lg bg-muted px-3">
          <Icon as={SearchIcon} size={18} className="text-muted-foreground" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="제목, 내용, 태그로 찾기"
            placeholderTextColor={palette.mutedForeground}
            accessibilityLabel="세션 검색"
            returnKeyType="search"
            className="flex-1 text-base text-foreground"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} accessibilityLabel="검색어 지우기" hitSlop={8}>
              <Icon as={XIcon} size={18} className="text-muted-foreground" />
            </Pressable>
          ) : null}
        </View>

        <ScrollChips
          items={CATEGORIES.map((c) => ({ key: c.key, label: c.label }))}
          active={category ?? 'all'}
          onChange={(k) => setCategory(CATEGORIES.find((c) => c.key === k)?.value)}
        />
        {availableTags.length > 0 ? (
          <ScrollChips
            items={[
              { key: 'all-tags', label: '전체 태그' },
              ...availableTags.map((tag) => ({ key: tag, label: tag })),
            ]}
            active={effectiveTag ?? 'all-tags'}
            onChange={(key) => setSelectedTag(key === 'all-tags' ? undefined : key)}
          />
        ) : null}
      </View>

      {mdNotice ? (
        <View className="mx-5 mt-3 flex-row items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
          <Text
            className={`flex-1 text-sm font-medium ${mdNotice.tone === 'error' ? 'text-destructive' : 'text-primary'}`}
            accessibilityLiveRegion="polite"
          >
            {mdNotice.text}
          </Text>
          <Pressable
            onPress={() => setMdNotice(null)}
            accessibilityRole="button"
            accessibilityLabel="안내 닫기"
            hitSlop={8}
          >
            <Icon as={XIcon} size={16} className="text-muted-foreground" />
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
        keyboardShouldPersistTaps="handled"
      >
        {!category && !query && drafts.length ? (
          <View>
            <DaySectionTitle label="미완성 세션" count={drafts.length} />
            {drafts.map((d, index) => (
              <View key={d.id}>
                {index > 0 ? <View className="h-px bg-border" /> : null}
                <DraftRow
                  session={d}
                  onPick={() => setChoosing({ draft: d })}
                  onRemove={() => setRemovingDraft(d)}
                />
              </View>
            ))}
          </View>
        ) : null}

        {visibleItems === null ? (
          <Text className="py-6 text-center text-sm text-muted-foreground">불러오는 중</Text>
        ) : groups.length === 0 ? (
          <Text className="py-6 text-center text-sm text-muted-foreground">
            {query || category || effectiveTag
              ? '조건에 맞는 문서가 없어요.'
              : '아직 쓴 문서가 없어요.'}
          </Text>
        ) : (
          <View>
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <DaySectionTitle label="자료함" count={visibleItems.length} />
              <View className="flex-row items-center gap-1.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="긴 글 주제 군집 보기"
                  onPress={() => setGraphView('documents')}
                  className="flex-row items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 active:bg-muted"
                >
                  <Icon as={LayersIcon} size={13} className="text-primary" />
                  <Text className="text-xs font-semibold text-foreground">주제 군집</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="해시태그 자동추출"
                  accessibilityState={{ disabled: autoExtracting }}
                  disabled={autoExtracting}
                  onPress={() => void handleAutoExtractSessionTags()}
                  className="flex-row items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-3 py-1 active:opacity-80"
                >
                  <Icon as={SparklesIcon} size={13} className="text-primary-soft-foreground" />
                  <Text className="text-xs font-semibold text-primary-soft-foreground">
                    {autoExtracting ? '추출 중' : '해시태그 자동추출'}
                  </Text>
                </Pressable>
              </View>
            </View>
            {groups.map((group) => (
              <FolderTree
                key={group.id}
                folder={group}
                depth={0}
                collapsed={collapsed}
                onToggle={(id) => setCollapsed((c) => ({ ...c, [id]: !c[id] }))}
                onAdd={startNew}
                onOpen={(item) =>
                  router.push({ pathname: '/editor/[id]', params: { id: item.document.id } })
                }
                onLongPress={setActionTarget}
              />
            ))}
          </View>
        )}
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        onPress={() => setChoosing({})}
        className="absolute right-5 h-14 flex-row items-center gap-2 rounded-full bg-primary px-5 shadow-lg active:opacity-80"
        style={{ bottom: insets.bottom + 16 }}
      >
        <Icon as={PlusIcon} size={20} className="text-primary-foreground" />
        <Text className="text-base font-bold text-primary-foreground">새 세션</Text>
      </Pressable>

      <NewSessionSheet
        visible={choosing !== null}
        templates={templates}
        recent={recent}
        title={choosing?.draft ? '어떤 양식으로 이어 쓸까요?' : undefined}
        onPick={(t) => void startNew(t)}
        onWay={startWith}
        onClose={() => setChoosing(null)}
      />

      <DocumentActionsSheet
        item={actionTarget}
        onClose={() => setActionTarget(null)}
        onDelete={setDeleting}
      />
      <BatchMarkdownExportSheet
        visible={batchExporting}
        items={items ?? []}
        onClose={() => setBatchExporting(false)}
      />
      {graphView ? (
        <HashtagGraphSheet
          events={calendar.events}
          tasks={calendar.tasks}
          initialSource={graphView === 'documents' ? 'sessions' : 'all'}
          initialView={graphView}
          initialTag={effectiveTag}
          onClose={() => setGraphView(null)}
        />
      ) : null}

      <ConfirmDialog
        visible={deleting !== null}
        title="이 문서를 삭제할까요?"
        message={`'${deleting?.document.title ?? ''}' 문서가 목록에서 사라져요. 삭제한 문서는 되돌릴 수 없어요.`}
        confirmLabel="삭제"
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
      <ConfirmDialog
        visible={removingDraft !== null}
        title="미완성 세션을 지울까요?"
        message="이 세션을 만든 메모 원문도 함께 사라져요. 지운 세션은 되돌릴 수 없어요."
        confirmLabel="지우기"
        onConfirm={confirmRemoveDraft}
        onCancel={() => setRemovingDraft(null)}
      />
    </View>
  );
}

/** 자료함 폴더 하나. 형식 폴더(subs)가 있으면 그 아래에, 없으면 문서를 바로 보여줘요. */
interface Folder {
  id: string;
  name: string;
  template?: Template;
  docs: DocumentItem[];
  subs?: Folder[];
}

function folderCount(folder: Folder): number {
  return folder.docs.length + (folder.subs ?? []).reduce((n, s) => n + folderCount(s), 0);
}

function FolderTree(props: {
  folder: Folder;
  depth: number;
  collapsed: Record<string, boolean>;
  onToggle: (id: string) => void;
  onAdd: (template: Template) => void;
  onOpen: (item: DocumentItem) => void;
  onLongPress: (item: DocumentItem) => void;
}) {
  const { folder, depth } = props;
  const expanded = !props.collapsed[folder.id];
  const template = folder.template;
  return (
    <View>
      <TreeRow
        icon={expanded ? FolderOpenIcon : FolderIcon}
        label={folder.name}
        strong={depth === 0}
        depth={depth}
        count={folderCount(folder)}
        expanded={expanded}
        onPress={() => props.onToggle(folder.id)}
        onAdd={template ? () => props.onAdd(template) : undefined}
      />
      {expanded ? (
        <>
          {folder.subs?.map((sub) => (
            <FolderTree key={sub.id} {...props} folder={sub} depth={depth + 1} />
          ))}
          {folder.docs.map((item) => {
            const firstTags = item.document.tags?.slice(0, 2).join(' ');
            const meta = firstTags
              ? `${firstTags} ${shortDate(item.document.updatedAt)}`
              : shortDate(item.document.updatedAt);
            return (
              <TreeRow
                key={item.document.id}
                icon={FileTextIcon}
                label={item.document.title}
                depth={depth + 1}
                meta={meta}
                onPress={() => props.onOpen(item)}
                onLongPress={() => props.onLongPress(item)}
              />
            );
          })}
        </>
      ) : null}
    </View>
  );
}

function DraftRow({
  session,
  onPick,
  onRemove,
}: {
  session: Session;
  onPick: () => void;
  onRemove: () => void;
}) {
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View className="w-1 self-stretch rounded-full bg-primary" />
      <View className="flex-1 gap-0.5">
        <Text className="text-[15px] font-semibold text-foreground" numberOfLines={2}>
          {session.source?.text ?? session.title}
        </Text>
        <Text className="text-xs text-muted-foreground">
          막 쓰기에서, {shortDate(session.createdAt)}
        </Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onPick} className="h-9 justify-center px-2">
        <Text className="text-sm font-bold text-primary">양식 고르기</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="미완성 세션 지우기"
        onPress={onRemove}
        hitSlop={8}
        className="h-9 w-9 items-center justify-center"
      >
        <Icon as={Trash2Icon} size={16} className="text-muted-foreground" />
      </Pressable>
    </View>
  );
}
