import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tabFeatures } from '@/features/registry';
import { useThemeColors } from '@/lib/theme';
import { MenuButton } from '@/shell/MenuButton';

// 하단 탭: 홈, 카드, 피드, 검색 (디자인 시스템 lnb4). (담당: D)
// '홈' 말고는 각 기능 index.ts의 `tab`에서 와요. 캘린더, 세션, 설정은 왼쪽 메뉴로 들어가요.
// 탭에는 아이콘만 보여요. 이름은 화면 읽기 도구가 읽도록 tabBarAccessibilityLabel에 넣어요.

// 글자를 뺀 만큼 탭 바를 낮춰요. 누르는 영역은 44를 지켜요.
const TAB_BAR_HEIGHT = 44;

function tabIcon(name: SymbolViewProps['name']) {
  return function TabIcon({ color }: { color: ColorValue }) {
    return <SymbolView name={name} tintColor={color} size={26} />;
  };
}

function HeaderMenu() {
  return <MenuButton className="ml-2" />;
}

export default function TabLayout() {
  const { colors } = useThemeColors();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.mutedForeground,
        tabBarShowLabel: false,
        tabBarStyle: { height: TAB_BAR_HEIGHT + insets.bottom },
        headerLeft: HeaderMenu,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '홈',
          tabBarAccessibilityLabel: '홈',
          headerShown: false,
          tabBarIcon: tabIcon({ ios: 'house', android: 'home', web: 'home' }),
        }}
      />
      {tabFeatures.map((f) => (
        <Tabs.Screen
          key={f.id}
          name={f.id}
          options={{
            title: f.tab.title,
            tabBarAccessibilityLabel: f.tab.title,
            tabBarIcon: tabIcon(f.tab.icon),
          }}
        />
      ))}
    </Tabs>
  );
}
