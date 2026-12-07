import { type SpeakerNames, speakerLabel } from '@noteapp/extractor';
import { BottomSheet, cn, Icon, Input, Scrim, Text } from '@noteapp/ui';
import { MergeIcon, PencilIcon, PlayIcon, UserIcon } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ensurePersonCard, useCards } from '@/features/cards';

import { SmallButton } from './SmallButton';

// 화자 이름 붙이기(클로바노트 참석자, Noted 화자 이름 참고). (담당: B)
// "화자 1"을 누르면 사람 카드에서 고르거나 이름을 적고, 같은 사람이 둘로 나뉘었으면 하나로 합쳐요.
// 적은 이름이 사람 카드에 없으면 사람 카드를 만들어서, 다음 받아쓰기 때 내 단어로도 들어가요.

interface Line {
  text: string;
  startMs: number;
  speaker?: number;
}

/** 받아쓴 글 위에 화자별 이름표 줄. 누르면 이름을 붙이거나 합쳐요. */
export function SpeakerBar({
  lines,
  names,
  onEdit,
}: {
  lines: Line[];
  names: SpeakerNames;
  onEdit: (speaker: number) => void;
}) {
  const counts = new Map<number, number>();
  for (const l of lines)
    if (l.speaker !== undefined) counts.set(l.speaker, (counts.get(l.speaker) ?? 0) + 1);
  const speakers = [...counts.keys()].sort((a, b) => a - b);
  if (speakers.length === 0) return null;
  const unnamed = speakers.filter((s) => !names[s]?.trim()).length;
  return (
    <View className="gap-2 px-3 pb-2">
      <Text className="text-xs text-muted-foreground">
        {unnamed > 0
          ? '말한 사람을 눌러 이름을 붙이거나 같은 사람끼리 합칠 수 있어요.'
          : '말한 사람을 누르면 이름을 바꾸거나 합칠 수 있어요.'}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        {speakers.map((s) => {
          const named = !!names[s]?.trim();
          return (
            <Pressable
              key={s}
              onPress={() => onEdit(s)}
              accessibilityRole="button"
              accessibilityLabel={`${speakerLabel(s, names)} 이름 붙이기`}
              className={cn(
                'h-8 flex-row items-center gap-1.5 rounded-full border px-3',
                named
                  ? 'border-primary bg-primary-soft'
                  : 'border-dashed border-border bg-background',
              )}
            >
              <Icon
                as={named ? UserIcon : PencilIcon}
                size={13}
                className={named ? 'text-primary-soft-foreground' : 'text-muted-foreground'}
              />
              <Text
                className={cn(
                  'text-[13px]',
                  named ? 'font-bold text-primary-soft-foreground' : 'text-foreground',
                )}
              >
                {speakerLabel(s, names)}
              </Text>
              <Text className="text-[13px] text-muted-foreground">{counts.get(s)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** 화자 하나에 이름 붙이기: 사람 카드에서 고르거나 직접 적고, 중복 화자를 합쳐요. */
export function SpeakerSheet({
  speaker,
  names,
  lines,
  noteId,
  onPlay,
  onChange,
  onMerge,
  onClose,
}: {
  speaker: number | null;
  names: SpeakerNames;
  lines: Line[];
  noteId?: string;
  /** 녹음 원본이 있으면 이 사람이 처음 말한 곳을 들어 봐요. */
  onPlay?: (ms: number) => void;
  onChange: (names: SpeakerNames) => void;
  /** 같은 사람이 둘로 나뉘었을 때 현재 화자를 다른 화자로 합쳐요. */
  onMerge?: (fromSpeaker: number, intoSpeaker: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { cards } = useCards();
  const [typed, setTyped] = useState('');
  const visible = speaker !== null;
  const own = speaker !== null ? lines.filter((l) => l.speaker === speaker) : [];
  const first = own[0];
  const people = cards.filter((c) => c.type === 'person' && c.status !== 'dismissed');
  const current = speaker !== null ? names[speaker]?.trim() : undefined;
  const otherSpeakers =
    speaker !== null
      ? [
          ...new Set(
            lines
              .map((l) => l.speaker)
              .filter((s): s is number => s !== undefined && s !== speaker),
          ),
        ].sort((a, b) => a - b)
      : [];

  const close = () => {
    setTyped('');
    onClose();
  };
  const apply = (name: string) => {
    if (speaker === null) return;
    const clean = name.trim();
    if (!clean) return;
    onChange({ ...names, [speaker]: clean });
    void ensurePersonCard(
      clean,
      cards,
      noteId && first ? { sttNoteId: noteId, ms: first.startMs } : undefined,
    ).catch(() => {});
    close();
  };
  const clear = () => {
    if (speaker === null) return;
    const next = { ...names };
    delete next[speaker];
    onChange(next);
    close();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" className="flex-1 justify-end">
        <Pressable
          onPress={close}
          className="absolute inset-0"
          accessibilityRole="button"
          accessibilityLabel="닫기"
        >
          <Scrim />
        </Pressable>
        <BottomSheet className="max-h-[80%]">
          {speaker !== null ? (
            <View className="gap-1 pb-3">
              <Text className="text-base font-bold text-foreground">
                {`${speakerLabel(speaker, names)} 이름 붙이기`}
              </Text>
              {first ? (
                <View className="flex-row items-start gap-2">
                  <Text
                    numberOfLines={2}
                    className="flex-1 text-[13px] leading-5 text-muted-foreground"
                  >
                    {`"${first.text}" 외 ${Math.max(0, own.length - 1)}줄`}
                  </Text>
                  {onPlay ? (
                    <Pressable
                      onPress={() => onPlay(first.startMs)}
                      accessibilityRole="button"
                      accessibilityLabel="이 사람 목소리 들어 보기"
                      hitSlop={8}
                      className="h-7 flex-row items-center gap-1"
                    >
                      <Icon as={PlayIcon} size={13} className="text-primary" />
                      <Text className="text-[13px] font-bold text-primary">들어 보기</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
          <ScrollView className="shrink" keyboardShouldPersistTaps="handled">
            <View className="gap-3 pb-2">
              {people.length > 0 ? (
                <View className="gap-2">
                  <Text className="text-[13px] font-bold text-muted-foreground">
                    사람 카드에서 고르기
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {people.map((p) => {
                      const name = p.personName ?? p.title;
                      const on = name === current;
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => apply(name)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          className={cn(
                            'h-9 flex-row items-center gap-1.5 rounded-full border px-3',
                            on ? 'border-foreground bg-foreground' : 'border-border bg-background',
                          )}
                        >
                          <View className="h-2 w-2 rounded-full bg-person" />
                          <Text
                            className={cn(
                              'text-[13px]',
                              on ? 'font-bold text-background' : 'text-foreground',
                            )}
                          >
                            {name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              <View className="gap-2">
                <Text className="text-[13px] font-bold text-muted-foreground">
                  {people.length > 0 ? '없으면 직접 적기' : '이름 적기'}
                </Text>
                <View className="flex-row items-center gap-2">
                  <Input
                    className="flex-1"
                    value={typed}
                    onChangeText={setTyped}
                    placeholder="예: 서현"
                    returnKeyType="done"
                    onSubmitEditing={() => apply(typed)}
                    accessibilityLabel="말한 사람 이름"
                  />
                  <SmallButton label="붙이기" primary onPress={() => apply(typed)} />
                </View>
                <Text className="text-xs text-muted-foreground">
                  적은 이름은 사람 카드로도 남아서 다음 받아쓰기 때 더 잘 알아들어요.
                </Text>
              </View>
              {onMerge && speaker !== null && otherSpeakers.length > 0 ? (
                <View className="gap-2 border-t border-border pt-3">
                  <Text className="text-[13px] font-bold text-muted-foreground">
                    같은 사람으로 합치기
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    한 사람이 둘로 나뉘었으면 합칠 화자를 골라 주세요.
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {otherSpeakers.map((other) => (
                      <Pressable
                        key={other}
                        onPress={() => {
                          onMerge(speaker, other);
                          close();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`${speakerLabel(other, names)}로 합치기`}
                        className="h-9 flex-row items-center gap-1.5 rounded-full border border-border bg-background px-3"
                      >
                        <Icon as={MergeIcon} size={13} className="text-muted-foreground" />
                        <Text className="text-[13px] text-foreground">
                          {speakerLabel(other, names)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
              {current ? <SmallButton label="이름 지우기" onPress={clear} /> : null}
            </View>
          </ScrollView>
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}
