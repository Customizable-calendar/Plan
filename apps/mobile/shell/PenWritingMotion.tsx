import { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { useThemeColors } from '@/lib/theme';

import {
  DOT_POINT,
  LINE_1,
  LINE_2,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  sampleTable,
} from './penWritingPath';

// 디자인 시스템 색으로 펜이 노트에 두 줄을 쓰고 마침표를 찍는 모션이에요.
// 잉크 노출은 SVG animatedProps 대신 GPU translateX 클립 마스크로 구현해 Android Fabric에서도 60fps로 안정적으로 그려져요.

const PEN_SIZE = 44;
// 펜 SVG(44x44)에서 펜 촉 끝은 (4, 40)이에요. 중심(22, 22)에서 펜 촉까지 오프셋을 보정해
// 회전·크기 변환의 기준점이 정확히 펜 촉 끝에 오도록 맞춰요.
const NIB_PIVOT_X = 18;
const NIB_PIVOT_Y = -18;

const DOT_SIZE = 6.4;
const RIPPLE_SIZE = 22;

export const PEN_WRITING_DURATION_MS = 1850;

export interface PenWritingMotionProps {
  /** true일 때 필기 모션을 시작해요. 네이티브 스플래시가 닫힌 뒤 시작하려고 분리했어요. */
  playing?: boolean;
  /** true면 필기가 끝난 뒤 부드럽게 지우고 다시 써요. 로딩 인디케이터로 재사용할 때 써요. */
  loop?: boolean;
  /** 기기의 동작 줄이기(Reduced Motion)가 켜져 있으면 완성된 필기 마크만 정적으로 보여 줘요. */
  reducedMotion?: boolean;
  /** 1회 필기 모션(loop=false)이 실제로 끝났을 때 호출해요. */
  onComplete?: () => void;
}

export function PenWritingMotion({
  playing = true,
  loop = false,
  reducedMotion = false,
  onComplete,
}: PenWritingMotionProps) {
  const { colors } = useThemeColors();
  const progress = useSharedValue(reducedMotion ? 1 : 0);
  const inkFade = useSharedValue(1);

  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);
  const notifyComplete = useCallback(() => {
    onCompleteRef.current?.();
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      progress.value = 1;
      inkFade.value = 1;
      return;
    }

    if (!playing) {
      progress.value = 0;
      inkFade.value = 1;
      return;
    }

    progress.value = 0;
    inkFade.value = 1;

    if (loop) {
      progress.value = withRepeat(
        withSequence(
          withTiming(1, { duration: PEN_WRITING_DURATION_MS, easing: Easing.linear }),
          withTiming(1, { duration: 420 }),
          withTiming(0, { duration: 0 }),
        ),
        -1,
        false,
      );
      inkFade.value = withRepeat(
        withSequence(
          withTiming(1, { duration: PEN_WRITING_DURATION_MS + 140 }),
          withTiming(0, { duration: 260, easing: Easing.out(Easing.quad) }),
          withTiming(1, { duration: 20 }),
        ),
        -1,
        false,
      );
    } else {
      progress.value = withTiming(
        1,
        {
          duration: PEN_WRITING_DURATION_MS,
          easing: Easing.linear,
        },
        (finished) => {
          'worklet';
          if (finished) {
            scheduleOnRN(notifyComplete);
          }
        },
      );
    }

    return () => {
      cancelAnimation(progress);
      cancelAnimation(inkFade);
    };
  }, [inkFade, loop, notifyComplete, playing, progress, reducedMotion]);

  // 1번째 줄(0.08 ~ 0.52): 외곽 클립 뷰와 내부 역이동 뷰의 translateX 쌍으로 펜 촉 x좌표까지만 잉크를 드러내요.
  const line1ClipStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.08 ? 0 : t >= 0.52 ? 1 : (t - 0.08) / 0.44;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(LINE_1.xs, p) + 1.4;
    return {
      opacity: p > 0 ? inkFade.value : 0,
      transform: [{ translateX: revealX - STAGE_WIDTH }],
    };
  });

  const line1InnerStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.08 ? 0 : t >= 0.52 ? 1 : (t - 0.08) / 0.44;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(LINE_1.xs, p) + 1.4;
    return {
      transform: [{ translateX: STAGE_WIDTH - revealX }],
    };
  });

  // 2번째 줄(0.63 ~ 0.87)
  const line2ClipStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.63 ? 0 : t >= 0.87 ? 1 : (t - 0.63) / 0.24;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(LINE_2.xs, p) + 1.4;
    return {
      opacity: p > 0 ? inkFade.value : 0,
      transform: [{ translateX: revealX - STAGE_WIDTH }],
    };
  });

  const line2InnerStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.63 ? 0 : t >= 0.87 ? 1 : (t - 0.63) / 0.24;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(LINE_2.xs, p) + 1.4;
    return {
      transform: [{ translateX: STAGE_WIDTH - revealX }],
    };
  });

  // 마침표 점과 퍼지는 잔물결(0.92 ~ 1.00)
  const dotStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.92 ? 0 : t >= 0.97 ? 1 : (t - 0.92) / 0.05;
    return {
      opacity: p * inkFade.value,
      transform: [{ scale: Math.max(0.01, p) }],
    };
  });

  const rippleStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.92 ? 0 : t >= 1 ? 1 : (t - 0.92) / 0.08;
    return {
      opacity: p > 0 && p < 1 ? (1 - p) * 0.65 * inkFade.value : 0,
      transform: [{ scale: 0.28 + p * 0.72 }],
    };
  });

  // 펜 촉의 실시간 위치·기울기·들어올림을 경로 샘플과 정확히 동기화해요.
  const penStyle = useAnimatedStyle(() => {
    const t = progress.value;
    let x = LINE_1.xs[0];
    let y = LINE_1.ys[0];
    let angle = 0;
    let opacity = 1;
    let scale = 1;

    if (t < 0.08) {
      // 시작점으로 부드럽게 내려앉기
      const u = t / 0.08;
      const ease = 1 - (1 - u) * (1 - u);
      x = LINE_1.xs[0] + (1 - ease) * 6;
      y = LINE_1.ys[0] - (1 - ease) * 12;
      angle = (1 - ease) * 8;
      opacity = ease;
      scale = 0.94 + ease * 0.06;
    } else if (t <= 0.52) {
      // 1번째 줄 필기
      const p = (t - 0.08) / 0.44;
      x = sampleTable(LINE_1.xs, p);
      y = sampleTable(LINE_1.ys, p);
      angle = sampleTable(LINE_1.tilts, p);
    } else if (t < 0.63) {
      // 줄바꿈: 펜을 살짝 들어 올려 2번째 줄 시작으로 이동
      const u = (t - 0.52) / 0.11;
      const smooth = u * u * (3 - 2 * u);
      const lift = Math.sin(u * Math.PI);
      const x0 = LINE_1.xs[LINE_1.xs.length - 1];
      const y0 = LINE_1.ys[LINE_1.ys.length - 1];
      x = x0 + (LINE_2.xs[0] - x0) * smooth;
      y = y0 + (LINE_2.ys[0] - y0) * smooth - lift * 13;
      angle = lift * 7;
      scale = 1 + lift * 0.04;
    } else if (t <= 0.87) {
      // 2번째 줄 필기
      const p = (t - 0.63) / 0.24;
      x = sampleTable(LINE_2.xs, p);
      y = sampleTable(LINE_2.ys, p);
      angle = sampleTable(LINE_2.tilts, p);
    } else if (t < 0.93) {
      // 마침표 찍으러 살짝 이동
      const u = (t - 0.87) / 0.06;
      const smooth = u * u * (3 - 2 * u);
      const lift = Math.sin(u * Math.PI);
      const x0 = LINE_2.xs[LINE_2.xs.length - 1];
      const y0 = LINE_2.ys[LINE_2.ys.length - 1];
      x = x0 + (DOT_POINT.x - x0) * smooth;
      y = y0 + (DOT_POINT.y - y0) * smooth - lift * 6;
      angle = lift * 4;
    } else {
      // 마침표를 찍은 뒤 펜을 우아하게 들어 올려 마무리
      const u = Math.min(1, (t - 0.93) / 0.07);
      const ease = 1 - (1 - u) * (1 - u);
      x = DOT_POINT.x + ease * 8;
      y = DOT_POINT.y - ease * 11;
      angle = ease * 9;
      scale = 1 - ease * 0.02;
    }

    return {
      opacity: opacity * inkFade.value,
      transform: [
        { translateX: x },
        { translateY: y },
        { rotate: `${angle}deg` },
        { scale },
        { translateX: NIB_PIVOT_X },
        { translateY: NIB_PIVOT_Y },
      ],
    };
  });

  return (
    <View
      style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="기록을 준비하는 중"
    >
      {/* 정적 노트 카드 바탕과 가이드 줄 */}
      <Svg width={STAGE_WIDTH} height={STAGE_HEIGHT} viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}>
        {/* 겹쳐 놓은 종이 느낌의 연한 보라 바탕 카드 */}
        <Rect
          x={28}
          y={24}
          width={174}
          height={116}
          rx={16}
          fill={colors.primarySoft}
          opacity={0.72}
        />

        {/* 메인 노트 시트 */}
        <Rect
          x={20}
          y={16}
          width={174}
          height={116}
          rx={16}
          fill={colors.card}
          stroke={colors.border}
          strokeWidth={1.2}
        />

        {/* 상단 메모 제목 바 & 작은 포인트 점 */}
        <Rect x={40} y={34} width={42} height={5} rx={2.5} fill={colors.primarySoft} />
        <Circle cx={170} cy={36.5} r={3} fill={colors.primarySoft} />

        {/* 노트 가이드 줄 2개 */}
        <Line
          x1={40}
          y1={74}
          x2={174}
          y2={74}
          stroke={colors.border}
          strokeWidth={1}
          strokeOpacity={0.85}
        />
        <Line
          x1={40}
          y1={108}
          x2={174}
          y2={108}
          stroke={colors.border}
          strokeWidth={1}
          strokeOpacity={0.85}
        />
      </Svg>

      {/* 1번째 줄: GPU 클립 마스크로 펜 촉을 따라 드러나는 잉크 */}
      <Animated.View
        collapsable={false}
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: 0,
            top: 0,
            width: STAGE_WIDTH,
            height: STAGE_HEIGHT,
            overflow: 'hidden',
          },
          line1ClipStyle,
        ]}
      >
        <Animated.View
          collapsable={false}
          style={[{ width: STAGE_WIDTH, height: STAGE_HEIGHT }, line1InnerStyle]}
        >
          <Svg
            width={STAGE_WIDTH}
            height={STAGE_HEIGHT}
            viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
          >
            <Path
              d={LINE_1.d}
              fill="none"
              stroke={colors.primarySoft}
              strokeWidth={7}
              strokeOpacity={0.55}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d={LINE_1.d}
              fill="none"
              stroke={colors.primary}
              strokeWidth={2.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </Animated.View>

      {/* 2번째 줄: GPU 클립 마스크로 펜 촉을 따라 드러나는 잉크 */}
      <Animated.View
        collapsable={false}
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: 0,
            top: 0,
            width: STAGE_WIDTH,
            height: STAGE_HEIGHT,
            overflow: 'hidden',
          },
          line2ClipStyle,
        ]}
      >
        <Animated.View
          collapsable={false}
          style={[{ width: STAGE_WIDTH, height: STAGE_HEIGHT }, line2InnerStyle]}
        >
          <Svg
            width={STAGE_WIDTH}
            height={STAGE_HEIGHT}
            viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
          >
            <Path
              d={LINE_2.d}
              fill="none"
              stroke={colors.primarySoft}
              strokeWidth={7}
              strokeOpacity={0.55}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d={LINE_2.d}
              fill="none"
              stroke={colors.primary}
              strokeWidth={2.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </Animated.View>

      {/* 마무리 마침표 잔물결 & 마침표 점 */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: DOT_POINT.x - RIPPLE_SIZE / 2,
            top: DOT_POINT.y - RIPPLE_SIZE / 2,
            width: RIPPLE_SIZE,
            height: RIPPLE_SIZE,
            borderRadius: RIPPLE_SIZE / 2,
            borderWidth: 1.5,
            borderColor: colors.primary,
          },
          rippleStyle,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: DOT_POINT.x - DOT_SIZE / 2,
            top: DOT_POINT.y - DOT_SIZE / 2,
            width: DOT_SIZE,
            height: DOT_SIZE,
            borderRadius: DOT_SIZE / 2,
            backgroundColor: colors.primary,
          },
          dotStyle,
        ]}
      />

      {/* 하드웨어 가속으로 움직이는 슬림 만년필 */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: -PEN_SIZE / 2,
            top: -PEN_SIZE / 2,
            width: PEN_SIZE,
            height: PEN_SIZE,
          },
          penStyle,
        ]}
      >
        <Svg width={PEN_SIZE} height={PEN_SIZE} viewBox={`0 0 ${PEN_SIZE} ${PEN_SIZE}`}>
          {/* 펜 몸통 */}
          <Path
            d="M 13.0 26.0 L 31.2 7.8 C 32.6 6.4 34.8 6.4 36.2 7.8 C 37.6 9.2 37.6 11.4 36.2 12.8 L 18.0 31.0 Z"
            fill={colors.foreground}
          />
          {/* 캡에 이어진 슬림 클립 */}
          <Path
            d="M 32.0 8.2 L 29.8 6.0 L 22.8 13.0"
            fill="none"
            stroke={colors.primary}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* 몸통 광택 하이라이트 */}
          <Line
            x1={16.8}
            y1={24.8}
            x2={31.2}
            y2={10.4}
            stroke={colors.background}
            strokeWidth={1.2}
            strokeLinecap="round"
            strokeOpacity={0.28}
          />
          {/* 그립 링 */}
          <Path d="M 10.9 28.1 L 13.1 25.9 L 18.1 30.9 L 15.9 33.1 Z" fill={colors.primary} />
          {/* 만년필 촉 */}
          <Path d="M 4 40 L 11.0 28.2 L 15.8 33.0 Z" fill={colors.primary} />
          {/* 촉 갈라짐 선 & 숨구멍 */}
          <Line
            x1={4.4}
            y1={39.6}
            x2={10.8}
            y2={33.2}
            stroke={colors.background}
            strokeWidth={1}
            strokeLinecap="round"
          />
          <Circle cx={11.1} cy={32.9} r={1.05} fill={colors.background} />
        </Svg>
      </Animated.View>
    </View>
  );
}
