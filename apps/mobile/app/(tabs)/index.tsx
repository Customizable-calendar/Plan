import { DaySectionTitle, Icon, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { ChevronRightIcon, MicIcon } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';

import { findCardsFromMemo } from '@/features/cards';
import { QuickNoteSection } from '@/features/notes';
import { homeWidget } from '@/features/registry';
import { HomeHeader } from '@/shell/HomeHeader';
import { QuickTools } from '@/shell/QuickTools';

// 홈 화면은 처음에 막쓰기, 녹음, 캘린더 3가지 핵심 진입점만 깔끔하게 보여 줘요.
// 오른쪽 아래 빠른 도구(녹음, AI 초안) 버튼은 어디까지 내려도 떠 있어요.
// 캘린더 위젯은 앱이 켜질 때 한 번만 찾아요(렌더할 때마다 찾지 않게).
const Schedule = homeWidget('schedule');

export default function HomeScreen() {
  return (
    <View className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="gap-6 px-5 pb-40 pt-16"
        keyboardShouldPersistTaps="handled"
      >
        <HomeHeader />

        <QuickNoteSection onSaved={findCardsFromMemo} />

        <View className="gap-2">
          <Pressable onPress={() => router.push('/stt')} accessibilityRole="link">
            <DaySectionTitle label="녹음" action="받아쓰기" />
          </Pressable>
          <Pressable
            onPress={() => router.push('/stt')}
            accessibilityRole="button"
            accessibilityLabel="녹음 화면 열기"
            className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3.5 active:opacity-80"
          >
            <View className="h-11 w-11 items-center justify-center rounded-full bg-primary-soft">
              <Icon as={MicIcon} size={20} className="text-primary-soft-foreground" />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-[15px] font-semibold text-foreground">
                음성으로 바로 기록하기
              </Text>
              <Text className="text-xs text-muted-foreground">
                말한 내용을 글과 카드로 정리해요
              </Text>
            </View>
            <Icon as={ChevronRightIcon} size={18} className="text-muted-foreground" />
          </Pressable>
        </View>

        {Schedule ? <Schedule /> : null}
      </ScrollView>
      <QuickTools />
    </View>
  );
}
