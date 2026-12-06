import { Text } from '@noteapp/ui';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { PEN_WRITING_DURATION_MS, PenWritingMotion } from './PenWritingMotion';

// 앱 실행 직후 네이티브 스플래시에서 자연스럽게 이어지는 펜 필기 로딩 오버레이예요.
// 한 번의 필기 모션이 끝나면 부드럽게 페이드아웃한 뒤 트리에서 완전히 제거돼요.

const EXIT_DURATION_MS = 320;
const REDUCED_HOLD_MS = 360;

export function LaunchLoading() {
  const reducedMotion = useReducedMotion() ?? false;
  const [mounted, setMounted] = useState(true);
  const [exiting, setExiting] = useState(false);

  const overlayOpacity = useSharedValue(1);
  const contentOpacity = useSharedValue(reducedMotion ? 1 : 0);
  const contentTranslateY = useSharedValue(reducedMotion ? 0 : 8);

  useEffect(() => {
    // 첫 프레임이 그려지면 네이티브 스플래시를 닫아 로딩 화면으로 자연스럽게 넘겨요.
    const frame = requestAnimationFrame(() => {
      void SplashScreen.hideAsync().catch(() => {});
    });

    if (!reducedMotion) {
      contentOpacity.value = withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) });
      contentTranslateY.value = withTiming(0, { duration: 320, easing: Easing.out(Easing.cubic) });
    }

    const holdMs = reducedMotion ? REDUCED_HOLD_MS : PEN_WRITING_DURATION_MS + 140;
    const exitTimer = setTimeout(() => {
      setExiting(true);
      overlayOpacity.value = withTiming(0, {
        duration: EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      });
      contentTranslateY.value = withTiming(-6, {
        duration: EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      });
    }, holdMs);

    const unmountTimer = setTimeout(
      () => {
        setMounted(false);
      },
      holdMs + EXIT_DURATION_MS + 40,
    );

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(exitTimer);
      clearTimeout(unmountTimer);
    };
  }, [contentOpacity, contentTranslateY, overlayOpacity, reducedMotion]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const contentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ translateY: contentTranslateY.value }],
  }));

  if (!mounted) return null;

  return (
    <Animated.View
      pointerEvents={exiting ? 'none' : 'auto'}
      style={overlayStyle}
      className="absolute inset-0 z-50 items-center justify-center bg-background px-6"
    >
      <Animated.View style={contentStyle} className="items-center gap-6">
        <PenWritingMotion reducedMotion={reducedMotion} />
        <View className="items-center gap-1.5">
          <Text className="text-xl font-bold tracking-tight text-foreground">noteApp</Text>
          <Text className="text-xs text-muted-foreground">기록을 준비하는 중</Text>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
