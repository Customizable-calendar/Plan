import { Button, cn, Icon, Switch, Text } from '@noteapp/ui';
import {
  AudioLinesIcon,
  CloudIcon,
  FileAudioIcon,
  LanguagesIcon,
  MicIcon,
  PictureInPicture2Icon,
  RefreshCwIcon,
  Share2Icon,
  SmartphoneIcon,
  SparklesIcon,
  Trash2Icon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { hasDecoder } from '@/modules/stt-native';

import { SPEECH_LEVEL } from './chunker';
import { desktopAudioBridge, isDesktopSttAvailable, pickDesktopAudio } from './desktop';
import { testMicrophone } from './engine';
import {
  importAudioFile,
  listRecordings,
  type Recording,
  recordingsBytes,
  removeRecording,
} from './recordings';
import { shareFailed, shareFile } from './share';
import { SmallButton } from './SmallButton';

// 받아쓰기 화면 아래 도구들이에요. 디자인 시스템처럼 상자 없이 위쪽 구분선으로 나눠요.

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** 소리 크기 막대(0~1). 말이 들릴 만큼이면 진한 색이에요. */
export function LevelBar({ level }: { level: number }) {
  const heard = level >= SPEECH_LEVEL;
  return (
    <View
      className="h-1 overflow-hidden rounded-full bg-muted"
      accessibilityRole="progressbar"
      accessibilityLabel="마이크 소리 크기"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(level * 100) }}
    >
      <View
        className={cn('h-full rounded-full', heard ? 'bg-secondary' : 'bg-muted-foreground')}
        style={{ width: `${Math.round(level * 100)}%` }}
      />
    </View>
  );
}

/** 도구 한 줄: 아이콘, 이름, 설명, 오른쪽 요소. 누를 수 있으면 onPress */
function ToolRow({
  icon,
  label,
  hint,
  right,
  onPress,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  right?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      className={cn(
        'min-h-14 flex-row items-center gap-3 border-t border-border py-3',
        disabled && 'opacity-50',
      )}
    >
      <Icon as={icon} size={20} className="text-foreground" />
      <View className="flex-1 gap-0.5">
        <Text className="text-[15px] text-foreground">{label}</Text>
        {hint ? <Text className="text-[13px] leading-5 text-muted-foreground">{hint}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

/** 이만큼 지나면 마이크 확인을 알아서 멈춰요. */
const CHECK_MS = 10_000;

/** 녹음 전에 마이크 소리가 잘 들어오는지 막대로 봐요. 녹음은 안 해요(Whispering 참고). */
export function MicCheck() {
  const [level, setLevel] = useState<number | null>(null);
  const [heard, setHeard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => Promise<void>) | null>(null);

  const stop = async () => {
    const s = stopRef.current;
    stopRef.current = null;
    setLevel(null);
    await s?.().catch(() => {});
  };

  useEffect(() => {
    if (level === null) return;
    const timer = setTimeout(() => void stop(), CHECK_MS);
    return () => clearTimeout(timer);
    // 켤 때 한 번만 시간을 재요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level === null]);

  // 화면을 나가면 마이크를 닫아요.
  useEffect(() => () => void stopRef.current?.().catch(() => {}), []);

  const startCheck = async () => {
    setError(null);
    setHeard(false);
    try {
      stopRef.current = await testMicrophone((l) => {
        setLevel(l);
        if (l >= SPEECH_LEVEL) setHeard(true);
      });
      setLevel(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const testing = level !== null;
  return (
    <View>
      <ToolRow
        icon={MicIcon}
        label={testing ? '마이크 확인 끝내기' : '마이크 확인'}
        hint={
          error ??
          (testing
            ? heard
              ? '잘 들려요. 이대로 말하기를 시작하면 돼요.'
              : '아무 말이나 해 보세요. 막대가 진하게 움직이면 잘 들리는 거예요.'
            : '녹음하지 않고 소리가 잘 들어오는지만 봐요.')
        }
        onPress={() => void (testing ? stop() : startCheck())}
      />
      {testing ? (
        <View className="pb-3 pl-8">
          <LevelBar level={level} />
        </View>
      ) : null}
    </View>
  );
}

/** 녹음 원본 남기기 켜고 끄기 */
export function KeepAudioToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <ToolRow
      icon={FileAudioIcon}
      label="녹음 원본 남기기"
      hint="소리를 이 기기에만 남겨서 다시 듣고, 다시 받아쓰고, 화자를 나눠요. 1시간에 약 115MB예요."
      onPress={() => onChange(!on)}
      right={
        <Switch checked={on} onCheckedChange={onChange} accessibilityLabel="녹음 원본 남기기" />
      }
    />
  );
}

/** 한국어에 영어를 섞어 말할 때(english.ts). 영어 이름·줄임말을 영어 철자로 적어요. */
export function MixedEnglishToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <ToolRow
      icon={LanguagesIcon}
      label="영어 섞어 말해요"
      hint={
        'React, GitHub, API처럼 섞어 말한 영어를 영어로 적어요. 내 단어에 "리액트=React"처럼 적으면 그 말도 바꿔요.'
      }
      onPress={() => onChange(!on)}
      right={
        <Switch checked={on} onCheckedChange={onChange} accessibilityLabel="영어 섞어 말해요" />
      }
    />
  );
}

/** 끝나면 녹음을 팀 서버(Gemini)로 보내 더 정확하게 다시 받아써요(cloud.ts). 팀원만 보여요. */
export function CloudToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <ToolRow
      icon={CloudIcon}
      label="클라우드로 더 정확하게"
      hint="폰에서 받아쓴 결과를 먼저 보여 주고, 녹음을 팀 서버(Gemini)로 보내 다시 받아써요. 이때만 소리가 폰 밖으로 나가고 서버에 남지 않아요. 인터넷이 없거나 실패하면 폰 결과를 그대로 둬요."
      onPress={() => onChange(!on)}
      right={
        <Switch
          checked={on}
          onCheckedChange={onChange}
          accessibilityLabel="클라우드로 더 정확하게"
        />
      }
    />
  );
}

/** 폰·PC에서 나는 소리(영상, 온라인 회의 등)를 내 목소리와 같이 녹음해요. */
export function SystemAudioToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const desktop = Platform.OS === 'web';
  return (
    <ToolRow
      icon={SmartphoneIcon}
      label={desktop ? 'PC 소리도 같이 녹음' : '폰 소리도 같이 녹음'}
      hint={
        desktop
          ? '유튜브, 줌, 팀즈 같은 PC 시스템 소리를 내 마이크 목소리와 같이 받아써요.'
          : '영상이나 온라인 회의 소리를 내 목소리와 같이 받아써요. 녹음할 때마다 화면 공유를 허락해야 해요. 통화 소리나 녹음을 막아 둔 앱 소리는 안 들어가요.'
      }
      onPress={() => onChange(!on)}
      right={
        <Switch
          checked={on}
          onCheckedChange={onChange}
          accessibilityLabel={desktop ? 'PC 소리도 같이 녹음' : '폰 소리도 같이 녹음'}
        />
      }
    />
  );
}

/** 녹음 중 다른 앱 위에 작은 플로팅 녹음 아이콘을 띄워요(Android SYSTEM_ALERT_WINDOW). */
export function FloatingOverlayToggle({
  on,
  permitted,
  onChange,
}: {
  on: boolean;
  permitted: boolean;
  onChange: (on: boolean) => void;
}) {
  const active = on && permitted;
  return (
    <ToolRow
      icon={PictureInPicture2Icon}
      label="녹음 중 화면 위 플로팅 아이콘"
      hint={
        permitted
          ? '다른 앱을 쓰는 동안에도 작은 녹음 아이콘이 떠서 멈춤, 끝내기, 취소를 바로 누를 수 있어요.'
          : '켜면 다른 앱 위에 표시 권한 화면을 열어요. 허용하면 녹음 중 작은 플로팅 아이콘이 떠요.'
      }
      onPress={() => onChange(!active)}
      right={
        <Switch
          checked={active}
          onCheckedChange={onChange}
          accessibilityLabel="녹음 중 화면 위 플로팅 아이콘"
        />
      }
    />
  );
}

/** 2단계 온디바이스 정밀 보정(SenseVoice 즉시 완료 후 뒤에서 정밀 모델로 보정) */
export function TwoPassToggle({
  ready,
  downloading,
  modelLabel,
  on,
  onChange,
  onDownload,
}: {
  ready: boolean;
  downloading: boolean;
  modelLabel?: string;
  on: boolean;
  onChange: (on: boolean) => void;
  onDownload: () => void;
}) {
  if (!ready) {
    return (
      <ToolRow
        icon={SparklesIcon}
        label="녹음 후 정밀 보정 (2단계)"
        hint="한국어 정밀 모델(547MB)을 받으면 결과를 먼저 보여 주고 뒤에서 더 정확하게 다듬을 수 있어요."
        right={
          <SmallButton
            label={downloading ? '받는 중' : '모델 받기'}
            primary={!downloading}
            onPress={onDownload}
          />
        }
      />
    );
  }
  return (
    <ToolRow
      icon={SparklesIcon}
      label="녹음 후 정밀 보정 (2단계)"
      hint={
        modelLabel
          ? `결과를 먼저 바로 보여 주고, 뒤에서 ${modelLabel}로 한 번 더 다듬어요.`
          : '결과를 먼저 바로 보여 주고, 뒤에서 한국어 정밀 모델로 한 번 더 다듬어요.'
      }
      onPress={() => onChange(!on)}
      right={
        <Switch checked={on} onCheckedChange={onChange} accessibilityLabel="녹음 후 정밀 보정" />
      }
    />
  );
}

/** GTCRN 신경망 잡음 제거 켜고 끄기(정밀 보정 및 파일 받아쓰기 전처리) */
export function DenoiseToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <ToolRow
      icon={AudioLinesIcon}
      label="신경망 잡음 제거"
      hint="정밀 보정이나 파일 받아쓰기 전에 카페 소음과 주변 잡음을 기기 안에서 깎아요. 처음 쓸 때 0.5MB 모델을 받아요."
      onPress={() => onChange(!on)}
      right={
        <Switch checked={on} onCheckedChange={onChange} accessibilityLabel="신경망 잡음 제거" />
      }
    />
  );
}

/** 받아쓰기나 정밀 보정 완료 후 팀 AI 문맥 정밀 교정 자동 실행 켜고 끄기 */
export function AutoPolishToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <ToolRow
      icon={SparklesIcon}
      label="끝나면 자동 문맥 교정"
      hint="받아쓰기나 정밀 보정이 끝나면 일정과 내 단어로 오인식을 자동 교정해요. 원문은 그대로 남고 글만 보내요."
      onPress={() => onChange(!on)}
      right={
        <Switch
          checked={on}
          onCheckedChange={onChange}
          accessibilityLabel="끝나면 자동 문맥 교정"
        />
      }
    />
  );
}

/** 받아쓰기나 정밀 보정 뒤 녹음 원본으로 자동 화자 나누기 켜고 끄기 */
export function AutoSpeakersToggle({
  ready,
  on,
  onChange,
}: {
  ready: boolean;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <ToolRow
      icon={UsersIcon}
      label="끝나면 자동 화자 나누기"
      hint={
        ready
          ? '녹음 원본이 남았을 때 받아쓰기가 끝나면 기기 안에서 자동으로 목소리를 나눠요.'
          : '화자 구분 모델(45MB)을 한 번 받아 두고 녹음 원본을 남기면 자동으로 목소리를 나눠요.'
      }
      onPress={() => onChange(!on)}
      right={
        <Switch
          checked={on}
          onCheckedChange={onChange}
          accessibilityLabel="끝나면 자동 화자 나누기"
        />
      }
    />
  );
}

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 * 1024
    ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)}GB`
    : `${Math.round(bytes / 1024 / 1024)}MB`;

function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
}) {
  return (
    <Button variant="ghost" size="icon" onPress={onPress} accessibilityLabel={label}>
      <Icon as={icon} size={18} className="text-foreground" />
    </Button>
  );
}

/**
 * 남겨 둔 녹음 원본 목록. 지금 고른 모델로 다시 받아쓰거나, 내보내거나, 지워요.
 * refreshKey가 바뀌면 다시 읽어요(받아쓰기가 끝났을 때 등).
 */
/** 데스크톱에 남긴 소리(userData/stt/recordings) 크기와 모두 지우기 */
export function DesktopRecordings({ refreshKey }: { refreshKey: string }) {
  const [info, setInfo] = useState<{ count: number; bytes: number } | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    void desktopAudioBridge()
      ?.list()
      .then((list) => {
        if (alive) setInfo({ count: list.length, bytes: list.reduce((n, e) => n + e.bytes, 0) });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refreshKey, version]);

  const bridge = desktopAudioBridge();
  if (!bridge || !info || info.count === 0) return null;
  return (
    <View className="min-h-14 flex-row items-center gap-1 border-t border-border py-1.5">
      <Text className="flex-1 text-[13px] text-muted-foreground">
        이 PC에 남긴 녹음 {info.count}개, {sizeLabel(info.bytes)}
      </Text>
      <IconButton
        icon={Trash2Icon}
        label="남긴 녹음 모두 지우기"
        onPress={() =>
          void bridge.delete().then(
            () => setVersion((v) => v + 1),
            () => {},
          )
        }
      />
    </View>
  );
}

export function RecordingList({
  refreshKey,
  onAgain,
}: {
  refreshKey: string;
  onAgain: (recording: Recording) => void;
}) {
  // 지우면 version을 올려서 다시 읽어요.
  const [version, setVersion] = useState(0);
  const { list, bytes } = useMemo(() => {
    void refreshKey;
    void version;
    try {
      return { list: listRecordings(), bytes: recordingsBytes() };
    } catch {
      return { list: [] as Recording[], bytes: 0 };
    }
  }, [refreshKey, version]);

  if (list.length === 0) return null;
  return (
    <View>
      <Text className="pb-2 pt-4 text-[13px] font-bold text-muted-foreground">
        남긴 녹음 {list.length}개, {sizeLabel(bytes)}
      </Text>
      {list.map((r) => (
        <View
          key={r.id}
          className="min-h-14 flex-row items-center gap-1 border-t border-border py-1.5"
        >
          <View className="flex-1 gap-0.5">
            <Text className="text-[15px] text-foreground">
              {r.startedAt.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}
            </Text>
            <Text className="text-[13px] text-muted-foreground">{clock(r.seconds)}</Text>
          </View>
          <IconButton icon={RefreshCwIcon} label="다시 받아쓰기" onPress={() => onAgain(r)} />
          <IconButton
            icon={Share2Icon}
            label="내보내기"
            onPress={() => void shareFile(r.file, 'audio/wav').catch(shareFailed)}
          />
          <IconButton
            icon={Trash2Icon}
            label="지우기"
            onPress={() => {
              removeRecording(r.id);
              setVersion((v) => v + 1);
            }}
          />
        </View>
      ))}
    </View>
  );
}

/** PC에 있는 음성·동영상 파일을 가져와서 받아써요(데스크톱 앱). 파일은 기기에 따로 남기지 않아요. */
export function DesktopImportAudio({
  onImported,
}: {
  onImported: (file: { name: string; pcm: Uint8Array }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!isDesktopSttAvailable()) return null;

  const pick = async () => {
    setError(null);
    setBusy(true);
    try {
      const file = await pickDesktopAudio();
      if (file) onImported(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolRow
      icon={FileAudioIcon}
      label={busy ? '파일을 푸는 중이에요' : '음성 파일 가져와서 받아쓰기'}
      hint={error ?? '회의·강의 녹음(m4a, mp3, wav, mp4 등)을 골라요. 3시간까지 돼요.'}
      disabled={busy}
      onPress={() => void pick()}
    />
  );
}

/** 휴대폰에 있는 음성·동영상 파일을 가져와서 받아써요(Android 새 APK부터). */
export function ImportAudio({ onImported }: { onImported: (recording: Recording) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!hasDecoder()) return null;

  const pick = async () => {
    setError(null);
    setBusy(true);
    try {
      const recording = await importAudioFile();
      if (recording) onImported(recording);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolRow
      icon={FileAudioIcon}
      label={busy ? '파일을 바꾸는 중이에요' : '음성 파일 가져와서 받아쓰기'}
      hint={error ?? 'm4a, mp3, 동영상 등을 골라요. 원래 파일은 그대로예요.'}
      disabled={busy}
      onPress={() => void pick()}
    />
  );
}
