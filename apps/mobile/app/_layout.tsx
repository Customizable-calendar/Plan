import '../global.css';

import { Icon, Text } from '@noteapp/ui';
import { router, Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { XIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { stackScreens } from '@/features/registry';
import { testMode } from '@/lib/test-mode';
import { useThemeColors } from '@/lib/theme';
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
  const insets = useSafeAreaInsets();

  if (!apkUrl || hidden) return null;
  return (
    <View
      className="flex-row items-center gap-3 bg-primary px-4 pb-2.5"
      style={{ paddingTop: Math.max(insets.top, 10) }}
    >
      <Text className="flex-1 text-sm font-semibold text-primary-foreground">
        새 APK가 나왔어요
      </Text>
      <Pressable
        onPress={() => void Linking.openURL(apkUrl)}
        accessibilityRole="button"
        className="rounded-full bg-background px-3 py-1"
      >
        <Text className="text-xs font-bold text-primary">받기</Text>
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

// 테스트 모드면 화면 맨 위에 늘 띄워서, 지금 보는 것이 실제 데이터가 아님을 알려줘요 (lib/test-mode.ts).
function TestModeBanner() {
  const insets = useSafeAreaInsets();
  if (!testMode) return null;
  return (
    <Pressable
      onPress={() => router.push('/settings')}
      accessibilityRole="button"
      accessibilityLabel="테스트 모드, 설정 열기"
      className="flex-row items-center gap-2 bg-secondary-soft px-4 pb-1.5"
      style={{ paddingTop: Math.max(insets.top, 6) }}
    >
      <Text className="flex-1 text-xs font-semibold text-secondary-soft-foreground">
        테스트 모드: 이 기기에만 저장하고 계정에는 올리지 않아요
      </Text>
      <Text className="text-xs font-bold text-secondary-soft-foreground">설정</Text>
    </Pressable>
  );
}

// 로그인 없이도 앱을 써요. 로그인 전에는 메모·일정·카드가 이 기기에만, 로그인하면 계정에도 저장돼요(lib/local-first.ts).
// 로그인은 설정의 계정 칸에서 열어요. 개발일지·퀴즈처럼 계정이 꼭 필요한 화면은 그 화면에서 로그인을 안내해요.
export default function RootLayout() {
  useLatestUpdate(); // 머지된 새 버전을 켤 때 바로 적용해요 (lib/updates.ts)
  const navTheme = useNavTheme();
  const { dark } = useThemeColors();

  return (
    <ThemeProvider value={navTheme}>
      <LnbProvider>
        <View className="flex-1">
          <StatusBar style={dark ? 'light' : 'dark'} />
          <TestModeBanner />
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
