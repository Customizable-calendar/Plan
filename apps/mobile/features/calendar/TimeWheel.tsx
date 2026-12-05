import { Text } from '@noteapp/ui';
import { useEffect, useRef } from 'react';
import { ScrollView, type ScrollViewInstance, View } from 'react-native';

// 다른 캘린더 앱처럼 위아래로 굴려서 시각을 고르는 휠이에요. 오전/오후, 시, 분 세 칸이에요.
// 네이티브 라이브러리 없이 ScrollView 의 칸 맞춤(snapToInterval)으로 만들어서 새 APK가 필요 없어요.

const ITEM_H = 40;
const VISIBLE = 3; // 가운데 줄이 고른 값이에요
const MINUTE_STEP = 5;

const MERIDIEMS = ['오전', '오후'] as const;
const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i === 0 ? 12 : i));
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) =>
  String(i * MINUTE_STEP).padStart(2, '0'),
);

function WheelColumn({
  items,
  index,
  onChange,
  width,
  label,
}: {
  items: readonly string[];
  index: number;
  onChange: (index: number) => void;
  width: number;
  label: string;
}) {
  const ref = useRef<ScrollViewInstance>(null);
  const offsetRef = useRef(index * ITEM_H);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 밖에서 값이 바뀌면(추천 시간 누르기 등) 그 칸으로 굴려요.
  useEffect(() => {
    const y = index * ITEM_H;
    if (Math.abs(offsetRef.current - y) > 1) {
      ref.current?.scrollTo({ y, animated: true });
      offsetRef.current = y;
    }
  }, [index]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const settle = () => {
    const i = Math.max(0, Math.min(items.length - 1, Math.round(offsetRef.current / ITEM_H)));
    const y = i * ITEM_H;
    if (Math.abs(offsetRef.current - y) > 1) ref.current?.scrollTo({ y, animated: true });
    if (i !== index) onChange(i);
  };

  return (
    <View style={{ height: ITEM_H * VISIBLE, width }} accessibilityLabel={label}>
      <ScrollView
        ref={ref}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: index * ITEM_H }}
        contentContainerStyle={{ paddingVertical: ITEM_H }}
        // contentOffset 을 안 따르는 곳(웹, 일부 안드로이드)이 있어서, 처음 그려질 때 고른 칸으로 옮겨요.
        onLayout={() => {
          ref.current?.scrollTo({ y: index * ITEM_H, animated: false });
          offsetRef.current = index * ITEM_H;
        }}
        scrollEventThrottle={16}
        onScroll={(e) => {
          offsetRef.current = e.nativeEvent.contentOffset.y;
          // 멈춘 뒤에 한 번만 값을 정해요. 웹은 멈춤 이벤트가 없어서 잠깐 기다려요.
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(settle, 120);
        }}
      >
        {items.map((item, i) => (
          <View key={item} style={{ height: ITEM_H }} className="items-center justify-center">
            <Text
              className={
                i === index ? 'text-xl font-bold text-foreground' : 'text-lg text-muted-foreground'
              }
            >
              {item}
            </Text>
          </View>
        ))}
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
  const total = Math.max(
    0,
    Math.min(23 * 60 + 55, Math.round(minutes / MINUTE_STEP) * MINUTE_STEP),
  );
  const hour24 = Math.floor(total / 60);
  const minute = total % 60;
  const pm = hour24 >= 12 ? 1 : 0;
  const hour12 = hour24 % 12;

  const set = (nextPm: number, nextHour12: number, nextMinute: number) =>
    onChange((nextPm * 12 + nextHour12) * 60 + nextMinute);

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
        onChange={(i) => set(i, hour12, minute)}
      />
      <WheelColumn
        label="시"
        items={HOURS_12}
        index={hour12}
        width={64}
        onChange={(i) => set(pm, i, minute)}
      />
      <Text className="text-xl font-bold text-foreground">:</Text>
      <WheelColumn
        label="분"
        items={MINUTES}
        index={minute / MINUTE_STEP}
        width={64}
        onChange={(i) => set(pm, hour12, i * MINUTE_STEP)}
      />
    </View>
  );
}

/** 「오후 3:05」처럼 읽기 쉬운 글자로 바꿔요. 24:00 이후는 「다음 날」을 붙여요. */
export function formatClock(minutes: number): string {
  const nextDay = minutes >= 24 * 60;
  const m = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const label = `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${mm}`;
  return nextDay ? `다음 날 ${label}` : label;
}
