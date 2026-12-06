import { Text } from '@noteapp/ui';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useThemeColors } from '@/lib/theme';

import { PenWritingMotion } from './PenWritingMotion';

// 앱 실행 직후 네이티브 스플래시에서 자연스럽게 이어지는 펜 필기 로딩 오버레이예요.
// 스플래시가 닫히고 초기 프레임이 안정된 뒤 필기 모션을 시작하고, 실제로 필기가 끝난 콜백을 받아 페이드아웃해요.

const SETTLE_DELAY_MS = 220;
const FINISH_HOLD_MS = 380;
const EXIT_DURATION_MS = 340;
const REDUCED_HOLD_MS = 450;
const SAFETY_DISMISS_MS = 6000;

export function LaunchLoading() {
  const { colors } = useThemeColors();
  const reducedMotion = useReducedMotion() ?? false;
  const [mounted, setMounted] = useState(true);
  const [layoutReady, setLayoutReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [exiting, setExiting] = useState(false);

  const startedRef = useRef(false);
  const exitStartedRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const overlayOpacity = useSharedValue(1);
  const contentTranslateY = useSharedValue(0);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const startExit = useCallback(
    (holdMs: number) => {
      if (exitStartedRef.current) return;
      exitStartedRef.current = true;

      scheduleTimer(() => {
        setExiting(true);
        overlayOpacity.value = withTiming(0, {
          duration: EXIT_DURATION_MS,
          easing: Easing.out(Easing.cubic),
        });
        contentTranslateY.value = withTiming(-6, {
          duration: EXIT_DURATION_MS,
          easing: Easing.out(Easing.cubic),
        });
        scheduleTimer(() => {
          setMounted(false);
        }, EXIT_DURATION_MS + 40);
      }, holdMs);
    },
    [contentTranslateY, overlayOpacity, scheduleTimer],
  );

  const handleLayout = useCallback(() => {
    setLayoutReady(true);
  }, []);

  const handleMotionComplete = useCallback(() => {
    startExit(FINISH_HOLD_MS);
  }, [startExit]);

  // 1단계: 오버레이 레이아웃이 끝난 뒤 네이티브 스플래시를 닫고, 첫 프레임이 안정되면 필기 모션을 시작해요.
  useEffect(() => {
    if (!layoutReady || startedRef.current) return;
    startedRef.current = true;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    // 예기치 않게 콜백이 누락돼도 로딩 화면에 갇히지 않게 안전 타이머를 둬요.
    scheduleTimer(() => {
      if (!cancelled) startExit(0);
    }, SAFETY_DISMISS_MS);

    raf1 = requestAnimationFrame(() => {
      void SplashScreen.hideAsync()
        .catch(() => {})
        .finally(() => {
          if (cancelled) return;
          raf2 = requestAnimationFrame(() => {
            if (cancelled) return;
            if (reducedMotion) {
              startExit(REDUCED_HOLD_MS);
              return;
            }
            scheduleTimer(() => {
              if (!cancelled) setPlaying(true);
            }, SETTLE_DELAY_MS);
          });
        });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [layoutReady, reducedMotion, scheduleTimer, startExit]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: contentTranslateY.value }],
  }));

  if (!mounted) return null;

  // Animated.View에는 className 대신 style로 위치와 배경을 주고, 안쪽 View에서 디자인 토큰 클래스를 써요.
  return (
    <Animated.View
      onLayout={handleLayout}
      pointerEvents={exiting ? 'none' : 'auto'}
      style={[
        {
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          zIndex: 50,
          elevation: 50,
          backgroundColor: colors.background,
        },
        overlayStyle,
      ]}
    >
      <View className="flex-1 items-center justify-center bg-background px-6">
        <Animated.View style={contentStyle}>
          <View className="items-center gap-6">
            <PenWritingMotion
              playing={playing}
              reducedMotion={reducedMotion}
              onComplete={handleMotionComplete}
            />
            <View className="items-center gap-1.5">
              <Text className="text-xl font-bold tracking-tight text-foreground">noteApp</Text>
              <Text className="text-xs text-muted-foreground">기록을 준비하는 중</Text>
            </View>
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
