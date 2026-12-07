import { ComingSoon } from '@noteapp/ui';
import { router } from 'expo-router';
import { Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDeveloperLabel, useIsDeveloper } from '@/lib/auth';
import { setDevDummyMode, useDevDummyMode } from '@/lib/dev-mode';
import { useThemeColors } from '@/lib/theme';

import { AccountSection } from './AccountSection';

const DEV_SHORTCUTS: {
  label: string;
  description: string;
  href: '/devquiz' | '/devlog' | '/dev';
}[] = [
  { label: '공부 퀴즈', description: '주간 개발일지 기반 퀴즈와 빌보드', href: '/devquiz' },
  { label: '개발일지', description: '팀원 주간 개발일지와 스터디 질문', href: '/devlog' },
  { label: '개발 메뉴', description: '모든 기능 화면 빠른 이동', href: '/dev' },
];

/** 개발자 계정(noteapp 계정 또는 팀원)으로 로그인했을 때만 보이는 개발자 모드 설정 칸이에요. */
function DeveloperModeSection() {
  const isDeveloper = useIsDeveloper();
  const developerLabel = useDeveloperLabel();
  const devDummyMode = useDevDummyMode();
  const { colors } = useThemeColors();

  if (!isDeveloper) return null;

  return (
    <View className="gap-4 rounded-xl bg-card p-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-[13px] font-semibold text-primary">개발자 모드</Text>
        <Text className="text-[12px] text-muted-foreground">{developerLabel}</Text>
      </View>

      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-[15px] font-semibold text-foreground">개발용 더미 데이터 표시</Text>
          <Text className="text-[13px] leading-5 text-muted-foreground">
            켜면 메모, 카드, 일정, 피드에 임시 예시 데이터를 보여줘요. 계정 DB에는 저장되지 않아요.
          </Text>
        </View>
        <Switch
          accessibilityLabel="개발용 더미 데이터 표시"
          value={devDummyMode}
          onValueChange={(next) => void setDevDummyMode(next)}
          trackColor={{ false: colors.muted, true: colors.primary }}
          thumbColor={colors.background}
        />
      </View>

      <View className="h-px bg-border" />

      <View className="gap-2">
        <Text className="text-[13px] text-muted-foreground">개발자 도구</Text>
        {DEV_SHORTCUTS.map((item) => (
          <Pressable
            key={item.href}
            accessibilityRole="link"
            onPress={() => router.push(item.href)}
            className="flex-row items-center justify-between rounded-lg bg-muted/60 px-3.5 py-3 active:bg-muted"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] font-semibold text-foreground">{item.label}</Text>
              <Text className="text-[12px] text-muted-foreground">{item.description}</Text>
            </View>
            <Text className="text-[13px] font-bold text-primary">열기</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function SettingsScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
    >
      <AccountSection />
      <DeveloperModeSection />
      <ComingSoon
        variant="section"
        title="설정"
        description="AI 키, 구글 캘린더 연결을 관리해요."
        owner="D"
      />
    </ScrollView>
  );
}
