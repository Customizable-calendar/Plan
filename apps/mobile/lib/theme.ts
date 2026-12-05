import { darkPalette, palette } from '@noteapp/ui';
import { useColorScheme } from 'nativewind';

// 지금 색 모드(라이트, 다크)에 맞는 색 값을 돌려줘요.
// className을 쓸 수 없는 곳에서만 써요: 아이콘 tintColor, 상단 바와 하단 탭 바의 내비게이션 테마.
// 화면 안의 글자와 면은 그대로 className 토큰(text-foreground, bg-background)을 써요.
export function useThemeColors() {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  return { dark, colors: dark ? darkPalette : palette };
}
