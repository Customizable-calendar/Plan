import { cn, Icon, Input, Text } from '@noteapp/ui';
import { PlusIcon, XIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { SmallButton } from './SmallButton';
import { tidyWord, type WordPrefs } from './words';

// 내 단어 칸(설정과 모델 안). 받아쓰기가 이름이나 줄임말을 잘 알아듣게 미리 알려 줘요. (담당: B)
// 자동으로 모은 단어는 x로 빼고, 빠진 단어는 다시 넣을 수 있어요. 직접 더한 단어는 x로 지워요.

function Chip({ label, mine, onRemove }: { label: string; mine: boolean; onRemove: () => void }) {
  return (
    <View
      className={cn(
        'h-8 flex-row items-center gap-1 rounded-full border pl-3 pr-1.5',
        mine ? 'border-primary bg-primary-soft' : 'border-border bg-background',
      )}
    >
      <Text
        className={cn('text-[13px]', mine ? 'text-primary-soft-foreground' : 'text-foreground')}
      >
        {label}
      </Text>
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`${label} 빼기`}
        hitSlop={6}
        className="h-6 w-6 items-center justify-center"
      >
        <Icon as={XIcon} size={13} className="text-muted-foreground" />
      </Pressable>
    </View>
  );
}

export function MyWords({
  auto,
  prefs,
  onChange,
}: {
  /** 사람 카드, 해시태그, 문서 제목에서 모은 단어 */
  auto: string[];
  prefs: WordPrefs;
  onChange: (prefs: WordPrefs) => void;
}) {
  const [input, setInput] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const hidden = new Set(prefs.hidden);
  const autoShown = auto.filter((w) => !hidden.has(w) && !prefs.added.includes(w));
  const hiddenShown = prefs.hidden.filter((w) => auto.includes(w));

  const add = () => {
    const w = tidyWord(input);
    setInput('');
    if (!w) return;
    onChange({
      added: prefs.added.includes(w) ? prefs.added : [w, ...prefs.added],
      hidden: prefs.hidden.filter((h) => h !== w),
    });
  };

  return (
    <View className="gap-3 border-t border-border pt-3">
      <View className="gap-0.5">
        <Text className="text-[15px] font-semibold text-foreground">내 단어</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          사람 이름이나 줄임말을 알려 두면 더 잘 알아들어요. 사람 카드, 해시태그, 문서 제목에서도
          자동으로 모아요.
        </Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Input
          className="flex-1"
          value={input}
          onChangeText={setInput}
          placeholder="예: 오르카짱, 서현"
          returnKeyType="done"
          onSubmitEditing={add}
          accessibilityLabel="내 단어 더하기"
        />
        <SmallButton label="더하기" primary onPress={add} />
      </View>
      {prefs.added.length + autoShown.length === 0 ? (
        <Text className="text-[13px] text-muted-foreground">아직 단어가 없어요.</Text>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {prefs.added.map((w) => (
            <Chip
              key={`a:${w}`}
              label={w}
              mine
              onRemove={() => onChange({ ...prefs, added: prefs.added.filter((x) => x !== w) })}
            />
          ))}
          {autoShown.map((w) => (
            <Chip
              key={`u:${w}`}
              label={w}
              mine={false}
              onRemove={() => onChange({ ...prefs, hidden: [...prefs.hidden, w] })}
            />
          ))}
        </View>
      )}
      {hiddenShown.length > 0 ? (
        <View className="gap-2">
          <Pressable onPress={() => setShowHidden((v) => !v)} accessibilityRole="button">
            <Text className="text-[13px] font-semibold text-primary">
              {showHidden ? '뺀 단어 닫기' : `뺀 단어 ${hiddenShown.length}개 보기`}
            </Text>
          </Pressable>
          {showHidden ? (
            <View className="flex-row flex-wrap gap-2">
              {hiddenShown.map((w) => (
                <Pressable
                  key={`h:${w}`}
                  onPress={() =>
                    onChange({ ...prefs, hidden: prefs.hidden.filter((x) => x !== w) })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`${w} 다시 넣기`}
                  className="h-8 flex-row items-center gap-1 rounded-full border border-dashed border-border px-3"
                >
                  <Icon as={PlusIcon} size={13} className="text-muted-foreground" />
                  <Text className="text-[13px] text-muted-foreground">{w}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
