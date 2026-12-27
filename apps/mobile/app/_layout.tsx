import '../global.css';

import { Icon, Text } from '@noteapp/ui';
import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { XIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { stackScreens } from '@/features/registry';
import { downloadAndInstallApk } from '@/lib/apk-install';
import { useThemeColors, useWebDarkClass } from '@/lib/theme';
import { useLatestUpdate, useNewApkNotice } from '@/lib/updates';
import { LaunchLoading } from '@/shell/LaunchLoading';
import { Lnb } from '@/shell/Lnb';
import { LnbProvider } from '@/shell/LnbContext';

// 첫 화면이 준비될 때까지 네이티브 스플래시를 유지해 펜 필기 로딩으로 자연스럽게 이어 줘요.
void SplashScreen.preventAutoHideAsync().catch(() => {});

// 화면 이동 구조를 정하는 최상위 레이아웃이에요. (담당: D)
// 라우트 파일(app/)은 조립만 하고, 실제 화면은 features/에서 가져와요.
// 화면 제목·모달 여부는 각 기능 index.ts의 `screens`에서 와요.

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  anchor: '(tabs)',
};

// 상단 바, 탭 바 색을 디자인 시스템 색으로 맞춰요. 다크 모드에서는 어두운 색으로 바뀌어요.
function useNavTheme() {
  const { dark, colors } = useThemeColors();
  return useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.muted,
        border: colors.border,
        card: colors.card,
        notification: colors.destructive,
        primary: colors.primary,
        text: colors.foreground,
      },
    };
  }, [dark, colors]);
}

function NewApkBanner() {
  const apkUrl = useNewApkNotice();
  const [hidden, setHidden] = useState(false);
  // 받는 중이면 0~1, 아니면 null
  const [progress, setProgress] = useState<number | null>(null);
  const insets = useSafeAreaInsets();

  if (!apkUrl || hidden) return null;
  const busy = progress !== null;
  const install = async () => {
    if (busy) return;
    setProgress(0);
    try {
      await downloadAndInstallApk(apkUrl, setProgress);
    } finally {
      setProgress(null);
    }
  };
  return (
    <View
      className="flex-row items-center gap-3 bg-primary px-4 pb-2.5"
      style={{ paddingTop: Math.max(insets.top, 10) }}
    >
      <Text className="flex-1 text-sm font-semibold text-primary-foreground">
        {busy ? `새 APK 받는 중 ${Math.round((progress ?? 0) * 100)}%` : '새 APK가 나왔어요'}
      </Text>
      <Pressable
        onPress={() => void install()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="새 APK 받아서 설치"
        className="rounded-full bg-background px-3 py-1"
      >
        <Text className="text-xs font-bold text-primary">{busy ? '받는 중' : '설치'}</Text>
      </Pressable>
      <Pressable
        onPress={() => setHidden(true)}
        accessibilityRole="button"
        accessibilityLabel="안내 닫기"
        hitSlop={8}
      >
        <Icon as={XIcon} size={18} className="text-primary-foreground" />
      </Pressable>
    </View>
  );
}

// 로그인 없이도 앱을 써요. 로그인 전에는 메모·일정·카드가 이 기기에만, 로그인하면 계정에도 저장돼요(lib/local-first.ts).
// 로그인은 설정의 계정 칸에서 열어요. 개발일지·퀴즈처럼 계정이 꼭 필요한 화면은 그 화면에서 로그인을 안내해요.
export default function RootLayout() {
  useLatestUpdate(); // 머지된 새 버전을 켤 때 바로 적용해요 (lib/updates.ts)
  useWebDarkClass(); // 웹 본문도 다크 모드를 따라가게 해요 (lib/theme.ts)
  const navTheme = useNavTheme();
  const { dark } = useThemeColors();

  return (
    <ThemeProvider value={navTheme}>
      <LnbProvider>
        <View className="flex-1">
          <StatusBar style={dark ? 'light' : 'dark'} />
          <NewApkBanner />
          <Stack>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            {stackScreens.map((s) => (
              <Stack.Screen
                key={s.route}
                name={s.route}
                options={{ title: s.title, presentation: s.modal ? 'modal' : undefined }}
              />
            ))}
            <Stack.Screen name="login" options={{ title: '로그인', presentation: 'modal' }} />
          </Stack>
          <Lnb />
          <LaunchLoading />
        </View>
      </LnbProvider>
    </ThemeProvider>
  );
}
