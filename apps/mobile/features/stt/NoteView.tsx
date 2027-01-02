import {
  extractCorrectedWords,
  mergeSpeakerIds,
  type MeetingSummary,
  mergeSpeakerNames,
  minutesBlocks,
  minutesDocx,
  type MinutesInput,
  type SpeakerNames,
  speakerLabel,
  timedLines,
  toSpeakerText,
  toSrt,
  toMinutesMarkdown,
  toTimedText,
} from '@noteapp/extractor';
import type { Card, SttMark } from '@noteapp/shared';
import {
  ActionRow,
  BottomSheet,
  Button,
  cn,
  CountTabs,
  Icon,
  Input,
  PlayerBar,
  Progress,
  Scrim,
  Text,
  Textarea,
  TranscriptBlock,
} from '@noteapp/ui';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { router } from 'expo-router';
import {
  BookmarkIcon,
  CaptionsIcon,
  ClockIcon,
  ListTodoIcon,
  CopyIcon,
  FileTextIcon,
  FileTypeIcon,
  HighlighterIcon,
  NotebookPenIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  Share2Icon,
  SparklesIcon,
  SquarePlusIcon,
  UserRoundPenIcon,
  UsersIcon,
  RefreshCwIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Share,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { addCardFromLine } from '@/features/cards';

import {
  canUseAi,
  loadMeetingSummary,
  polishSegments,
  saveMeetingSummary,
  type TranscriptContext,
} from './ai';
import { saveTranscriptDocument } from './doc';
import type { SttResult, SttSegment } from './engine';
import { listRecordings } from './recordings';
import { shareBytesFile, shareFailed, shareTextFile, stamp } from './share';
import { SmallButton } from './SmallButton';
import { desktopAudio, desktopAudioUrl, loadDesktopAudio } from './desktop';
import {
  assignSpeakers,
  canFindSpeakers,
  findSpeakers,
  type SpeakerSource,
  speakerModelReady,
} from './speakers';
import { SpeakerBar, SpeakerSheet } from './SpeakerNames';
import { SpeakerSplit } from './SpeakerSplit';
import { type Found, SummaryTab } from './TranscriptAi';

// 녹음 노트(디자인 시스템 "녹음 노트", 클로바노트 참고). 받아쓰기가 끝나면 보여요.
// 탭 3개: 받아쓴 글(구간마다 시각, 단어를 누르면 그 자리부터 재생), 요약(팀 AI), 메모(녹음 중 북마크와 메모).
// 녹음 원본이 있으면 아래에 재생 막대가 있어요(expo-audio).

/** 녹음 중에 남긴 표시. text가 없으면 북마크예요. ms는 녹음 시작부터(받아쓰기 기록에도 그대로 저장) */
export type Mark = SttMark;

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const SKIP_MS = 5000;

export function NoteView({
  title,
  onTitleChange,
  result,
  segments,
  marks,
  found,
  context,
  refining,
  refineModelLabel,
  refiningLabel = '한국어 정밀 모델로 다듬는 중',
  denoise = false,
  autoSpeakers = false,
  onCards,
  onSegments,
  onRefine,
  onCancelRefine,
  onNew,
  noteId,
  createdAt,
  focusMs,
  onMarks,
  speakerNames = {},
  onSpeakerNames,
  autoPolish = false,
  polishKey,
  onLearnWord,
}: {
  /** 녹음 노트 제목. 없으면 기본 "받아쓰기"를 보여 줘요. */
  title?: string;
  /** 노트 제목을 고쳤을 때 저장해요. */
  onTitleChange?: (title: string) => void;
  result: SttResult;
  /** 화자를 나눴거나 정밀 교정한 덩어리 */
  segments: SttSegment[];
  marks: Mark[];
  found: Found | null;
  /** 캘린더 일정, 내 단어 등 AI 교정과 요약에 넘길 참고 문맥 */
  context?: TranscriptContext;
  /** 뒤에서 한국어 정밀 모델로 다듬는 중일 때 진행률(0~1) */
  refining?: { ratio: number };
  /** 정밀 보정에 쓸 모델 표시 이름 */
  refineModelLabel?: string;
  /** 뒤에서 다시 받아쓰는 동안 띄울 글(기본: 한국어 정밀 모델) */
  refiningLabel?: string;
  /** 화자 구분 전 GTCRN 신경망 잡음 제거를 쓸지 */
  denoise?: boolean;
  /** 녹음 원본과 화자 모델이 준비돼 있으면 받아쓰기 뒤 자동으로 화자를 나눌지 */
  autoSpeakers?: boolean;
  onCards: (cards: Card[], byAi?: boolean) => void;
  onSegments: (segments: SttSegment[]) => void;
  /** 저장된 녹음 원본이 있을 때 한국어 정밀 모델로 한 번 더 받아써요. */
  onRefine?: () => void;
  /** 진행 중인 백그라운드 정밀 보정을 취소해요. */
  onCancelRefine?: () => void;
  onNew: () => void;
  /** 받아쓰기 기록(stt_notes) id. 문장으로 카드를 만들 때 이 녹음에 이어요. */
  noteId?: string;
  /** 녹음한 때(ISO). 회의록의 일시에 써요. 없으면 지금이에요. */
  createdAt?: string;
  /** 처음 열 때 이 시각(ms)의 문장으로 가서 들려줘요(카드에서 "들어 보기"). */
  focusMs?: number;
  /** 하이라이트, 메모를 더하거나 지웠을 때. 없으면 문장을 길게 눌러도 카드 만들기만 보여요. */
  onMarks?: (marks: Mark[]) => void;
  /** 화자 이름(화자 번호 → 이름). 없으면 "화자 1"처럼 보여요. */
  speakerNames?: SpeakerNames;
  /** 화자 이름을 붙이거나 바꿨을 때. 없으면 이름을 못 붙여요. */
  onSpeakerNames?: (names: SpeakerNames) => void;
  /** 받아쓰기나 2단계 정밀 보정이 끝나면 자동으로 문맥 정밀 교정을 돌릴지 */
  autoPolish?: boolean;
  /** 현재 전사 버전 키(2단계 보정이 끝나면 바뀌어요). 자동 문맥 교정 중복 실행을 막아요. */
  polishKey?: string;
  /** 고친 문장이나 AI 교정에서 뽑은 고유명사를 내 단어에 바로 넣어요. */
  onLearnWord?: (word: string) => void;
}) {
  const [tab, setTab] = useState('text');
  const insets = useSafeAreaInsets();
  // 노트 제목 인라인 수정
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // 받아쓴 글 안에서 키워드 검색
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // 길게 누른 문장(lines 번호). 문장 고치기, 화자 바꾸기, 하이라이트, 메모, 카드로 만들기를 고르는 시트를 열어요.
  const [picked, setPicked] = useState<number | null>(null);
  // 이름을 붙이는 중인 화자 번호
  const [naming, setNaming] = useState<number | null>(null);
  const [memoDraft, setMemoDraft] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<string | null>(null);
  const [reassigningSpeaker, setReassigningSpeaker] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // 고친 문장이나 AI 교정에서 발견한 고유명사 후보(원탭으로 내 단어에 등록해요)
  const [learnedCandidates, setLearnedCandidates] = useState<string[]>([]);
  // 자동 화자 나누기 진행 상태(끝나기 전엔 자동 문맥 교정이 먼저 덮어쓰지 않게 기다려요)
  const [autoSplitting, setAutoSplitting] = useState<{ ratio: number } | null>(null);
  const [autoSplitDoneKey, setAutoSplitDoneKey] = useState<string | null>(null);
  const autoSplitKeyRef = useRef<string | null>(null);
  // 문맥 정밀 교정(원문과 교정본을 오가며 비교할 수 있어요)
  const [aiAllowed, setAiAllowed] = useState(false);
  // 회의 정리(요약·결정 사항·할 일). 노트마다 이 기기에 남겨요.
  const [meeting, setMeeting] = useState<{ noteId?: string; summary: MeetingSummary } | null>(null);
  useEffect(() => {
    if (!noteId) return;
    let alive = true;
    void loadMeetingSummary(noteId).then((summary) => {
      if (alive && summary) setMeeting({ noteId, summary });
    });
    return () => {
      alive = false;
    };
  }, [noteId]);
  const meetingSummary = meeting && meeting.noteId === noteId ? meeting.summary : null;
  const changeMeeting = (summary: MeetingSummary) => {
    setMeeting({ noteId, summary });
    if (noteId) void saveMeetingSummary(noteId, summary);
  };
  const [polishing, setPolishing] = useState(false);
  const polishingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const autoPolishedKeyRef = useRef<string | null>(null);
  const prevPolishKeyRef = useRef<string | undefined>(polishKey);
  const [polishPair, setPolishPair] = useState<{
    raw: SttSegment[];
    polished: SttSegment[];
    showingRaw: boolean;
  } | null>(null);
  useEffect(() => {
    canUseAi().then(setAiAllowed, () => setAiAllowed(false));
  }, []);
  // 뒤에서 2단계 정밀 보정이 끝나 전사 버전이 바뀌면 이전 교정본 비교 상태를 비워요.
  useEffect(() => {
    if (prevPolishKeyRef.current !== polishKey) {
      prevPolishKeyRef.current = polishKey;
      setPolishPair(null);
      setLearnedCandidates([]);
    }
  }, [polishKey]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const focusDone = useRef(false);
  const lines = useMemo(() => timedLines(segments), [segments]);
  const bySpeaker = segments.some((s) => s.speaker !== undefined);
  const speakerIds = useMemo(
    () =>
      [...new Set(lines.map((l) => l.speaker).filter((s): s is number => s !== undefined))].sort(
        (a, b) => a - b,
      ),
    [lines],
  );
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleLines = useMemo(() => {
    const all = lines.map((line, index) => ({ line, index }));
    if (!trimmedQuery) return all;
    return all.filter(({ line }) => {
      if (line.text.toLowerCase().includes(trimmedQuery)) return true;
      if (
        line.speaker !== undefined &&
        speakerLabel(line.speaker, speakerNames).toLowerCase().includes(trimmedQuery)
      )
        return true;
      return false;
    });
  }, [lines, speakerNames, trimmedQuery]);
  const text = bySpeaker
    ? toSpeakerText(lines, speakerNames)
    : lines.length > 0
      ? lines.map((l) => l.text).join('\n')
      : result.text;
  const memos = marks.filter((m) => m.text);
  const fullContext = useMemo<TranscriptContext>(() => {
    const speakers = Object.values(speakerNames).filter((v): v is string => Boolean(v?.trim()));
    return {
      events: context?.events,
      words: context?.words,
      marks,
      speakers: speakers.length > 0 ? speakers : context?.speakers,
    };
  }, [context, marks, speakerNames]);

  const suggestLearnedWords = useCallback(
    (pairs: { before: string; after: string }[]) => {
      if (!onLearnWord || pairs.length === 0) return;
      const existing = fullContext.words ?? [];
      const foundWords: string[] = [];
      const seen = new Set(existing.map((w) => w.trim().toLowerCase()));
      for (const pair of pairs) {
        if (pair.before.trim() === pair.after.trim()) continue;
        for (const word of extractCorrectedWords(pair.before, pair.after, existing, 6)) {
          const key = word.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          foundWords.push(word);
          if (foundWords.length >= 6) break;
        }
        if (foundWords.length >= 6) break;
      }
      if (foundWords.length === 0) return;
      setLearnedCandidates((prev) => {
        const merged = [...prev];
        const prevKeys = new Set(prev.map((w) => w.toLowerCase()));
        for (const w of foundWords) {
          if (!prevKeys.has(w.toLowerCase())) {
            prevKeys.add(w.toLowerCase());
            merged.push(w);
          }
        }
        return merged.slice(0, 6);
      });
    },
    [fullContext.words, onLearnWord],
  );

  const runContextPolish = useCallback(async () => {
    if (polishingRef.current || segments.length === 0) return;
    if (polishKey) autoPolishedKeyRef.current = polishKey;
    polishingRef.current = true;
    setPolishing(true);
    setNotice(null);
    const base = polishPair ? polishPair.raw : segments;
    try {
      const next = await polishSegments(base, fullContext);
      if (!mountedRef.current) return;
      setPolishPair({ raw: base, polished: next, showingRaw: false });
      onSegments(next);
      suggestLearnedWords(
        base.map((seg, idx) => ({ before: seg.text, after: next[idx]?.text ?? seg.text })),
      );
      setNotice('캘린더 일정과 내 단어를 참고해 오인식과 띄어쓰기를 교정했어요.');
    } catch (e) {
      if (!mountedRef.current) return;
      setNotice(e instanceof Error ? e.message : '글을 정밀 교정하지 못했어요.');
    } finally {
      polishingRef.current = false;
      if (mountedRef.current) setPolishing(false);
    }
  }, [fullContext, onSegments, polishKey, polishPair, segments, suggestLearnedWords]);

  // 녹음 원본이 있으면 재생해요.
  const recording = useMemo(
    () =>
      result.recordingId ? listRecordings().find((r) => r.id === result.recordingId) : undefined,
    [result.recordingId],
  );

  // 데스크톱 소리: 메모리에 없으면 이 PC에 남긴 WAV를 불러와요(녹음 원본 남기기를 켰을 때).
  const [loadedAudio, setLoadedAudio] = useState<{ key: string; pcm: Uint8Array } | null>(null);
  useEffect(() => {
    const key = result.audioKey;
    if (!key) return;
    let alive = true;
    void loadDesktopAudio(key).then((pcm) => {
      if (alive && pcm) setLoadedAudio({ key, pcm });
    });
    return () => {
      alive = false;
    };
  }, [result.audioKey]);
  const desktopPcm =
    desktopAudio(result.audioKey) ??
    (loadedAudio && loadedAudio.key === result.audioKey ? loadedAudio.pcm : undefined);

  // 화자를 나눌 소리: 휴대폰 녹음 원본, 또는 데스크톱 소리
  const speakerSource = useMemo<SpeakerSource | undefined>(
    () => recording ?? (desktopPcm ? { pcm: desktopPcm } : undefined),
    [recording, desktopPcm],
  );

  const shouldAutoSplit = Boolean(
    autoSpeakers &&
    !refining &&
    speakerSource &&
    canFindSpeakers() &&
    speakerModelReady() &&
    !bySpeaker &&
    segments.length > 0 &&
    polishKey &&
    autoSplitDoneKey !== polishKey,
  );

  // "끝나면 자동 화자 나누기"가 켜져 있고 녹음 원본과 모델이 준비됐으면 정밀 보정 직후 한 번 화자를 나눠요.
  useEffect(() => {
    if (!shouldAutoSplit || !speakerSource || !polishKey) return;
    if (autoSplitKeyRef.current === polishKey) return;
    autoSplitKeyRef.current = polishKey;
    const key = polishKey;
    setAutoSplitting({ ratio: 0 });
    void findSpeakers(speakerSource, undefined, {
      denoise,
      onProgress: (ratio) => {
        if (mountedRef.current) setAutoSplitting({ ratio });
      },
    })
      .then((turns) => {
        if (!mountedRef.current) return;
        const labeled = assignSpeakers(segments, turns);
        setPolishPair(null);
        onSegments(labeled);
        onSpeakerNames?.({});
      })
      .catch(() => {})
      .finally(() => {
        if (mountedRef.current) {
          setAutoSplitting(null);
          setAutoSplitDoneKey(key);
        }
      });
  }, [denoise, onSegments, onSpeakerNames, polishKey, speakerSource, segments, shouldAutoSplit]);

  // "끝나면 자동 문맥 교정"이 켜져 있으면 2단계 정밀 보정과 자동 화자 나누기가 끝난 뒤 한 번 자동 교정해요.
  useEffect(() => {
    if (
      !autoPolish ||
      !aiAllowed ||
      refining ||
      autoSplitting ||
      shouldAutoSplit ||
      !polishKey ||
      segments.length === 0
    )
      return;
    if (autoPolishedKeyRef.current === polishKey) return;
    autoPolishedKeyRef.current = polishKey;
    void runContextPolish();
  }, [
    aiAllowed,
    autoPolish,
    autoSplitting,
    polishKey,
    refining,
    runContextPolish,
    segments.length,
    shouldAutoSplit,
  ]);

  const toggleRawPolished = () => {
    if (!polishPair) return;
    const showingRaw = !polishPair.showingRaw;
    setPolishPair({ ...polishPair, showingRaw });
    onSegments(showingRaw ? polishPair.raw : polishPair.polished);
  };
  // 받아쓰기가 끝나면 뒤에서 찾은 카드. 요약 탭에 있어서 지나치지 않게 위에 한 줄로 알려요.
  const foundCards = found?.kind === 'found' ? found.cards : [];

  // 들을 소리: 휴대폰 녹음 원본, 또는 데스크톱 메모리에 둔 소리(WAV blob)
  const audioUri = recording
    ? recording.file.uri
    : desktopPcm
      ? desktopAudioUrl(result.audioKey)
      : null;
  const canPlay = audioUri !== null;
  const player = useAudioPlayer(audioUri);
  const status = useAudioPlayerStatus(player);
  const nowMs = (status.currentTime ?? 0) * 1000;
  const totalMs = recording ? recording.seconds * 1000 : result.durationMs;
  const seek = (ms: number) => {
    if (!canPlay) return;
    void player.seekTo(Math.max(0, Math.min(totalMs, ms)) / 1000);
    if (!status.playing) player.play();
  };

  const lineAt = (ms: number) => {
    let at = -1;
    lines.forEach((l, i) => {
      if (l.startMs <= ms) at = i;
    });
    return at;
  };
  const focusLine = focusMs !== undefined ? lineAt(focusMs) : -1;
  // 카드에서 "들어 보기"로 왔으면 녹음이 열리는 대로 그 자리부터 들려줘요.
  const loaded = status.isLoaded;
  useEffect(() => {
    if (focusMs === undefined || !canPlay || !loaded || focusDone.current) return;
    focusDone.current = true;
    void player.seekTo(Math.max(0, focusMs) / 1000);
    player.play();
  }, [focusMs, canPlay, loaded, player]);

  const isHighlighted = (start: number, end: number) =>
    marks.some((m) => m.highlight && m.ms >= start && m.ms < end);
  const pickedLine = picked !== null ? lines[picked] : undefined;
  const closePicked = () => {
    setPicked(null);
    setMemoDraft(null);
    setEditDraft(null);
    setReassigningSpeaker(false);
  };
  const saveLineEdit = () => {
    if (picked === null || !pickedLine || editDraft === null) return;
    const nextText = editDraft.trim();
    if (!nextText || nextText === pickedLine.text) {
      closePicked();
      return;
    }
    const beforeText = pickedLine.text;
    const nextSegments: SttSegment[] = lines.map((l, idx) =>
      idx === picked ? { ...l, text: nextText } : { ...l },
    );
    if (polishPair) {
      setPolishPair(
        polishPair.showingRaw
          ? { ...polishPair, raw: nextSegments }
          : { ...polishPair, polished: nextSegments },
      );
    }
    onSegments(nextSegments);
    suggestLearnedWords([{ before: beforeText, after: nextText }]);
    setNotice('문장을 고쳤어요.');
    closePicked();
  };
  const reassignLineSpeaker = (targetSpeaker: number) => {
    if (picked === null || !pickedLine) return;
    if (pickedLine.speaker === targetSpeaker) {
      closePicked();
      return;
    }
    const nextSegments: SttSegment[] = lines.map((l, idx) =>
      idx === picked ? { ...l, speaker: targetSpeaker } : { ...l },
    );
    if (polishPair) {
      setPolishPair(
        polishPair.showingRaw
          ? { ...polishPair, raw: nextSegments }
          : { ...polishPair, polished: nextSegments },
      );
    }
    onSegments(nextSegments);
    setNotice(`이 문장을 ${speakerLabel(targetSpeaker, speakerNames)}로 바꿨어요.`);
    closePicked();
  };
  const handleMergeSpeakers = (fromSpeaker: number, intoSpeaker: number) => {
    const nextSegments = mergeSpeakerIds(segments, fromSpeaker, intoSpeaker);
    const nextNames = mergeSpeakerNames(speakerNames, fromSpeaker, intoSpeaker);
    if (polishPair) {
      setPolishPair({
        ...polishPair,
        raw: mergeSpeakerIds(polishPair.raw, fromSpeaker, intoSpeaker),
        polished: mergeSpeakerIds(polishPair.polished, fromSpeaker, intoSpeaker),
      });
    }
    onSegments(nextSegments);
    onSpeakerNames?.(nextNames);
    setNotice(
      `${speakerLabel(fromSpeaker, speakerNames)} 내용을 ${speakerLabel(intoSpeaker, speakerNames)}로 합쳤어요.`,
    );
  };
  const saveTitle = () => {
    if (titleDraft === null) return;
    const clean = titleDraft.trim();
    setTitleDraft(null);
    if (clean && clean !== title) onTitleChange?.(clean);
  };
  const toggleHighlight = () => {
    if (!pickedLine || !onMarks) return;
    const { startMs, endMs } = pickedLine;
    onMarks(
      isHighlighted(startMs, endMs)
        ? marks.filter((m) => !(m.highlight && m.ms >= startMs && m.ms < endMs))
        : [...marks, { ms: startMs, highlight: true }],
    );
    closePicked();
  };
  const addMemo = () => {
    if (!pickedLine || !onMarks || !memoDraft?.trim()) return;
    onMarks([...marks, { ms: pickedLine.startMs, text: memoDraft.trim() }]);
    closePicked();
  };
  const makeCard = () => {
    if (!pickedLine) return;
    const line = pickedLine;
    closePicked();
    void addCardFromLine(line.text, noteId ? { sttNoteId: noteId, ms: line.startMs } : undefined)
      .then((cards) =>
        setNotice(
          cards.length
            ? `카드 ${cards.length}장을 만들었어요. 카드 탭의 확인 대기에 있어요.`
            : '카드를 만들지 못했어요.',
        ),
      )
      .catch((e: unknown) => setNotice(e instanceof Error ? e.message : String(e)));
  };

  const displayTitle = title?.trim() || '받아쓰기';
  // 회의록(일시·길이·참석자·대화). 화자 이름을 붙였으면 그 이름으로 적어요.
  const minutes = (): MinutesInput => ({
    title: displayTitle,
    startedAt: createdAt ? new Date(createdAt) : new Date(),
    durationMs: result.durationMs,
    lines,
    names: speakerNames,
    ...(meetingSummary ? { summary: meetingSummary } : {}),
  });

  // 받아쓰기 기록을 편집기 문서로 옮겨서 열어요. 같은 녹음이면 이미 만든 문서를 열어요.
  const [toDoc, setToDoc] = useState(false);
  // 아래 "내보내기" 시트. 고르면 시트를 닫고 해요.
  const [shareOpen, setShareOpen] = useState(false);
  const sheetDo = (run: () => void) => {
    setShareOpen(false);
    run();
  };
  const openAsDocument = async () => {
    if (!noteId || toDoc) return;
    setToDoc(true);
    try {
      const doc = await saveTranscriptDocument({
        noteId,
        title: displayTitle,
        lines,
        marks,
        names: speakerNames,
        durationMs: result.durationMs,
      });
      router.push({ pathname: '/editor/[id]', params: { id: doc.id } });
    } catch {
      // 저장에 실패하면 그대로 둬요. 다시 누르면 돼요.
    } finally {
      setToDoc(false);
    }
  };

  return (
    <View className="flex-1 bg-background">
      <View className="gap-2 px-5 pb-1 pt-4">
        {titleDraft !== null ? (
          <View className="flex-row items-center gap-2">
            <Input
              className="flex-1"
              value={titleDraft}
              onChangeText={setTitleDraft}
              placeholder="녹음 노트 제목"
              autoFocus
              returnKeyType="done"
              onSubmitEditing={saveTitle}
              accessibilityLabel="녹음 노트 제목"
            />
            <SmallButton label="저장" primary onPress={saveTitle} />
            <SmallButton label="취소" onPress={() => setTitleDraft(null)} />
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <Pressable
              disabled={!onTitleChange}
              onPress={() => setTitleDraft(displayTitle)}
              accessibilityRole={onTitleChange ? 'button' : undefined}
              accessibilityLabel={onTitleChange ? '노트 제목 고치기' : undefined}
              className="flex-1 flex-row items-center gap-1.5"
            >
              <Text numberOfLines={1} className="shrink text-[17px] font-bold text-foreground">
                {displayTitle}
              </Text>
              {result.durationMs ? (
                <Text className="text-[13px] text-muted-foreground">
                  {clock(result.durationMs)}
                </Text>
              ) : null}
              {onTitleChange ? (
                <Icon as={PencilIcon} size={13} className="text-muted-foreground" />
              ) : null}
            </Pressable>
            {tab === 'text' && lines.length > 0 ? (
              <Pressable
                onPress={() => {
                  setSearchOpen((open) => {
                    if (open) setSearchQuery('');
                    return !open;
                  });
                }}
                accessibilityRole="button"
                accessibilityLabel={searchOpen ? '검색 닫기' : '받아쓴 글 검색'}
                hitSlop={8}
                className="h-8 w-8 items-center justify-center rounded-full"
              >
                <Icon
                  as={SearchIcon}
                  size={17}
                  className={searchOpen ? 'text-primary' : 'text-foreground'}
                />
              </Pressable>
            ) : null}
            <Pressable onPress={onNew} accessibilityRole="button" hitSlop={8}>
              <Text className="text-sm font-bold text-primary">새로 받아쓰기</Text>
            </Pressable>
          </View>
        )}
      </View>
      <CountTabs
        items={[
          { key: 'text', label: '받아쓴 글' },
          { key: 'summary', label: '요약', count: foundCards.length || undefined },
          { key: 'memo', label: '메모', count: marks.length || undefined },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab !== 'summary' && (foundCards.length > 0 || found?.kind === 'finding') ? (
        <Pressable
          onPress={() => setTab('summary')}
          disabled={foundCards.length === 0}
          accessibilityRole="button"
          className="flex-row items-center gap-2 border-b border-border bg-primary-soft px-5 py-2.5"
        >
          {foundCards.length > 0 ? (
            <Icon as={ListTodoIcon} size={16} className="text-primary-soft-foreground" />
          ) : (
            <ActivityIndicator size="small" />
          )}
          <Text className="flex-1 text-[13px] font-bold text-primary-soft-foreground">
            {foundCards.length > 0
              ? `일정과 할 일 ${foundCards.length}장을 찾았어요`
              : '일정과 할 일을 찾는 중이에요'}
          </Text>
          {foundCards.length > 0 ? (
            <Text className="text-[13px] font-bold text-primary">확인하기</Text>
          ) : null}
        </Pressable>
      ) : null}
      {refining ? (
        <View className="gap-1.5 border-b border-border bg-muted px-5 py-2.5">
          <View className="flex-row items-center gap-2">
            <ActivityIndicator size="small" />
            <Text className="flex-1 text-[13px] font-bold text-foreground">
              {Math.round(refining.ratio * 100) > 0
                ? `${refiningLabel} ${Math.round(refining.ratio * 100)}%`
                : refiningLabel}
            </Text>
            {onCancelRefine ? <SmallButton label="취소" onPress={onCancelRefine} /> : null}
          </View>
          {Math.round(refining.ratio * 100) > 0 ? (
            <Progress value={Math.round(refining.ratio * 100)} className="h-1" />
          ) : null}
        </View>
      ) : null}
      {autoSplitting ? (
        <View className="flex-row items-center gap-2 border-b border-border bg-muted px-5 py-2.5">
          <ActivityIndicator size="small" />
          <Text className="flex-1 text-[13px] font-bold text-foreground">
            {autoSplitting.ratio > 0 && autoSplitting.ratio < 1
              ? `목소리를 자동으로 나누는 중 ${Math.round(autoSplitting.ratio * 100)}%`
              : '목소리를 자동으로 나누는 중이에요'}
          </Text>
        </View>
      ) : null}
      {notice ? (
        <Pressable
          onPress={() => setNotice(null)}
          accessibilityRole="button"
          className="border-b border-border bg-muted px-5 py-2.5"
        >
          <Text className="text-[13px] text-foreground">{notice}</Text>
        </Pressable>
      ) : null}
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName={tab === 'text' ? 'gap-1 px-2 pb-6 pt-3' : 'px-5 pb-6 pt-4'}
      >
        {tab === 'text' ? (
          <>
            {searchOpen ? (
              <View className="mx-3 mb-2 flex-row items-center gap-2">
                <Input
                  className="flex-1"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="받아쓴 글에서 검색"
                  autoFocus
                  returnKeyType="search"
                  accessibilityLabel="받아쓴 글 검색"
                />
                {trimmedQuery ? (
                  <Text className="text-[13px] font-bold text-primary">
                    {`${visibleLines.length}줄`}
                  </Text>
                ) : null}
                <Pressable
                  onPress={() => {
                    if (searchQuery) setSearchQuery('');
                    else setSearchOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="검색 닫기"
                  hitSlop={8}
                  className="h-8 w-8 items-center justify-center"
                >
                  <Icon as={XIcon} size={16} className="text-muted-foreground" />
                </Pressable>
              </View>
            ) : null}
            {polishPair ? (
              <View className="mx-3 mb-2 flex-row items-center gap-2 rounded-xl bg-muted px-3 py-2">
                <Icon as={SparklesIcon} size={15} className="text-primary" />
                <Text className="flex-1 text-[13px] font-semibold text-foreground">
                  {polishPair.showingRaw ? '받아쓴 원문 보는 중' : '문맥 정밀 교정본 보는 중'}
                </Text>
                <SmallButton
                  label={polishPair.showingRaw ? '교정본 보기' : '원문 보기'}
                  onPress={toggleRawPolished}
                />
              </View>
            ) : aiAllowed && lines.length > 0 ? (
              <View className="mx-3 mb-2 flex-row items-center gap-2 rounded-xl bg-muted px-3 py-2">
                {polishing ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <Icon as={SparklesIcon} size={15} className="text-primary" />
                )}
                <Text className="flex-1 text-[13px] text-foreground">
                  {polishing
                    ? '일정과 내 단어로 오인식을 고치는 중이에요'
                    : '일정과 내 단어로 오인식과 띄어쓰기를 고쳐요'}
                </Text>
                {!polishing ? (
                  <SmallButton label="정밀 교정" primary onPress={() => void runContextPolish()} />
                ) : null}
              </View>
            ) : null}
            {onLearnWord && learnedCandidates.length > 0 ? (
              <View className="mx-3 mb-2 gap-2 rounded-xl bg-muted px-3 py-2.5">
                <View className="flex-row items-start gap-2">
                  <View className="flex-1 gap-0.5">
                    <Text className="text-[13px] font-semibold text-foreground">
                      고친 단어를 내 단어에 넣을까요?
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      넣어 두면 다음 받아쓰기부터 더 잘 알아들어요.
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setLearnedCandidates([])}
                    accessibilityRole="button"
                    accessibilityLabel="단어 제안 닫기"
                    hitSlop={8}
                    className="h-6 w-6 items-center justify-center"
                  >
                    <Icon as={XIcon} size={14} className="text-muted-foreground" />
                  </Pressable>
                </View>
                <View className="flex-row flex-wrap gap-2">
                  {learnedCandidates.map((word) => (
                    <Pressable
                      key={word}
                      onPress={() => {
                        onLearnWord(word);
                        setLearnedCandidates((prev) => prev.filter((w) => w !== word));
                        setNotice(`"${word}" 단어를 내 단어에 넣었어요.`);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${word} 내 단어에 넣기`}
                      className="h-8 flex-row items-center gap-1 rounded-full border border-primary bg-primary-soft px-3"
                    >
                      <Icon as={PlusIcon} size={13} className="text-primary-soft-foreground" />
                      <Text className="text-[13px] font-semibold text-primary-soft-foreground">
                        {word}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            {bySpeaker && onSpeakerNames ? (
              <SpeakerBar lines={lines} names={speakerNames} onEdit={setNaming} />
            ) : null}
            {lines.length === 0 ? (
              <Text className="px-3 py-4 text-base text-muted-foreground">
                알아들은 말이 없어요.
              </Text>
            ) : visibleLines.length === 0 ? (
              <Text className="px-3 py-4 text-base text-muted-foreground">검색 결과가 없어요.</Text>
            ) : (
              visibleLines.map(({ line, index: i }) => {
                const rawWords = line.text.split(' ');
                const span = Math.max(1, line.endMs - line.startMs);
                const inLine = (ms: number) => ms >= line.startMs && ms < line.endMs;
                const playing =
                  canPlay && status.playing && inLine(nowMs)
                    ? Math.min(
                        rawWords.length - 1,
                        Math.floor(((nowMs - line.startMs) / span) * rawWords.length),
                      )
                    : undefined;
                const memo = marks
                  .filter((m) => m.text && inLine(m.ms))
                  .map((m) => `${clock(m.ms)} ${m.text}`)
                  .join('\n');
                const lit = isHighlighted(line.startMs, line.endMs);
                const words = rawWords.map((w) => ({
                  text: w,
                  highlight:
                    lit || (trimmedQuery.length > 0 && w.toLowerCase().includes(trimmedQuery)),
                }));
                return (
                  <View
                    key={`${line.startMs}:${i}`}
                    onLayout={
                      i === focusLine
                        ? (e) => {
                            const y = e.nativeEvent.layout.y;
                            scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
                          }
                        : undefined
                    }
                  >
                    <TranscriptBlock
                      time={
                        line.speaker !== undefined
                          ? `${clock(line.startMs)}  ${speakerLabel(line.speaker, speakerNames)}`
                          : clock(line.startMs)
                      }
                      words={words}
                      playingIndex={playing}
                      bookmarked={marks.some((m) => !m.text && !m.highlight && inLine(m.ms))}
                      memo={memo || undefined}
                      selected={i === picked || i === focusLine}
                      onLongPress={() => setPicked(i)}
                      onWordPress={
                        canPlay
                          ? (w) => seek(line.startMs + (w / Math.max(1, words.length)) * span)
                          : undefined
                      }
                    />
                  </View>
                );
              })
            )}
            {lines.length > 0 ? (
              <Text className="px-3 pt-2 text-xs text-muted-foreground">
                문장을 길게 누르면 고치기, 하이라이트, 메모, 카드로 만들기를 할 수 있어요.
              </Text>
            ) : null}
            <View className="px-3 pt-4">
              <SpeakerSplit
                source={speakerSource}
                segments={segments}
                denoise={denoise}
                onSegments={(next) => {
                  setPolishPair(null);
                  onSegments(next);
                  // 다시 나누면 화자 번호가 바뀌어서 붙인 이름을 지워요.
                  onSpeakerNames?.({});
                }}
              />
            </View>
          </>
        ) : tab === 'summary' ? (
          <SummaryTab
            text={text}
            found={found}
            context={fullContext}
            onCards={onCards}
            onSeek={canPlay ? seek : undefined}
            lines={lines}
            speakerNames={speakerNames}
            meeting={meetingSummary}
            onMeeting={changeMeeting}
          />
        ) : (
          <MemoTab
            marks={marks}
            memos={memos.length}
            lines={lines}
            onSeek={canPlay ? seek : undefined}
          />
        )}
      </ScrollView>
      {tab === 'text' && lines.length > 0 ? (
        // 다 받아쓴 뒤 할 일은 두 가지로: 문서로 저장(이어 쓰기) 또는 내보내기(공유·파일·다듬기).
        <View className="flex-row gap-2 border-t border-border bg-background px-5 py-3">
          {noteId ? (
            <Button className="flex-1" disabled={toDoc} onPress={() => void openAsDocument()}>
              <Icon as={FileTextIcon} size={16} className="text-primary-foreground" />
              <Text>{toDoc ? '문서 만드는 중' : '문서로 저장'}</Text>
            </Button>
          ) : null}
          <Button variant="outline" className="flex-1" onPress={() => setShareOpen(true)}>
            <Icon as={Share2Icon} size={16} className="text-foreground" />
            <Text>내보내기</Text>
          </Button>
        </View>
      ) : null}
      {canPlay ? (
        <PlayerBar
          current={clock(nowMs)}
          total={clock(totalMs)}
          progress={totalMs ? Math.min(1, nowMs / totalMs) : 0}
          playing={status.playing}
          onToggle={() => (status.playing ? player.pause() : player.play())}
          onBack={() => seek(nowMs - SKIP_MS)}
          onForward={() => seek(nowMs + SKIP_MS)}
          onSpeed={(rate) => player.setPlaybackRate(rate)}
        />
      ) : null}

      {onSpeakerNames ? (
        <SpeakerSheet
          speaker={naming}
          names={speakerNames}
          lines={lines}
          noteId={noteId}
          onPlay={canPlay ? seek : undefined}
          onChange={onSpeakerNames}
          onMerge={handleMergeSpeakers}
          onClose={() => setNaming(null)}
        />
      ) : null}

      <Modal
        visible={shareOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setShareOpen(false)}
      >
        <View className="flex-1 justify-end">
          <Pressable
            onPress={() => setShareOpen(false)}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <BottomSheet>
            <Text className="pb-1 text-xs font-bold text-muted-foreground">내보내기</Text>
            <Action
              icon={CopyIcon}
              label="글로 공유"
              hint="카톡, 메일 등에 바로"
              onPress={() => sheetDo(() => void Share.share({ message: text }))}
            />
            <Action
              icon={FileTypeIcon}
              label="Word 회의록"
              hint=".docx (Word·한글)"
              onPress={() =>
                sheetDo(
                  () =>
                    void shareBytesFile(
                      `${displayTitle} 회의록 ${stamp()}.docx`,
                      minutesDocx(minutesBlocks(minutes())),
                      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    ).catch(shareFailed),
                )
              }
            />
            <Action
              icon={FileTextIcon}
              label="Markdown 회의록"
              hint=".md (Notion·Obsidian)"
              onPress={() =>
                sheetDo(
                  () =>
                    void shareTextFile(
                      `${displayTitle} 회의록 ${stamp()}.md`,
                      toMinutesMarkdown(minutes()),
                      'text/markdown',
                    ).catch(shareFailed),
                )
              }
            />
            <Action
              icon={ClockIcon}
              label="시각 붙인 글"
              hint=".txt"
              onPress={() =>
                sheetDo(
                  () =>
                    void shareTextFile(
                      `${displayTitle} ${stamp()}.txt`,
                      toTimedText(lines, speakerNames),
                      'text/plain',
                    ).catch(shareFailed),
                )
              }
            />
            <Action
              icon={CaptionsIcon}
              label="자막"
              hint=".srt"
              onPress={() =>
                sheetDo(
                  () =>
                    void shareTextFile(
                      `${displayTitle} ${stamp()}.srt`,
                      toSrt(lines, speakerNames),
                      'application/x-subrip',
                    ).catch(shareFailed),
                )
              }
            />
            {(aiAllowed && !polishing) || (recording && onRefine && !refining) ? (
              <Text className="pb-1 pt-4 text-xs font-bold text-muted-foreground">글 다듬기</Text>
            ) : null}
            {aiAllowed && !polishing ? (
              <Action
                icon={SparklesIcon}
                label="AI로 오타 고치기"
                hint="일정과 내 단어 참고, 시각은 그대로, 글만 보내요"
                onPress={() => sheetDo(() => void runContextPolish())}
              />
            ) : null}
            {recording && onRefine && !refining ? (
              <Action
                icon={RefreshCwIcon}
                label="정밀 모델로 다시 받아쓰기"
                hint={refineModelLabel ?? '한국어 특화'}
                onPress={() => sheetDo(onRefine)}
              />
            ) : null}
          </BottomSheet>
        </View>
      </Modal>

      <Modal
        visible={pickedLine !== undefined}
        transparent
        animationType="slide"
        onRequestClose={closePicked}
      >
        <KeyboardAvoidingView behavior="padding" className="flex-1 justify-end">
          <Pressable
            onPress={closePicked}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <BottomSheet>
            {pickedLine ? (
              <View className="gap-1 pb-2">
                <Text className="text-xs font-bold text-muted-foreground">
                  {pickedLine.speaker !== undefined
                    ? `${clock(pickedLine.startMs)}  ${speakerLabel(pickedLine.speaker, speakerNames)}`
                    : clock(pickedLine.startMs)}
                </Text>
                <Text numberOfLines={3} className="text-[15px] leading-6 text-foreground">
                  {pickedLine.text}
                </Text>
              </View>
            ) : null}
            {memoDraft !== null ? (
              <View className="flex-row items-center gap-2 py-2">
                <Input
                  className="flex-1"
                  value={memoDraft}
                  onChangeText={setMemoDraft}
                  placeholder="이 문장에 남길 메모"
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={addMemo}
                  accessibilityLabel="문장 메모"
                />
                <SmallButton label="남기기" primary onPress={addMemo} />
              </View>
            ) : editDraft !== null ? (
              <View className="gap-3 py-2">
                <Textarea
                  className="min-h-24"
                  value={editDraft}
                  onChangeText={setEditDraft}
                  placeholder="고칠 문장을 적어 주세요"
                  autoFocus
                  accessibilityLabel="문장 고치기"
                />
                <View className="flex-row items-center justify-between gap-2">
                  {canPlay && pickedLine ? (
                    <SmallButton label="다시 듣기" onPress={() => seek(pickedLine.startMs)} />
                  ) : (
                    <View />
                  )}
                  <View className="flex-row items-center gap-2">
                    <SmallButton label="취소" onPress={() => setEditDraft(null)} />
                    <SmallButton label="저장" primary onPress={saveLineEdit} />
                  </View>
                </View>
              </View>
            ) : reassigningSpeaker && pickedLine ? (
              <View className="gap-3 py-2">
                <Text className="text-[13px] font-bold text-muted-foreground">
                  이 문장을 말한 사람 고르기
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {speakerIds.map((s) => {
                    const current = s === pickedLine.speaker;
                    return (
                      <Pressable
                        key={s}
                        onPress={() => reassignLineSpeaker(s)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: current }}
                        className={cn(
                          'h-9 flex-row items-center rounded-full border px-3',
                          current
                            ? 'border-primary bg-primary-soft'
                            : 'border-border bg-background',
                        )}
                      >
                        <Text
                          className={cn(
                            'text-[13px]',
                            current ? 'font-bold text-primary-soft-foreground' : 'text-foreground',
                          )}
                        >
                          {speakerLabel(s, speakerNames)}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    onPress={() =>
                      reassignLineSpeaker(
                        speakerIds.length > 0 ? speakerIds[speakerIds.length - 1]! + 1 : 0,
                      )
                    }
                    accessibilityRole="button"
                    className="h-9 flex-row items-center gap-1 rounded-full border border-dashed border-border bg-background px-3"
                  >
                    <Icon as={PlusIcon} size={13} className="text-muted-foreground" />
                    <Text className="text-[13px] text-foreground">새 화자</Text>
                  </Pressable>
                </View>
                <SmallButton label="뒤로" onPress={() => setReassigningSpeaker(false)} />
              </View>
            ) : (
              <View>
                {pickedLine ? (
                  <Action
                    icon={PencilIcon}
                    label="문장 고치기"
                    hint={onLearnWord ? '고친 고유명사는 내 단어로 제안해요' : undefined}
                    onPress={() => setEditDraft(pickedLine.text)}
                  />
                ) : null}
                {bySpeaker && pickedLine && pickedLine.speaker !== undefined ? (
                  <Action
                    icon={UsersIcon}
                    label="이 문장 화자 바꾸기"
                    hint={speakerLabel(pickedLine.speaker, speakerNames)}
                    onPress={() => setReassigningSpeaker(true)}
                  />
                ) : null}
                {onMarks && pickedLine ? (
                  <Action
                    icon={HighlighterIcon}
                    label={
                      isHighlighted(pickedLine.startMs, pickedLine.endMs)
                        ? '하이라이트 지우기'
                        : '하이라이트'
                    }
                    onPress={toggleHighlight}
                  />
                ) : null}
                {onMarks ? (
                  <Action
                    icon={NotebookPenIcon}
                    label="메모 남기기"
                    onPress={() => setMemoDraft('')}
                  />
                ) : null}
                <Action
                  icon={SquarePlusIcon}
                  label="카드로 만들기"
                  hint="확인 대기로 들어가요"
                  onPress={makeCard}
                />
                {onSpeakerNames && pickedLine && pickedLine.speaker !== undefined ? (
                  <Action
                    icon={UserRoundPenIcon}
                    label="말한 사람 이름 붙이기"
                    hint={speakerLabel(pickedLine.speaker, speakerNames)}
                    onPress={() => {
                      const who = pickedLine.speaker!;
                      closePicked();
                      setNaming(who);
                    }}
                  />
                ) : null}
                {canPlay && pickedLine ? (
                  <Action
                    icon={PlayIcon}
                    label="여기부터 듣기"
                    onPress={() => {
                      seek(pickedLine.startMs);
                      closePicked();
                    }}
                  />
                ) : null}
              </View>
            )}
            <View style={{ height: insets.bottom }} />
          </BottomSheet>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function Action({
  icon,
  label,
  hint,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" className="border-t border-border">
      <ActionRow icon={icon} label={label} hint={hint} />
    </Pressable>
  );
}

/** 메모 탭: 녹음 중에 남긴 북마크와 메모. 누르면 그 자리부터 재생해요. */
function MemoTab({
  marks,
  memos,
  lines,
  onSeek,
}: {
  marks: Mark[];
  memos: number;
  lines: { startMs: number; endMs: number; text: string }[];
  onSeek?: (ms: number) => void;
}) {
  const lineText = (ms: number) =>
    lines.find((l) => ms >= l.startMs && ms < l.endMs)?.text ??
    lines.find((l) => l.startMs >= ms)?.text ??
    '';
  if (marks.length === 0)
    return (
      <Text className="text-base leading-6 text-muted-foreground">
        녹음하는 동안 북마크나 메모를 남기거나, 받아쓴 글에서 문장을 길게 눌러 하이라이트하면 여기에
        시각과 같이 모여요.
      </Text>
    );
  return (
    <View>
      <Text className="pb-2 text-[13px] font-bold text-muted-foreground">
        남긴 표시 {marks.length}개{memos ? `, 메모 ${memos}개` : ''}
      </Text>
      {[...marks]
        .sort((a, b) => a.ms - b.ms)
        .map((m, i) => (
          <Pressable
            key={`${m.ms}:${i}`}
            onPress={onSeek ? () => onSeek(m.ms) : undefined}
            disabled={!onSeek}
            className="min-h-12 flex-row items-center gap-3 border-t border-border py-2"
          >
            <View className="w-16 flex-row items-center gap-1">
              <Icon as={onSeek ? PlayIcon : ClockIcon} size={11} className="text-primary" />
              <Text className="text-[13px] font-bold text-primary">{clock(m.ms)}</Text>
            </View>
            {m.text ? (
              <Text className="flex-1 text-base text-foreground">{m.text}</Text>
            ) : m.highlight ? (
              <View className="flex-1 flex-row items-center gap-1.5">
                <Icon as={HighlighterIcon} size={14} className="text-idea" />
                <Text numberOfLines={2} className="flex-1 bg-idea-soft text-base text-foreground">
                  {lineText(m.ms)}
                </Text>
              </View>
            ) : (
              <View className="flex-1 flex-row items-center gap-1.5">
                <Icon as={BookmarkIcon} size={14} className="text-secondary" />
                <Text className="text-base text-muted-foreground">북마크</Text>
              </View>
            )}
          </Pressable>
        ))}
    </View>
  );
}
