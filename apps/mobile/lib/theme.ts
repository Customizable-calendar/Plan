import { darkPalette, palette } from '@noteapp/ui';
import { useColorScheme } from 'nativewind';
import { useEffect } from 'react';
import { Platform } from 'react-native';

// 지금 색 모드(라이트, 다크)에 맞는 색 값을 돌려줘요.
// className을 쓸 수 없는 곳에서만 써요: 아이콘 tintColor, 상단 바와 하단 탭 바의 내비게이션 테마.
// 화면 안의 글자와 면은 그대로 className 토큰(text-foreground, bg-background)을 써요.
export function useThemeColors() {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  return { dark, colors: dark ? darkPalette : palette };
}

/**
 * 웹에서도 className 색이 기기의 다크 모드를 따라가게 해요. 맨 위 레이아웃에서 한 번만 불러요.
 * 폰은 저절로 따라가지만, 웹은 html에 dark 클래스가 있어야 global.css의 어두운 색(.dark:root)을 써요.
 */
export function useWebDarkClass() {
  const { dark } = useThemeColors();
  useEffect(() => {
    if (Platform.OS === 'web') document.documentElement.classList.toggle('dark', dark);
  }, [dark]);
}
