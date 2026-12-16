import type { Card, CardType } from '@noteapp/shared';
import { ActionRow, BottomSheet, Button, cn, Icon, Scrim, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import {
  CalendarIcon,
  CheckIcon,
  PlayIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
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

import { getNoteText } from './data';
import { cardDetail, typeLabel } from './format';
import { confirmCard, dismissCard, restoreCard, updateCard } from './store';
import { buildPresetIso, type QuickDatePreset } from './views';

/** 녹음 시각(ms)을 12:34 꼴로 */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const TYPES: CardType[] = ['event', 'task', 'person', 'idea'];
const DATE_PRESETS: { key: QuickDatePreset; label: string }[] = [
  { key: 'today', label: '오늘' },
  { key: 'tomorrow', label: '내일' },
  { key: 'nextWeek', label: '다음 주' },
];

export function CardEditSheet({ card, onClose }: { card: Card | null; onClose: () => void }) {
  if (!card) return null;
  return <CardEditSheetBody key={card.id} card={card} onClose={onClose} />;
}

function CardEditSheetBody({ card, onClose }: { card: Card; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { colors } = useThemeColors();
  const [title, setTitle] = useState(card.title);
  const [type, setType] = useState<CardType>(card.type);
  const [startAt, setStartAt] = useState<string | undefined>(card.startAt);
  const [endAt, setEndAt] = useState<string | undefined>(card.endAt);
  const [dueAt, setDueAt] = useState<string | undefined>(card.dueAt);
  const [sourceText, setSourceText] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    void getNoteText(card.source.noteId).then((text) => {
      if (alive) setSourceText(text);
    });
    return () => {
      alive = false;
    };
  }, [card.source.noteId]);

  // 할 일의 startAt·endAt은 캘린더에서 배정한 시각이에요. 이 시트에서는 고치지 않고 그대로 둬요.
  const keepsSlot = type === 'task' && card.type === 'task';
  const dates = {
    startAt: type === 'event' ? startAt : keepsSlot ? card.startAt : undefined,
    endAt: type === 'event' ? endAt : keepsSlot ? card.endAt : undefined,
    dueAt: type === 'task' ? dueAt : undefined,
  };

  const previewCard: Card = {
    ...card,
    title: title.trim() || card.title,
    type,
    ...dates,
  };
  const formattedDate = cardDetail(previewCard);

  const applyPreset = (preset: QuickDatePreset) => {
    const iso = buildPresetIso(preset, type);
    if (type === 'event') {
      setStartAt(iso);
      setEndAt(undefined);
    } else if (type === 'task') {
      setDueAt(iso);
    }
  };

  const clearDate = () => {
    setStartAt(undefined);
    setEndAt(undefined);
    setDueAt(undefined);
  };

  const handleSave = async () => {
    const nextTitle = title.trim();
    if (!nextTitle || saving) return;
    setSaving(true);
    try {
      await updateCard(card.id, {
        title: nextTitle,
        type,
        ...dates,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const [spanStart, spanEnd] = card.source.span;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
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
        <BottomSheet className="max-h-[85%]">
          <View className="flex-row items-center justify-between gap-2 pb-1">
            <Text className="text-base font-bold text-foreground">카드 상세 편집</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="편집 창 닫기"
              hitSlop={8}
              className="h-8 w-8 items-center justify-center rounded-full bg-muted"
            >
              <Icon as={XIcon} size={16} className="text-foreground" />
            </Pressable>
          </View>

          <ScrollView className="shrink" keyboardShouldPersistTaps="handled">
            <View className="gap-4 pb-2">
              <View className="gap-1.5">
                <Text className="text-xs font-semibold text-muted-foreground">제목</Text>
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  placeholder="카드 제목을 입력해 주세요"
                  placeholderTextColor={colors.mutedForeground}
                  returnKeyType="done"
                  className="h-11 rounded-lg border border-input bg-background px-3 text-[15px] text-foreground"
                />
              </View>

              <View className="gap-1.5">
                <Text className="text-xs font-semibold text-muted-foreground">종류</Text>
                <View className="flex-row flex-wrap gap-2">
                  {TYPES.map((item) => {
                    const active = item === type;
                    return (
                      <Pressable
                        key={item}
                        onPress={() => {
                          setType(item);
                          if (item === 'event' && !startAt && dueAt) {
                            setStartAt(dueAt);
                            setDueAt(undefined);
                          } else if (item === 'task' && !dueAt && startAt) {
                            setDueAt(startAt);
                            setStartAt(undefined);
                            setEndAt(undefined);
                          }
                        }}
                        accessibilityRole="button"
                        className={cn(
                          'h-9 justify-center rounded-full border px-3.5',
                          active
                            ? 'border-foreground bg-foreground'
                            : 'border-border bg-background',
                        )}
                      >
                        <Text
                          className={cn(
                            'text-[13px]',
                            active ? 'font-bold text-background' : 'text-foreground',
                          )}
                        >
                          {typeLabel[item]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {type === 'event' || type === 'task' ? (
                <View className="gap-2">
                  <View className="flex-row items-center gap-1.5">
                    <Icon as={CalendarIcon} size={14} className="text-muted-foreground" />
                    <Text className="text-xs font-semibold text-muted-foreground">
                      {type === 'event' ? '일정 시각' : '마감 시각'}
                    </Text>
                  </View>
                  <Text className="text-sm font-medium text-foreground">
                    {formattedDate ?? '지정된 날짜가 없어요'}
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {DATE_PRESETS.map((preset) => (
                      <Pressable
                        key={preset.key}
                        onPress={() => applyPreset(preset.key)}
                        accessibilityRole="button"
                        className="rounded-full border border-border bg-muted px-3 py-1.5"
                      >
                        <Text className="text-xs font-semibold text-foreground">
                          {preset.label}
                        </Text>
                      </Pressable>
                    ))}
                    {formattedDate ? (
                      <Pressable
                        onPress={clearDate}
                        accessibilityRole="button"
                        className="rounded-full border border-border bg-background px-3 py-1.5"
                      >
                        <Text className="text-xs font-semibold text-muted-foreground">
                          기한 없음
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {card.source.recording ? (
                <Pressable
                  onPress={() => {
                    const rec = card.source.recording!;
                    onClose();
                    router.push({
                      pathname: '/stt',
                      params: { note: rec.sttNoteId, at: String(rec.ms) },
                    });
                  }}
                  accessibilityRole="button"
                  className="flex-row items-center gap-2 rounded-xl bg-primary-soft px-3 py-3"
                >
                  <Icon as={PlayIcon} size={15} className="text-primary-soft-foreground" />
                  <Text className="flex-1 text-[13px] font-semibold text-primary-soft-foreground">
                    {`녹음 ${clock(card.source.recording.ms)}에서 나왔어요`}
                  </Text>
                  <Text className="text-[13px] font-bold text-primary">들어 보기</Text>
                </Pressable>
              ) : null}

              {sourceText ? (
                <View className="gap-1.5 rounded-xl border border-border bg-muted/50 p-3">
                  <Text className="text-xs font-semibold text-muted-foreground">
                    출처 메모 원문
                  </Text>
                  <Text className="text-xs leading-5 text-muted-foreground">
                    {sourceText.slice(0, spanStart)}
                    <Text className="font-bold text-foreground">
                      {sourceText.slice(spanStart, spanEnd)}
                    </Text>
                    {sourceText.slice(spanEnd)}
                  </Text>
                </View>
              ) : null}

              <Button
                size="lg"
                disabled={saving || !title.trim()}
                onPress={() => void handleSave()}
              >
                <Text>{saving ? '저장 중' : '변경 내용 저장'}</Text>
              </Button>

              <View className="border-t border-border pt-1">
                {card.status === 'suggested' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void confirmCard(card.id);
                      onClose();
                    }}
                  >
                    <ActionRow icon={CheckIcon} label="확인해서 저장" />
                  </Pressable>
                ) : null}
                {card.status === 'dismissed' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void restoreCard(card.id);
                      onClose();
                    }}
                  >
                    <ActionRow icon={RotateCcwIcon} label="되살리기" />
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void dismissCard(card.id);
                      onClose();
                    }}
                  >
                    <ActionRow icon={Trash2Icon} label="버리기" />
                  </Pressable>
                )}
              </View>
            </View>
          </ScrollView>
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}
