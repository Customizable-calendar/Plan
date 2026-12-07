import type { Card, CardType } from '@noteapp/shared';
import {
  BottomSheet,
  Button,
  cn,
  DaySectionTitle,
  Icon,
  RailCard,
  Scrim,
  ScrollChips,
  SegmentTabs,
  SwipeRow,
  Text,
} from '@noteapp/ui';
import { Link, router } from 'expo-router';
import {
  CheckIcon,
  ChevronRightIcon,
  CopyCheckIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskCardsSheet } from './AskCardsSheet';
import { CardEditSheet } from './CardEditSheet';
import { CardsBoardView } from './CardsBoardView';
import { cardDetail, typeLabel } from './format';
import {
  confirmCard,
  confirmCards,
  dismissCard,
  dismissCards,
  mergeDuplicateGroup,
  restoreCard,
  useCards,
} from './store';
import { TryMemo } from './TryMemo';
import { UndoBar } from './UndoBar';
import {
  countSmartViews,
  findDuplicateGroups,
  type LayoutView,
  matchesSmartView,
  SMART_VIEWS,
  type SmartView,
} from './views';

const TYPE_KEYS: (CardType | 'all')[] = ['all', 'event', 'task', 'person', 'idea'];
const TYPE_DOT: Record<CardType, string> = {
  event: 'bg-event',
  task: 'bg-task',
  person: 'bg-person',
  idea: 'bg-idea',
};

const LAYOUT_LABELS: Record<LayoutView, string> = {
  list: '목록',
  board: '보드',
};

/**
 * memo: 맨 위에 둘 막 쓰기 칸. 라우트가 notes 기능의 입력을 넣어 줘요. 없으면 TryMemo를 써요.
 * review: 처음부터 확인할 카드 시트를 열어요(홈 배너, 왼쪽 메뉴에서 올 때).
 * ask: 처음부터 내 카드 AI 질문 시트를 열어요.
 */
export function CardsScreen({
  memo,
  review = false,
  onReviewClosed,
  ask = false,
  onAskClosed,
}: {
  memo?: ReactNode;
  review?: boolean;
  onReviewClosed?: () => void;
  ask?: boolean;
  onAskClosed?: () => void;
}) {
  const { cards, loading } = useCards();
  const [smartView, setSmartView] = useState<SmartView>('all');
  const [layoutView, setLayoutView] = useState<LayoutView>('list');
  const [filter, setFilter] = useState<CardType | 'all'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dedupOpen, setDedupOpen] = useState(false);
  // 확인할 카드는 막 쓰기 아래 한 줄로 접어 두고, 누르면 시트로 열어요.
  const [reviewing, setReviewing] = useState(review);
  const [asking, setAsking] = useState(ask);
  const insets = useSafeAreaInsets();

  // 탭은 화면을 그대로 두고 주소만 바뀌어요. review / ask 가 새로 켜지면 시트를 열어요.
  const [lastReview, setLastReview] = useState(review);
  if (review !== lastReview) {
    setLastReview(review);
    if (review) setReviewing(true);
  }
  const [lastAsk, setLastAsk] = useState(ask);
  if (ask !== lastAsk) {
    setLastAsk(ask);
    if (ask) setAsking(true);
  }

  const closeSheet = () => {
    setReviewing(false);
    onReviewClosed?.();
  };

  const closeAsk = () => {
    setAsking(false);
    onAskClosed?.();
  };

  const toggleSelecting = () => {
    setSelecting((prev) => {
      if (prev) setSelectedIds(new Set());
      return !prev;
    });
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const now = new Date();
  const viewCounts = countSmartViews(cards, now);
  const viewScoped = cards.filter((c) => matchesSmartView(c, smartView, now));
  const typeScoped = viewScoped.filter((c) => filter === 'all' || c.type === filter);
  const duplicateGroups = findDuplicateGroups(cards);

  const waiting = cards.filter((c) => c.status === 'suggested');
  const sheetOpen = reviewing && waiting.length > 0;
  const confirmed = typeScoped.filter((c) => c.status === 'confirmed');
  const waitingInView = typeScoped.filter((c) => c.status === 'suggested');
  const dismissed = cards.filter(
    (c) => c.status === 'dismissed' && (filter === 'all' || c.type === filter),
  );
  const editingCard = cards.find((c) => c.id === editingId) ?? null;

  const smartChips = SMART_VIEWS.map((v) => ({
    key: v.key,
    label: v.label,
    count: viewCounts[v.key],
  }));

  const typeChips = TYPE_KEYS.map((key) => ({
    key,
    label: key === 'all' ? '전체' : typeLabel[key],
    count: key === 'all' ? viewScoped.length : viewScoped.filter((c) => c.type === key).length,
    dot: key === 'all' ? undefined : TYPE_DOT[key],
  }));

  const settle = (task: Promise<unknown>, inSheet: boolean) => {
    void task;
    if (inSheet && waiting.length <= 1) closeSheet();
  };

  const selectedCards = cards.filter((c) => selectedIds.has(c.id) && c.status !== 'dismissed');
  const selectedSuggestedIds = selectedCards
    .filter((c) => c.status === 'suggested')
    .map((c) => c.id);

  const batchConfirm = async () => {
    if (selectedSuggestedIds.length === 0) return;
    await confirmCards(selectedSuggestedIds);
    setSelectedIds(new Set());
    setSelecting(false);
  };

  const batchDismiss = async () => {
    const ids = selectedCards.map((c) => c.id);
    if (ids.length === 0) return;
    await dismissCards(ids);
    setSelectedIds(new Set());
    setSelecting(false);
  };

  const batchDraft = async () => {
    const ids = selectedCards.map((c) => c.id);
    if (ids.length === 0) return;
    if (selectedSuggestedIds.length > 0) {
      await confirmCards(selectedSuggestedIds);
    }
    setSelectedIds(new Set());
    setSelecting(false);
    router.push({ pathname: '/draft', params: { cardIds: ids.join(',') } });
  };

  const renderRows = (items: Card[], inSheet = false) =>
    items.map((c, index) => {
      const checked = selectedIds.has(c.id);
      const detail = cardDetail(c);
      const meta = detail ? `${typeLabel[c.type]}, ${detail}` : typeLabel[c.type];
      const rowContent = (
        <Pressable
          onPress={() => {
            if (!inSheet && selecting) {
              toggleSelectId(c.id);
              return;
            }
            if (inSheet) closeSheet();
            setEditingId(c.id);
          }}
          accessibilityRole={selecting && !inSheet ? 'checkbox' : 'button'}
          accessibilityState={selecting && !inSheet ? { checked } : undefined}
          className={cn(checked && !inSheet && '-mx-2 rounded-lg bg-accent px-2')}
        >
          <RailCard
            type={c.type}
            title={c.title}
            meta={meta}
            right={
              selecting && !inSheet ? (
                <View
                  className={cn(
                    'h-6 w-6 items-center justify-center rounded-full border-2',
                    checked ? 'border-primary bg-primary' : 'border-input bg-background',
                  )}
                >
                  {checked ? (
                    <Icon as={CheckIcon} size={13} className="text-primary-foreground" />
                  ) : null}
                </View>
              ) : c.status === 'suggested' ? (
                <Pressable
                  onPress={() => settle(confirmCard(c.id), inSheet)}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.title} 확인`}
                  className="h-11 justify-center pl-3"
                >
                  <Text className="text-[15px] font-bold text-primary">확인</Text>
                </Pressable>
              ) : (
                <Icon as={CheckIcon} size={16} className="text-muted-foreground" />
              )
            }
          />
        </Pressable>
      );

      return (
        <View key={c.id}>
          {index > 0 ? <View className="h-px bg-border" /> : null}
          {selecting && !inSheet ? (
            rowContent
          ) : (
            <SwipeRow
              onConfirm={
                c.status === 'suggested' ? () => settle(confirmCard(c.id), inSheet) : undefined
              }
              onDismiss={() => settle(dismissCard(c.id), inSheet)}
            >
              {rowContent}
            </SwipeRow>
          )}
        </View>
      );
    });

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 pb-32 pt-4"
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-5">{memo ?? <TryMemo />}</View>

        <ScrollChips
          items={smartChips}
          active={smartView}
          onChange={(k) => setSmartView(k as SmartView)}
        />

        <View className="flex-row items-center justify-between gap-2 px-5">
          <SegmentTabs
            items={[LAYOUT_LABELS.list, LAYOUT_LABELS.board]}
            active={LAYOUT_LABELS[layoutView]}
            onChange={(label) => setLayoutView(label === LAYOUT_LABELS.board ? 'board' : 'list')}
          />
          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={toggleSelecting}
              accessibilityRole="button"
              className={cn(
                'h-9 flex-row items-center gap-1 rounded-full border px-3',
                selecting ? 'border-foreground bg-foreground' : 'border-border bg-background',
              )}
            >
              <Text
                className={cn(
                  'text-xs font-semibold',
                  selecting ? 'text-background' : 'text-foreground',
                )}
              >
                {selecting ? '선택 끝' : '선택'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setAsking(true)}
              accessibilityRole="button"
              className="h-9 flex-row items-center gap-1.5 rounded-full bg-primary-soft px-3"
            >
              <Icon as={SparklesIcon} size={14} className="text-primary-soft-foreground" />
              <Text className="text-xs font-bold text-primary-soft-foreground">AI 질문</Text>
            </Pressable>
          </View>
        </View>

        {layoutView === 'list' ? (
          <ScrollChips
            items={typeChips}
            active={filter}
            onChange={(k) => setFilter(k as CardType | 'all')}
          />
        ) : null}

        {loading ? <Text className="px-5 text-sm text-muted-foreground">불러오는 중</Text> : null}

        {!selecting && duplicateGroups.length > 0 ? (
          <Pressable
            onPress={() => setDedupOpen(true)}
            accessibilityRole="button"
            className="mx-5 flex-row items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5"
          >
            <Icon as={CopyCheckIcon} size={16} className="text-primary" />
            <Text className="flex-1 text-xs font-medium text-foreground">
              비슷한 카드 {duplicateGroups.length}묶음이 있어요
            </Text>
            <Text className="text-xs font-bold text-primary">정리</Text>
          </Pressable>
        ) : null}

        {layoutView === 'board' ? (
          <CardsBoardView
            cards={viewScoped}
            selecting={selecting}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelectId}
            onConfirm={(id) => void confirmCard(id)}
            onOpenCard={(card) => setEditingId(card.id)}
          />
        ) : (
          <>
            {smartView === 'all' && waiting.length > 0 ? (
              <Pressable
                onPress={() => setReviewing(true)}
                accessibilityRole="button"
                accessibilityLabel={`확인할 카드 ${waiting.length}장 보기`}
                className="mx-5 h-12 flex-row items-center gap-2 border-y border-border"
              >
                <Text className="flex-1 text-[15px] font-semibold text-foreground">
                  확인할 카드
                </Text>
                <Text className="text-[15px] font-bold text-primary">{waiting.length}</Text>
                <Icon as={ChevronRightIcon} size={18} className="text-muted-foreground" />
              </Pressable>
            ) : null}

            {smartView !== 'all' && waitingInView.length > 0 ? (
              <View className="px-5">
                <View className="flex-row items-center justify-between">
                  <View className="flex-1">
                    <DaySectionTitle label="확인 대기" count={waitingInView.length} />
                  </View>
                  {waitingInView.length > 1 ? (
                    <Pressable
                      onPress={() => void confirmCards(waitingInView.map((c) => c.id))}
                      accessibilityRole="button"
                      hitSlop={8}
                      className="h-8 justify-center pl-3"
                    >
                      <Text className="text-xs font-bold text-primary">모두 확인</Text>
                    </Pressable>
                  ) : null}
                </View>
                {renderRows(waitingInView)}
              </View>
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

            {!loading &&
            waitingInView.length === 0 &&
            confirmed.length === 0 &&
            (smartView !== 'all' || waiting.length === 0) ? (
              <View className="px-5 py-8">
                <Text className="text-center text-sm text-muted-foreground">
                  {smartView === 'inbox'
                    ? '확인 대기 중인 카드가 없어요.'
                    : smartView === 'today'
                      ? '오늘 예정된 카드가 없어요.'
                      : smartView === 'upcoming'
                        ? '예정된 일정이나 마감이 없어요.'
                        : '표시할 카드가 없어요. 위 입력 칸에 메모를 남겨 보세요.'}
                </Text>
              </View>
            ) : null}

            {smartView === 'all' && dismissed.length > 0 ? (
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
          </>
        )}
      </ScrollView>

      {selecting ? (
        <View
          className="absolute bottom-3 left-4 right-4 flex-row items-center justify-between gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-lg shadow-black/20"
          style={{ marginBottom: insets.bottom }}
        >
          <Text className="text-xs font-bold text-foreground">{selectedCards.length}장 선택</Text>
          <View className="flex-row items-center gap-1.5">
            {selectedSuggestedIds.length > 0 ? (
              <Button size="sm" variant="secondary" onPress={() => void batchConfirm()}>
                <Text>확인</Text>
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={selectedCards.length === 0}
              onPress={() => void batchDraft()}
            >
              <Text>초안 만들기</Text>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={selectedCards.length === 0}
              onPress={() => void batchDismiss()}
            >
              <Text>버리기</Text>
            </Button>
          </View>
        </View>
      ) : null}

      <CardEditSheet card={editingCard} onClose={() => setEditingId(null)} />

      <AskCardsSheet
        visible={asking}
        cards={cards}
        onClose={closeAsk}
        onSelectCard={(card) => setEditingId(card.id)}
      />

      <Modal
        visible={dedupOpen && duplicateGroups.length > 0}
        transparent
        animationType="slide"
        onRequestClose={() => setDedupOpen(false)}
      >
        <View className="flex-1 justify-end">
          <Pressable
            onPress={() => setDedupOpen(false)}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <BottomSheet className="max-h-[78%]">
            <View className="flex-row items-center justify-between pb-2">
              <Text className="text-base font-bold text-foreground">중복 카드 정리</Text>
              <Pressable
                onPress={() => setDedupOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="중복 정리 창 닫기"
                hitSlop={8}
                className="h-8 w-8 items-center justify-center rounded-full bg-muted"
              >
                <Icon as={XIcon} size={16} className="text-foreground" />
              </Pressable>
            </View>
            <ScrollView className="shrink">
              <View className="gap-3 pb-2">
                {duplicateGroups.map((group) => (
                  <View
                    key={group.id}
                    className="gap-2 rounded-xl border border-border bg-card p-3.5"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-1 gap-0.5">
                        <Text className="text-xs font-semibold text-primary">
                          대표 카드 ({typeLabel[group.primary.type]})
                        </Text>
                        <Text className="text-sm font-bold text-foreground">
                          {group.primary.title}
                        </Text>
                      </View>
                      <Button
                        size="sm"
                        onPress={() => {
                          void mergeDuplicateGroup(
                            group.primary.id,
                            group.duplicates.map((d) => d.id),
                          );
                          if (duplicateGroups.length <= 1) setDedupOpen(false);
                        }}
                      >
                        <Text>합치기</Text>
                      </Button>
                    </View>
                    <View className="gap-1 border-t border-border pt-2">
                      <Text className="text-[11px] font-semibold text-muted-foreground">
                        정리될 중복 카드 {group.duplicates.length}장
                      </Text>
                      {group.duplicates.map((dup) => (
                        <Text key={dup.id} className="text-xs text-muted-foreground">
                          {dup.title}
                          {cardDetail(dup) ? ` (${cardDetail(dup)})` : ''}
                        </Text>
                      ))}
                    </View>
                  </View>
                ))}
              </View>
            </ScrollView>
            <View style={{ height: insets.bottom }} />
          </BottomSheet>
        </View>
      </Modal>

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
