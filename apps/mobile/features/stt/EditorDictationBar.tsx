import { Icon, Progress, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { MicIcon, PauseIcon, PlayIcon, XIcon } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LevelBar } from './AudioTools';
import { isSttAvailable, prewarmStt, type SttResult } from './engine';
import { isDownloaded, MODELS, type SttModel } from './models';
import { SmallButton } from './SmallButton';
import { useDictation } from './useDictation';
import { loadWordPrefs } from './words';

// 편집기 하단 서식 막대 위에 붙는 빠른 받아쓰기 바예요. (담당: B)
// 편집기(A) 코드는 최소화하고, 모델 선택, 녹음, 실시간 미리보기, 삽입 콜백을 모두 여기서 처리해요.

const clock = (s: number) => {
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

/** 편집기 인라인 받아쓰기에 가장 적합한 다운로드 완료 모델을 골라요(실시간 속도 우선). */
function pickQuickModel(): SttModel | undefined {
  const priority = ['sensevoice', 'base', 'turbo-ko', 'buzzasr-ko'] as const;
  for (const id of priority) {
    const m = MODELS.find((row) => row.id === id);
    if (m && isDownloaded(m)) return m;
  }
  return MODELS.find(isDownloaded);
}

export interface EditorDictationBarProps {
  /** 받아쓴 글을 편집기 본문에 넣을 때 불려요. */
  onInsert: (text: string) => void;
  /** 빠른 받아쓰기 바를 닫을 때 불려요. */
  onClose: () => void;
}

/** 편집기 안에서 커서 위치나 미리보기 줄 아래에 말로 바로 글을 넣는 컴팩트 받아쓰기 바 */
export function EditorDictationBar({ onInsert, onClose }: EditorDictationBarProps) {
  const available = isSttAvailable();
  const model = useMemo(() => (available ? pickQuickModel() : undefined), [available]);

  if (!available) {
    return (
      <View className="flex-row items-center gap-2 border-t border-border bg-card px-4 py-3">
        <Text className="flex-1 text-[13px] text-muted-foreground">
          음성 받아쓰기는 개발 빌드 앱에서만 쓸 수 있어요.
        </Text>
        <SmallButton label="닫기" onPress={onClose} />
      </View>
    );
  }

  if (!model) {
    return (
      <View className="flex-row items-center gap-2 border-t border-border bg-card px-4 py-3">
        <Icon as={MicIcon} size={16} className="text-primary" />
        <Text className="flex-1 text-[13px] text-foreground">
          받아쓰기 모델을 먼저 한 번 받아야 해요.
        </Text>
        <SmallButton
          label="모델 준비"
          primary
          onPress={() => {
            onClose();
            router.push('/stt');
          }}
        />
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="닫기"
          hitSlop={8}
          className="h-8 w-8 items-center justify-center"
        >
          <Icon as={XIcon} size={16} className="text-muted-foreground" />
        </Pressable>
      </View>
    );
  }

  return <ActiveDictationBar model={model} onInsert={onInsert} onClose={onClose} />;
}

function ActiveDictationBar({
  model,
  onInsert,
  onClose,
}: {
  model: SttModel;
  onInsert: (text: string) => void;
  onClose: () => void;
}) {
  const [words, setWords] = useState<string[]>([]);
  const [wordsReady, setWordsReady] = useState(false);
  const [emptyNotice, setEmptyNotice] = useState(false);
  const startedRef = useRef(false);

  const handleDone = useCallback(
    (result: SttResult) => {
      const clean = result.text.trim();
      if (!clean) {
        setEmptyNotice(true);
        return;
      }
      onInsert(clean);
      onClose();
    },
    [onClose, onInsert],
  );

  const { state, start, finish, togglePause, cancel } = useDictation(model, handleDone, {
    words,
    keepAudio: false,
  });

  // 내 단어를 먼저 읽고 모델을 띄운 뒤 바로 녹음을 시작해요.
  useEffect(() => {
    let alive = true;
    loadWordPrefs()
      .then((prefs) => {
        if (!alive) return;
        setWords(prefs.added);
        prewarmStt(model, prefs.added);
      })
      .catch(() => {
        if (alive) prewarmStt(model);
      })
      .finally(() => {
        if (alive) setWordsReady(true);
      });
    return () => {
      alive = false;
    };
  }, [model]);

  useEffect(() => {
    if (!wordsReady || startedRef.current) return;
    startedRef.current = true;
    void start();
  }, [start, wordsReady]);

  const handleCancel = () => {
    void cancel().finally(onClose);
  };

  if (state.phase === 'transcribing') {
    const pct = Math.round(state.ratio * 100);
    return (
      <View className="gap-2 border-t border-border bg-card px-4 py-3">
        <View className="flex-row items-center justify-between">
          <Text className="text-[13px] font-bold text-foreground">
            {`말한 내용을 글로 정리하는 중 ${pct}%`}
          </Text>
          <SmallButton label="취소" onPress={handleCancel} />
        </View>
        <Progress value={pct} className="h-1" />
      </View>
    );
  }

  if (state.phase === 'error') {
    return (
      <View className="gap-2 border-t border-border bg-card px-4 py-3">
        <Text className="text-[13px] text-destructive">{state.message}</Text>
        <View className="flex-row items-center justify-end gap-2">
          <SmallButton label="닫기" onPress={onClose} />
          <SmallButton
            label="다시 말하기"
            primary
            onPress={() => {
              setEmptyNotice(false);
              void start();
            }}
          />
        </View>
      </View>
    );
  }

  if (emptyNotice && state.phase === 'done') {
    return (
      <View className="flex-row items-center gap-2 border-t border-border bg-card px-4 py-3">
        <Text className="flex-1 text-[13px] text-muted-foreground">알아들은 말이 없어요.</Text>
        <SmallButton
          label="다시"
          primary
          onPress={() => {
            setEmptyNotice(false);
            void start();
          }}
        />
        <SmallButton label="닫기" onPress={onClose} />
      </View>
    );
  }

  const isRecording = state.phase === 'recording';
  const livePartial = isRecording ? state.partial : '';
  const livePreview = isRecording ? state.preview : '';

  return (
    <View className="gap-2 border-t border-border bg-card px-4 py-3">
      <View className="flex-row items-center gap-2">
        <View className="h-2 w-2 rounded-full bg-destructive" />
        <Text className="text-[13px] font-bold text-foreground">
          {isRecording
            ? state.paused
              ? `잠시 멈춤 ${clock(state.seconds)}`
              : `받아쓰는 중 ${clock(state.seconds)}`
            : '마이크 준비 중'}
        </Text>
        <View className="flex-1" />
        {isRecording ? (
          <Pressable
            onPress={togglePause}
            accessibilityRole="button"
            accessibilityLabel={state.paused ? '이어서 녹음' : '잠시 멈춤'}
            hitSlop={8}
            className="h-8 w-8 items-center justify-center rounded-full bg-muted"
          >
            <Icon as={state.paused ? PlayIcon : PauseIcon} size={14} className="text-foreground" />
          </Pressable>
        ) : null}
        <SmallButton label="취소" onPress={handleCancel} />
        <SmallButton
          label="넣기"
          primary
          onPress={() => {
            if (isRecording) void finish();
            else onClose();
          }}
        />
      </View>
      {isRecording ? <LevelBar level={state.level} /> : null}
      <Text numberOfLines={3} className="text-[14px] leading-5 text-foreground">
        {livePartial || livePreview ? (
          <>
            {livePartial}
            {livePartial && livePreview ? ' ' : ''}
            <Text className="text-[14px] text-muted-foreground">{livePreview}</Text>
          </>
        ) : (
          <Text className="text-[13px] text-muted-foreground">
            말한 뒤 넣기를 누르면 본문에 바로 들어가요.
          </Text>
        )}
      </Text>
    </View>
  );
}
