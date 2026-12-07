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
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { DOT_POINT, STAGE_HEIGHT, STAGE_WIDTH, WAVE_STROKE, sampleTable } from './penWritingPath';

// 새 앱 아이콘(인디고 스쿼클 + 접힌 문서 말풍선 + 발광 라벤더 파형)과 일체감 있게 이어지는 로딩 모션이에요.
// 스플래시 아이콘에서 자연스럽게 넘어와, 인디고·라벤더 만년필이 아이콘 속 시그니처 파형을 직접 그려 완성해요.

const PEN_SIZE = 48;
// 펜 SVG(48x48)에서 펜 촉 끝은 (4, 44)예요. 중심(24, 24)에서 펜 촉까지 오프셋을 보정해
// 회전·크기 변환의 기준점이 정확히 펜 촉 끝에 오도록 맞춰요.
const NIB_PIVOT_X = 20;
const NIB_PIVOT_Y = -20;

const DOT_SIZE = 7;
const RIPPLE_SIZE = 24;

// 앱 아이콘 1024 좌표계의 접힌 문서+말풍선 외곽선과 접힘 조각을 그대로 옮겨 왔어요.
const ICON_OUTLINE_PATH =
  'M 810 352 V 686 A 84 84 0 0 1 726 770 H 460 L 358 860 Q 336 879 336 849 V 770 H 298 A 84 84 0 0 1 214 686 V 244 A 84 84 0 0 1 298 160 H 618';
const ICON_FLAP_PATH = 'M 614 132 V 302 A 54 54 0 0 0 668 356 H 838 Z';

// 144x144 배지(x=38, y=22) 안에서 1024 좌표계 심볼을 1.04배 스케일로 배치해요.
const BADGE_X = 38;
const BADGE_Y = 22;
const BADGE_SIZE = 144;
const BADGE_SCALE = BADGE_SIZE / 1024;

export const PEN_WRITING_DURATION_MS = 1480;

export interface PenWritingMotionProps {
  /** true일 때 필기 모션을 시작해요. 네이티브 스플래시가 닫힌 뒤 시작하려고 분리했어요. */
  playing?: boolean;
  /** true면 필기가 끝난 뒤 부드럽게 지우고 다시 써요. 로딩 인디케이터로 재사용할 때 써요. */
  loop?: boolean;
  /** 기기의 동작 줄이기(Reduced Motion)가 켜져 있으면 완성된 아이콘 파형만 정적으로 보여 줘요. */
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

  // 시그니처 파형 노출(0.12 ~ 0.78): GPU translateX 클립 쌍으로 펜 촉 x좌표까지만 부드럽게 드러내요.
  const waveClipStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.12 ? 0 : t >= 0.78 ? 1 : (t - 0.12) / 0.66;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(WAVE_STROKE.xs, p) + 3.2;
    return {
      opacity: p > 0 ? inkFade.value : 0,
      transform: [{ translateX: revealX - STAGE_WIDTH }],
    };
  });

  const waveInnerStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.12 ? 0 : t >= 0.78 ? 1 : (t - 0.12) / 0.66;
    const revealX = p <= 0 ? 0 : p >= 1 ? STAGE_WIDTH : sampleTable(WAVE_STROKE.xs, p) + 3.2;
    return {
      transform: [{ translateX: STAGE_WIDTH - revealX }],
    };
  });

  // 마무리 빛점과 퍼지는 라벤더 잔물결(0.84 ~ 1.00)
  const dotStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.84 ? 0 : t >= 0.92 ? 1 : (t - 0.84) / 0.08;
    return {
      opacity: p * inkFade.value,
      transform: [{ scale: Math.max(0.01, p) }],
    };
  });

  const rippleStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const p = t <= 0.84 ? 0 : t >= 1 ? 1 : (t - 0.84) / 0.16;
    return {
      opacity: p > 0 && p < 1 ? (1 - p) * 0.72 * inkFade.value : 0,
      transform: [{ scale: 0.25 + p * 0.85 }],
    };
  });

  // 인디고·라벤더 만년필의 위치·기울기·들어올림을 파형 경로와 정확히 동기화해요.
  const penStyle = useAnimatedStyle(() => {
    const t = progress.value;
    let x = WAVE_STROKE.xs[0];
    let y = WAVE_STROKE.ys[0];
    let angle = 0;
    let opacity = 1;
    let scale = 1;

    if (t < 0.12) {
      // 시작점으로 부드럽게 내려앉기
      const u = t / 0.12;
      const ease = 1 - (1 - u) * (1 - u);
      x = WAVE_STROKE.xs[0] + (1 - ease) * 9;
      y = WAVE_STROKE.ys[0] - (1 - ease) * 14;
      angle = (1 - ease) * 10;
      opacity = ease;
      scale = 0.94 + ease * 0.06;
    } else if (t <= 0.78) {
      // 시그니처 파형 그리기
      const p = (t - 0.12) / 0.66;
      x = sampleTable(WAVE_STROKE.xs, p);
      y = sampleTable(WAVE_STROKE.ys, p);
      angle = sampleTable(WAVE_STROKE.tilts, p);
    } else if (t < 0.86) {
      // 마무리 빛점으로 가볍게 이동
      const u = (t - 0.78) / 0.08;
      const smooth = u * u * (3 - 2 * u);
      const lift = Math.sin(u * Math.PI);
      const x0 = WAVE_STROKE.xs[WAVE_STROKE.xs.length - 1];
      const y0 = WAVE_STROKE.ys[WAVE_STROKE.ys.length - 1];
      x = x0 + (DOT_POINT.x - x0) * smooth;
      y = y0 + (DOT_POINT.y - y0) * smooth - lift * 7;
      angle = lift * 5;
    } else {
      // 빛점을 찍은 뒤 펜을 우아하게 들어 올려 완성된 아이콘을 드러내요.
      const u = Math.min(1, (t - 0.86) / 0.14);
      const ease = 1 - (1 - u) * (1 - u);
      x = DOT_POINT.x + ease * 13;
      y = DOT_POINT.y - ease * 16;
      angle = ease * 12;
      opacity = 1 - ease * 0.88;
      scale = 1 - ease * 0.04;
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
      {/* 앱 아이콘과 동일한 인디고 스쿼클 배지 + 접힌 문서 말풍선 외곽선 */}
      <Svg width={STAGE_WIDTH} height={STAGE_HEIGHT} viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}>
        <Defs>
          <LinearGradient id="badgeBg" x1="15%" y1="0%" x2="85%" y2="100%">
            <Stop offset="0%" stopColor="#3E2ED6" />
            <Stop offset="52%" stopColor="#271CA3" />
            <Stop offset="100%" stopColor="#130D5E" />
          </LinearGradient>
          <RadialGradient id="badgeSheen" cx="50%" cy="18%" r="60%">
            <Stop offset="0%" stopColor="#6F63FF" stopOpacity={0.34} />
            <Stop offset="100%" stopColor="#3E2ED6" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="badgeGlow" cx="50%" cy="52%" r="48%">
            <Stop offset="0%" stopColor="#B799FF" stopOpacity={0.28} />
            <Stop offset="100%" stopColor="#1A1278" stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="paperStroke" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#FFFFFF" />
            <Stop offset="100%" stopColor="#E9ECFA" />
          </LinearGradient>
          <LinearGradient id="flapFill" x1="0%" y1="100%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#F2F4FC" />
            <Stop offset="100%" stopColor="#FFFFFF" />
          </LinearGradient>
          <LinearGradient id="topCrease" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#150E5C" stopOpacity={0} />
            <Stop offset="100%" stopColor="#150E5C" stopOpacity={0.28} />
          </LinearGradient>
          <LinearGradient id="rightCrease" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#150E5C" stopOpacity={0.28} />
            <Stop offset="100%" stopColor="#150E5C" stopOpacity={0} />
          </LinearGradient>
        </Defs>

        {/* 바닥 은은한 인디고 그림자 */}
        <Ellipse cx={110} cy={173} rx={56} ry={7} fill="#181260" opacity={0.18} />

        {/* 메인 스쿼클 배지 */}
        <Rect
          x={BADGE_X}
          y={BADGE_Y}
          width={BADGE_SIZE}
          height={BADGE_SIZE}
          rx={34}
          fill="url(#badgeBg)"
        />
        <Rect
          x={BADGE_X}
          y={BADGE_Y}
          width={BADGE_SIZE}
          height={BADGE_SIZE}
          rx={34}
          fill="url(#badgeSheen)"
        />
        <Rect
          x={BADGE_X}
          y={BADGE_Y}
          width={BADGE_SIZE}
          height={BADGE_SIZE}
          rx={34}
          fill="url(#badgeGlow)"
        />

        {/* 앱 아이콘 심볼(접힌 문서 + 말풍선 테두리) */}
        <G
          transform={`translate(${BADGE_X} ${BADGE_Y}) scale(${BADGE_SCALE}) translate(512 506) scale(1.04) translate(-512 -512)`}
        >
          <Path
            d={ICON_OUTLINE_PATH}
            fill="none"
            stroke="url(#paperStroke)"
            strokeWidth={56}
            strokeLinejoin="round"
            strokeLinecap="butt"
          />
          <Rect x={564} y={132} width={50} height={56} fill="url(#topCrease)" />
          <Rect x={782} y={356} width={56} height={48} fill="url(#rightCrease)" />
          <Path d={ICON_FLAP_PATH} fill="url(#flapFill)" />
        </G>
      </Svg>

      {/* GPU 클립 마스크로 펜 촉을 따라 드러나는 발광 라벤더 시그니처 파형 */}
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
          waveClipStyle,
        ]}
      >
        <Animated.View
          collapsable={false}
          style={[{ width: STAGE_WIDTH, height: STAGE_HEIGHT }, waveInnerStyle]}
        >
          <Svg
            width={STAGE_WIDTH}
            height={STAGE_HEIGHT}
            viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
          >
            <Defs>
              <LinearGradient id="waveInkGrad" x1="0%" y1="50%" x2="100%" y2="50%">
                <Stop offset="0%" stopColor="#CDBFFF" />
                <Stop offset="50%" stopColor="#F2ECFF" />
                <Stop offset="100%" stopColor="#B99CFF" />
              </LinearGradient>
            </Defs>
            {/* 외곽 라벤더 발광 오라 */}
            <Path
              d={WAVE_STROKE.d}
              fill="none"
              stroke="#B799FF"
              strokeWidth={13}
              strokeOpacity={0.34}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* 본체 하이 콘트라스트 라벤더 파형 */}
            <Path
              d={WAVE_STROKE.d}
              fill="none"
              stroke="url(#waveInkGrad)"
              strokeWidth={7.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* 안쪽 화이트 광택 하이라이트 */}
            <Path
              d={WAVE_STROKE.d}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2}
              strokeOpacity={0.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </Animated.View>

      {/* 마무리 빛점 잔물결 & 빛점 */}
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
            borderColor: '#DDD2FF',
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
            backgroundColor: '#F2ECFF',
          },
          dotStyle,
        ]}
      />

      {/* 앱 아이콘 컬러(딥 인디고·화이트·라벤더)로 맞춘 슬림 만년필 */}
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
          <Defs>
            <LinearGradient id="penBarrel" x1="0%" y1="100%" x2="100%" y2="0%">
              <Stop offset="0%" stopColor="#1B136B" />
              <Stop offset="55%" stopColor="#3527B8" />
              <Stop offset="100%" stopColor="#5645E8" />
            </LinearGradient>
            <LinearGradient id="penNib" x1="0%" y1="100%" x2="100%" y2="0%">
              <Stop offset="0%" stopColor="#F5F0FF" />
              <Stop offset="100%" stopColor="#C8B6FF" />
            </LinearGradient>
          </Defs>
          {/* 펜 몸통 (외곽 얇은 화이트 테두리로 인디고 배지 위에서도 또렷하게 분리) */}
          <Path
            d="M 14.2 28.4 L 34.0 8.6 C 35.6 7.0 38.0 7.0 39.6 8.6 C 41.2 10.2 41.2 12.6 39.6 14.2 L 19.8 34.0 Z"
            fill="url(#penBarrel)"
            stroke="#FFFFFF"
            strokeWidth={1.2}
            strokeOpacity={0.85}
          />
          {/* 슬림 라벤더 클립 */}
          <Path
            d="M 35.0 9.0 L 32.5 6.5 L 24.8 14.2"
            fill="none"
            stroke="#DDD2FF"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* 몸통 광택 하이라이트 */}
          <Line
            x1={18.4}
            y1={27.0}
            x2={34.0}
            y2={11.4}
            stroke="#FFFFFF"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeOpacity={0.42}
          />
          {/* 라벤더 그립 링 */}
          <Path d="M 11.8 30.8 L 14.2 28.4 L 19.8 34.0 L 17.4 36.4 Z" fill="#CDBFFF" />
          {/* 밝은 라벤더·화이트 만년필 촉 */}
          <Path d="M 4 44 L 11.8 30.8 L 17.4 36.4 Z" fill="url(#penNib)" />
          {/* 촉 갈라짐 선 & 숨구멍 */}
          <Line
            x1={4.6}
            y1={43.4}
            x2={11.6}
            y2={36.4}
            stroke="#271CA3"
            strokeWidth={1.1}
            strokeLinecap="round"
          />
          <Circle cx={12.0} cy={36.0} r={1.15} fill="#271CA3" />
        </Svg>
      </Animated.View>
    </View>
  );
}
