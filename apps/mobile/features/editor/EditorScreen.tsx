import {
  type CalendarEvent,
  type Document,
  normalizeHashtagList,
  type Template,
} from '@noteapp/shared';
import { Icon, palette, SaveStatus, SegmentTabs, Text } from '@noteapp/ui';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import {
  CalendarPlusIcon,
  EyeIcon,
  HashIcon,
  ImageIcon,
  MicIcon,
  PaperclipIcon,
  PencilIcon,
  ShareIcon,
  Redo2Icon,
  SparklesIcon,
  Undo2Icon,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
} from '@/features/calendar';
import { EditorDictationBar, isSttAvailable } from '@/features/stt';
import { listTagCategories } from '@/lib/tag-categories';

import {
  fileUrl,
  filesAvailable,
  listEditedDocuments,
  listEventsForSlash,
  openDocument,
  type Photo,
  saveDocument,
} from './data';
import { moveCursor, readCursor } from './cursor';
import { FormatBar } from './FormatBar';
import { longDate, savedTime, writingMethod } from './format';
import {
  firstSlot,
  insertLineAfter,
  lastFilledLine,
  lineText,
  photoSlot,
  replaceLine,
  slotLabel,
} from './blocks';
import {
  applyLineFormat,
  formatAtCursor,
  type LineFormat,
  lineFormatOf,
  linePrefix,
} from './markdown';
import { fileLine } from './paper';
import { PaperSheet } from './PaperSheet';
import { PhotoTray } from './PhotoTray';
import { Preview } from './Preview';
import { StudyLogView } from './StudyLogView';
import { isEmptyStudyLog, parseStudyLog, studyWeek } from './studylog';
import { BlogPrepView } from './BlogPrepView';
import { BlogReaderView } from './BlogReaderView';
import { StudyWeekView } from './StudyWeekView';
import { WorkWeekView } from './WorkWeekView';
import { WorkLogView } from './WorkLogView';
import { isEmptyWorkLog, parseWorkLog, workWeek } from './worklog';
import { DocumentTagSheet } from './DocumentTagSheet';
import { ExportSheet } from './ExportSheet';
import { FieldSheet, type FieldTarget } from './FieldSheet';
import { buildSlashItems, findSlashQuery, type SlashItem } from './slash';
import { SlashMenu } from './SlashMenu';
import { type ChangeKind, type Snapshot, useEditHistory } from './useEditHistory';
import { usePaper } from './usePaper';
import { dDayLabel, logDay, studyInfo } from './study';

/** 학습일지 양식 id. 번호, D-day, 복습 연결을 이 양식에서만 보여줘요. */
const STUDY_LOG = 'study-log';
const WORK_LOG = 'work-log';

/** 편집기: 상자 없는 흰 바탕, 상단바 양식 이름, 제목 아래 상태 칩, 키보드 위 서식 막대 */
export function EditorScreen() {
  const { id, templateId, seed } = useLocalSearchParams<{
    id: string;
    templateId?: string;
    seed?: string;
  }>();
  const insets = useSafeAreaInsets();

  const [status, setStatus] = useState<'loading' | 'missing' | 'ready'>('loading');
  const [doc, setDoc] = useState<Document | null>(null);
  const [template, setTemplate] = useState<Template>();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [bodyFocused, setBodyFocused] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [previewing, setPreviewing] = useState(false);
  // 업무일지, 학습일지 「한눈에」 보기. md를 읽어서 칸마다 다른 모양으로 보여줘요(WorkLogView, StudyLogView).
  const [glance, setGlance] = useState(false);
  // 학습일지 「이번 주」 보기. glance가 켜져 있을 때만 써요.
  const [weekly, setWeekly] = useState(false);
  // 미리보기에서 커서를 옮길 줄과, 마지막으로 누른 줄
  const [previewFocus, setPreviewFocus] = useState<number | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  // 상단바 오른쪽 버튼 줄의 너비. 양식 이름이 길면 남은 자리까지만 보여주고 말줄임해요.
  const [headerRightWidth, setHeaderRightWidth] = useState(0);
  const { width: screenWidth } = useWindowDimensions();
  // 날짜, 사람, 장소 칸을 채우는 시트의 대상 칸
  const [fieldTarget, setFieldTarget] = useState<FieldTarget | null>(null);
  // 내보내기 시트 (.md 파일, 폴더 저장, 블로그용 글, 텍스트 공유)
  const [exporting, setExporting] = useState(false);
  // 문서 해시태그 편집 시트 및 자동추출 상태
  const [tagging, setTagging] = useState(false);
  const [autoTagging, setAutoTagging] = useState(false);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  // 학습일지면 같은 양식으로 쓴 일지들 (번호, D-day, 복습할 일지를 찾는 데 써요)
  const [studyDocs, setStudyDocs] = useState<Document[]>([]);
  const bodyRef = useRef<TextInputInstance>(null);
  const history = useEditHistory();

  useEffect(() => {
    let alive = true;
    openDocument(id, templateId, seed).then((result) => {
      if (!alive) return;
      if (!result) return setStatus('missing');
      setDoc(result.document);
      if (seed) setDirty(true);
      setTemplate(result.template);
      // 양식으로 쓴 문서는 모두 꾸민 모양(미리보기)으로 먼저 열어요. 마크다운은 연필 버튼으로 봐요.
      // 사진 위주 양식(format: photo)은 사진이 중심이라 사진함도 처음부터 열어 둬요.
      setPreviewing(Boolean(result.template));
      // 업무일지, 학습일지는 쓴 내용이 있으면 「한눈에」 보기로 먼저 열어요. 빈 양식이면 쓰기부터요.
      const opened = result.document.body;
      setWeekly(false);
      setGlance(
        (result.template?.id === WORK_LOG && !isEmptyWorkLog(parseWorkLog(opened))) ||
          (result.template?.id === STUDY_LOG && !isEmptyStudyLog(parseStudyLog(opened))),
      );
      setTrayOpen(result.template?.format === 'photo');
      const end = result.document.body.length;
      setSelection({ start: end, end });
      setStatus('ready');
    });
    listEventsForSlash().then((list) => alive && setEvents(list));
    return () => {
      alive = false;
    };
  }, [id, templateId, seed]);

  useEffect(() => {
    if (doc && dirty) void saveDocument(doc);
  }, [doc, dirty]);

  // 연구논문 문서의 논문 PDF (붙이기, 열기, 초록과 서론 뽑기)
  const paper = usePaper((update) => {
    if (doc) history.remember({ title: doc.title, body: doc.body }, 'block');
    setDoc((d) => d && { ...d, body: update(d.body), updatedAt: new Date().toISOString() });
    setDirty(true);
    setSavedAt(null);
  });
  const isResearch = template?.category === 'research';
  const isStudyLog = template?.id === STUDY_LOG;
  const isWorkLog = template?.id === WORK_LOG;
  const logTemplate = isStudyLog || isWorkLog ? template?.id : null;
  // 블로그(맛집, 여행 같은 주제 블로그 포함)는 「발행 준비」 보기가 있어요.
  const isBlog = template?.category === 'blog';

  // 같은 양식의 다른 일지들. 학습일지 정보(D-day, 복습)와 「이번 주」 보기가 써요.
  useEffect(() => {
    if (!logTemplate) return;
    let alive = true;
    listEditedDocuments().then(
      (list) => alive && setStudyDocs(list.filter((d) => d.templateId === logTemplate)),
    );
    return () => {
      alive = false;
    };
  }, [logTemplate]);

  /** 되돌리기, 다시 하기로 꺼낸 모습을 문서에 넣어요. 이건 기록에 다시 남기지 않아요. */
  function restore(snapshot: Snapshot | null) {
    if (!snapshot) return;
    setDoc((d) => d && { ...d, ...snapshot, updatedAt: new Date().toISOString() });
    setDirty(true);
    setSavedAt(null);
  }
  const undo = () => doc && restore(history.undo({ title: doc.title, body: doc.body }));
  const redo = () => doc && restore(history.redo({ title: doc.title, body: doc.body }));

  // 웹: Ctrl(맥은 Cmd)+Z 되돌리기, Ctrl+Shift+Z 또는 Ctrl+Y 다시 하기.
  // 브라우저 입력칸의 원래 되돌리기는 화면 상태와 어긋나서 막고 우리 기록을 써요.
  // 늘 최신 문서로 되돌리게, 그릴 때마다 다시 붙여요(가벼운 일이에요).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redo();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (status !== 'ready' || !doc) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <Text className="text-sm text-muted-foreground">
          {status === 'loading' ? '불러오는 중' : '문서를 찾지 못했어요'}
        </Text>
      </View>
    );
  }

  // 학습일지 번호, 시험 D-day, 1일, 3일, 7일 전 복습할 일지
  const study = isStudyLog ? studyInfo(doc, studyDocs) : null;
  // 이번 주 학습일지. 보고 있는 일지는 저장 전 내용(doc)으로 바꿔 넣어요.
  // 이번 주 일지들. 보고 있는 일지는 저장 전 내용(doc)으로 바꿔 넣어요.
  const weekDocs =
    logTemplate && weekly
      ? [doc, ...studyDocs.filter((d) => d.id !== doc.id)].map((d) => ({
          id: d.id,
          day: logDay(d),
          body: d.body,
          updatedAt: d.updatedAt,
        }))
      : null;
  const week = weekDocs && isStudyLog ? studyWeek(weekDocs, logDay(doc)) : null;
  const workWeekData = weekDocs && isWorkLog ? workWeek(weekDocs, logDay(doc)) : null;

  function edit(patch: Partial<Pick<Document, 'title' | 'body' | 'tags'>>, kind?: ChangeKind) {
    if (doc && ('title' in patch || 'body' in patch)) {
      history.remember(
        { title: doc.title, body: doc.body },
        kind ?? ('title' in patch ? 'title' : 'body'),
      );
    }
    setDoc((d) => {
      if (!d) return d;
      const next: Document = { ...d, ...patch, updatedAt: new Date().toISOString() };
      if ('tags' in patch && (!patch.tags || patch.tags.length === 0)) {
        delete next.tags;
      }
      return next;
    });
    setDirty(true);
    setSavedAt(null);
  }

  /** 날짜, 사람, 장소 시트에서 고른 값을 그 칸에 넣어요. */
  function fillField(value: string) {
    if (!doc || !fieldTarget) return;
    edit(
      { body: replaceLine(doc.body, fieldTarget.line, `- ${fieldTarget.label}: ${value}`) },
      'block',
    );
    setFieldTarget(null);
  }

  // 문서에서 앞으로 할 일정을 찾아 캘린더에 넣는 화면(AI 초안)으로 가요. 지금 쓴 내용을 먼저 저장해요.
  async function pullSchedules() {
    if (!doc) return;
    await saveNow();
    router.push({ pathname: '/draft', params: { documentId: doc.id } });
  }

  async function saveNow() {
    if (!doc) return;
    await saveDocument(doc);
    setDirty(true);
    setSavedAt(new Date());
  }

  /** 로컬 규칙(제목, 마크다운 본문, 선호 태그, 코퍼스 빈도)으로 해시태그를 추출해 DB에 반영해요. */
  async function handleAutoExtractTags(): Promise<string> {
    if (!doc || autoTagging) return '';
    setAutoTagging(true);
    setTagNotice(null);
    try {
      const [categories, allDocs] = await Promise.all([
        listTagCategories().catch(() => []),
        listEditedDocuments().catch(() => []),
      ]);
      const preferredTags = normalizeHashtagList(categories.flatMap((c) => c.tags));
      const corpusFreq = buildCorpusFrequency(
        allDocs.map((d) => ({
          title: `${d.title} ${cleanDocumentBodyExcerpt(d.body, 320, d.templateId === doc.templateId ? template : undefined)}`,
          tags: d.tags,
        })),
      );
      const result = extractDocumentAutoHashtags(doc, {
        template,
        templateTags: template?.tags,
        preferredTags,
        corpusFreq,
        corpusDocCount: allDocs.length,
      });
      const nextTags = normalizeHashtagList(result.mergedTags);
      const currentTags = normalizeHashtagList(doc.tags);
      const currentSet = new Set(currentTags);
      const nextSet = new Set(nextTags);
      const added = nextTags.filter((tag) => !currentSet.has(tag));
      const removed = currentTags.filter((tag) => !nextSet.has(tag));

      if (added.length > 0 || removed.length > 0) {
        const updatedDoc: Document = {
          ...doc,
          tags: nextTags,
          updatedAt: new Date().toISOString(),
        };
        setDoc(updatedDoc);
        await saveDocument(updatedDoc);
        setDirty(false);
        setSavedAt(new Date());
        const message =
          removed.length > 0 && added.length > 0
            ? `해시태그 ${added.length}개를 추가하고 불필요한 태그 ${removed.length}개를 정리했어요`
            : removed.length > 0
              ? `불필요한 해시태그 ${removed.length}개를 정리했어요`
              : `해시태그 ${added.length}개를 자동 추출해 저장했어요`;
        setTagNotice(message);
        return message;
      }

      const message =
        result.extractedTags.length === 0
          ? '제목이나 본문 내용이 부족해 해시태그를 추출하지 못했어요'
          : '이미 적절한 해시태그가 모두 반영되어 있어요';
      setTagNotice(message);
      return message;
    } catch {
      const message = '해시태그 자동추출 중 오류가 발생했어요';
      setTagNotice(message);
      return message;
    } finally {
      setAutoTagging(false);
    }
  }

  function format(kind: LineFormat) {
    if (!doc) return;
    if (previewing) return addPreviewLine(kind);
    const next = applyLineFormat(doc.body, selection.start, kind);
    edit({ body: next.body }, 'block');
    setSelection({ start: next.start, end: next.end });
    requestAnimationFrame(() => {
      bodyRef.current?.focus();
      moveCursor(bodyRef.current, next.start, next.end);
    });
  }

  /** 미리보기에서 서식 버튼: 마지막으로 누른 줄 아래(없으면 맨 끝)에 그 서식의 빈 줄을 넣고 커서를 둬요. */
  function addPreviewLine(kind: LineFormat) {
    if (!doc) return;
    const after = activeLine ?? lastFilledLine(doc.body);
    const body = insertLineAfter(doc.body, after, linePrefix(kind, lineText(doc.body, after)));
    edit({ body }, 'block');
    setActiveLine(after + 1);
    setPreviewFocus(after + 1);
  }

  function insert(text: string, from = selection.start) {
    if (!doc) return;
    const body = doc.body.slice(0, from) + text + doc.body.slice(selection.end);
    const cursor = from + text.length;
    edit({ body }, 'block');
    setSelection({ start: cursor, end: cursor });
    requestAnimationFrame(() => {
      bodyRef.current?.focus();
      moveCursor(bodyRef.current, cursor);
    });
  }

  /** 빠른 받아쓰기 결과를 본문에 넣어요(편집: 커서 위치, 미리보기: 마지막 줄 아래). */
  function insertDictated(text: string) {
    if (!doc || !text.trim()) return;
    if (previewing) {
      const after = activeLine ?? lastFilledLine(doc.body);
      edit({ body: insertLineAfter(doc.body, after, text) }, 'block');
      setActiveLine(after + 1);
      return;
    }
    const before = doc.body[selection.start - 1];
    const pad = before && !/\s/.test(before) ? ' ' : '';
    insert(`${pad}${text}`);
  }

  /**
   * 사진함에서 고른 사진을 본문에 `![사진](file:<id>)` 한 줄로 넣어요.
   * 미리보기: 누른 사진 자리 줄이 있으면 그 줄을 사진으로 바꾸고, 아무 줄도 안 눌렀으면 첫 사진 자리부터 채워요.
   * 사진 자리가 없으면 마지막으로 누른 줄 아래, '## 사진', '## 대표 사진' 칸, 맨 끝 순서예요.
   * 편집: 커서 자리에 한 줄로.
   */
  function insertPhoto(photo: Photo) {
    if (!doc) return;
    const line = fileLine('사진', photo.id);
    if (previewing) {
      const lines = doc.body.split('\n');
      const slot =
        activeLine === null
          ? firstSlot(doc.body)
          : slotLabel(lines[activeLine]) !== null
            ? activeLine
            : null;
      if (slot !== null) {
        const name = slotLabel(lines[slot]) || '사진';
        edit({ body: replaceLine(doc.body, slot, fileLine(name, photo.id)) }, 'block');
        // 누른 자리를 채웠으면 다음 사진은 그 아래에 붙어 옆으로 넘겨 보는 묶음이 돼요.
        // 누르지 않고 고르면 activeLine이 비어 있어서 다음 사진이 다음 사진 자리로 가요.
        if (activeLine !== null) setActiveLine(slot);
        return;
      }
      const after = activeLine ?? photoSlot(doc.body) ?? lastFilledLine(doc.body);
      edit({ body: insertLineAfter(doc.body, after, line) }, 'block');
      // 다음 사진은 이 사진 바로 아래에 들어가서, 이어진 사진은 옆으로 넘겨 보는 묶음이 돼요.
      setActiveLine(after + 1);
      return;
    }
    const before = doc.body[selection.start - 1];
    const next = doc.body[selection.end];
    const head = before === undefined || before === '\n' ? '' : '\n';
    const tail = next === undefined || next === '\n' ? '' : '\n';
    insert(`${head}${line}${tail}`);
  }

  const slash = bodyFocused ? findSlashQuery(doc.body, selection.start) : null;
  const slashItems = slash ? buildSlashItems(slash.query, events, new Date()) : [];

  function pickSlash(item: SlashItem) {
    if (!slash || item.insert === null) return;
    // 목록 줄(- 일정:, - [ ])은 줄 처음에 있어야 해서, 글 중간에서 고르면 새 줄로 넣어요.
    const midLine = slash.start > 0 && doc?.body[slash.start - 1] !== '\n';
    const text = midLine && item.insert.startsWith('- ') ? `\n${item.insert}` : item.insert;
    insert(text, slash.start);
  }

  function share() {
    if (!doc) return;
    setExporting(true);
  }

  const saveState = savedAt ? 'saved' : dirty ? 'editing' : 'local';
  // 서식 막대에 지금 줄의 서식을 표시해요. 미리보기에서는 마지막으로 누른 줄이에요.
  const activeFormat = previewing
    ? activeLine === null
      ? null
      : (lineFormatOf(lineText(doc.body, activeLine))?.format ?? null)
    : bodyFocused
      ? formatAtCursor(doc.body, selection.start)
      : null;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 44 : 0}
    >
      <Stack.Screen
        options={{
          title: template?.name ?? (doc.templateId === 'markdown' ? '마크다운' : '문서'),
          // 웹 상단바는 오른쪽 버튼 너비를 모르고 제목 폭을 정해서, 긴 양식 이름이 버튼과 겹쳐요.
          // 뒤로 버튼(56)과 오른쪽 버튼 줄을 뺀 자리만큼만 제목을 보여줘요.
          headerTitle: ({ children }) => (
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="text-[17px] font-semibold text-foreground"
              style={{
                maxWidth: Math.max(80, screenWidth - 56 - headerRightWidth - 16),
              }}
            >
              {children}
            </Text>
          ),
          headerRight: () => (
            <View
              className="mr-2 flex-row items-center gap-3"
              onLayout={(e) => setHeaderRightWidth(e.nativeEvent.layout.width + 8)}
            >
              <SaveStatus state={saveState} onPress={() => void saveNow()} />
              {isResearch ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="논문 PDF 붙이기"
                  hitSlop={10}
                  onPress={() => void paper.attach()}
                >
                  <Icon as={PaperclipIcon} size={20} className="text-foreground" />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="문서 해시태그 편집"
                hitSlop={10}
                onPress={() => setTagging(true)}
              >
                <Icon
                  as={HashIcon}
                  size={20}
                  className={doc.tags && doc.tags.length > 0 ? 'text-primary' : 'text-foreground'}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="일정 뽑기"
                hitSlop={10}
                onPress={() => void pullSchedules()}
              >
                <Icon as={CalendarPlusIcon} size={20} className="text-foreground" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={trayOpen ? '사진함 닫기' : '내 사진함 열기'}
                accessibilityState={{ expanded: trayOpen }}
                hitSlop={10}
                onPress={() => setTrayOpen((open) => !open)}
              >
                <Icon
                  as={ImageIcon}
                  size={20}
                  className={trayOpen ? 'text-primary' : 'text-foreground'}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={previewing ? '편집으로 돌아가기' : '미리보기'}
                hitSlop={10}
                onPress={() => {
                  // 「한눈에」 보기 중에 누르면 쓰기 화면으로 돌아가요.
                  setGlance(false);
                  setPreviewing((on) => !on);
                }}
              >
                <Icon
                  as={previewing ? PencilIcon : EyeIcon}
                  size={20}
                  className="text-foreground"
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="공유"
                hitSlop={10}
                onPress={share}
              >
                <Icon as={ShareIcon} size={20} className="text-foreground" />
              </Pressable>
            </View>
          ),
        }}
      />

      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pb-12 pt-5"
        keyboardShouldPersistTaps="handled"
      >
        <TextInput
          value={doc.title}
          onChangeText={(title) => edit({ title })}
          placeholder="제목"
          placeholderTextColor={palette.mutedForeground}
          className="p-0 text-2xl font-bold tracking-tight text-foreground web:outline-none"
        />
        <View className="flex-row flex-wrap items-center gap-2">
          <View className="rounded-full bg-muted px-2.5 py-0.5">
            <Text className="text-xs text-muted-foreground">{longDate(doc.createdAt)}</Text>
          </View>
          <View className="rounded-full bg-muted px-2.5 py-0.5">
            <Text className="text-xs text-muted-foreground">{writingMethod(doc)}</Text>
          </View>
          {study ? (
            <View className="rounded-full bg-primary-soft px-2.5 py-0.5">
              <Text className="text-xs font-semibold text-primary-soft-foreground">
                No. {study.number}
              </Text>
            </View>
          ) : null}
          {study?.dDay != null ? (
            <View className="rounded-full bg-secondary-soft px-2.5 py-0.5">
              <Text className="text-xs font-semibold text-secondary-soft-foreground">
                {dDayLabel(study.dDay)}
              </Text>
            </View>
          ) : null}
          {savedAt ? (
            <Text className="text-xs text-muted-foreground">{savedTime(savedAt)} 저장됨</Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-1.5">
          {(doc.tags ?? []).map((tag) => (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityLabel={`${tag} 해시태그 편집`}
              onPress={() => setTagging(true)}
              className="rounded-full border border-primary/25 bg-primary-soft px-2.5 py-0.5 active:opacity-80"
            >
              <Text className="text-xs font-semibold text-primary-soft-foreground">{tag}</Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="해시태그 추가"
            onPress={() => setTagging(true)}
            className="flex-row items-center gap-1 rounded-full border border-border px-2.5 py-0.5 active:bg-muted"
          >
            <Icon as={HashIcon} size={12} className="text-muted-foreground" />
            <Text className="text-xs font-semibold text-muted-foreground">
              {doc.tags && doc.tags.length > 0 ? '태그 편집' : '태그 추가'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="해시태그 자동추출"
            accessibilityState={{ disabled: autoTagging }}
            disabled={autoTagging}
            onPress={() => void handleAutoExtractTags()}
            className="flex-row items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2.5 py-0.5 active:opacity-80"
          >
            <Icon as={SparklesIcon} size={12} className="text-primary-soft-foreground" />
            <Text className="text-xs font-semibold text-primary-soft-foreground">
              {autoTagging ? '추출 중' : '해시태그 자동추출'}
            </Text>
          </Pressable>
        </View>
        {tagNotice ? (
          <Text accessibilityLiveRegion="polite" className="text-xs font-medium text-primary">
            {tagNotice}
          </Text>
        ) : null}
        <View className="my-1 h-px bg-border" />
        {logTemplate ? (
          <SegmentTabs
            items={['한눈에', '이번 주', '쓰기']}
            active={!glance ? '쓰기' : weekly ? '이번 주' : '한눈에'}
            onChange={(v) => {
              setGlance(v !== '쓰기');
              setWeekly(v === '이번 주');
            }}
          />
        ) : isBlog ? (
          <SegmentTabs
            items={['발행 준비', '미리보기', '쓰기']}
            active={!glance ? '쓰기' : weekly ? '미리보기' : '발행 준비'}
            onChange={(v) => {
              setGlance(v !== '쓰기');
              // 블로그에서는 weekly 자리를 「미리보기」로 써요(두 번째 보기).
              setWeekly(v === '미리보기');
            }}
          />
        ) : null}
        {glance && isBlog && weekly ? (
          <BlogReaderView
            title={doc.title}
            body={doc.body}
            template={template?.defaultContent}
            imageUrl={filesAvailable ? fileUrl : undefined}
            onWrite={() => setGlance(false)}
          />
        ) : glance && isBlog ? (
          <BlogPrepView title={doc.title} body={doc.body} onChange={(body) => edit({ body })} />
        ) : glance && workWeekData ? (
          <WorkWeekView
            week={workWeekData}
            onOpen={(docId) =>
              docId === doc.id
                ? setWeekly(false)
                : router.push({ pathname: '/editor/[id]', params: { id: docId } })
            }
          />
        ) : glance && week ? (
          <StudyWeekView
            week={week}
            onOpen={(docId) =>
              docId === doc.id
                ? setWeekly(false)
                : router.push({ pathname: '/editor/[id]', params: { id: docId } })
            }
          />
        ) : glance && isStudyLog ? (
          <StudyLogView
            body={doc.body}
            dDay={study?.dDay ?? null}
            onWrite={() => setGlance(false)}
          />
        ) : glance ? (
          <WorkLogView
            body={doc.body}
            onChange={(body) => edit({ body })}
            onWrite={() => setGlance(false)}
          />
        ) : previewing ? (
          <Preview
            body={doc.body}
            onChange={(body) => edit({ body })}
            focusLine={previewFocus}
            onFocusLine={setPreviewFocus}
            onActiveLine={setActiveLine}
            onFieldPick={setFieldTarget}
            onSlot={(line) => {
              setActiveLine(line);
              setTrayOpen(true);
            }}
            study={
              study
                ? {
                    reviews: study.reviews,
                    onOpen: (docId) =>
                      router.push({ pathname: '/editor/[id]', params: { id: docId } }),
                  }
                : undefined
            }
            onFile={(fileId, action) => void paper.onFile(fileId, action)}
            imageUrl={filesAvailable ? fileUrl : undefined}
          />
        ) : (
          <TextInput
            ref={bodyRef}
            value={doc.body}
            onChangeText={(body) => {
              // 웹은 글자를 칠 때 onSelectionChange가 안 와서 // 명령이 안 떴어요. 웹만 커서 위치를 직접 읽어요.
              // 앱은 onSelectionChange가 제대로 와서 그대로 둬요.
              const at = readCursor(bodyRef.current);
              if (at !== null) setSelection({ start: at, end: at });
              edit({ body });
            }}
            onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
            onFocus={() => setBodyFocused(true)}
            // 명령 목록을 누르면 본문 칸 포커스가 먼저 빠져요. 바로 닫으면 누른 항목이 안 들어가서 조금 뒤에 닫아요.
            onBlur={() => setTimeout(() => setBodyFocused(false), 250)}
            placeholder="자유롭게 써 보세요. // 를 치면 일정을 넣을 수 있어요."
            placeholderTextColor={palette.mutedForeground}
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            // 웹 입력칸은 내용만큼 늘어나지 않아 안에서 스크롤되고 아래가 비어 보여요. field-sizing으로 늘려요.
            // 글 쓰는 칸이라 브라우저가 그리는 굵은 테두리(outline)는 빼요. 커서로 위치가 보여요.
            className="min-h-[320px] p-0 text-base leading-7 text-foreground web:outline-none web:[field-sizing:content]"
          />
        )}
      </ScrollView>

      {!previewing && slash ? <SlashMenu items={slashItems} onPick={pickSlash} /> : null}

      {trayOpen ? <PhotoTray onClose={() => setTrayOpen(false)} onPick={insertPhoto} /> : null}
      {dictating ? (
        <EditorDictationBar onInsert={insertDictated} onClose={() => setDictating(false)} />
      ) : null}
      {/* 아래에는 서식 막대 한 줄만 둬요. 일정은 본문에 // 를 쳐서, 사진은 위 헤더에서 넣어요. */}
      <View className="bg-card" style={{ paddingBottom: insets.bottom }}>
        <FormatBar
          onFormat={format}
          active={activeFormat}
          showFormats={!previewing && !glance}
          trailing={
            <View className="flex-row">
              <BarIcon
                label="되돌리기 (Ctrl+Z)"
                icon={Undo2Icon}
                disabled={!history.canUndo}
                onPress={undo}
              />
              <BarIcon
                label="다시 하기 (Ctrl+Shift+Z)"
                icon={Redo2Icon}
                disabled={!history.canRedo}
                onPress={redo}
              />
              {Platform.OS !== 'web' && isSttAvailable() ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={dictating ? '받아쓰기 닫기' : '말로 받아쓰기'}
                  accessibilityState={{ expanded: dictating }}
                  onPress={() => setDictating((on) => !on)}
                  className="h-12 w-10 items-center justify-center rounded-md active:bg-muted"
                >
                  <Icon
                    as={MicIcon}
                    size={19}
                    className={dictating ? 'text-primary' : 'text-foreground'}
                  />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI로 초안 만들기"
                onPress={() =>
                  router.push({
                    pathname: '/draft',
                    params: doc.templateId ? { templateId: doc.templateId } : undefined,
                  })
                }
                className="h-12 w-12 items-center justify-center rounded-md active:bg-muted"
              >
                <Icon as={SparklesIcon} size={20} className="text-primary" />
              </Pressable>
            </View>
          }
        />
      </View>
      <DocumentTagSheet
        visible={tagging}
        tags={doc.tags ?? []}
        template={template}
        onChange={(nextTags) => {
          setTagNotice(null);
          edit({ tags: nextTags });
        }}
        onAutoExtract={handleAutoExtractTags}
        autoExtracting={autoTagging}
        onClose={() => setTagging(false)}
      />
      <FieldSheet target={fieldTarget} onDone={fillField} onClose={() => setFieldTarget(null)} />
      <ExportSheet
        visible={exporting}
        document={doc}
        template={template}
        onClose={() => setExporting(false)}
      />
      <PaperSheet
        state={paper.sheet}
        error={paper.error}
        notice={paper.notice}
        upload={paper.upload}
        onApply={paper.apply}
        onClose={paper.close}
      />
    </KeyboardAvoidingView>
  );
}

/** 서식 막대 오른쪽의 작은 아이콘 버튼 (되돌리기, 다시 하기) */
function BarIcon(props: {
  label: string;
  icon: typeof Undo2Icon;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="h-12 w-10 items-center justify-center rounded-md active:bg-muted"
    >
      <Icon
        as={props.icon}
        size={19}
        className={props.disabled ? 'text-muted-foreground/40' : 'text-foreground'}
      />
    </Pressable>
  );
}
