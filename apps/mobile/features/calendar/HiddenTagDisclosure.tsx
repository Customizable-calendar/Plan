import { Icon, Input, Text } from '@noteapp/ui';
import { ChevronDownIcon, ChevronUpIcon, XIcon } from 'lucide-react-native';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { normalizeHashtag } from './autoTags';
import { useItemTags } from './tagStore';

interface HiddenTagDisclosureProps {
  itemId: string;
  title: string;
  corpusFreq?: ReadonlyMap<string, number>;
  editable?: boolean;
  compact?: boolean;
  onPressTag?: (tag: string) => void;
}

/**
 * 평소에는 제목 아래 작은 토글 배지(`태그 N`)로 접혀 있다가,
 * 사용자가 눌렀을 때만 내부 해시태그 목록과 편집 컨트롤을 펼쳐 보여줘요.
 */
export const HiddenTagDisclosure = memo(function HiddenTagDisclosure({
  itemId,
  title,
  corpusFreq,
  editable = false,
  compact = false,
  onPressTag,
}: HiddenTagDisclosureProps) {
  const { tags, isManual, setTags, resetToAuto } = useItemTags(itemId, title, corpusFreq);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  if (!editable && tags.length === 0) {
    return null;
  }

  const handleAdd = async () => {
    const pieces = draft
      .split(/[,\s]+/)
      .map((part) => normalizeHashtag(part))
      .filter(Boolean);
    if (pieces.length === 0) return;

    const merged = [...tags];
    for (const piece of pieces) {
      if (!merged.includes(piece)) {
        merged.push(piece);
      }
    }
    setDraft('');
    await setTags(merged);
  };

  const handleRemove = async (target: string) => {
    await setTags(tags.filter((tag) => tag !== target));
  };

  const triggerLabel = open
    ? compact
      ? '태그 접기'
      : '태그 숨기기'
    : tags.length > 0
      ? `태그 ${tags.length}`
      : '태그 추가';
  const canAdd = draft.trim().length > 0;

  return (
    <View className={compact ? 'mt-1.5' : 'mt-2'}>
      <View className="flex-row flex-wrap items-center gap-2">
        <Pressable
          onPress={() => setOpen((prev) => !prev)}
          accessibilityRole="button"
          accessibilityLabel={triggerLabel}
          accessibilityState={{ expanded: open }}
          accessibilityHint={
            open ? '누르면 해시태그 목록을 접습니다' : '누르면 연결된 해시태그 목록을 펼칩니다'
          }
          hitSlop={8}
          className={
            open
              ? 'min-h-[32px] self-start flex-row items-center gap-1 rounded-full border border-primary/40 bg-primary-soft px-3 py-1.5 active:opacity-80'
              : 'min-h-[32px] self-start flex-row items-center gap-1 rounded-full border border-border bg-muted px-3 py-1.5 active:opacity-80'
          }
        >
          <Text
            className={
              open
                ? 'text-xs font-semibold text-primary-soft-foreground'
                : 'text-xs font-semibold text-muted-foreground'
            }
          >
            {triggerLabel}
          </Text>
          <Icon
            as={open ? ChevronUpIcon : ChevronDownIcon}
            size={13}
            className={open ? 'text-primary-soft-foreground' : 'text-muted-foreground'}
          />
        </Pressable>
      </View>

      {open && (
        <View className="mt-2 gap-2.5 rounded-lg border border-border bg-muted/80 p-3 dark:bg-muted">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-xs font-semibold text-muted-foreground">
              {isManual ? '직접 관리 중인 태그' : '자동 추출된 태그'}
            </Text>
            {editable && isManual && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="자동 추출 태그로 되돌리기"
                hitSlop={8}
                onPress={() => void resetToAuto()}
                className="min-h-[32px] justify-center rounded-md px-2 active:bg-primary-soft/60"
              >
                <Text className="text-xs font-semibold text-primary">자동 추출로 되돌리기</Text>
              </Pressable>
            )}
          </View>

          {tags.length > 0 ? (
            <View className="flex-row flex-wrap gap-1.5">
              {tags.map((tag) => (
                <View
                  key={tag}
                  className="min-h-[32px] flex-row items-center gap-1 rounded-full border border-primary/25 bg-primary-soft pl-3 pr-1.5"
                >
                  {onPressTag ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${tag} 연결망에서 보기`}
                      hitSlop={6}
                      onPress={() => onPressTag(tag)}
                      className="min-h-[32px] justify-center pr-1 active:opacity-75"
                    >
                      <Text className="text-xs font-semibold text-primary-soft-foreground">
                        {tag}
                      </Text>
                    </Pressable>
                  ) : (
                    <View className="min-h-[32px] justify-center pr-1.5">
                      <Text className="text-xs font-semibold text-primary-soft-foreground">
                        {tag}
                      </Text>
                    </View>
                  )}
                  {editable && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${tag} 삭제`}
                      hitSlop={8}
                      onPress={() => void handleRemove(tag)}
                      className="h-7 w-7 items-center justify-center rounded-full active:bg-primary/15"
                    >
                      <Icon as={XIcon} size={13} className="text-primary-soft-foreground" />
                    </Pressable>
                  )}
                </View>
              ))}
            </View>
          ) : (
            <Text className="text-xs text-muted-foreground">연결된 태그가 없어요.</Text>
          )}

          {editable && (
            <View className="flex-row items-center gap-2">
              <Input
                accessibilityLabel="새 해시태그 입력"
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={() => void handleAdd()}
                placeholder="새 태그 입력"
                returnKeyType="done"
                autoCapitalize="none"
                autoCorrect={false}
                className="h-9 flex-1 px-2.5 text-xs"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="태그 추가"
                accessibilityState={{ disabled: !canAdd }}
                disabled={!canAdd}
                hitSlop={4}
                onPress={() => void handleAdd()}
                className={`min-h-[36px] items-center justify-center rounded-md px-3.5 ${
                  canAdd ? 'bg-primary active:opacity-85' : 'bg-muted'
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    canAdd ? 'text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  추가
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
    </View>
  );
});
