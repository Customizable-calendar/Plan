import {
  extractPersonalVocabulary,
  pickCurrentEventTitle,
  pickNearbyEventTitles,
  punctuateSpoken,
  quickEventFromSpeech,
} from '@noteapp/extractor';
import type { CalendarEvent, Card, SpeakerNames, SttNote } from '@noteapp/shared';
import {
  BottomSheet,
  Button,
  cn,
  Icon,
  Input,
  Progress,
  RecordMiniBar,
  RecordPanel,
  Scrim,
  Text,
} from '@noteapp/ui';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  MicIcon,
  Trash2Icon,
} from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { router, useLocalSearchParams } from 'expo-router';

import { listScheduleKeywords } from '@/features/ai-draft';
import { listCalendarEvents } from '@/features/calendar';
import { findCardsFromTranscript, linkCardsToRecording, listCards } from '@/features/cards';
import { listAllDocuments } from '@/lib/documents';
import { listTagCategories } from '@/lib/tag-categories';
import {
  canDrawOverlay,
  hasKeepAlive,
  hasOverlaySupport,
  hasSystemAudio,
  requestOverlayPermission,
  setKeepAliveOverlay,
} from '@/modules/stt-native';

import { canUseAi } from './ai';
import {
  AutoPolishToggle,
  AutoSpeakersToggle,
  CloudToggle,
  DenoiseToggle,
  DesktopImportAudio,
  DesktopRecordings,
  FloatingOverlayToggle,
  ImportAudio,
  KeepAudioToggle,
  LevelBar,
  MicCheck,
  MixedEnglishToggle,
  RecordingList,
  SystemAudioToggle,
  TwoPassToggle,
} from './AudioTools';
import { CLOUD_LABEL } from './cloud';
import { canDenoise } from './denoiser';
import { isDesktopSttAvailable } from './desktop';
import {
  discardLeftover,
  leftoverSeconds,
  MAX_SECONDS,
  prewarmStt,
  setMixedEnglish,
  type SttResult,
  type SttSegment,
} from './engine';
import { REFINE_MODEL_IDS, type SttModel, type SttModelId } from './models';
import { type Mark, NoteView } from './NoteView';
import {
  listSttNotes,
  noteFromResult,
  noteTitle,
  removeSttNote,
  resultOfNote,
  saveSttNote,
} from './notes';
import {
  autoPolishEnabled,
  autoSpeakersEnabled,
  cloudEnabled,
  denoiseEnabled,
  floatingOverlayEnabled,
  keepAudioEnabled,
  listRecordings,
  mixedEnglishEnabled,
  setAutoPolish,
  setAutoSpeakers,
  setCloudPref,
  setDenoise,
  setFloatingOverlayPref,
  setKeepAudio,
  setMixedEnglishPref,
  setSystemAudioPref,
  setTwoPass,
  systemAudioEnabled,
  twoPassEnabled,
} from './recordings';
import { EventLink } from './EventLink';
import { MyWords } from './MyWords';
import { QuickEventSheet } from './QuickEventSheet';
import { SmallButton } from './SmallButton';
import { canFindSpeakers, speakerModelReady } from './speakers';
import type { Found } from './TranscriptAi';
import { useDictation } from './useDictation';
import { confirmDiscard, useLeaveGuard } from './useLeaveGuard';
import { type ModelRow, useModels } from './useModels';
import {
  addWordToPrefs,
  learnWord,
  loadWordPrefs,
  mergeWords,
  saveWordPrefs,
  type WordPrefs,
} from './words';

// 받아쓰기 화면. 디자인 시스템(note-app-design-system)의 녹음 시트, 녹음 노트를 따라요(클로바노트 참고).
// 1) 첫 화면: 말하기 시작, 음성 파일 가져오기, 지난 받아쓰기만 앞에 두고
//    마이크 확인, 원본 남기기, 남긴 녹음, 2단계 보정, 모델은 "설정과 모델"에 접어 둬요.
//    모델이 없으면 추천 모델 하나를 바로 받는 버튼부터 보여요.
// 2) 녹음: 아래 녹음 시트(RecordPanel). 누르면 작은 막대(RecordMiniBar)로 줄어요. 북마크, 메모, 잠시 멈춤
// 3) 다 받아쓰면 녹음 노트(NoteView): 받아쓴 글, 요약, 메모 탭과 재생 막대

const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** 받아쓰기 확인 화면: 모델 받기, 말하기, 받아쓴 글로 카드 찾기 */
export function SttScreen() {
  // 일반 브라우저 웹(아이폰 stage 링크)에는 기기 안 음성 인식도, 모델 파일 저장도 없어요.
  // Electron 데스크탑 앱에서는 메인 프로세스의 로컬 STT를 그대로 써요.
  if (Platform.OS === 'web' && !isDesktopSttAvailable())
    return (
      <View className="flex-1 gap-2 bg-background p-5">
        <Text className="text-[22px] font-bold text-foreground">받아쓰기</Text>
        <Text className="text-[14px] leading-5 text-muted-foreground">
          받아쓰기는 기기 안에서 음성 인식을 돌려서 모바일 앱이나 데스크탑 앱에서만 돼요. 일반
          브라우저 웹에서는 못 써요.
        </Text>
      </View>
    );
  return <SttMain />;
}

function SttMain() {
  const insets = useSafeAreaInsets();
  const { rows, error, download, stop, remove, available } = useModels();
  const [picked, setPicked] = useState<SttModelId | null>(null);

  const model = useMemo(() => {
    const ready = rows.filter((r) => r.downloaded);
    return (ready.find((r) => r.model.id === picked) ?? ready[0])?.model;
  }, [rows, picked]);

  const models = (
    <View>
      <Text className="pb-2 text-[13px] font-bold text-muted-foreground">음성 인식 모델</Text>
      {rows.map((row) => (
        <ModelItem
          key={row.model.id}
          row={row}
          selected={row.model.id === model?.id}
          onSelect={() => setPicked(row.model.id)}
          onDownload={() => download(row.model)}
          onStop={() => stop(row.model)}
          onRemove={() => remove(row.model)}
        />
      ))}
      {error ? <Text className="pt-2 text-[14px] text-destructive">{error}</Text> : null}
    </View>
  );

  // 2단계 정밀 보정 모델: whisper turbo 한국어를 써요.
  const refineRow = useMemo(() => {
    const byPriority = REFINE_MODEL_IDS.map((id) => rows.find((r) => r.model.id === id)).filter(
      (r): r is ModelRow => Boolean(r),
    );
    return (
      byPriority.find((r) => r.downloaded) ??
      rows.find((r) => r.model.id === 'turbo-ko') ??
      byPriority[0]
    );
  }, [rows]);

  // 카드에서 "들어 보기"로 오면 그 녹음 노트를 그 시각으로 열어요(?note=id&at=ms).
  // 홈 일정에서 "이 일정 녹음하기"로 오면 일정 제목(?title=...)을 기본 제목과 문맥으로 써요.
  // 앱 아이콘 바로가기 "받아쓰기 바로 시작"으로 오면(?start=1) 열자마자 녹음을 시작해요.
  const params = useLocalSearchParams<{
    note?: string;
    at?: string;
    title?: string;
    start?: string;
  }>();
  const focus = params.note
    ? { noteId: params.note, ms: params.at ? Number(params.at) || 0 : 0 }
    : undefined;
  const initialTitle = params.title?.trim() || undefined;

  if (available && model)
    return (
      <Recorder
        key={model.id}
        model={model}
        refineRow={refineRow}
        onDownloadRefine={() => refineRow && download(refineRow.model)}
        models={models}
        focus={focus}
        initialTitle={initialTitle}
        autoStart={params.start === '1' && !focus}
      />
    );
  if (focus) return <FocusedNote key={`${focus.noteId}:${focus.ms}`} focus={focus} />;
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 p-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
    >
      <Intro />
      {!available ? (
        <View className="gap-1 border-t border-border pt-3">
          <Text className="text-[15px] font-bold text-foreground">개발 빌드에서만 돼요</Text>
          <Text className="text-[14px] leading-5 text-muted-foreground">
            음성 인식은 네이티브 모듈이라 Expo Go에는 없어요. EAS 개발 빌드로 설치한 앱에서 열어
            주세요.
          </Text>
        </View>
      ) : null}
      {available ? (
        <FirstModel rows={rows} error={error} onDownload={download} onStop={stop} models={models} />
      ) : (
        models
      )}
    </ScrollView>
  );
}

/** 처음 쓸 때: 추천 모델(빠른 한국어 모델) 하나를 바로 받아요. 다른 모델은 접어 둬요. */
function FirstModel({
  rows,
  error,
  onDownload,
  onStop,
  models,
}: {
  rows: ModelRow[];
  error: string | null;
  onDownload: (model: SttModel) => void;
  onStop: (model: SttModel) => void;
  models: ReactNode;
}) {
  const pick =
    rows.find((r) => r.model.id === 'sensevoice') ?? rows.find((r) => r.model.id === 'base');
  if (!pick) return <>{models}</>;
  const { model, progress, partial } = pick;
  const size = model.note.match(/\d+MB/)?.[0];
  return (
    <View className="gap-6">
      <View className="gap-3 rounded-2xl bg-primary-soft p-4">
        <View className="gap-1">
          <Text className="text-xs font-semibold text-primary-soft-foreground">처음 한 번만</Text>
          <Text className="text-lg font-bold text-foreground">받아쓰기 모델 준비하기</Text>
          <Text className="text-[13px] leading-5 text-muted-foreground">
            {`추천 모델(${model.label.replace(/^.*\((.*)\)$/, '$1')}${size ? `, ${size}` : ''})을 이 기기에 받아요. 받은 뒤에는 인터넷 없이도 받아써요. 와이파이에서 받는 게 좋아요.`}
          </Text>
        </View>
        {progress !== undefined ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Text className="text-[13px] font-bold text-foreground">
                {`받는 중 ${Math.round(progress * 100)}%`}
              </Text>
              <SmallButton label="멈추기" onPress={() => onStop(model)} />
            </View>
            <Progress value={Math.round(progress * 100)} className="h-1" />
          </View>
        ) : (
          <Button onPress={() => onDownload(model)}>
            <Icon as={DownloadIcon} size={16} className="text-primary-foreground" />
            <Text>
              {partial !== null
                ? `이어 받기 (${Math.round(partial * 100)}%까지 받았어요)`
                : '추천 모델 바로 준비하기'}
            </Text>
          </Button>
        )}
        {error ? <Text className="text-[13px] text-destructive">{error}</Text> : null}
      </View>
      <Fold title="다른 모델 보기" hint="더 정확한 모델, 가벼운 모델">
        {models}
      </Fold>
    </View>
  );
}

/** 누르면 펼쳐지는 칸 */
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-14 flex-row items-center gap-2 border-t border-border py-3"
      >
        <View className="flex-1 gap-0.5">
          <Text className="text-[15px] font-semibold text-foreground">{title}</Text>
          {hint ? (
            <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
              {hint}
            </Text>
          ) : null}
        </View>
        <Icon
          as={open ? ChevronUpIcon : ChevronDownIcon}
          size={18}
          className="text-muted-foreground"
        />
      </Pressable>
      {open ? <View className="gap-4 pb-2">{children}</View> : null}
    </View>
  );
}

/** 모델 없이도 카드에서 온 녹음 노트를 열어요(다시 받아쓰기는 못 해요). */
function FocusedNote({ focus }: { focus: { noteId: string; ms: number } }) {
  const note = useOpenedNote(focus);
  const [current, setCurrent] = useState<SttNote | null>(null);
  useEffect(() => {
    if (current) void saveSttNote(current).catch(() => {});
  }, [current]);
  const shown = current ?? note;
  if (!shown)
    return (
      <View className="flex-1 bg-background p-5">
        <Text className="text-[14px] text-muted-foreground">녹음 노트를 찾는 중이에요.</Text>
      </View>
    );
  const update = (patch: (prev: SttNote) => SttNote) => setCurrent((prev) => patch(prev ?? shown));
  return (
    <NoteView
      title={shown.title}
      createdAt={shown.createdAt}
      onTitleChange={(title) => update((prev) => ({ ...prev, title }))}
      result={resultOfNote(shown)}
      segments={shown.segments}
      marks={shown.marks}
      found={null}
      onCards={() => {}}
      onSegments={(segments) =>
        update((prev) => ({
          ...prev,
          segments,
          text: punctuateSpoken(segments.map((s) => s.text).join(' ')) || prev.text,
        }))
      }
      onMarks={(marks) => update((prev) => ({ ...prev, marks }))}
      speakerNames={shown.speakerNames}
      onSpeakerNames={(speakerNames) => update((prev) => ({ ...prev, speakerNames }))}
      onLearnWord={(word) => void learnWord(word)}
      noteId={shown.id}
      focusMs={focus.ms}
      onNew={() => router.replace('/stt')}
    />
  );
}

/** 주소로 받은 녹음 노트를 불러와요. 없으면 null */
function useOpenedNote(focus?: { noteId: string; ms: number }): SttNote | null {
  const [note, setNote] = useState<SttNote | null>(null);
  const id = focus?.noteId;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    listSttNotes()
      .then((list) => {
        if (alive) setNote(list.find((n) => n.id === id) ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);
  return note;
}

function Intro() {
  return (
    <View className="gap-1">
      <Text className="text-[22px] font-bold text-foreground">받아쓰기</Text>
      <Text className="text-[14px] leading-5 text-muted-foreground">
        말한 내용을 이 기기 안에서 글로 바꿔요. 소리는 밖으로 보내지 않아요.
      </Text>
    </View>
  );
}

function ModelItem({
  row,
  selected,
  onSelect,
  onDownload,
  onStop,
  onRemove,
}: {
  row: ModelRow;
  selected: boolean;
  onSelect: () => void;
  onDownload: () => void;
  onStop: () => void;
  onRemove: () => void;
}) {
  const { model, downloaded, progress, partial } = row;
  return (
    <Pressable
      onPress={downloaded ? onSelect : undefined}
      accessibilityRole={downloaded ? 'radio' : undefined}
      accessibilityState={{ selected }}
      className="min-h-16 flex-row items-center gap-3 border-t border-border py-3"
    >
      <View className="w-5 items-center">
        {selected ? <Icon as={CheckIcon} size={18} className="text-primary" /> : null}
      </View>
      <View className="flex-1 gap-0.5">
        <Text className={cn('text-[15px] text-foreground', selected && 'font-bold text-primary')}>
          {model.label}
        </Text>
        <Text className="text-[13px] text-muted-foreground">
          {progress !== undefined
            ? `받는 중 ${Math.round(progress * 100)}%`
            : partial !== null
              ? `${model.note}, ${Math.round(partial * 100)}% 받다 멈춤`
              : model.note}
        </Text>
        {progress !== undefined ? (
          <Progress value={Math.round(progress * 100)} className="mt-1 h-1" />
        ) : null}
      </View>
      {progress !== undefined ? (
        <SmallButton label="멈추기" onPress={onStop} />
      ) : downloaded ? (
        <SmallButton label="지우기" onPress={onRemove} />
      ) : (
        <SmallButton label={partial !== null ? '이어 받기' : '받기'} onPress={onDownload} primary />
      )}
    </Pressable>
  );
}

function Recorder({
  model,
  refineRow,
  onDownloadRefine,
  models,
  focus,
  initialTitle,
  autoStart = false,
}: {
  model: SttModel;
  refineRow?: ModelRow;
  onDownloadRefine: () => void;
  models: ReactNode;
  /** 카드에서 "들어 보기"로 왔을 때 열 녹음 노트와 시각 */
  focus?: { noteId: string; ms: number };
  /** 홈 일정에서 "이 일정 녹음하기"로 넘어온 일정 제목 */
  initialTitle?: string;
  /** 앱 아이콘 바로가기로 왔으면 열자마자 녹음을 시작해요. */
  autoStart?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [found, setFound] = useState<Found | null>(null);
  // 앱이 꺼져서 다 못 받아쓴 녹음(초). 없으면 null
  const [left, setLeft] = useState(() => leftoverSeconds());
  // 이 녹음을 이을 일정. 홈 일정에서 넘어온 제목이 먼저고, 없으면 지금 진행 중이거나 곧 시작할 일정이에요.
  // 사용자가 다른 일정을 고르면 그 제목, 일정 없이 기록을 고르면 null이에요.
  const [currentEvent, setCurrentEvent] = useState<string | undefined>(undefined);
  const [eventPick, setEventPick] = useState<string | null | undefined>(undefined);
  const eventTitle =
    eventPick === undefined ? (initialTitle ?? currentEvent) : (eventPick ?? undefined);

  // 받아쓰기가 끝나면 바로 회의록에서 일정·약속·할 일을 찾아 확인 기다리는 카드로 넣어요.
  const findCards = useCallback(async (result: SttResult) => {
    const text = result.text;
    if (!text.trim()) return;
    setFound({ kind: 'finding' });
    try {
      setFound({ kind: 'found', cards: await findCardsFromTranscript(text) });
    } catch (e) {
      setFound({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // 진행 중·전후 캘린더 일정, 사람 카드 이름, 해시태그, 최근 문서 제목을 개인 단어 사전과 AI 문맥으로 써요.
  const [nearbyEvents, setNearbyEvents] = useState<string[]>([]);
  // 일정과 내 단어를 다 불러왔는지. 바로가기 녹음은 이걸 기다려서 지금 일정 제목을 붙여요.
  const [contextReady, setContextReady] = useState(false);
  const [autoWords, setAutoWords] = useState<string[]>([]);
  // 내 단어: 직접 더한 단어와 자동 단어 중 뺀 단어(이 기기에 남겨요).
  const [wordPrefs, setWordPrefs] = useState<WordPrefs>({ added: [], hidden: [] });
  useEffect(() => {
    loadWordPrefs().then(setWordPrefs, () => {});
  }, []);
  const changeWords = (next: WordPrefs) => {
    setWordPrefs(next);
    void saveWordPrefs(next);
  };
  const learnIntoWords = useCallback((word: string) => {
    setWordPrefs((prev) => {
      const next = addWordToPrefs(prev, word);
      if (next !== prev) void saveWordPrefs(next);
      return next;
    });
  }, []);
  const absorbSpeakerNames = useCallback((names: SpeakerNames) => {
    const clean = Object.values(names)
      .map((v) => v?.trim() ?? '')
      .filter((v) => v.length >= 2 && v.length <= 15);
    if (clean.length === 0) return;
    setAutoWords((prev) => {
      const seen = new Set(prev.map((w) => w.toLowerCase()));
      const added = clean.filter((n) => !seen.has(n.toLowerCase()));
      return added.length > 0 ? [...added, ...prev] : prev;
    });
  }, []);
  const words = useMemo(() => mergeWords(autoWords, wordPrefs), [autoWords, wordPrefs]);
  useEffect(() => {
    Promise.all([
      listCalendarEvents().catch(() => [] as CalendarEvent[]),
      listCards().catch(() => [] as Card[]),
      listTagCategories().catch(() => []),
      listAllDocuments().catch(() => []),
      listScheduleKeywords().catch(() => []),
    ])
      .then(([calendarEvents, cards, categories, docs, scheduleKeywords]) => {
        const eventCards = cards
          .filter((c) => c.type === 'event' && c.startAt)
          .map((c) => ({ title: c.title, startAt: c.startAt, endAt: c.endAt }));
        const allEvents = [...calendarEvents, ...eventCards];
        const eventTitles = pickNearbyEventTitles(allEvents, Date.now());
        setCurrentEvent(pickCurrentEventTitle(allEvents, Date.now()));
        const personNames = cards.filter((c) => c.type === 'person').map((c) => c.title);
        const tagNames = categories.flatMap((c) => [c.name, ...c.tags]);
        const docTitles = docs.slice(0, 20).map((d) => d.title);
        // 메모를 일정으로 정리할 때 남긴 주제와 누구, 어디, 무엇(AI 초안 육하원칙 칸). 최근 것부터 써요.
        const keywords = scheduleKeywords
          .slice(-30)
          .reverse()
          .flatMap((r) => [r.topic, r.keywords.who, r.keywords.where, r.keywords.what]);
        setNearbyEvents(eventTitles);
        setContextReady(true);
        setAutoWords(
          extractPersonalVocabulary({ eventTitles, personNames, tagNames, docTitles, keywords }),
        );
      })
      .catch(() => setContextReady(true));
  }, []);

  // 영어 섞어 말하기(이 기기 설정). 모델을 열 때 언어가 정해져서 미리 띄우기보다 먼저 읽어요.
  const [mixedEnglish, setMixedEnglishState] = useState<boolean | null>(null);
  useEffect(() => {
    mixedEnglishEnabled().then(setMixedEnglishState, () => setMixedEnglishState(false));
  }, []);
  const toggleMixedEnglish = (on: boolean) => {
    setMixedEnglishState(on);
    void setMixedEnglishPref(on);
  };

  // 폰·PC 소리도 같이 녹음(Android 10+ 또는 Electron 데스크탑). 기본은 꺼져 있어요.
  const desktopStt = isDesktopSttAvailable();
  const systemAudioSupported = hasSystemAudio() || desktopStt;
  const [systemAudio, setSystemAudioState] = useState(false);
  useEffect(() => {
    if (systemAudioSupported) systemAudioEnabled().then(setSystemAudioState, () => {});
  }, [systemAudioSupported]);
  const toggleSystemAudio = (on: boolean) => {
    setSystemAudioState(on);
    void setSystemAudioPref(on);
  };

  // 녹음 중 다른 앱 위에 띄우는 플로팅 아이콘(Android, 권한 허용 시).
  const overlaySupported = hasOverlaySupport();
  const [overlayPref, setOverlayPrefState] = useState(true);
  const [overlayPermitted, setOverlayPermitted] = useState(() =>
    overlaySupported ? canDrawOverlay() : false,
  );
  useEffect(() => {
    if (!overlaySupported) return;
    floatingOverlayEnabled().then(
      (enabled) => {
        setOverlayPrefState(enabled);
        setKeepAliveOverlay(enabled && canDrawOverlay());
      },
      () => {},
    );
  }, [overlaySupported]);
  useEffect(() => {
    if (!overlaySupported) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        const permitted = canDrawOverlay();
        setOverlayPermitted(permitted);
        setKeepAliveOverlay(overlayPref && permitted);
      }
    });
    return () => sub.remove();
  }, [overlaySupported, overlayPref]);
  const toggleFloatingOverlay = (on: boolean) => {
    if (on && !canDrawOverlay()) {
      setOverlayPrefState(true);
      void setFloatingOverlayPref(true);
      requestOverlayPermission();
      return;
    }
    setOverlayPrefState(on);
    void setFloatingOverlayPref(on);
    setKeepAliveOverlay(on && overlayPermitted);
  };

  // 고른 모델을 미리 띄워 둬요. 녹음 버튼을 누르면 바로 받아써요(안 쓰면 몇 분 뒤 닫아요).
  useEffect(() => {
    if (mixedEnglish === null) return;
    setMixedEnglish(mixedEnglish);
    prewarmStt(model);
  }, [model, mixedEnglish]);

  // 녹음 원본 남기기(이 기기 설정). 기본은 꺼져 있어요.
  const [keepAudio, setKeepAudioState] = useState(false);
  useEffect(() => {
    keepAudioEnabled().then(setKeepAudioState, () => {});
  }, []);
  const toggleKeepAudio = (on: boolean) => {
    setKeepAudioState(on);
    void setKeepAudio(on);
  };

  // SenseVoice로 실시간 녹음 뒤 뒤에서 정밀 모델로 자동 보정(2단계) 설정. 기본은 꺼져 있어요.
  const [twoPass, setTwoPassState] = useState(false);
  useEffect(() => {
    twoPassEnabled().then(setTwoPassState, () => {});
  }, []);
  const toggleTwoPass = (on: boolean) => {
    setTwoPassState(on);
    void setTwoPass(on);
  };

  // GTCRN 신경망 잡음 제거(정밀 보정 및 파일 받아쓰기 전처리). 지원 빌드에서 기본 켜짐.
  const denoiserSupported = canDenoise();
  const [denoise, setDenoiseState] = useState(true);
  useEffect(() => {
    if (!denoiserSupported) return;
    denoiseEnabled().then(setDenoiseState, () => {});
  }, [denoiserSupported]);
  const toggleDenoise = (on: boolean) => {
    setDenoiseState(on);
    void setDenoise(on);
  };

  // 받아쓰기나 정밀 보정이 끝나면 팀 AI 문맥 정밀 교정을 자동으로 돌릴지(기본 꺼짐).
  const [aiAllowed, setAiAllowed] = useState(false);
  const [autoPolish, setAutoPolishState] = useState(false);
  useEffect(() => {
    canUseAi().then(setAiAllowed, () => setAiAllowed(false));
    autoPolishEnabled().then(setAutoPolishState, () => {});
  }, []);
  const toggleAutoPolish = (on: boolean) => {
    setAutoPolishState(on);
    void setAutoPolish(on);
  };

  // 끝나면 클라우드(팀 서버 Gemini)로 다시 받아쓸지. 팀원만, 기본 꺼짐(cloud.ts).
  const [cloudPref, setCloudState] = useState(false);
  useEffect(() => {
    cloudEnabled().then(setCloudState, () => {});
  }, []);
  const toggleCloud = (on: boolean) => {
    setCloudState(on);
    void setCloudPref(on);
  };
  const cloud = !desktopStt && aiAllowed && cloudPref;

  // 녹음 원본과 화자 모델이 준비돼 있으면 받아쓰기 뒤 자동으로 화자를 나눌지(기본 꺼짐).
  const speakersSupported = canFindSpeakers();
  const [autoSpeakers, setAutoSpeakersState] = useState(false);
  useEffect(() => {
    if (!speakersSupported) return;
    autoSpeakersEnabled().then(setAutoSpeakersState, () => {});
  }, [speakersSupported]);
  const toggleAutoSpeakers = (on: boolean) => {
    setAutoSpeakersState(on);
    void setAutoSpeakers(on);
  };

  const precisionModel = refineRow?.downloaded ? refineRow.model : undefined;
  const refineModel = model.id === 'sensevoice' && twoPass ? precisionModel : undefined;

  const domains = useMemo(() => wordPrefs.domains ?? [], [wordPrefs.domains]);

  const {
    state,
    start,
    finish,
    resume,
    again,
    transcribeFile,
    refine,
    cancelRefine,
    togglePause,
    cancel,
    reset,
  } = useDictation(model, findCards, {
    words,
    domains,
    keepAudio,
    refineModel,
    denoise: denoiserSupported && denoise,
    systemAudio: systemAudioSupported && systemAudio,
    cloud,
  });
  useLeaveGuard(state.phase, { finish: () => void finish(), cancel });

  // 녹음 중 북마크와 메모(녹음 시작부터 ms). 새로 녹음하면 비워요.
  const [marks, setMarks] = useState<Mark[]>([]);
  // 화자 이름(화자 번호 → 이름). 새로 받아쓰면 비워요.
  const [speakerNames, setSpeakerNames] = useState<SpeakerNames>({});
  // 한 번의 받아쓰기 세션 번호예요. 뒤에서 정밀 보정이 끝나 글이 바뀌어도 같은 노트와 화면을 유지해요.
  const resultKey = state.phase === 'done' ? String(state.id) : '';
  const segmentVersion = state.phase === 'done' ? `${state.id}:${state.result.modelId ?? ''}` : '';
  const [labeled, setLabeled] = useState<{ key: string; segments: SttSegment[] } | null>(null);

  const segmentsNow =
    state.phase === 'done'
      ? labeled?.key === segmentVersion
        ? labeled.segments
        : state.result.segments
      : null;
  // 받아쓰기가 끝나면 기록(stt_notes)으로 남겨요. 받아쓰기를 시작할 때 기록 id와 기본 제목을 정해 두고(session),
  // 정밀 보정이나 문맥 교정, 제목 편집으로 바뀌어도 같은 기록을 고쳐 써요. 찾은 카드도 이 id로 녹음에 이어요.
  const [session, setSession] = useState<{ id: string; createdAt: string; title: string } | null>(
    null,
  );
  const doneResult = state.phase === 'done' ? state.result : null;
  useEffect(() => {
    if (!doneResult || !segmentsNow || !doneResult.text.trim() || !session) return;
    const { id, createdAt, title } = session;
    const resultToSave =
      segmentsNow === doneResult.segments
        ? doneResult
        : {
            ...doneResult,
            text: punctuateSpoken(segmentsNow.map((s) => s.text).join(' ')) || doneResult.text,
          };
    void saveSttNote(
      noteFromResult({
        id,
        createdAt,
        title,
        result: resultToSave,
        segments: segmentsNow,
        marks,
        modelId: doneResult.modelId ?? model.id,
        speakerNames,
      }),
    ).catch(() => {});
  }, [doneResult, segmentsNow, marks, speakerNames, session, model.id]);

  // 찾은 카드를 이 녹음의 그 시각에 이어요. 카드에서 "들어 보기", 요약에서 시각을 눌러 들을 수 있어요.
  useEffect(() => {
    if (found?.kind !== 'found' || !session || !doneResult) return;
    if (found.cards.every((c) => c.source.recording)) return;
    let alive = true;
    linkCardsToRecording(found.cards, session.id, doneResult.segments)
      .then((cards) => {
        if (alive) setFound((f) => (f?.kind === 'found' ? { ...f, cards } : f));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [found, session, doneResult]);

  // 한마디 일정: 30초 안쪽으로 짧게 말했고 날짜나 시각이 있으면 바로 일정으로 넣을지 물어요.
  // 긴 회의는 그대로 노트와 카드로 가요. 한 번 닫으면 같은 받아쓰기에서는 다시 안 띄워요.
  const quick = useMemo(() => {
    if (!doneResult || !session || doneResult.durationMs > 30_000) return undefined;
    return quickEventFromSpeech(doneResult.text, { now: new Date(session.createdAt) });
  }, [doneResult, session]);
  const [quickClosed, setQuickClosed] = useState('');

  // 지난 받아쓰기를 다시 열었을 때
  const [opened, setOpened] = useState<SttNote | null>(null);
  const openedDirtyRef = useRef(false);
  useEffect(() => {
    if (!opened || !openedDirtyRef.current) return;
    openedDirtyRef.current = false;
    void saveSttNote(opened).catch(() => {});
  }, [opened]);
  // 카드에서 "들어 보기"로 왔으면 그 녹음 노트를 그 시각으로 열어요.
  const focusNote = useOpenedNote(focus);
  const [focusClosed, setFocusClosed] = useState(false);
  const shownOpened = opened ?? (focusClosed ? null : focusNote);

  const begin = (run: () => void) => {
    const now = new Date();
    const defaultTitle = eventTitle?.trim() || noteTitle(now);
    setSession({
      id: `stt-note-${now.getTime()}`,
      createdAt: now.toISOString(),
      title: defaultTitle,
    });
    setFound(null);
    setLeft(null); // 새로 받아쓰면 남은 녹음은 지워져요.
    setMarks([]);
    setSpeakerNames({});
    run();
  };

  // 앱 아이콘 바로가기로 왔으면 지금 일정과 내 단어를 불러온 뒤 한 번만 녹음을 시작해요.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || !contextReady || state.phase !== 'idle') return;
    autoStarted.current = true;
    router.setParams({ start: undefined });
    begin(() => void start());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, contextReady, state.phase]);

  const refineRecordingById = (recordingId?: string, fromNote?: SttNote) => {
    if (!recordingId || !precisionModel) return;
    const rec = listRecordings().find((r) => r.id === recordingId);
    if (!rec) return;
    if (fromNote) {
      setSession({ id: fromNote.id, createdAt: fromNote.createdAt, title: fromNote.title });
      setOpened(null);
      setFocusClosed(true);
      setMarks(fromNote.marks);
      setSpeakerNames(fromNote.speakerNames ?? {});
      void refine(rec, precisionModel, resultOfNote(fromNote));
      return;
    }
    void refine(rec, precisionModel);
  };

  const noteContext = useMemo(() => {
    const events =
      eventTitle && !nearbyEvents.includes(eventTitle)
        ? [eventTitle, ...nearbyEvents]
        : nearbyEvents;
    return { events, words, domains };
  }, [eventTitle, nearbyEvents, words, domains]);

  if (shownOpened) {
    const updateOpened = (patch: (prev: SttNote) => SttNote) => {
      openedDirtyRef.current = true;
      setOpened((prev) => patch(prev ?? shownOpened));
    };
    return (
      <NoteView
        key={shownOpened.id}
        title={shownOpened.title}
        createdAt={shownOpened.createdAt}
        onTitleChange={(title) => updateOpened((prev) => ({ ...prev, title }))}
        result={resultOfNote(shownOpened)}
        segments={shownOpened.segments}
        marks={shownOpened.marks}
        found={null}
        context={noteContext}
        denoise={denoiserSupported && denoise}
        refineModelLabel={precisionModel?.label}
        onCards={() => {}}
        onSegments={(next) =>
          updateOpened((prev) => ({
            ...prev,
            segments: next,
            text: punctuateSpoken(next.map((s) => s.text).join(' ')) || prev.text,
          }))
        }
        onMarks={(next) => updateOpened((prev) => ({ ...prev, marks: next }))}
        speakerNames={shownOpened.speakerNames}
        onSpeakerNames={(next) => {
          absorbSpeakerNames(next);
          updateOpened((prev) => ({ ...prev, speakerNames: next }));
        }}
        onLearnWord={learnIntoWords}
        noteId={shownOpened.id}
        focusMs={!opened && focus ? focus.ms : undefined}
        onRefine={
          precisionModel && shownOpened.recordingId && shownOpened.modelId !== precisionModel.id
            ? () => refineRecordingById(shownOpened.recordingId, shownOpened)
            : undefined
        }
        onNew={() => {
          setOpened(null);
          setFocusClosed(true);
        }}
      />
    );
  }

  if (state.phase === 'done')
    return (
      <>
        {quick && session && quickClosed !== resultKey ? (
          <QuickEventSheet
            key={resultKey}
            quick={quick}
            sttNoteId={session.id}
            onClose={() => setQuickClosed(resultKey)}
          />
        ) : null}
        <NoteView
          key={resultKey}
          title={session?.title}
          createdAt={session?.createdAt}
          onTitleChange={(title) => setSession((prev) => (prev ? { ...prev, title } : prev))}
          result={state.result}
          segments={labeled?.key === segmentVersion ? labeled.segments : state.result.segments}
          marks={marks}
          found={found}
          context={noteContext}
          refining={state.refining}
          refineModelLabel={precisionModel?.label}
          refiningLabel={cloud ? `${CLOUD_LABEL}로 다시 받아쓰는 중` : undefined}
          denoise={denoiserSupported && denoise}
          autoSpeakers={speakersSupported && autoSpeakers}
          autoPolish={autoPolish}
          polishKey={segmentVersion}
          onCards={(cards: Card[], byAi?: boolean) => setFound({ kind: 'found', cards, byAi })}
          onSegments={(next) => setLabeled({ key: segmentVersion, segments: next })}
          onRefine={
            precisionModel &&
            state.result.recordingId &&
            (state.result.modelId ?? model.id) !== precisionModel.id
              ? () => refineRecordingById(state.result.recordingId)
              : undefined
          }
          onCancelRefine={() => void cancelRefine()}
          onMarks={setMarks}
          speakerNames={speakerNames}
          onSpeakerNames={(next) => {
            absorbSpeakerNames(next);
            setSpeakerNames(next);
          }}
          onLearnWord={learnIntoWords}
          noteId={session?.id}
          onNew={() => {
            setFound(null);
            setMarks([]);
            setSpeakerNames({});
            reset();
          }}
        />
      </>
    );

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 160 }}
      >
        <Intro />

        {left !== null && state.phase !== 'recording' && state.phase !== 'transcribing' ? (
          <View className="gap-2 border-t border-border pt-3">
            <Text className="text-[15px] leading-6 text-foreground">
              다 못 받아쓴 녹음이 있어요({clock(left)}). 앱이 꺼졌을 때 남은 거예요.
            </Text>
            <View className="flex-row gap-2">
              <SmallButton
                label="이어서 받아쓰기"
                primary
                onPress={() => begin(() => void resume())}
              />
              <SmallButton
                label="버리기"
                onPress={() => {
                  discardLeftover();
                  setLeft(null);
                }}
              />
            </View>
          </View>
        ) : null}

        {state.phase === 'transcribing' ? (
          <View className="gap-2">
            <Text className="text-[15px] font-bold text-foreground">
              {state.refining
                ? `한국어 정밀 모델로 다시 다듬는 중 ${Math.round(state.ratio * 100)}%`
                : `남은 부분 받아쓰는 중 ${Math.round(state.ratio * 100)}%`}
            </Text>
            <Progress value={Math.round(state.ratio * 100)} className="h-1" />
          </View>
        ) : state.phase === 'recording' ? (
          <LiveText partial={state.partial} preview={state.preview} backlog={state.backlog} />
        ) : (
          <>
            <EventLink linked={eventTitle} choices={nearbyEvents} onPick={setEventPick} />
            <Button size="lg" onPress={() => begin(() => void start())}>
              <Icon as={MicIcon} size={18} className="text-primary-foreground" />
              <Text>말하기 시작</Text>
            </Button>
            {state.phase === 'error' ? (
              <View className="gap-2">
                <Text className="text-[14px] text-destructive">{state.message}</Text>
                <SmallButton label="다시" onPress={reset} />
              </View>
            ) : null}
            <View>
              <ImportAudio onImported={(recording) => begin(() => void again(recording))} />
              <DesktopImportAudio
                onImported={(file) =>
                  begin(() => {
                    // 파일 이름을 노트 제목으로 써요. 바꾸고 싶으면 결과 화면에서 고쳐요.
                    setSession((prev) =>
                      prev ? { ...prev, title: file.name || prev.title } : prev,
                    );
                    void transcribeFile(file.pcm);
                  })
                }
              />
            </View>
            <NoteList refreshKey={state.phase} onOpen={setOpened} />
            <Fold
              title="설정과 모델"
              hint={`${model.label}, 내 단어 ${words.length}개${keepAudio ? ', 원본 남기기 켜짐' : ''}${
                model.id === 'sensevoice' && twoPass && precisionModel ? ', 정밀 보정 켜짐' : ''
              }${denoiserSupported && denoise ? ', 잡음 제거 켜짐' : ''}${
                speakersSupported && autoSpeakers ? ', 자동 화자 나누기 켜짐' : ''
              }${aiAllowed && autoPolish ? ', 자동 문맥 교정 켜짐' : ''}${
                mixedEnglish ? ', 영어 섞기 켜짐' : ''
              }${systemAudioSupported && systemAudio ? ', 폰 소리 녹음 켜짐' : ''}${
                cloud ? ', 클라우드 켜짐' : ''
              }`}
            >
              <View>
                <MicCheck />
                <MixedEnglishToggle on={mixedEnglish === true} onChange={toggleMixedEnglish} />
                {systemAudioSupported ? (
                  <SystemAudioToggle on={systemAudio} onChange={toggleSystemAudio} />
                ) : null}
                {overlaySupported ? (
                  <FloatingOverlayToggle
                    on={overlayPref}
                    permitted={overlayPermitted}
                    onChange={toggleFloatingOverlay}
                  />
                ) : null}
                {model.id === 'sensevoice' && refineRow ? (
                  <TwoPassToggle
                    ready={refineRow.downloaded}
                    downloading={refineRow.progress !== undefined}
                    modelLabel={precisionModel?.label}
                    on={twoPass}
                    onChange={toggleTwoPass}
                    onDownload={onDownloadRefine}
                  />
                ) : null}
                {denoiserSupported ? <DenoiseToggle on={denoise} onChange={toggleDenoise} /> : null}
                {speakersSupported ? (
                  <AutoSpeakersToggle
                    ready={speakerModelReady()}
                    on={autoSpeakers}
                    onChange={toggleAutoSpeakers}
                  />
                ) : null}
                {aiAllowed && !desktopStt ? (
                  <CloudToggle on={cloudPref} onChange={toggleCloud} />
                ) : null}
                {aiAllowed ? (
                  <AutoPolishToggle on={autoPolish} onChange={toggleAutoPolish} />
                ) : null}
                <KeepAudioToggle on={keepAudio} onChange={toggleKeepAudio} />
                {desktopStt ? (
                  <DesktopRecordings refreshKey={`${state.phase}:${keepAudio}`} />
                ) : (
                  <RecordingList
                    refreshKey={`${state.phase}:${keepAudio}`}
                    onAgain={(recording) => begin(() => void again(recording))}
                  />
                )}
              </View>
              <MyWords auto={autoWords} prefs={wordPrefs} onChange={changeWords} />
              {models}
            </Fold>
          </>
        )}
      </ScrollView>

      {state.phase === 'recording' ? (
        <RecordSheet
          seconds={state.seconds}
          paused={state.paused}
          level={state.level}
          preview={tail(state.partial, state.preview)}
          bookmarks={marks.filter((m) => !m.text).length}
          keepAudio={keepAudio}
          onPause={togglePause}
          onBookmark={() => setMarks((m) => [...m, { ms: state.seconds * 1000 }])}
          onMemo={(text) => setMarks((m) => [...m, { ms: state.seconds * 1000, text }])}
          onCancel={() => confirmDiscard(state.seconds, () => void cancel())}
          onFinish={() => void finish()}
        />
      ) : null}
    </View>
  );
}

/** 녹음 시트에 보여 줄 끝부분. 확정된 글 끝과 회색(미리 받아쓴) 글 */
function tail(partial: string, preview: string): { done: string; pending?: string } {
  const done = partial.replace(/\s+/g, ' ').trim();
  return {
    done: done.length > 80 ? `${done.slice(-80).replace(/^\S*\s/, '')}` : done,
    pending: preview || undefined,
  };
}

/** 녹음하는 동안 위쪽에 받아쓴 글을 계속 보여 줘요. 회색은 미리 받아쓴 글이에요. */
function LiveText({
  partial,
  preview,
  backlog,
}: {
  partial: string;
  preview: string;
  backlog: number;
}) {
  return (
    <View className="gap-2">
      <Text className="text-[13px] font-bold text-muted-foreground">
        {backlog > 0 ? `받아쓰는 중, 밀린 조각 ${backlog}개` : '받아쓰는 중'}
      </Text>
      {partial || preview ? (
        <Text className="text-base leading-7 text-foreground">
          {partial}
          {partial && preview ? ' ' : ''}
          <Text className="text-base text-muted-foreground">{preview}</Text>
        </Text>
      ) : (
        <Text className="text-base leading-7 text-muted-foreground">
          말하면 몇 초 뒤에 글이 나와요. 회색 글은 미리 받아쓴 거라 조금 바뀔 수 있어요.
        </Text>
      )}
    </View>
  );
}

/** 녹음 시트(디자인 시스템 RecordPanel). 시트를 누르면 작은 막대로 줄고, 막대를 누르면 다시 열려요. */
function RecordSheet({
  seconds,
  paused,
  level,
  preview,
  bookmarks,
  keepAudio,
  onPause,
  onBookmark,
  onMemo,
  onCancel,
  onFinish,
}: {
  seconds: number;
  paused: boolean;
  level: number;
  preview: { done: string; pending?: string };
  bookmarks: number;
  keepAudio: boolean;
  onPause: () => void;
  onBookmark: () => void;
  onMemo: (text: string) => void;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [mini, setMini] = useState(false);
  const [memo, setMemo] = useState<string | null>(null);
  const time = clock(seconds);

  if (mini)
    return (
      <View className="absolute left-4 right-4" style={{ bottom: insets.bottom + 24 }}>
        <RecordMiniBar
          time={time}
          paused={paused}
          onOpen={() => setMini(false)}
          onBookmark={onBookmark}
          onFinish={onFinish}
        />
      </View>
    );

  return (
    <>
      <Scrim />
      <View className="absolute bottom-0 left-0 right-0">
        <Pressable onPress={() => setMini(true)} accessibilityLabel="녹음 시트 줄이기">
          <BottomSheet>
            <RecordPanel
              time={time}
              paused={paused}
              bookmarks={bookmarks}
              preview={preview.done || preview.pending ? preview : undefined}
              onPause={onPause}
              onBookmark={onBookmark}
              onMemo={() => setMemo('')}
              onCancel={onCancel}
              onFinish={onFinish}
            />
            <LevelBar level={level} />
            {memo !== null ? (
              <View className="flex-row items-center gap-2">
                <Input
                  className="flex-1"
                  value={memo}
                  onChangeText={setMemo}
                  placeholder={`${time} 메모`}
                  autoFocus
                  accessibilityLabel="녹음 중 메모"
                />
                <SmallButton
                  label="남기기"
                  primary
                  onPress={() => {
                    if (memo.trim()) onMemo(memo.trim());
                    setMemo(null);
                  }}
                />
              </View>
            ) : null}
            <Text className="text-center text-xs leading-5 text-muted-foreground">
              {`최대 ${MAX_SECONDS / 3600}시간까지 받아써요. `}
              {hasKeepAlive()
                ? '화면이 꺼지거나 앱을 나가도 녹음을 이어 가요.'
                : '화면을 켜 두고 앱을 나가지 마세요.'}
              {keepAudio ? ' 녹음 원본도 이 기기에 남겨요.' : ''}
            </Text>
            {/* 아래 버튼 줄에 가려지지 않게 그만큼 띄워요 */}
            <View style={{ height: insets.bottom }} />
          </BottomSheet>
        </Pressable>
      </View>
    </>
  );
}

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`;
};

/** 지난 받아쓰기(stt_notes). 누르면 녹음 노트로 다시 열어요. */
function NoteList({ refreshKey, onOpen }: { refreshKey: string; onOpen: (note: SttNote) => void }) {
  const [notes, setNotes] = useState<SttNote[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    listSttNotes()
      .then((list) => {
        if (alive) setNotes(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refreshKey, version]);

  if (notes.length === 0) return null;
  return (
    <View>
      <Text className="pb-2 text-[13px] font-bold text-muted-foreground">지난 받아쓰기</Text>
      {notes.map((n) => (
        <Pressable
          key={n.id}
          onPress={() => onOpen(n)}
          accessibilityRole="button"
          className="min-h-16 flex-row items-center gap-2 border-t border-border py-2.5"
        >
          <View className="flex-1 gap-0.5">
            <Text className="text-[15px] text-foreground">{n.title}</Text>
            <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
              {minutes(n.durationMs)}, {n.text.split('\n')[0]}
            </Text>
          </View>
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="기록 지우기"
            onPress={() => {
              void removeSttNote(n).then(() => setVersion((v) => v + 1));
            }}
          >
            <Icon as={Trash2Icon} size={18} className="text-foreground" />
          </Button>
        </Pressable>
      ))}
    </View>
  );
}
