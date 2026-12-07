import type { CardType } from '@noteapp/shared';
import { Button, cn, Icon, Text } from '@noteapp/ui';
import {
  LayoutGridIcon,
  ListChecksIcon,
  ListIcon,
  SparklesIcon,
  type LucideIcon,
} from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import type { LayoutView, SmartView } from './views';

// 카드 탭 맨 위에서 다음에 할 일을 하나만 보여 주는 칸, 한 줄로 줄인 필터, 처음 쓰는 사람 안내. (담당: B)
// 흐름은 메모 쓰기, 카드 확인, 초안 만들기 순서예요.

/** 지금 할 일 하나: 확인할 카드가 있으면 확인, 다 확인했으면 초안 만들기 */
export function NextStepCard({
  waiting,
  confirmed,
  onReview,
  onDraft,
}: {
  waiting: number;
  confirmed: number;
  onReview: () => void;
  onDraft: () => void;
}) {
  if (waiting === 0 && confirmed === 0) return null;
  const review = waiting > 0;
  return (
    <View className="mx-5 gap-3 rounded-2xl bg-primary-soft p-4">
      <View className="gap-1">
        <Text className="text-xs font-semibold text-primary-soft-foreground">
          {review ? '지금 할 일' : '다음 단계'}
        </Text>
        <Text className="text-lg font-bold text-foreground">
          {review ? `확인할 카드 ${waiting}장` : `확인한 카드 ${confirmed}장`}
        </Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {review
            ? '메모에서 찾은 일정과 할 일이에요. 카드를 오른쪽으로 밀면 확인, 왼쪽으로 밀면 버려요.'
            : '다 확인했어요. 이 카드들로 글 초안을 만들어 보세요.'}
        </Text>
      </View>
      <Button
        onPress={review ? onReview : onDraft}
        accessibilityLabel={
          review
            ? `확인할 카드 ${waiting}장 바로 확인`
            : `확인한 카드 ${confirmed}장으로 초안 만들기`
        }
      >
        <Text>{review ? '바로 확인' : '초안 만들기'}</Text>
      </Button>
    </View>
  );
}

/** 카드가 하나도 없을 때 흐름 안내 */
export function CardsGuide() {
  const steps = [
    { title: '메모 쓰기', body: '위 칸에 생각나는 대로 적어요. 받아쓰기로 남겨도 돼요.' },
    { title: '카드 확인', body: '메모에서 찾은 일정, 할 일, 사람, 아이디어를 확인해요.' },
    { title: '초안 만들기', body: '확인한 카드로 회의록이나 글 초안을 만들어요.' },
  ];
  return (
    <View className="mx-5 gap-4 rounded-2xl border border-border bg-card p-4">
      <Text className="text-base font-bold text-foreground">이렇게 써 보세요</Text>
      {steps.map((s, i) => (
        <View key={s.title} className="flex-row gap-3">
          <View className="h-7 w-7 items-center justify-center rounded-full bg-primary">
            <Text className="text-[13px] font-bold text-primary-foreground">{i + 1}</Text>
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="text-[15px] font-semibold text-foreground">{s.title}</Text>
            <Text className="text-[13px] leading-5 text-muted-foreground">{s.body}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

interface Chip {
  key: string;
  label: string;
  count: number;
  dot?: string;
}

function ChipButton({ chip, on, onPress }: { chip: Chip; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      className={cn(
        'h-8 flex-row items-center gap-1.5 rounded-full border px-3',
        on ? 'border-foreground bg-foreground' : 'border-border bg-background',
      )}
    >
      {chip.dot ? <View className={cn('h-2 w-2 rounded-full', chip.dot)} /> : null}
      <Text className={cn('text-[13px]', on ? 'font-bold text-background' : 'text-foreground')}>
        {chip.label}
      </Text>
      <Text className={cn('text-[13px] font-bold', on ? 'text-background' : 'text-primary')}>
        {chip.count}
      </Text>
    </Pressable>
  );
}

function ToolButton({
  icon,
  label,
  on = false,
  onPress,
  children,
}: {
  icon: LucideIcon;
  label: string;
  on?: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      hitSlop={4}
      className={cn(
        'h-8 min-w-8 flex-row items-center justify-center gap-1 rounded-full px-2',
        on ? 'bg-foreground' : children ? 'bg-primary-soft' : 'border border-border bg-background',
      )}
    >
      <Icon
        as={icon}
        size={15}
        className={
          on ? 'text-background' : children ? 'text-primary-soft-foreground' : 'text-foreground'
        }
      />
      {children}
    </Pressable>
  );
}

/**
 * 필터와 도구를 한 줄로: 보기(전체, 확인 대기, 오늘, 예정)와 종류(일정, 할 일, 사람, 아이디어)를
 * 한 줄에 두고, 종류는 다시 누르면 풀려요. 오른쪽에 보드 보기, 선택, AI 질문을 아이콘으로 둬요.
 */
export function FilterBar({
  views,
  view,
  onView,
  types,
  type,
  onType,
  layout,
  onLayout,
  selecting,
  onSelecting,
  onAsk,
}: {
  views: Chip[];
  view: SmartView;
  onView: (v: SmartView) => void;
  types: Chip[];
  type: CardType | 'all';
  onType: (t: CardType | 'all') => void;
  layout: LayoutView;
  onLayout: (l: LayoutView) => void;
  selecting: boolean;
  onSelecting: () => void;
  onAsk: () => void;
}) {
  return (
    <View className="flex-row items-center gap-1.5 pr-5">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="items-center gap-2 pl-5 pr-2"
      >
        {views.map((c) => (
          <ChipButton
            key={c.key}
            chip={c}
            on={c.key === view}
            onPress={() => onView(c.key as SmartView)}
          />
        ))}
        {layout === 'list' ? (
          <>
            <View className="mx-1 h-5 w-px bg-border" />
            {types.map((c) => (
              <ChipButton
                key={c.key}
                chip={c}
                on={c.key === type}
                onPress={() => onType(c.key === type ? 'all' : (c.key as CardType))}
              />
            ))}
          </>
        ) : null}
      </ScrollView>
      <ToolButton
        icon={layout === 'list' ? LayoutGridIcon : ListIcon}
        label={layout === 'list' ? '보드로 보기' : '목록으로 보기'}
        onPress={() => onLayout(layout === 'list' ? 'board' : 'list')}
      />
      <ToolButton
        icon={ListChecksIcon}
        label={selecting ? '선택 끝' : '여러 장 선택'}
        on={selecting}
        onPress={onSelecting}
      />
      <ToolButton icon={SparklesIcon} label="내 카드에 AI 질문" onPress={onAsk}>
        <Text className="text-xs font-bold text-primary-soft-foreground">AI</Text>
      </ToolButton>
    </View>
  );
}
