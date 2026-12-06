import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { resetTestData, setTestMode, testMode } from '@/lib/test-mode';

/** 설정의 테스트 모드 칸: 켜고 끄기와 테스트 데이터 지우기. 바꾸면 앱이 다시 켜져요. */
export function TestModeSection() {
  const [busy, setBusy] = useState(false);
  // 지우기는 한 번 더 눌러야 해요.
  const [confirming, setConfirming] = useState(false);

  function run(task: () => Promise<void>) {
    setBusy(true);
    void task().finally(() => setBusy(false));
  }

  return (
    <View className="gap-3 rounded-xl bg-card p-4">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-[13px] text-muted-foreground">테스트 모드</Text>
          <Text className="text-[16px] font-bold text-foreground">
            {testMode ? '테스트 중이에요' : '실제 데이터를 쓰고 있어요'}
          </Text>
        </View>
        <Switch
          value={testMode}
          disabled={busy}
          onValueChange={(on) => run(() => setTestMode(on))}
          accessibilityLabel="테스트 모드"
        />
      </View>
      <Text className="text-[14px] leading-5 text-muted-foreground">
        {testMode
          ? '이 기기 안의 테스트 공간에만 저장하고, 계정(실제 데이터)에는 읽지도 쓰지도 않아요. 로그인, 사진함, 계정 동기화는 꺼져요. 끄면 원래 데이터가 그대로 보여요.'
          : '켜면 예시 데이터가 깔린 테스트 공간으로 바뀌어요. 테스트에서 쓴 것은 실제 데이터에 섞이지 않아요. 바꾸면 앱이 다시 켜져요.'}
      </Text>
      {testMode ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => (confirming ? run(resetTestData) : setConfirming(true))}
          className="self-start rounded-lg bg-muted px-4 py-2"
        >
          <Text
            className={`text-[14px] font-bold ${confirming ? 'text-destructive' : 'text-foreground'}`}
          >
            {confirming ? '한 번 더 누르면 테스트 데이터를 지워요' : '테스트 데이터 지우기'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
