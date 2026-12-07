import type { Card } from '@noteapp/shared';
import { cn, Icon, Text, TypeDot } from '@noteapp/ui';
import { CheckIcon } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';

import { cardDetail, typeLabel } from './format';
import { buildBoardColumns } from './views';

export function CardsBoardView({
  cards,
  selecting,
  selectedIds,
  onToggleSelect,
  onConfirm,
  onOpenCard,
}: {
  cards: Card[];
  selecting: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onConfirm: (id: string) => void;
  onOpenCard: (card: Card) => void;
}) {
  const columns = buildBoardColumns(cards);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-3 px-5 pb-4"
    >
      {columns.map((column) => (
        <View
          key={column.key}
          className="w-[252px] gap-2.5 rounded-2xl border border-border bg-card p-3"
        >
          <View className="flex-row items-center justify-between gap-2 px-0.5">
            <View className="flex-row items-center gap-2">
              {column.dot ? <View className={cn('h-2.5 w-2.5 rounded-full', column.dot)} /> : null}
              <Text className="text-sm font-bold text-foreground">{column.label}</Text>
            </View>
            <View className="rounded-full bg-muted px-2 py-0.5">
              <Text className="text-xs font-bold text-muted-foreground">{column.cards.length}</Text>
            </View>
          </View>

          {column.cards.length === 0 ? (
            <View className="rounded-xl border border-dashed border-border px-3 py-6">
              <Text className="text-center text-xs text-muted-foreground">카드가 없어요</Text>
            </View>
          ) : (
            <View className="gap-2">
              {column.cards.map((card) => {
                const detail = cardDetail(card);
                const checked = selectedIds.has(card.id);
                return (
                  <Pressable
                    key={card.id}
                    onPress={() => (selecting ? onToggleSelect(card.id) : onOpenCard(card))}
                    accessibilityRole="button"
                    className={cn(
                      'gap-2 rounded-xl border bg-background p-3',
                      checked ? 'border-primary bg-primary-soft/30' : 'border-border',
                    )}
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="flex-1 gap-1">
                        <View className="flex-row items-center gap-1.5">
                          <TypeDot type={card.type} />
                          <Text className="text-[11px] font-semibold text-muted-foreground">
                            {typeLabel[card.type]}
                          </Text>
                        </View>
                        <Text
                          className="text-sm font-semibold leading-5 text-foreground"
                          numberOfLines={2}
                        >
                          {card.title}
                        </Text>
                      </View>
                      {selecting ? (
                        <View
                          className={cn(
                            'h-5 w-5 items-center justify-center rounded-full border-2',
                            checked ? 'border-primary bg-primary' : 'border-input bg-background',
                          )}
                        >
                          {checked ? (
                            <Icon as={CheckIcon} size={11} className="text-primary-foreground" />
                          ) : null}
                        </View>
                      ) : null}
                    </View>

                    {detail ? (
                      <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                        {detail}
                      </Text>
                    ) : null}

                    {!selecting && card.status === 'suggested' ? (
                      <View className="flex-row justify-end pt-0.5">
                        <Pressable
                          onPress={() => onConfirm(card.id)}
                          accessibilityRole="button"
                          hitSlop={6}
                          className="rounded-full bg-primary-soft px-2.5 py-1"
                        >
                          <Text className="text-xs font-bold text-primary-soft-foreground">
                            확인
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      ))}
    </ScrollView>
  );
}
