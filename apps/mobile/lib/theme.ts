import { darkPalette, palette } from '@noteapp/ui';
import { colorScheme as appColorScheme, useColorScheme } from 'nativewind';
import { useEffect } from 'react';
import { Platform, useColorScheme as useDeviceColorScheme } from 'react-native';

// 지금 색 모드(라이트, 다크)에 맞는 색 값을 돌려줘요.
// className을 쓸 수 없는 곳에서만 써요: 아이콘 tintColor, 상단 바와 하단 탭 바의 내비게이션 테마.
// 화면 안의 글자와 면은 그대로 className 토큰(text-foreground, bg-background)을 써요.
export function useThemeColors() {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  return { dark, colors: dark ? darkPalette : palette };
}

/**
 * 웹에서도 앱 색이 기기의 다크 모드를 따라가게 해요. 맨 위 레이아웃에서 한 번만 불러요.
 * 폰은 저절로 따라가지만, 배포된 웹은 NativeWind가 밝은 테마로 시작해서 기기 설정을 직접 알려 줘야 해요.
 */
export function useWebDarkMode() {
  const dark = useDeviceColorScheme() === 'dark';
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // html의 dark 클래스는 className 색(global.css의 .dark:root)을, set은 useThemeColors 색을 바꿔요.
    document.documentElement.classList.toggle('dark', dark);
    appColorScheme.set(dark ? 'dark' : 'light');
  }, [dark]);
}
