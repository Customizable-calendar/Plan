import { ComingSoon } from '@noteapp/ui';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountSection } from './AccountSection';
import { TestModeSection } from './TestModeSection';

export function SettingsScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
    >
      <AccountSection />
      <TestModeSection />
      <ComingSoon
        variant="section"
        title="설정"
        description="AI 키, 구글 캘린더 연결을 관리해요."
        owner="D"
      />
    </ScrollView>
  );
}
