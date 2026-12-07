import type { AiRequest } from '@noteapp/ai-client';
import { type Template, templates } from '@noteapp/shared';
import {
  AiNotice,
  Button,
  cn,
  DaySectionTitle,
  Icon,
  RailCard,
  ScrollChips,
  Text,
} from '@noteapp/ui';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckIcon, RotateCcwIcon, SparklesIcon } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cardDetail, useCards } from '@/features/cards';
import { useThemeColors } from '@/lib/theme';

import { resolveProvider, saveDraftDocument } from './data';
import {
  buildRequest,
  buildReviewRequest,
  buildReviseRequest,
  DRAFT_LENGTHS,
  DRAFT_TONES,
  type DraftLength,
  type DraftTone,
  REVISE_PRESETS,
} from './prompt';

interface Result {
  text: string;
  history: string[];
  request: AiRequest;
  sourceLabel: string;
  template: Template;
  cardIds: string[];
}

// AI 초안 화면. 양식, 톤, 길이를 고르고 대화형 다시 쓰기와 문서 리뷰까지 한 흐름에서 이어가요.
export function DraftScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useThemeColors();
  const { templateId: initialTemplateId, cardIds: initialCardIdsParam } = useLocalSearchParams<{
    templateId?: string;
    cardIds?: string;
  }>();
  const { cards, loading } = useCards();

  const matchedTemplate = templates.find((t) => t.id === initialTemplateId);
  const [templateId, setTemplateId] = useState(matchedTemplate?.id ?? templates[0].id);
  const [tone, setTone] = useState<DraftTone>('balanced');
  const [length, setLength] = useState<DraftLength>('medium');
  // 확인한 카드는 기본으로 모두 보내요. 뺀 카드만 기억해요.
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [appliedCardIdsParam, setAppliedCardIdsParam] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [revising, setRevising] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [reviseInput, setReviseInput] = useState('');
  const [reviewText, setReviewText] = useState<string | null>(null);
  const [showRequest, setShowRequest] = useState(false);

  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  const confirmed = cards.filter((c) => c.status === 'confirmed');

  // 카드 탭 다중 선택에서 넘어온 cardIds가 있으면 해당 카드만 기본 선택해요.
  if (!loading && initialCardIdsParam && initialCardIdsParam !== appliedCardIdsParam) {
    const pickedIds = new Set(
      initialCardIdsParam
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
    const nextExcluded = new Set<string>();
    if (pickedIds.size > 0) {
      for (const card of confirmed) {
        if (!pickedIds.has(card.id)) nextExcluded.add(card.id);
      }
    }
    setExcluded(nextExcluded);
    setAppliedCardIdsParam(initialCardIdsParam);
  }

  const selected = confirmed.filter((c) => !excluded.has(c.id));

  const toggle = (id: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const generate = async () => {
    const request = buildRequest(template, selected, { tone, length });
    const cardIds = selected.map((c) => c.id);
    setBusy(true);
    setError(null);
    setReviewText(null);
    try {
      const { provider, sourceLabel } = await resolveProvider();
      const text = await provider.complete(request);
      setResult({ text, history: [text], request, sourceLabel, template, cardIds });
      setShowRequest(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const revise = async (instructionRaw: string) => {
    const instruction = instructionRaw.trim();
    if (!result || !instruction || revising || busy || saving) return;
    const cardsForDraft = confirmed.filter((c) => result.cardIds.includes(c.id));
    const request = buildReviseRequest(result.template, result.text, instruction, cardsForDraft);
    setRevising(true);
    setError(null);
    try {
      const { provider, sourceLabel } = await resolveProvider();
      const nextText = await provider.complete(request);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              text: nextText,
              history: [...prev.history, nextText],
              request,
              sourceLabel,
            }
          : prev,
      );
      setReviseInput('');
      setReviewText(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRevising(false);
    }
  };

  const revertVersion = () => {
    setResult((prev) => {
      if (!prev || prev.history.length <= 1) return prev;
      const nextHistory = prev.history.slice(0, -1);
      return {
        ...prev,
        text: nextHistory[nextHistory.length - 1],
        history: nextHistory,
      };
    });
    setReviewText(null);
  };

  const reviewDraft = async () => {
    if (!result || reviewing || busy || revising) return;
    const cardsForDraft = confirmed.filter((c) => result.cardIds.includes(c.id));
    const request = buildReviewRequest(result.template, result.text, cardsForDraft);
    setReviewing(true);
    setError(null);
    try {
      const { provider } = await resolveProvider();
      const feedback = await provider.complete(request);
      setReviewText(feedback);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReviewing(false);
    }
  };

  const openInEditor = async () => {
    if (!result || saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveDraftDocument(result.template, result.text, result.cardIds);
      router.replace({ pathname: '/editor/[id]', params: { id: saved.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  const blocked = busy || revising || saving || selected.length === 0;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 pt-4"
      contentContainerStyle={{ paddingBottom: insets.bottom + 64 }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="gap-2">
        <View className="px-5">
          <DaySectionTitle label="양식" />
        </View>
        <ScrollChips
          items={templates.map((t) => ({ key: t.id, label: t.name }))}
          active={templateId}
          onChange={setTemplateId}
        />
        <Text className="px-5 text-xs text-muted-foreground">{template.description}</Text>
      </View>

      <View className="gap-3">
        <View className="gap-2">
          <View className="px-5">
            <DaySectionTitle label="톤" />
          </View>
          <ScrollChips
            items={DRAFT_TONES.map((t) => ({ key: t.key, label: t.label }))}
            active={tone}
            onChange={(key) => setTone(key as DraftTone)}
          />
        </View>
        <View className="gap-2">
          <View className="px-5">
            <DaySectionTitle label="길이" />
          </View>
          <ScrollChips
            items={DRAFT_LENGTHS.map((l) => ({ key: l.key, label: l.label }))}
            active={length}
            onChange={(key) => setLength(key as DraftLength)}
          />
        </View>
      </View>

      <View className="px-5">
        <DaySectionTitle label={`보낼 카드 ${selected.length}/${confirmed.length}`} />
        {loading ? <Text className="py-3 text-sm text-muted-foreground">불러오는 중</Text> : null}
        {!loading && confirmed.length === 0 ? (
          <Text className="py-3 text-sm text-muted-foreground">
            확인한 카드가 없어요. 카드 탭에서 먼저 확인해 주세요.
          </Text>
        ) : null}
        {confirmed.map((c, index) => {
          const on = !excluded.has(c.id);
          const detail = cardDetail(c);
          return (
            <View key={c.id}>
              {index > 0 ? <View className="h-px bg-border" /> : null}
              <Pressable
                onPress={() => toggle(c.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                className={cn(!on && 'opacity-50')}
              >
                <RailCard
                  type={c.type}
                  title={c.title}
                  meta={detail ?? undefined}
                  right={
                    <View
                      className={cn(
                        'h-6 w-6 items-center justify-center rounded-full border-2',
                        on ? 'border-primary bg-primary' : 'border-input bg-background',
                      )}
                    >
                      {on ? (
                        <Icon as={CheckIcon} size={13} className="text-primary-foreground" />
                      ) : null}
                    </View>
                  }
                />
              </Pressable>
            </View>
          );
        })}
      </View>

      <View className="gap-2 px-5">
        <Button
          size="lg"
          variant={result ? 'outline' : 'default'}
          disabled={blocked}
          onPress={() => void generate()}
        >
          {busy ? (
            <ActivityIndicator color={result ? colors.foreground : colors.primaryForeground} />
          ) : (
            <Text>{result ? '새로 만들기' : '초안 만들기'}</Text>
          )}
        </Button>
        {error ? <Text className="text-sm text-destructive">{error}</Text> : null}
      </View>

      {result ? (
        <View className="gap-4 px-5">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1">
              <DaySectionTitle
                label={`초안 미리보기${result.history.length > 1 ? ` (버전 ${result.history.length})` : ''}`}
              />
            </View>
            <View className="flex-row items-center gap-3">
              {result.history.length > 1 ? (
                <Pressable
                  onPress={revertVersion}
                  disabled={revising || busy}
                  accessibilityRole="button"
                  className="flex-row items-center gap-1 py-1"
                >
                  <Icon as={RotateCcwIcon} size={14} className="text-muted-foreground" />
                  <Text className="text-xs font-semibold text-muted-foreground">이전 버전</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => void reviewDraft()}
                disabled={reviewing || revising || busy}
                accessibilityRole="button"
                className="flex-row items-center gap-1 py-1"
              >
                <Icon as={SparklesIcon} size={14} className="text-primary" />
                <Text className="text-xs font-bold text-primary">
                  {reviewing ? '검토 중' : '문서 리뷰'}
                </Text>
              </Pressable>
            </View>
          </View>

          <View className="border-t border-border pt-3">
            <Markdown text={result.text} />
          </View>

          {reviewText ? (
            <View className="gap-2 rounded-xl border border-border bg-card p-3.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-bold text-primary">AI 문서 리뷰</Text>
                <Pressable onPress={() => setReviewText(null)} accessibilityRole="button">
                  <Text className="text-xs font-semibold text-muted-foreground">닫기</Text>
                </Pressable>
              </View>
              <Markdown text={reviewText} />
            </View>
          ) : null}

          <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
            <Text className="text-xs font-bold text-foreground">대화형 다시 쓰기</Text>
            <View className="flex-row flex-wrap gap-2">
              {REVISE_PRESETS.map((preset) => (
                <Pressable
                  key={preset}
                  disabled={revising || busy || saving}
                  onPress={() => void revise(preset)}
                  accessibilityRole="button"
                  className="rounded-full border border-border bg-background px-3 py-1.5"
                >
                  <Text className="text-xs font-medium text-foreground">{preset}</Text>
                </Pressable>
              ))}
            </View>
            <View className="flex-row items-center gap-2">
              <TextInput
                value={reviseInput}
                onChangeText={setReviseInput}
                placeholder="원하는 수정 방향을 적어 주세요"
                placeholderTextColor={colors.mutedForeground}
                returnKeyType="send"
                onSubmitEditing={() => void revise(reviseInput)}
                editable={!revising && !busy && !saving}
                className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={revising || busy || saving || !reviseInput.trim()}
                onPress={() => void revise(reviseInput)}
              >
                {revising ? (
                  <ActivityIndicator size="small" color={colors.foreground} />
                ) : (
                  <Text>적용</Text>
                )}
              </Button>
            </View>
          </View>

          <Button
            size="lg"
            disabled={saving || busy || revising}
            onPress={() => void openInEditor()}
          >
            {saving ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text>편집기로 열기</Text>
            )}
          </Button>
          <AiNotice />
          <Pressable onPress={() => setShowRequest((v) => !v)} accessibilityRole="button">
            <Text className="text-xs font-semibold text-primary">
              {showRequest ? '보낸 내용 닫기' : '보낸 내용 보기'}, {result.sourceLabel},{' '}
              {(result.request.system?.length ?? 0) + result.request.prompt.length}자
            </Text>
          </Pressable>
          {showRequest ? (
            <Text className="border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
              {result.request.system}
              {'\n\n'}
              {result.request.prompt}
            </Text>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

/** 초안 미리보기용 최소 마크다운: ## 제목, - 목록, 나머지는 문단 */
function Markdown({ text }: { text: string }) {
  return (
    <View className="gap-1.5">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('## '))
          return (
            <Text key={i} className={cn('text-base font-bold text-foreground', i > 0 && 'mt-3')}>
              {line.slice(3)}
            </Text>
          );
        if (line.startsWith('- '))
          return (
            <View key={i} className="flex-row gap-2 pl-1">
              <View className="mt-2 h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              <Text className="flex-1 text-sm leading-6 text-foreground">{line.slice(2)}</Text>
            </View>
          );
        return line.trim() ? (
          <Text key={i} className="text-sm leading-6 text-foreground">
            {line}
          </Text>
        ) : null;
      })}
    </View>
  );
}
