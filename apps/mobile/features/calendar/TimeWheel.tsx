import { Text } from '@noteapp/ui';
import { useEffect, useRef } from 'react';
import { ScrollView, type ScrollViewInstance, View } from 'react-native';

// 다른 캘린더 앱처럼 위아래로 굴려서 시각을 고르는 휠이에요. 오전/오후, 시, 분 세 칸이에요.
// 네이티브 라이브러리 없이 ScrollView 의 칸 맞춤(snapToInterval)으로 만들어서 새 APK가 필요 없어요.
//
// 시와 분은 끝이 없이 돌아요(55분 다음이 00분). 한 바퀴 넘어가면 윗자리가 따라 바뀌어요.
// - 분이 55에서 00으로 넘어가면 시가 하나 올라가요 (반대로 내리면 하나 내려가요)
// - 시가 11에서 12로 넘어가면 오전과 오후가 바뀌어요
// 시계 앱과 같은 동작이에요.

const ITEM_H = 40;
const VISIBLE = 3; // 가운데 줄이 고른 값이에요
const MINUTE_STEP = 5;
const DAY_MINUTES = 24 * 60;
// 끝없이 도는 칸은 같은 목록을 여러 번 이어 붙이고 가운데 묶음에서 시작해요.
// 끝 묶음 가까이 가면 보이지 않게 가운데로 옮겨요.
const LOOP_COPIES = 9;

const MERIDIEMS = ['오전', '오후'] as const;
const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i === 0 ? 12 : i));
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) =>
  String(i * MINUTE_STEP).padStart(2, '0'),
);

const mod = (a: number, n: number) => ((a % n) + n) % n;

function WheelColumn({
  items,
  index,
  onChange,
  width,
  label,
  loop = false,
}: {
  items: readonly string[];
  index: number;
  /** carry: 끝없이 도는 칸에서 한 바퀴를 몇 번 넘었는지 (위로 넘으면 +1, 아래로 넘으면 -1) */
  onChange: (index: number, carry: number) => void;
  width: number;
  label: string;
  loop?: boolean;
}) {
  const n = items.length;
  const copies = loop ? LOOP_COPIES : 1;
  const middle = loop ? n * Math.floor(LOOP_COPIES / 2) : 0;
  const rows = Array.from({ length: n * copies }, (_, v) => v);

  const ref = useRef<ScrollViewInstance>(null);
  const offsetRef = useRef((middle + index) * ITEM_H);
  // 지난번에 멈춘 칸(이어 붙인 목록 기준). 몇 바퀴 넘었는지 셀 때 써요.
  const settledRef = useRef(middle + index);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const jumpTo = (v: number, animated: boolean) => {
    ref.current?.scrollTo({ y: v * ITEM_H, animated });
    offsetRef.current = v * ITEM_H;
  };

  // 밖에서 값이 바뀌면(추천 시간, 다른 칸이 넘어가며 바꾼 값) 가장 가까운 같은 값 칸으로 굴려요.
  useEffect(() => {
    const cur = settledRef.current;
    if (mod(cur, n) === index) return;
    let target = cur - mod(cur, n) + index;
    if (loop) {
      if (target - cur > n / 2) target -= n;
      if (cur - target > n / 2) target += n;
    }
    settledRef.current = target;
    jumpTo(target, true);
  }, [index, loop, n]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const settle = () => {
    const max = n * copies - 1;
    const v = Math.max(0, Math.min(max, Math.round(offsetRef.current / ITEM_H)));
    if (Math.abs(offsetRef.current - v * ITEM_H) > 1) jumpTo(v, true);
    const carry = loop ? Math.floor(v / n) - Math.floor(settledRef.current / n) : 0;
    const value = mod(v, n);
    settledRef.current = v;
    // 끝 묶음에 가까우면 같은 값의 가운데 칸으로 보이지 않게 옮겨요.
    if (loop && (v < n || v > max - n)) {
      const centered = middle + value;
      settledRef.current = centered;
      setTimeout(() => jumpTo(centered, false), 0);
    }
    if (value !== index || carry !== 0) onChange(value, carry);
  };

  return (
    <View style={{ height: ITEM_H * VISIBLE, width }} accessibilityLabel={label}>
      <ScrollView
        ref={ref}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: (middle + index) * ITEM_H }}
        contentContainerStyle={{ paddingVertical: ITEM_H }}
        // contentOffset 을 안 따르는 곳(웹, 일부 안드로이드)이 있어서, 처음 그려질 때 고른 칸으로 옮겨요.
        onLayout={() => jumpTo(settledRef.current, false)}
        scrollEventThrottle={16}
        onScroll={(e) => {
          offsetRef.current = e.nativeEvent.contentOffset.y;
          // 멈춘 뒤에 한 번만 값을 정해요. 웹은 멈춤 이벤트가 없어서 잠깐 기다려요.
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(settle, 120);
        }}
      >
        {rows.map((v) => {
          const i = mod(v, n);
          return (
            <View key={v} style={{ height: ITEM_H }} className="items-center justify-center">
              <Text
                className={
                  i === index
                    ? 'text-xl font-bold text-foreground'
                    : 'text-lg text-muted-foreground'
                }
              >
                {items[i]}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** 하루 안의 시각(분 단위, 0 ~ 1435)을 고르는 휠이에요. 분은 5분 단위예요. */
export function TimeWheel({
  minutes,
  onChange,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  const total = mod(Math.round(minutes / MINUTE_STEP) * MINUTE_STEP, DAY_MINUTES);
  const hour24 = Math.floor(total / 60);
  const minute = total % 60;
  const pm = hour24 >= 12 ? 1 : 0;
  const hour12 = hour24 % 12;

  // 자정을 넘어가면 같은 날 안에서 돌아요 (23:55 다음은 00:00).
  const emit = (next: number) => onChange(mod(next, DAY_MINUTES));

  return (
    <View className="flex-row items-center justify-center rounded-lg bg-muted/40">
      {/* 가운데 고른 줄 표시 */}
      <View
        pointerEvents="none"
        className="absolute left-3 right-3 rounded-md bg-muted"
        style={{ top: ITEM_H, height: ITEM_H }}
      />
      <WheelColumn
        label="오전 오후"
        items={MERIDIEMS}
        index={pm}
        width={72}
        onChange={(i) => emit(total + (i - pm) * 12 * 60)}
      />
      <WheelColumn
        label="시"
        items={HOURS_12}
        index={hour12}
        width={64}
        loop
        // 11시에서 12시로 넘어가면 12시간을 더해서 오전과 오후가 바뀌어요.
        onChange={(i, carry) => emit(total + (i - hour12 + carry * 12) * 60)}
      />
      <Text className="text-xl font-bold text-foreground">:</Text>
      <WheelColumn
        label="분"
        items={MINUTES}
        index={minute / MINUTE_STEP}
        width={64}
        loop
        // 55분에서 00분으로 넘어가면 한 시간을 더해요.
        onChange={(i, carry) => emit(total - minute + i * MINUTE_STEP + carry * 60)}
      />
    </View>
  );
}

/** 「오후 3:05」처럼 읽기 쉬운 글자로 바꿔요. 24:00 이후는 「다음 날」을 붙여요. */
export function formatClock(minutes: number): string {
  const nextDay = minutes >= DAY_MINUTES;
  const m = mod(minutes, DAY_MINUTES);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const label = `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${mm}`;
  return nextDay ? `다음 날 ${label}` : label;
}
