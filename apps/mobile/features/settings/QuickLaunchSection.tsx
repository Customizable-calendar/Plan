import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, Share, Switch, Text, View } from 'react-native';

import { useThemeColors } from '@/lib/theme';
import {
  canDrawOverlay,
  hasOverlaySupport,
  hasQuickLaunchSupport,
  isQuickLauncherEnabled,
  openSideButtonSettings,
  requestOverlayPermission,
  setKeepAliveOverlay,
  setQuickLauncherEnabled,
} from '@/modules/stt-native';

// 전원(측면) 버튼 두 번 누르기 빠른 실행과 녹음 중 화면 위 플로팅 아이콘을 설정해요.
// - Android(갤럭시 등): '막쓰기' / '바로 녹음' 전용 런처 아이콘을 켜 두면
//   기기 설정의 측면 버튼 두 번 누르기(앱 열기)에서 바로 고를 수 있어요.
// - iPhone: 단축어 앱에서 URL 열기(noteapp://...)를 만들어 동작 버튼이나 뒷면 두 번 탭에 연결해요.

const MEMO_LINK = 'noteapp://cards?focus=memo';
const RECORD_LINK = 'noteapp://stt?start=1';

export function QuickLaunchSection() {
  const { colors } = useThemeColors();
  const quickSupported = hasQuickLaunchSupport();
  const overlaySupported = hasOverlaySupport();

  const [memoLauncher, setMemoLauncher] = useState(() =>
    quickSupported ? isQuickLauncherEnabled('memo') : false,
  );
  const [recordLauncher, setRecordLauncher] = useState(() =>
    quickSupported ? isQuickLauncherEnabled('record') : false,
  );
  const [overlayPermitted, setOverlayPermitted] = useState(() =>
    overlaySupported ? canDrawOverlay() : false,
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!quickSupported && !overlaySupported) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (quickSupported) {
        setMemoLauncher(isQuickLauncherEnabled('memo'));
        setRecordLauncher(isQuickLauncherEnabled('record'));
      }
      if (overlaySupported) {
        const ok = canDrawOverlay();
        setOverlayPermitted(ok);
        setKeepAliveOverlay(ok);
      }
    });
    return () => sub.remove();
  }, [quickSupported, overlaySupported]);

  const toggleMemoLauncher = (next: boolean) => {
    if (setQuickLauncherEnabled('memo', next)) {
      setMemoLauncher(next);
      setNotice(
        next
          ? '막쓰기 바로가기 아이콘을 켰어요. 아래 버튼을 눌러 측면 버튼 두 번 누르기에 연결해 보세요.'
          : '막쓰기 바로가기 아이콘을 숨겼어요.',
      );
    }
  };

  const toggleRecordLauncher = (next: boolean) => {
    if (setQuickLauncherEnabled('record', next)) {
      setRecordLauncher(next);
      setNotice(
        next
          ? '바로 녹음 아이콘을 켰어요. 측면 버튼 두 번 누르기 앱 열기에서 고를 수 있어요.'
          : '바로 녹음 아이콘을 숨겼어요.',
      );
    }
  };

  const shareDeepLink = async (label: string, url: string) => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        setNotice(`${label} 링크(${url})를 복사했어요.`);
        return;
      } catch {
        // 권한이 없으면 공유로 넘겨요.
      }
    }
    try {
      await Share.share({ message: url, title: label });
    } catch {
      setNotice(`${label} 링크: ${url}`);
    }
  };

  return (
    <View className="gap-4 rounded-xl bg-card p-4">
      <View className="gap-1">
        <Text className="text-[13px] font-semibold text-primary">빠른 실행</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {quickSupported
            ? '측면 버튼 두 번 누르기로 막쓰기나 바로 녹음을 바로 띄우고, 녹음 중 화면 위 플로팅 아이콘을 켤 수 있어요.'
            : '아이폰 단축어에서 동작 버튼이나 뒷면 두 번 탭에 아래 링크를 연결하면 바로 막쓰기나 녹음을 열 수 있어요.'}
        </Text>
      </View>

      {quickSupported ? (
        <>
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                측면 버튼용 막쓰기 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                켜면 갤럭시 설정, 유용한 기능, 측면 버튼, 두 번 누르기, 앱 열기에서 막쓰기를 고를 수
                있어요.
              </Text>
            </View>
            <Switch
              accessibilityLabel="측면 버튼용 막쓰기 아이콘"
              value={memoLauncher}
              onValueChange={toggleMemoLauncher}
              trackColor={{ false: colors.muted, true: colors.primary }}
              thumbColor={colors.background}
            />
          </View>

          <View className="h-px bg-border" />

          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                측면 버튼용 바로 녹음 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                켜면 측면 버튼 두 번 누르기로 바로 받아쓰기 녹음을 시작할 수 있어요.
              </Text>
            </View>
            <Switch
              accessibilityLabel="측면 버튼용 바로 녹음 아이콘"
              value={recordLauncher}
              onValueChange={toggleRecordLauncher}
              trackColor={{ false: colors.muted, true: colors.primary }}
              thumbColor={colors.background}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="기기 측면 버튼 설정 열기"
            onPress={() => openSideButtonSettings()}
            className="items-center rounded-lg bg-primary-soft px-4 py-3 active:opacity-80"
          >
            <Text className="text-[14px] font-semibold text-primary-soft-foreground">
              기기 측면 버튼 설정 열기
            </Text>
          </Pressable>
        </>
      ) : (
        <View className="gap-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => void shareDeepLink('막쓰기', MEMO_LINK)}
            className="flex-row items-center justify-between rounded-lg bg-muted/60 px-3.5 py-3 active:bg-muted"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] font-semibold text-foreground">
                막쓰기 바로 열기 링크
              </Text>
              <Text className="text-[12px] text-muted-foreground">{MEMO_LINK}</Text>
            </View>
            <Text className="text-[13px] font-bold text-primary">
              {Platform.OS === 'web' ? '복사' : '공유'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void shareDeepLink('바로 녹음', RECORD_LINK)}
            className="flex-row items-center justify-between rounded-lg bg-muted/60 px-3.5 py-3 active:bg-muted"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] font-semibold text-foreground">바로 녹음 시작 링크</Text>
              <Text className="text-[12px] text-muted-foreground">{RECORD_LINK}</Text>
            </View>
            <Text className="text-[13px] font-bold text-primary">
              {Platform.OS === 'web' ? '복사' : '공유'}
            </Text>
          </Pressable>
        </View>
      )}

      {overlaySupported ? (
        <>
          <View className="h-px bg-border" />
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                녹음 중 화면 위 플로팅 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                {overlayPermitted
                  ? '다른 앱 위에 표시 권한이 켜져 있어요. 녹음할 때 작은 아이콘으로 멈춤, 끝내기, 취소를 바로 눌러요.'
                  : '권한을 허용하면 녹음 중 다른 앱 위에도 작은 녹음 아이콘이 떠요.'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="다른 앱 위에 표시 권한 설정"
              onPress={() => requestOverlayPermission()}
              className="rounded-lg bg-muted px-3 py-2 active:opacity-80"
            >
              <Text className="text-[13px] font-semibold text-foreground">
                {overlayPermitted ? '허용됨' : '권한 열기'}
              </Text>
            </Pressable>
          </View>
        </>
      ) : null}

      {notice ? (
        <Text className="text-[13px] font-medium text-primary" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
    </View>
  );
}
