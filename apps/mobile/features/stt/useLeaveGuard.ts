import { usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import type { DictationState } from './useDictation';

// 녹음하거나 받아쓰는 중에 뒤로가기(기기 뒤로 버튼, 위 화살표, 밀어서 뒤로)를 하면
// 화면이 내려가면서 녹음이 그냥 사라졌어요. 나가기 전에 한 번 물어봐요.
// - 녹음 중: 계속 녹음 / 끝내고 받아쓰기(화면에 남음) / 버리고 나가기
// - 받아쓰는 중: 기다리기 / 멈추고 나가기
export function useLeaveGuard(
  phase: DictationState['phase'],
  actions: { finish: () => void; cancel: () => Promise<void> },
) {
  const busy = phase === 'recording' || phase === 'transcribing';
  // "나가기"를 고르면 막기를 풀고, 풀린 뒤에 막았던 뒤로가기를 다시 실행해요.
  const [leave, setLeave] = useState<(() => void) | null>(null);

  usePreventRemove(busy && !leave, ({ repeat }) => {
    const go = () => {
      void actions.cancel().finally(() => setLeave(() => repeat));
    };
    if (phase === 'recording')
      Alert.alert('녹음 중이에요', '나가면 지금까지 녹음한 내용이 사라져요.', [
        { text: '계속 녹음', style: 'cancel' },
        { text: '끝내고 받아쓰기', onPress: actions.finish },
        { text: '버리고 나가기', style: 'destructive', onPress: go },
      ]);
    else
      Alert.alert('받아쓰는 중이에요', '나가면 받아쓰기가 멈추고 글이 남지 않아요.', [
        { text: '기다리기', style: 'cancel' },
        { text: '멈추고 나가기', style: 'destructive', onPress: go },
      ]);
  });

  useEffect(() => {
    leave?.();
  }, [leave]);
}

/** 녹음 시트의 취소 버튼. 몇 초 넘게 녹음했으면 버릴지 한 번 물어봐요. */
export function confirmDiscard(seconds: number, discard: () => void) {
  if (seconds < 3) return discard();
  Alert.alert('녹음을 버릴까요?', '지금까지 녹음한 내용이 사라져요.', [
    { text: '계속 녹음', style: 'cancel' },
    { text: '버리기', style: 'destructive', onPress: discard },
  ]);
}
