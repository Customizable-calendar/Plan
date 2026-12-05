import type { Card, CardType } from '@noteapp/shared';
import {
  ActionRow,
  BottomSheet,
  CardListRow,
  DaySectionTitle,
  Icon,
  Scrim,
  ScrollChips,
  SwipeRow,
  Text,
} from '@noteapp/ui';
import { Link } from 'expo-router';
import { CheckIcon, ChevronRightIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cardDetail, typeLabel } from './format';
import { confirmCard, confirmCards, dismissCard, restoreCard, useCards } from './store';
import { TryMemo } from './TryMemo';
import { UndoBar } from './UndoBar';

const TYPE_KEYS: (CardType | 'all')[] = ['all', 'event', 'task', 'person', 'idea'];
const TYPE_DOT: Record<CardType, string> = {
  event: 'bg-event',
  task: 'bg-task',
  person: 'bg-person',
  idea: 'bg-idea',
};

/**
 * memo: 맨 위에 둘 막 쓰기 칸. 라우트가 notes 기능의 입력을 넣어 줘요. 없으면 TryMemo를 써요.
 * review: 처음부터 확인할 카드 시트를 열어요(홈 배너, 왼쪽 메뉴 「확인 대기」에서 올 때).
 */
export function CardsScreen({
  memo,
  review = false,
  onReviewClosed,
}: {
  memo?: ReactNode;
  review?: boolean;
  /** 시트를 닫았을 때. 라우트가 주소의 review 를 지워서 다음에 또 열 수 있게 해요 */
  onReviewClosed?: () => void;
}) {
  const { cards, loading } = useCards();
  const [filter, setFilter] = useState<CardType | 'all'>('all');
  const [moreId, setMoreId] = useState<string | null>(null);
  // 확인할 카드는 막 쓰기 아래 한 줄로 접어 두고, 누르면 시트로 열어요.
  const [reviewing, setReviewing] = useState(review);
  const insets = useSafeAreaInsets();

  // 탭은 화면을 그대로 두고 주소만 바뀌어요. review 가 새로 켜지면 시트를 열어요.
  const [lastReview, setLastReview] = useState(review);
  if (review !== lastReview) {
    setLastReview(review);
    if (review) setReviewing(true);
  }
  const closeSheet = () => {
    setReviewing(false);
    onReviewClosed?.();
  };

  const live = cards.filter((c) => c.status !== 'dismissed');
  const shown = cards.filter((c) => filter === 'all' || c.type === filter);
  // 시트에는 분류 칩과 상관없이 확인할 카드를 모두 보여요.
  const waiting = cards.filter((c) => c.status === 'suggested');
  const sheetOpen = reviewing && waiting.length > 0;
  const confirmed = shown.filter((c) => c.status === 'confirmed');
  const dismissed = shown.filter((c) => c.status === 'dismissed');
  const picked = cards.find((c) => c.id === moreId) ?? null;

  const chips = TYPE_KEYS.map((key) => ({
    key,
    label: key === 'all' ? '전체' : typeLabel[key],
    count: key === 'all' ? live.length : live.filter((c) => c.type === key).length,
    dot: key === 'all' ? undefined : TYPE_DOT[key],
  }));

  // inSheet: 시트 안에서는 마지막 카드를 처리하면 시트를 닫고, 길게 누르면 시트를 닫은 뒤 동작 시트를 열어요.
  const settle = (task: Promise<unknown>, inSheet: boolean) => {
    void task;
    if (inSheet && waiting.length <= 1) closeSheet();
  };

  const renderRows = (items: Card[], inSheet = false) =>
    items.map((c, index) => (
      <View key={c.id}>
        {index > 0 ? <View className="h-px bg-border" /> : null}
        <SwipeRow
          onConfirm={
            c.status === 'suggested' ? () => settle(confirmCard(c.id), inSheet) : undefined
          }
          onDismiss={() => settle(dismissCard(c.id), inSheet)}
        >
          <CardListRow
            type={c.type}
            title={c.title}
            meta={cardDetail(c) ?? undefined}
            state={c.status}
            selected={c.id === moreId}
            onConfirm={() => settle(confirmCard(c.id), inSheet)}
            onMore={() => {
              if (inSheet) closeSheet();
              setMoreId(c.id);
            }}
          />
        </SwipeRow>
      </View>
    ));

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 pb-28 pt-4"
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-5">{memo ?? <TryMemo />}</View>

        <ScrollChips
          items={chips}
          active={filter}
          onChange={(k) => setFilter(k as CardType | 'all')}
        />

        {loading ? <Text className="px-5 text-sm text-muted-foreground">불러오는 중</Text> : null}

        {waiting.length > 0 ? (
          <Pressable
            onPress={() => setReviewing(true)}
            accessibilityRole="button"
            accessibilityLabel={`확인할 카드 ${waiting.length}장 보기`}
            className="mx-5 h-12 flex-row items-center gap-2 border-y border-border"
          >
            <Text className="flex-1 text-[15px] font-semibold text-foreground">확인할 카드</Text>
            <Text className="text-[15px] font-bold text-primary">{waiting.length}</Text>
            <Icon as={ChevronRightIcon} size={18} className="text-muted-foreground" />
          </Pressable>
        ) : null}

        {confirmed.length > 0 ? (
          <View className="px-5">
            <DaySectionTitle label="확인한 카드" count={confirmed.length} />
            {renderRows(confirmed)}
            <View className="h-px bg-border" />
            <Link href="/draft" className="py-3.5 text-[15px] font-bold text-primary">
              확인한 카드로 초안 만들기
            </Link>
          </View>
        ) : null}

        {dismissed.length > 0 ? (
          <View className="px-5">
            <DaySectionTitle label="버린 카드" count={dismissed.length} />
            {dismissed.map((c, index) => (
              <View key={c.id}>
                {index > 0 ? <View className="h-px bg-border" /> : null}
                <Pressable
                  onPress={() => void restoreCard(c.id)}
                  accessibilityRole="button"
                  className="min-h-12 flex-row items-center justify-between gap-3 py-2.5"
                >
                  <Text
                    className="flex-1 text-sm text-muted-foreground line-through"
                    numberOfLines={1}
                  >
                    {typeLabel[c.type]}, {c.title}
                  </Text>
                  <Text className="text-[13px] font-bold text-primary">되살리기</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>

      {picked ? (
        <>
          <Pressable
            onPress={() => setMoreId(null)}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <View className="absolute bottom-0 left-0 right-0">
            <BottomSheet title={picked.title}>
              {picked.status === 'suggested' ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void confirmCard(picked.id);
                    setMoreId(null);
                  }}
                >
                  <ActionRow icon={CheckIcon} label="확인해서 저장" />
                </Pressable>
              ) : null}
              {picked.status === 'dismissed' ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void restoreCard(picked.id);
                    setMoreId(null);
                  }}
                >
                  <ActionRow icon={RotateCcwIcon} label="되살리기" />
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void dismissCard(picked.id);
                    setMoreId(null);
                  }}
                >
                  <ActionRow icon={Trash2Icon} label="버리기" />
                </Pressable>
              )}
            </BottomSheet>
          </View>
        </>
      ) : null}

      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={closeSheet}>
        <View className="flex-1 justify-end">
          <Pressable
            onPress={closeSheet}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <BottomSheet className="max-h-[80%]">
            <View className="flex-row items-center justify-between">
              <View className="flex-1">
                <DaySectionTitle label="확인할 카드" count={waiting.length} />
              </View>
              {waiting.length > 1 ? (
                <Pressable
                  onPress={() => {
                    void confirmCards(waiting.map((c) => c.id));
                    closeSheet();
                  }}
                  accessibilityRole="button"
                  hitSlop={8}
                  className="h-9 justify-center pl-3"
                >
                  <Text className="text-[13px] font-bold text-primary">모두 확인</Text>
                </Pressable>
              ) : null}
            </View>
            <ScrollView className="shrink">{renderRows(waiting, true)}</ScrollView>
            {/* 갤럭시 아래 버튼 줄에 가려지지 않게 그만큼 띄워요 */}
            <View style={{ height: insets.bottom }} />
          </BottomSheet>
        </View>
      </Modal>

      <UndoBar floating />
    </View>
  );
}
