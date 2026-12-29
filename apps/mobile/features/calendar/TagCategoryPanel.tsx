import {
  cleanTagSuggestions,
  type TagCategory,
  type TagSuggestion,
  tagSuggestionKey,
} from '@noteapp/shared';
import { Button, DaySectionTitle, Icon, Text } from '@noteapp/ui';
import { ArrowRightIcon, SparklesIcon } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  acceptSuggestion,
  dismissSuggestion,
  listTagCategories,
  removeTagCategory,
  withoutDismissed,
} from '@/lib/tag-categories';
import { canSuggestTagsWithAi, suggestTagCategoriesWithAi } from '@/lib/tag-suggest-ai';

import { type SemanticTagLink, suggestLocalTagCategories } from './embeddingMath';
import { reloadCalendarPreferredTags } from './tagStore';

/**
 * 해시태그 자동 분류 추천 및 카테고리 관리 패널.
 * - 로컬 의미 유사도 기반 자동 묶기 추천(`suggestLocalTagCategories`)과 `lib/tag-suggest-ai.ts`의 AI 추천을 지원해요.
 * - 수락한 카테고리는 `tags_categories`, 거절한 추천은 `tags_dismissed_suggestions`에 저장돼요.
 */
export function TagCategoryPanel({
  tags,
  semanticLinks = [],
  onSelectTag,
  onCategoriesChange,
}: {
  tags: readonly string[];
  semanticLinks?: readonly SemanticTagLink[];
  onSelectTag?: (tag: string) => void;
  onCategoriesChange?: () => void;
}) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [categories, setCategories] = useState<TagCategory[]>([]);
  const [suggestions, setSuggestions] = useState<TagSuggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [actingKey, setActingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setCategories(await listTagCategories());
  }, []);

  useEffect(() => {
    let active = true;
    void canSuggestTagsWithAi().then(
      (ok) => {
        if (active) setAllowed(ok);
      },
      () => {
        if (active) setAllowed(false);
      },
    );
    void listTagCategories().then(
      (list) => {
        if (active) setCategories(list);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const groupedCount = useMemo(() => new Set(categories.flatMap((c) => c.tags)).size, [categories]);

  const requestLocalSuggestions = async () => {
    setBusy(true);
    setError(null);
    try {
      const latest = await listTagCategories();
      const raw = suggestLocalTagCategories(tags, semanticLinks, latest);
      const next = await withoutDismissed(cleanTagSuggestions(raw, latest, tags));
      setSuggestions(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const requestAiSuggestions = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await suggestTagCategoriesWithAi(tags);
      setSuggestions(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async (suggestion: TagSuggestion) => {
    const key = tagSuggestionKey(suggestion);
    setActingKey(key);
    setError(null);
    try {
      await acceptSuggestion(suggestion);
      setSuggestions((prev) => (prev ? prev.filter((s) => tagSuggestionKey(s) !== key) : prev));
      await reload();
      await reloadCalendarPreferredTags();
      onCategoriesChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActingKey(null);
    }
  };

  const handleDismiss = async (suggestion: TagSuggestion) => {
    const key = tagSuggestionKey(suggestion);
    setActingKey(key);
    setError(null);
    try {
      await dismissSuggestion(suggestion);
      setSuggestions((prev) => (prev ? prev.filter((s) => tagSuggestionKey(s) !== key) : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActingKey(null);
    }
  };

  const handleRemoveCategory = async (id: string) => {
    setError(null);
    try {
      await removeTagCategory(id);
      await reload();
      await reloadCalendarPreferredTags();
      onCategoriesChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View className="gap-3 border-t border-border pt-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="min-w-[160px] flex-1 gap-0.5">
          <Text accessibilityRole="header" className="text-base font-bold text-foreground">
            해시태그 카테고리
          </Text>
          <Text className="text-xs text-muted-foreground">
            카테고리 {categories.length}개, 분류된 태그 {groupedCount}/{tags.length}개
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={allowed ? 'outline' : 'default'}
            disabled={busy || tags.length === 0}
            accessibilityState={{ disabled: busy || tags.length === 0, busy }}
            hitSlop={4}
            className="min-h-[40px]"
            onPress={() => void requestLocalSuggestions()}
          >
            <Icon as={SparklesIcon} size={14} />
            <Text>{busy && !allowed ? '찾는 중' : '자동 묶기'}</Text>
          </Button>
          {allowed ? (
            <Button
              size="sm"
              disabled={busy || tags.length === 0}
              accessibilityState={{ disabled: busy || tags.length === 0, busy }}
              hitSlop={4}
              className="min-h-[40px]"
              onPress={() => void requestAiSuggestions()}
            >
              <Icon as={SparklesIcon} size={14} />
              <Text>{busy ? '추천 중' : suggestions ? 'AI 다시 추천' : 'AI 분류'}</Text>
            </Button>
          ) : null}
        </View>
      </View>

      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-xs leading-5 text-destructive"
        >
          {error}
        </Text>
      ) : null}

      {suggestions !== null ? (
        suggestions.length === 0 ? (
          <Text className="text-xs text-muted-foreground">추천할 묶음이 없어요.</Text>
        ) : (
          <View className="gap-2">
            <View className="flex-row items-center gap-1.5">
              <Icon as={SparklesIcon} size={13} className="text-ai" />
              <Text className="text-xs font-bold text-ai">추천 {suggestions.length}건</Text>
            </View>
            {suggestions.map((s) => {
              const key = tagSuggestionKey(s);
              const pending = actingKey === key;
              return (
                <View
                  key={key}
                  className="gap-2 rounded-lg border border-dashed border-ai bg-ai-soft/40 p-3"
                >
                  {s.kind === 'assign' ? (
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <Text className="text-sm font-semibold text-foreground">{s.tag}</Text>
                      <Icon as={ArrowRightIcon} size={14} className="text-muted-foreground" />
                      <Text className="text-sm font-semibold text-foreground">
                        {categoryNameById.get(s.categoryId) ?? '카테고리'}
                      </Text>
                    </View>
                  ) : (
                    <View className="gap-1">
                      <Text className="text-sm font-semibold text-foreground">
                        새 카테고리 &ldquo;{s.name ?? '분류'}&rdquo;
                      </Text>
                      <Text className="text-xs text-muted-foreground">{s.tags.join(', ')}</Text>
                    </View>
                  )}
                  <View className="flex-row gap-2">
                    <Button
                      size="sm"
                      disabled={pending}
                      hitSlop={4}
                      className="min-h-[40px]"
                      accessibilityLabel={
                        s.kind === 'assign'
                          ? `${s.tag} 태그를 ${categoryNameById.get(s.categoryId) ?? '카테고리'}에 추가 수락`
                          : `새 카테고리 ${s.name ?? '분류'} 수락`
                      }
                      onPress={() => void handleAccept(s)}
                    >
                      <Text>수락</Text>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      hitSlop={4}
                      className="min-h-[40px]"
                      accessibilityLabel={
                        s.kind === 'assign'
                          ? `${s.tag} 태그를 ${categoryNameById.get(s.categoryId) ?? '카테고리'}에 추가 거절`
                          : `새 카테고리 ${s.name ?? '분류'} 거절`
                      }
                      onPress={() => void handleDismiss(s)}
                    >
                      <Text>거절</Text>
                    </Button>
                  </View>
                </View>
              );
            })}
          </View>
        )
      ) : null}

      {categories.length > 0 ? (
        <View className="gap-2 border-t border-border pt-3">
          <DaySectionTitle label="내 카테고리" count={categories.length} />
          {categories.map((cat, idx) => (
            <View key={cat.id} className="gap-1.5 py-2">
              {idx > 0 ? <View className="mb-2 h-px bg-border" /> : null}
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-bold text-foreground">
                  {cat.name}{' '}
                  <Text className="text-xs font-normal text-muted-foreground">
                    ({cat.tags.length})
                  </Text>
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${cat.name} 카테고리 삭제`}
                  onPress={() => void handleRemoveCategory(cat.id)}
                  hitSlop={8}
                  className="min-h-[36px] min-w-[44px] items-center justify-center rounded-md px-2 active:bg-destructive/10"
                >
                  <Text className="text-xs text-muted-foreground">삭제</Text>
                </Pressable>
              </View>
              {cat.tags.length > 0 ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {cat.tags.map((tag) =>
                    onSelectTag ? (
                      <Pressable
                        key={tag}
                        accessibilityRole="button"
                        accessibilityLabel={`${tag} 연결망에서 보기`}
                        hitSlop={6}
                        onPress={() => onSelectTag(tag)}
                        className="min-h-[36px] items-center justify-center rounded-full border border-border bg-muted px-3 py-1.5 active:bg-accent"
                      >
                        <Text className="text-xs font-medium text-foreground">{tag}</Text>
                      </Pressable>
                    ) : (
                      <View
                        key={tag}
                        className="min-h-[32px] items-center justify-center rounded-full bg-muted px-3 py-1"
                      >
                        <Text className="text-xs font-medium text-foreground">{tag}</Text>
                      </View>
                    ),
                  )}
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
