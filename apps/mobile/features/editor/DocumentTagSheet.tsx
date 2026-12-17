import { normalizeHashtagList, normalizeHashtagValue, type Template } from '@noteapp/shared';
import { BottomSheet, Button, Icon, Input, Scrim, Text } from '@noteapp/ui';
import { HashIcon, SparklesIcon, XIcon } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { listTagCategories } from '@/lib/tag-categories';

/** 세션 문서에 해시태그를 붙이거나 빼는 바텀 시트예요. 캘린더 카테고리에 저장된 태그도 추천해요. */
export function DocumentTagSheet({
  visible,
  tags,
  template,
  onChange,
  onAutoExtract,
  autoExtracting = false,
  onClose,
}: {
  visible: boolean;
  tags: readonly string[];
  template?: Template;
  onChange: (nextTags: string[]) => void;
  onAutoExtract?: () => Promise<string | void>;
  autoExtracting?: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [extractNotice, setExtractNotice] = useState('');
  const [categoryTags, setCategoryTags] = useState<string[]>([]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    listTagCategories()
      .then((list) => {
        if (!alive) return;
        setCategoryTags(normalizeHashtagList(list.flatMap((c) => c.tags)));
      })
      .catch(() => {
        if (alive) setCategoryTags([]);
      });
    return () => {
      alive = false;
    };
  }, [visible]);

  const normalizedCurrent = useMemo(() => normalizeHashtagList(tags), [tags]);
  const recommended = useMemo(() => {
    const merged = normalizeHashtagList([...(template?.tags ?? []), ...categoryTags]);
    return merged.filter((tag) => !normalizedCurrent.includes(tag)).slice(0, 12);
  }, [categoryTags, normalizedCurrent, template?.tags]);

  const handleAdd = () => {
    const tokens = draft
      .split(/[,\s]+/)
      .map((part) => normalizeHashtagValue(part))
      .filter((item): item is string => item !== null);
    if (tokens.length === 0) {
      setError('해시태그를 입력해 주세요.');
      return;
    }
    const next = normalizeHashtagList([...normalizedCurrent, ...tokens]);
    setDraft('');
    setError('');
    onChange(next);
  };

  const handleToggleRecommended = (tag: string) => {
    setError('');
    onChange(normalizeHashtagList([...normalizedCurrent, tag]));
  };

  const handleRemove = (target: string) => {
    setExtractNotice('');
    onChange(normalizedCurrent.filter((tag) => tag !== target));
  };

  const handleAutoExtractPress = async () => {
    if (!onAutoExtract || autoExtracting) return;
    setError('');
    setExtractNotice('');
    const result = await onAutoExtract();
    if (typeof result === 'string' && result) {
      setExtractNotice(result);
    }
  };

  const handleClose = () => {
    setError('');
    setExtractNotice('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
        className="flex-1 justify-end"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="해시태그 시트 닫기"
          onPress={handleClose}
          className="absolute inset-0"
        >
          <Scrim />
        </Pressable>

        <BottomSheet className="mx-auto max-h-[82%] w-full max-w-[640px] overflow-hidden">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-2">
              <Icon as={HashIcon} size={18} className="text-primary" />
              <Text
                accessibilityRole="header"
                className="text-lg font-bold text-popover-foreground"
              >
                문서 해시태그
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={handleClose}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
            >
              <Icon as={XIcon} size={20} className="text-muted-foreground" />
            </Pressable>
          </View>

          <ScrollView
            className="min-h-0 shrink"
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 pb-2"
          >
            <View className="flex-row items-center gap-2">
              <Input
                value={draft}
                onChangeText={(text) => {
                  setDraft(text);
                  if (error) setError('');
                }}
                onSubmitEditing={() => {
                  handleAdd();
                  Keyboard.dismiss();
                }}
                placeholder="예: #업무일지 #회의"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                accessibilityLabel="문서 해시태그 입력"
                className="flex-1"
              />
              <Button size="sm" onPress={handleAdd}>
                <Text>추가</Text>
              </Button>
            </View>

            {error ? (
              <Text accessibilityRole="alert" className="text-xs font-semibold text-destructive">
                {error}
              </Text>
            ) : null}

            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold text-muted-foreground">
                  붙은 해시태그 ({normalizedCurrent.length})
                </Text>
                {onAutoExtract ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="해시태그 자동추출"
                    accessibilityState={{ disabled: autoExtracting }}
                    disabled={autoExtracting}
                    onPress={() => void handleAutoExtractPress()}
                    className="flex-row items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2.5 py-1 active:opacity-80"
                  >
                    <Icon as={SparklesIcon} size={12} className="text-primary-soft-foreground" />
                    <Text className="text-xs font-semibold text-primary-soft-foreground">
                      {autoExtracting ? '추출 중' : '해시태그 자동추출'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {extractNotice ? (
                <Text accessibilityLiveRegion="polite" className="text-xs font-medium text-primary">
                  {extractNotice}
                </Text>
              ) : null}
              {normalizedCurrent.length > 0 ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {normalizedCurrent.map((tag) => (
                    <View
                      key={tag}
                      className="flex-row items-center gap-1 rounded-full border border-primary/30 bg-primary-soft py-1 pl-2.5 pr-1.5"
                    >
                      <Text className="text-xs font-semibold text-primary-soft-foreground">
                        {tag}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${tag} 삭제`}
                        hitSlop={6}
                        onPress={() => handleRemove(tag)}
                        className="h-5 w-5 items-center justify-center rounded-full active:bg-background/60"
                      >
                        <Icon as={XIcon} size={12} className="text-primary-soft-foreground" />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : (
                <Text className="text-xs text-muted-foreground">
                  아직 붙은 해시태그가 없어요. 태그를 붙이면 세션 검색과 분류에 바로 쓸 수 있어요.
                </Text>
              )}
            </View>

            {recommended.length > 0 ? (
              <View className="gap-2">
                <Text className="text-xs font-bold text-muted-foreground">추천 해시태그</Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {recommended.map((tag) => (
                    <Pressable
                      key={tag}
                      accessibilityRole="button"
                      accessibilityLabel={`${tag} 추가`}
                      onPress={() => handleToggleRecommended(tag)}
                      className="rounded-full border border-border bg-muted px-2.5 py-1 active:bg-accent"
                    >
                      <Text className="text-xs font-semibold text-foreground">{tag}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </ScrollView>

          <View className="border-t border-border pt-3">
            <Button size="lg" onPress={onClose}>
              <Text>완료</Text>
            </Button>
          </View>
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}
