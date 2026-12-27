import { type Template, templates } from '@noteapp/shared';
import { AiNotice, Button, DaySectionTitle, Icon, ScrollChips, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { RotateCcwIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { listDraftSessions, removeDraftSession } from '@/features/sessions';
import { useThemeColors } from '@/lib/theme';

import { resolveProvider, saveDraftDocument } from './data';
import { Markdown } from './DraftScreen';
import {
  buildFreeWriteRequest,
  buildPickTemplateRequest,
  mergeIntoTemplate,
  parsePickedTemplate,
  pickByRules,
  pickByWords,
} from './free';
import { buildReviseRequest, REVISE_PRESETS } from './prompt';

// 세션에서 고르는 AI 초안. 줄글로 막 쓰면 AI가 양식을 골라 그 양식의 초안을 써요(./free.ts).
// 고른 양식은 칩에서 바꿀 수 있고, 대화형 다시 쓰기로 다듬은 뒤 편집기로 열어요.
// 미완성 세션에서 오면 메모 원문으로 바로 초안을 써요. 편집기로 열 때 그 미완성 세션을 지워요.

interface Props {
  /** 미완성 세션에서 왔을 때 그 세션 id. 메모 원문을 칸에 넣고, 편집기로 열면 세션을 지워요. */
  draftSessionId?: string;
}

export function FreeDraftScreen({ draftSessionId }: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useThemeColors();
  const [text, setText] = useState('');
  const [template, setTemplate] = useState<Template | null>(null);
  // 초안 버전들. 마지막이 지금 보이는 것이에요.
  const [history, setHistory] = useState<string[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  // AI가 제목 칸에 쓴 한 줄. 편집기로 열 때 문서 제목이 돼요.
  const [docTitle, setDocTitle] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviseInput, setReviseInput] = useState('');

  const draft = history[history.length - 1] ?? '';

  const working = busy || saving;

  /** 초안을 써요. 양식을 주면 그 양식으로, 안 주면 AI가 먼저 양식을 골라요. */
  const write = async (chosen?: Template, source: string = text) => {
    if (!source.trim() || working) return;
    setBusy(true);
    setError(null);
    try {
      const { provider, sourceLabel: label } = await resolveProvider();
      // 고른 양식이 없으면 단어 규칙 먼저. 규칙에 안 걸리는 애매한 글만 AI가 골라요.
      let next = chosen ?? pickByRules(source, templates);
      if (!next) {
        try {
          const raw = await provider.complete(buildPickTemplateRequest(source, templates));
          next = parsePickedTemplate(raw, templates);
        } catch {
          // 양식 고르기가 실패해도 초안은 써요. 아래 단어 규칙(블로그 글)으로 넘어가요.
        }
        next ??= pickByWords(source, templates);
      }
      const answer = await provider.complete(buildFreeWriteRequest(next, source));
      const merged = mergeIntoTemplate(next, answer);
      setTemplate(next);
      setHistory([merged.body.trim()]);
      setDocTitle(merged.title);
      setSourceLabel(label);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // 미완성 세션에서 오면 메모 원문을 칸에 넣고 바로 한 번 써요. 버튼을 한 번 더 누르지 않아도 돼요.
  const started = useRef(false);
  useEffect(() => {
    if (!draftSessionId || started.current) return;
    started.current = true;
    listDraftSessions()
      .then((list) => {
        const found = list.find((s) => s.id === draftSessionId);
        const memo = found ? (found.source?.text ?? found.title) : '';
        if (!memo.trim()) return;
        setText(memo);
        void write(undefined, memo);
      })
      .catch(() => {});
    // 처음 한 번만 돌아요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftSessionId]);

  const revise = async (instruction: string) => {
    if (!template || !draft || !instruction.trim() || working) return;
    setBusy(true);
    setError(null);
    try {
      const { provider } = await resolveProvider();
      const next = await provider.complete(buildReviseRequest(template, draft, instruction, []));
      setHistory((prev) => [...prev, next.trim()]);
      setReviseInput('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openInEditor = async () => {
    if (!template || !draft || working) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveDraftDocument(template, draft, [], docTitle);
      if (draftSessionId) await removeDraftSession(draftSessionId);
      router.replace({ pathname: '/editor/[id]', params: { id: saved.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2">
          <DaySectionTitle label="줄글로 쓰기" />
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder="생각나는 대로 적어 주세요. AI가 맞는 양식을 골라 정리해요."
            placeholderTextColor={colors.mutedForeground}
            editable={!working}
            accessibilityLabel="줄글 입력"
            className="min-h-32 rounded-xl border border-input bg-card p-3.5 text-sm leading-6 text-foreground"
            style={{ textAlignVertical: 'top' }}
          />
        </View>

        {template ? (
          <View className="gap-2">
            <DaySectionTitle label="AI가 고른 양식" />
            <ScrollChips
              items={templates.map((t) => ({ key: t.id, label: t.name }))}
              active={template.id}
              onChange={(id) => {
                const next = templates.find((t) => t.id === id);
                if (next && next.id !== template.id) void write(next);
              }}
            />
            <Text className="text-xs text-muted-foreground">
              다른 양식을 누르면 그 양식으로 다시 써요.
            </Text>
          </View>
        ) : null}

        {busy && !draft ? (
          <View className="flex-row items-center gap-2">
            <ActivityIndicator color={colors.mutedForeground} />
            <Text className="text-sm text-muted-foreground">양식을 고르고 초안을 쓰는 중</Text>
          </View>
        ) : null}

        {draft ? (
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              <DaySectionTitle
                label={`글 초안${history.length > 1 ? ` (버전 ${history.length})` : ''}`}
              />
              {history.length > 1 ? (
                <Pressable
                  onPress={() => setHistory((prev) => prev.slice(0, -1))}
                  disabled={working}
                  accessibilityRole="button"
                  className="flex-row items-center gap-1 py-1"
                >
                  <Icon as={RotateCcwIcon} size={14} className="text-muted-foreground" />
                  <Text className="text-xs font-semibold text-muted-foreground">이전 버전</Text>
                </Pressable>
              ) : null}
            </View>
            <Markdown text={draft} />

            <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
              <Text className="text-xs font-bold text-foreground">대화형 다시 쓰기</Text>
              <View className="flex-row flex-wrap gap-2">
                {REVISE_PRESETS.map((preset) => (
                  <Pressable
                    key={preset}
                    disabled={working}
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
                  editable={!working}
                  className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={working || !reviseInput.trim()}
                  onPress={() => void revise(reviseInput)}
                >
                  <Text>적용</Text>
                </Button>
              </View>
            </View>
            <AiNotice />
            <Text className="text-xs text-muted-foreground">{sourceLabel}</Text>
          </View>
        ) : null}

        {error ? <Text className="text-sm text-destructive">{error}</Text> : null}
      </ScrollView>

      <View
        className="absolute bottom-0 left-0 right-0 flex-row gap-2 border-t border-border bg-background px-5 pt-3"
        style={{ paddingBottom: insets.bottom + 12 }}
      >
        {draft ? (
          <>
            <Button
              size="lg"
              variant="outline"
              disabled={working || !text.trim()}
              onPress={() => void write()}
            >
              {busy ? <ActivityIndicator color={colors.foreground} /> : <Text>다시 고르기</Text>}
            </Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={working}
              onPress={() => void openInEditor()}
            >
              {saving ? (
                <ActivityIndicator color={colors.primaryForeground} />
              ) : (
                <Text>편집기로 열기</Text>
              )}
            </Button>
          </>
        ) : (
          <Button
            size="lg"
            className="flex-1"
            disabled={working || !text.trim()}
            onPress={() => void write()}
          >
            {busy ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text>{text.trim() ? 'AI 초안 만들기' : '먼저 글을 적어 주세요'}</Text>
            )}
          </Button>
        )}
      </View>
    </View>
  );
}
