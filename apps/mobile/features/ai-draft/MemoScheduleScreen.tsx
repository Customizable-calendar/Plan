import type { AiRequest } from '@noteapp/ai-client';
import type { Card } from '@noteapp/shared';
import { AiNotice, Button, cn, DaySectionTitle, Icon, RailCard, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { CheckIcon, RotateCcwIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadCalendar } from '@/features/calendar';
import { putCards } from '@/features/cards';
import { listEditedDocuments } from '@/features/editor';
import { listNotes, splitMemoPhotos } from '@/features/notes';
import { useThemeColors } from '@/lib/theme';

import { resolveProvider } from './data';
import { mergeWithAi, needsAi } from './five-w';
import { saveScheduleKeywords } from './keywords';
import {
  buildOrganizeRequest,
  buildReviseScheduleRequest,
  fromRules,
  groupByTopic,
  KEYWORD_LABELS,
  type OrganizedSchedule,
  parseOrganized,
  SCHEDULE_REVISE_PRESETS,
} from './organize';
import { findSchedulesInMemo, scheduleLabel, toCalendarCard } from './schedule';

// 메모 기록에서 오른쪽으로 넘기면 오는 AI 초안 화면. 글은 쓰지 않고 일정만 정리해요.
// 세션 편집기의 「일정 뽑기」에서도 와요. 이때는 문서(회의록 등) 본문에서 앞으로 할 일정을 찾아요.
// 원문 -> 정리한 일정(주제별로 묶고 일정마다 키워드) -> 대화형 다시 쓰기 -> 캘린더에 넣기
// 정리는 ./organize.ts, 키워드 보관은 ./keywords.ts에 있어요.

interface Memo {
  id: string;
  text: string;
  found: Card[];
}

/**
 * 세션 문서 본문을 일정 찾기용 글로 바꿔요. 섹션 제목(#)과 양식이 깔아 둔 빈 줄("- 없음")은 빼요.
 * 섹션 제목("할 일", "남은 질문")을 할 일 하나로 잘못 읽어서예요.
 * 문서 제목도 넣지 않아요. 저장한 날짜로 붙는 제목(예: 회의록 12/10)을 일정으로 잘못 읽어서예요.
 */
function documentText(body: string): string {
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !/^[-*]\s*없음$/.test(line))
    .join('\n');
}

interface Props {
  /** 막 쓰기 메모에서 왔을 때 */
  noteId?: string;
  /** 세션 문서에서 왔을 때 */
  documentId?: string;
}

export function MemoScheduleScreen({ noteId, documentId }: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useThemeColors();
  // undefined: 불러오는 중, null: 못 찾음
  const [memo, setMemo] = useState<Memo | null | undefined>(undefined);
  // 정리 결과의 버전들. 마지막이 지금 보이는 것이에요.
  const [history, setHistory] = useState<OrganizedSchedule[][]>([]);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [revising, setRevising] = useState(false);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ request: AiRequest; sourceLabel: string } | null>(null);
  const [showRequest, setShowRequest] = useState(false);
  // 지금 보이는 결과를 규칙만으로 만들었으면 true(AI를 부르지 않았어요).
  const [byRules, setByRules] = useState(false);
  const [reviseInput, setReviseInput] = useState('');
  const started = useRef(false);

  const schedules = history[history.length - 1] ?? [];
  const picked = schedules.filter((_, i) => !off.has(i));
  const working = busy || revising || saving;
  // 화면 글에 쓰는 이름: 메모에서 왔는지 문서에서 왔는지
  const what = documentId ? '문서' : '메모';

  useEffect(() => {
    let alive = true;
    void (async () => {
      let note: { id: string; text: string; createdAt: string } | undefined;
      if (documentId) {
        const doc = (await listEditedDocuments()).find((d) => d.id === documentId);
        if (doc) note = { id: doc.id, text: documentText(doc.body), createdAt: doc.updatedAt };
      } else {
        note = (await listNotes()).find((n) => n.id === noteId);
      }
      // 사진 줄(메모에 붙인 사진, 문서의 사진)은 빼고 글만 정리해요.
      if (note) note = { ...note, text: splitMemoPhotos(note.text).text };
      const found = note ? await findSchedulesInMemo(note) : [];
      if (alive) setMemo(note ? { id: note.id, text: note.text, found } : null);
    })();
    return () => {
      alive = false;
    };
  }, [noteId, documentId]);

  /**
   * 정리하거나(처음, AI로 다듬기, 다시 정리) 고쳐요(대화형 다시 쓰기). 고칠 때만 instruction이 있어요.
   * 처음 정리는 규칙 먼저: 메모 문장이 전부 일정·할 일로 바뀌었으면 AI를 부르지 않아요(./five-w.ts).
   * forceAi면 규칙으로 충분해도 AI를 불러요(「AI로 다듬기」).
   */
  const run = async (instruction?: string, forceAi = false) => {
    if (!memo || working) return;
    const rules = fromRules(memo.found, memo.text);
    if (!instruction && !forceAi && !needsAi(memo.text, memo.found)) {
      setHistory([rules]);
      setByRules(true);
      setSent(null);
      setOff(new Set());
      setAdded(0);
      return;
    }
    const request = instruction
      ? buildReviseScheduleRequest(memo.text, schedules, instruction)
      : buildOrganizeRequest(memo.text, memo.found, Boolean(documentId));
    const setWorking = instruction ? setRevising : setBusy;
    setWorking(true);
    setError(null);
    try {
      const { provider, sourceLabel } = await resolveProvider();
      const parsed = parseOrganized(await provider.complete(request));
      if (instruction && !parsed) throw new Error('고친 일정을 읽지 못했어요. 다시 말해 주세요.');
      // AI 답을 못 읽으면 규칙으로 찾은 것을 보여줘요.
      // 처음 정리는 규칙이 채운 칸을 먼저 두고 빈칸만 AI 값으로 채워요. 고칠 때는 사용자가 말한 대로 AI 값을 써요.
      const next = parsed ? (instruction ? parsed : mergeWithAi(parsed, rules)) : rules;
      setHistory((prev) => (instruction ? [...prev, next] : [next]));
      setByRules(!parsed);
      setSent({ request, sourceLabel });
      setOff(new Set());
      setAdded(0);
      if (instruction) setReviseInput('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  };

  // 메모를 불러오면 바로 한 번 정리해요.
  useEffect(() => {
    if (!memo || started.current) return;
    started.current = true;
    void run();
  });

  const toggle = (i: number) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (!next.delete(i)) next.add(i);
      return next;
    });

  const undo = () => {
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setOff(new Set());
  };

  async function addToCalendar() {
    if (!memo || picked.length === 0 || working) return;
    setSaving(true);
    setError(null);
    try {
      const now = new Date();
      const source = {
        kind: 'note' as const,
        noteId: memo.id,
        span: [0, memo.text.length] as [number, number],
      };
      const cards = picked.map((s, i) =>
        toCalendarCard(s, source, `card-memo-${now.getTime()}-${i}`, now),
      );
      await putCards(cards);
      await saveScheduleKeywords(
        cards.map((c, i) => ({
          cardId: c.id,
          noteId: memo.id,
          topic: picked[i].topic,
          keywords: picked[i].keywords,
          savedAt: now.toISOString(),
        })),
      );
      // 캘린더는 불러 둔 것을 다시 쓰기 때문에, 새 일정이 바로 보이게 다시 불러요.
      await loadCalendar({ force: true, silent: true });
      setAdded(cards.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2">
          <DaySectionTitle label={what} />
          <Text
            className="rounded-xl bg-muted/60 p-3.5 text-sm leading-6 text-foreground"
            numberOfLines={documentId ? 6 : undefined}
          >
            {memo === undefined
              ? `${what}를 불러오는 중`
              : (memo?.text ??
                (documentId
                  ? '문서를 찾을 수 없어요. 지웠을 수 있어요.'
                  : '메모를 찾을 수 없어요. 휴지통이나 세션으로 옮겼을 수 있어요.'))}
          </Text>
        </View>

        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1">
              <DaySectionTitle
                label={`정리한 일정 ${schedules.length}${history.length > 1 ? ` (버전 ${history.length})` : ''}`}
              />
            </View>
            {history.length > 1 ? (
              <Pressable
                onPress={undo}
                disabled={working}
                accessibilityRole="button"
                className="flex-row items-center gap-1 py-1"
              >
                <Icon as={RotateCcwIcon} size={14} className="text-muted-foreground" />
                <Text className="text-xs font-semibold text-muted-foreground">이전 버전</Text>
              </Pressable>
            ) : null}
          </View>

          {busy ? (
            <View className="flex-row items-center gap-2 py-3">
              <ActivityIndicator color={colors.mutedForeground} />
              <Text className="text-sm text-muted-foreground">{what}에서 일정을 정리하는 중</Text>
            </View>
          ) : null}

          {!busy && history.length > 0 && schedules.length === 0 ? (
            <Text className="text-sm text-muted-foreground">
              {what}에서 일정이나 할 일을 찾지 못했어요.
            </Text>
          ) : null}

          {!busy &&
            groupByTopic(schedules).map((group) => (
              <View key={group.topic} className="gap-1">
                <Text className="text-xs font-bold text-primary">{group.topic}</Text>
                {group.items.map(({ s, index }) => {
                  const on = !off.has(index);
                  const keywords = KEYWORD_LABELS.filter(({ key }) => s.keywords[key]);
                  return (
                    <Pressable
                      key={`${s.title}-${index}`}
                      onPress={() => toggle(index)}
                      disabled={added > 0}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: added > 0 }}
                      className={cn('gap-1.5 pb-2', !on && 'opacity-50')}
                    >
                      <RailCard
                        type={s.kind}
                        title={s.title}
                        meta={`${s.kind === 'event' ? '일정' : '할 일'}, ${scheduleLabel(s)}`}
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
                      {keywords.length ? (
                        <View className="flex-row flex-wrap gap-1.5 pl-3">
                          {keywords.map(({ key, label }) => (
                            <View key={key} className="flex-row rounded-full bg-muted px-2.5 py-1">
                              <Text className="text-[11px] text-muted-foreground">{`${label} `}</Text>
                              <Text className="text-[11px] font-semibold text-foreground">
                                {s.keywords[key]}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ))}
        </View>

        {history.length > 0 ? (
          <View className="gap-2.5 rounded-xl border border-border bg-card p-3.5">
            <Text className="text-xs font-bold text-foreground">대화형 다시 쓰기</Text>
            <View className="flex-row flex-wrap gap-2">
              {SCHEDULE_REVISE_PRESETS.map((preset) => (
                <Pressable
                  key={preset}
                  disabled={working}
                  onPress={() => void run(preset)}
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
                placeholder="예: 저녁은 8시로 바꿔줘"
                placeholderTextColor={colors.mutedForeground}
                returnKeyType="send"
                onSubmitEditing={() => reviseInput.trim() && void run(reviseInput)}
                editable={!working}
                className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={working || !reviseInput.trim()}
                onPress={() => void run(reviseInput)}
              >
                {revising ? (
                  <ActivityIndicator size="small" color={colors.foreground} />
                ) : (
                  <Text>적용</Text>
                )}
              </Button>
            </View>
          </View>
        ) : null}

        {error ? <Text className="text-sm text-destructive">{error}</Text> : null}

        {byRules && !sent ? (
          <Text className="text-xs text-muted-foreground">
            규칙으로 정리했어요. AI는 쓰지 않았어요. 더 다듬고 싶으면 「AI로 다듬기」를 눌러 주세요.
          </Text>
        ) : null}

        {sent ? (
          <View className="gap-2">
            <AiNotice />
            <Pressable onPress={() => setShowRequest((v) => !v)} accessibilityRole="button">
              <Text className="text-xs font-semibold text-primary">
                {showRequest ? '보낸 내용 닫기' : '보낸 내용 보기'}, {sent.sourceLabel}
              </Text>
            </Pressable>
            {showRequest ? (
              <Text className="border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                {sent.request.system}
                {'\n\n'}
                {sent.request.prompt}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <View
        className="absolute bottom-0 left-0 right-0 flex-row gap-2 border-t border-border bg-background px-5 pt-3"
        style={{ paddingBottom: insets.bottom + 12 }}
      >
        <Button
          size="lg"
          variant="outline"
          disabled={!memo || working}
          onPress={() => void run(undefined, true)}
        >
          <Text>{byRules ? 'AI로 다듬기' : '다시 정리'}</Text>
        </Button>
        {added ? (
          <Button size="lg" className="flex-1" onPress={() => router.push('/calendar')}>
            <Text>{`${added}개 넣었어요, 캘린더 보기`}</Text>
          </Button>
        ) : (
          <Button
            size="lg"
            className="flex-1"
            disabled={working || picked.length === 0}
            onPress={() => void addToCalendar()}
          >
            {saving ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text>
                {picked.length ? `캘린더에 넣기 (${picked.length})` : '넣을 일정을 골라 주세요'}
              </Text>
            )}
          </Button>
        )}
      </View>
    </View>
  );
}
