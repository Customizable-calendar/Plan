import type { Card } from '@noteapp/shared';
import {
  AiMessage,
  AiText,
  BottomSheet,
  Icon,
  Scrim,
  Text,
  Thinking,
  TypeDot,
  UserBubble,
} from '@noteapp/ui';
import { ArrowUpIcon, SparklesIcon, XIcon } from 'lucide-react-native';
import { type ComponentRef, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useThemeColors } from '@/lib/theme';

import { ASK_SUGGESTIONS, askCards } from './askAi';

interface ChatTurn {
  id: string;
  role: 'user' | 'ai';
  text: string;
  citedCardIds?: string[];
  sourceLabel?: string;
}

export function AskCardsSheet({
  visible,
  cards,
  onClose,
  onSelectCard,
}: {
  visible: boolean;
  cards: Card[];
  onClose: () => void;
  onSelectCard: (card: Card) => void;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useThemeColors();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const turnSeqRef = useRef(0);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatTurn[]>([]);

  const cardById = new Map(cards.map((c) => [c.id, c]));

  const send = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || busy) return;
    turnSeqRef.current += 1;
    const userTurn: ChatTurn = {
      id: `u-${turnSeqRef.current}`,
      role: 'user',
      text: question,
    };
    setMessages((prev) => [...prev, userTurn]);
    setInput('');
    setBusy(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);

    try {
      const reply = await askCards(question, cards);
      turnSeqRef.current += 1;
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${turnSeqRef.current}`,
          role: 'ai',
          text: reply.answer,
          citedCardIds: reply.citedCardIds,
          sourceLabel: reply.sourceLabel,
        },
      ]);
    } finally {
      setBusy(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 justify-end"
      >
        <Pressable
          onPress={onClose}
          className="absolute inset-0"
          accessibilityRole="button"
          accessibilityLabel="닫기"
        >
          <Scrim />
        </Pressable>

        <BottomSheet className="max-h-[86%]">
          <View className="flex-row items-center justify-between gap-2 border-b border-border pb-3">
            <View className="flex-row items-center gap-2">
              <Icon as={SparklesIcon} size={18} className="text-primary" />
              <Text className="text-base font-bold text-foreground">내 카드에 질문하기</Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="질문 창 닫기"
              hitSlop={8}
              className="h-8 w-8 items-center justify-center rounded-full bg-muted"
            >
              <Icon as={XIcon} size={16} className="text-foreground" />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollRef}
            className="min-h-[240px] shrink"
            contentContainerClassName="gap-3 py-4"
            keyboardShouldPersistTaps="handled"
          >
            {messages.length === 0 ? (
              <View className="gap-3">
                <Text className="text-sm leading-5 text-muted-foreground">
                  확인한 카드와 확인 대기 카드를 바탕으로 일정, 마감, 아이디어를 바로 찾아 정리해
                  드려요.
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {ASK_SUGGESTIONS.map((suggestion) => (
                    <Pressable
                      key={suggestion}
                      onPress={() => void send(suggestion)}
                      accessibilityRole="button"
                      className="rounded-full border border-border bg-muted px-3 py-2"
                    >
                      <Text className="text-xs font-semibold text-foreground">{suggestion}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              messages.map((turn) => {
                if (turn.role === 'user') {
                  return <UserBubble key={turn.id}>{turn.text}</UserBubble>;
                }
                const citedCards = (turn.citedCardIds ?? [])
                  .map((id) => cardById.get(id))
                  .filter((c): c is Card => Boolean(c));
                return (
                  <AiMessage key={turn.id}>
                    <AiText>{turn.text}</AiText>
                    {citedCards.length > 0 ? (
                      <View className="gap-1.5 pt-1">
                        <Text className="text-[11px] font-semibold text-muted-foreground">
                          참고한 카드
                        </Text>
                        <View className="flex-row flex-wrap gap-1.5">
                          {citedCards.map((card) => (
                            <Pressable
                              key={card.id}
                              onPress={() => {
                                onClose();
                                onSelectCard(card);
                              }}
                              accessibilityRole="button"
                              className="flex-row items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1"
                            >
                              <TypeDot type={card.type} />
                              <Text
                                className="max-w-[180px] text-xs font-medium text-foreground"
                                numberOfLines={1}
                              >
                                {card.title}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    ) : null}
                    {turn.sourceLabel ? (
                      <Text className="text-[11px] text-muted-foreground">{turn.sourceLabel}</Text>
                    ) : null}
                  </AiMessage>
                );
              })
            )}
            {busy ? <Thinking label="내 카드를 살펴보는 중" /> : null}
          </ScrollView>

          <View
            className="flex-row items-center gap-2 border-t border-border pt-3"
            style={{ paddingBottom: insets.bottom }}
          >
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder="일정이나 할 일에 대해 물어보세요"
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="send"
              onSubmitEditing={() => void send(input)}
              editable={!busy}
              className="h-11 flex-1 rounded-full border border-input bg-background px-4 text-sm text-foreground"
            />
            <Pressable
              onPress={() => void send(input)}
              disabled={busy || !input.trim()}
              accessibilityRole="button"
              accessibilityLabel="질문 보내기"
              className="h-11 w-11 items-center justify-center rounded-full bg-primary"
            >
              <Icon as={ArrowUpIcon} size={18} className="text-primary-foreground" />
            </Pressable>
          </View>
        </BottomSheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}
