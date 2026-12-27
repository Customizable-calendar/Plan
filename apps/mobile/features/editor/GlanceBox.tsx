import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

// 「한눈에」 보기(업무일지, 학습일지)가 같이 쓰는 칸 틀이에요.

/** 제목과 오른쪽 숫자가 있는 칸 하나 */
export function GlanceBox({
  title,
  count,
  children,
}: {
  title: string;
  count?: string;
  children: ReactNode;
}) {
  return (
    <View className="rounded-xl border border-border bg-card px-3 py-3">
      <View className="mb-2 flex-row items-center justify-between">
        <Text className="text-sm font-bold text-muted-foreground">{title}</Text>
        {count ? <Text className="text-sm font-semibold text-foreground">{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** 빈 칸 안내. 누르면 쓰기 화면으로 가요. */
export function GlanceEmpty({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" className="py-1">
      <Text className="text-sm text-muted-foreground">{label}</Text>
    </Pressable>
  );
}

/** 맨 위 숫자 칸들(예: 달성률, 순공부, 컨디션) */
export function GlanceStats({ items }: { items: { label: string; value: string }[] }) {
  return (
    <View className="flex-row gap-2">
      {items.map((it) => (
        <View key={it.label} className="flex-1 items-center rounded-xl bg-muted px-2 py-2.5">
          <Text className="text-lg font-extrabold text-foreground" numberOfLines={1}>
            {it.value}
          </Text>
          <Text className="text-xs text-muted-foreground">{it.label}</Text>
        </View>
      ))}
    </View>
  );
}
