import type { AiRequest } from '@noteapp/ai-client';
import type { Template } from '@noteapp/shared';
import { AiNotice, Button, Icon, Text } from '@noteapp/ui';
import {
  CalendarPlusIcon,
  HashIcon,
  LayersIcon,
  type LucideIcon,
  NotebookPenIcon,
  TypeIcon,
  WandSparklesIcon,
} from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildRequest,
  buildReviseRequest,
  resolveProvider,
  REVISE_PRESETS,
} from '@/features/ai-draft';
import { useCards } from '@/features/cards';

import {
  type AiAction,
  actionsFor,
  buildHashtagsRequest,
  buildRetroRequest,
  buildTitlesRequest,
  hasWriting,
  parseHashtags,
  parseTitles,
  sectionOf,
  writeSection,
} from './aiActions';

// 편집기 AI 시트. 쓰던 문서를 떠나지 않고 AI로 채우거나 다시 써요(#158).
// 양식은 지금 문서의 양식을 그대로 써서 다시 고르지 않아요.
// AI 결과는 바로 문서에 넣지 않고 "제안"으로 먼저 보여줘요. 「넣기」를 눌러야 문서가 바뀌고, Ctrl+Z로 되돌릴 수 있어요.
// 프롬프트와 AI 연결은 AI 초안 기능(ai-draft)이 index.ts로 내보낸 것을 그대로 써요.
// 버튼은 양식의 AI 할 일(aiJob)에 따라 달라요. 맨 앞 버튼에 "추천"이 붙어요(aiActions.ts).

/** 제안을 문서에 넣는 방법. append: 본문 끝에 붙이기, replace: 본문을 제안으로 바꾸기 */
export type ApplyMode = 'append' | 'replace';

interface Suggestion {
  text: string;
  /** 카드로 채우기는 끝에 붙이기와 바꾸기를 고를 수 있어요. 다시 쓰기는 바꾸기만 해요. */
  modes: ApplyMode[];
  /** 제목 후보처럼 하나를 골라 넣는 제안이면 그 후보들 */
  titles?: string[];
  /** 칸 하나만 채우는 제안(해시태그, 회고)이면 그 칸 제목. 본문의 그 칸만 바꿔요. */
  section?: string;
  /** 어떤 AI가 썼는지. 예: Claude, 팀 AI, 예시 미리보기 */
  sourceLabel: string;
  live: boolean;
}

interface Props {
  visible: boolean;
  template?: Template;
  body: string;
  onApply: (text: string, mode: ApplyMode) => void;
  /** 제목 후보에서 고른 제목을 문서 제목으로 */
  onApplyTitle: (title: string) => void;
  /** 앞으로 할 일정 뽑기 (캘린더에 넣는 화면으로 가요) */
  onPullSchedules: () => void;
  onClose: () => void;
}

export function AiSheet(props: Props) {
  const { visible, template, body, onApply, onApplyTitle, onPullSchedules, onClose } = props;
  const insets = useSafeAreaInsets();
  const { cards } = useCards();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const confirmed = cards.filter((c) => c.status === 'confirmed');

  function close() {
    if (busy) return;
    setSuggestion(null);
    setError(null);
    onClose();
  }

  /** AI에 요청을 보내고 결과를 제안으로 보여줘요. */
  async function ask(
    request: AiRequest,
    modes: ApplyMode[],
    shape?: (raw: string) => Partial<Suggestion>,
  ) {
    setBusy(true);
    setError(null);
    try {
      const { provider, sourceLabel, live } = await resolveProvider();
      const text = (await provider.complete(request)).trim();
      setSuggestion({ text, modes, sourceLabel, live, ...shape?.(text) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function fill() {
    if (!template || confirmed.length === 0) return;
    void ask(buildRequest(template, confirmed), ['append', 'replace']);
  }

  function rewrite(instruction: string) {
    if (!template || !hasWriting(body, template.defaultContent)) return;
    void ask(buildReviseRequest(template, body, instruction, confirmed), ['replace']);
  }

  /** 칸 하나만 채우기: 제목 후보, 해시태그, 회고 */
  function fillOne(action: 'titles' | 'hashtags' | 'retro') {
    const section = template && sectionOf(template, action);
    if (!template || !section || !hasWriting(body, template.defaultContent)) return;
    if (action === 'titles') {
      void ask(buildTitlesRequest(template, body), [], (raw) => ({ titles: parseTitles(raw) }));
    } else if (action === 'hashtags') {
      void ask(buildHashtagsRequest(template, body), ['replace'], (raw) => ({
        text: parseHashtags(raw).join(' '),
        section: section.title,
      }));
    } else {
      void ask(buildRetroRequest(template, body), ['replace'], () => ({ section: section.title }));
    }
  }

  function apply(mode: ApplyMode) {
    if (!suggestion) return;
    if (suggestion.section) onApply(writeSection(body, suggestion.section, suggestion.text), mode);
    else onApply(suggestion.text, mode);
    setSuggestion(null);
    onClose();
  }

  function applyTitle(title: string) {
    onApplyTitle(title);
    setSuggestion(null);
    onClose();
  }

  const actions = actionsFor(template);
  const hasBody = Boolean(template) && hasWriting(body, template?.defaultContent);
  const needBody = '본문을 쓴 뒤에 쓸 수 있어요.';
  const tag = (a: AiAction) => (actions[0] === a && actions.length > 1 ? '추천' : undefined);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View
        className="max-h-[85%] rounded-t-2xl bg-popover"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between px-5 pb-3">
          <Text className="flex-1 text-lg font-bold text-popover-foreground" numberOfLines={1}>
            {template ? `${template.name}에 AI 쓰기` : 'AI 쓰기'}
          </Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerClassName="gap-2 px-5 pb-2">
          {busy ? (
            <View className="items-center gap-2 py-8">
              <ActivityIndicator />
              <Text className="text-sm text-muted-foreground">AI가 쓰는 중이에요</Text>
            </View>
          ) : suggestion ? (
            <>
              <Text className="text-sm text-muted-foreground">
                {suggestion.titles
                  ? '마음에 드는 제목을 누르면 문서 제목이 돼요.'
                  : suggestion.section
                    ? `제안이에요. 넣기를 누르면 「${suggestion.section}」 칸만 바뀌어요.`
                    : '제안이에요. 넣기를 눌러야 문서에 들어가요.'}
              </Text>
              {suggestion.titles ? (
                suggestion.titles.map((title) => (
                  <Pressable
                    key={title}
                    accessibilityRole="button"
                    accessibilityLabel={`제목으로 쓰기: ${title}`}
                    onPress={() => applyTitle(title)}
                    className="rounded-lg bg-primary-soft p-3 active:opacity-70"
                  >
                    <Text className="text-base font-semibold text-foreground">{title}</Text>
                  </Pressable>
                ))
              ) : (
                <View className="rounded-lg bg-primary-soft p-3">
                  <Text className="text-sm leading-6 text-foreground">{suggestion.text}</Text>
                </View>
              )}
              {suggestion.live ? (
                <AiNotice />
              ) : (
                <AiNotice>
                  AI 키가 없어서 예시로 보여줘요. 설정에서 AI 키를 넣으면 실제로 써요.
                </AiNotice>
              )}
              <View className="flex-row gap-2 pt-1">
                <Button variant="outline" className="flex-1" onPress={() => setSuggestion(null)}>
                  <Text>다시 고르기</Text>
                </Button>
                {suggestion.titles ? null : suggestion.modes.includes('append') ? (
                  <Button variant="outline" className="flex-1" onPress={() => apply('append')}>
                    <Text>끝에 넣기</Text>
                  </Button>
                ) : null}
                {suggestion.titles ? null : (
                  <Button className="flex-1" onPress={() => apply('replace')}>
                    <Text>{suggestion.modes.includes('append') ? '본문 바꾸기' : '넣기'}</Text>
                  </Button>
                )}
              </View>
            </>
          ) : (
            <>
              {template?.aiJob === 'minimal' ? (
                <Text className="text-sm text-muted-foreground">
                  직접 기록하는 양식이라 AI는 회고만 도와요.
                </Text>
              ) : null}
              {actions.map((action) => {
                switch (action) {
                  case 'fill':
                    return (
                      <Option
                        key={action}
                        icon={LayersIcon}
                        label="확인한 카드로 채우기"
                        tag={tag(action)}
                        hint={
                          !template
                            ? '양식이 있는 문서에서 쓸 수 있어요.'
                            : confirmed.length
                              ? `확인한 카드 ${confirmed.length}장을 ${template.name} 칸에 맞춰 정리해요.`
                              : '확인한 카드가 없어요. 카드 탭에서 먼저 확인해 주세요.'
                        }
                        disabled={!template || confirmed.length === 0}
                        onPress={fill}
                      />
                    );
                  case 'titles':
                    return (
                      <Option
                        key={action}
                        icon={TypeIcon}
                        label="제목 후보 3개"
                        tag={tag(action)}
                        hint={hasBody ? '본문 키워드를 넣은 제목을 골라요.' : needBody}
                        disabled={!hasBody}
                        onPress={() => fillOne('titles')}
                      />
                    );
                  case 'hashtags':
                    return (
                      <Option
                        key={action}
                        icon={HashIcon}
                        label="해시태그 만들기"
                        tag={tag(action)}
                        hint={
                          hasBody ? '본문에 나온 것으로 10~15개를 해시태그 칸에 넣어요.' : needBody
                        }
                        disabled={!hasBody}
                        onPress={() => fillOne('hashtags')}
                      />
                    );
                  case 'retro':
                    return (
                      <Option
                        key={action}
                        icon={NotebookPenIcon}
                        label="오늘 기록으로 회고 한 줄"
                        hint={
                          hasBody
                            ? '적은 숫자와 결과로 잘된 점, 바꿀 점을 한두 문장으로.'
                            : needBody
                        }
                        disabled={!hasBody}
                        onPress={() => fillOne('retro')}
                      />
                    );
                  case 'rewrite':
                    return (
                      <View
                        key={action}
                        className="gap-2 rounded-lg border border-border bg-card p-4"
                      >
                        <View className="flex-row items-center gap-3">
                          <Icon as={WandSparklesIcon} size={20} className="text-primary" />
                          <View className="flex-1">
                            <Text className="text-base font-bold text-card-foreground">
                              다시 쓰기
                            </Text>
                            <Text className="text-[13px] leading-5 text-muted-foreground">
                              {hasBody
                                ? '지금 본문을 사실은 그대로 두고 문장만 다듬어요.'
                                : '양식이 있고 본문을 쓴 문서에서 쓸 수 있어요.'}
                            </Text>
                          </View>
                        </View>
                        <View className="flex-row flex-wrap gap-2">
                          {REVISE_PRESETS.map((preset) => (
                            <Pressable
                              key={preset}
                              accessibilityRole="button"
                              accessibilityLabel={preset}
                              disabled={!hasBody}
                              onPress={() => rewrite(preset)}
                              className={`rounded-full bg-primary-soft px-3.5 py-2 active:opacity-70 ${
                                hasBody ? '' : 'opacity-40'
                              }`}
                            >
                              <Text className="text-sm font-semibold text-primary-soft-foreground">
                                {preset}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    );
                  case 'schedule':
                    return (
                      <Option
                        key={action}
                        icon={CalendarPlusIcon}
                        label="앞으로 할 일정 뽑기"
                        hint="문서에서 일정을 찾아 캘린더에 넣어요."
                        onPress={() => {
                          close();
                          onPullSchedules();
                        }}
                      />
                    );
                }
              })}
            </>
          )}
          {error ? <Text className="text-sm text-destructive">{error}</Text> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Option(props: {
  icon: LucideIcon;
  label: string;
  hint: string;
  /** 이 양식에서 먼저 권하는 버튼이면 "추천" */
  tag?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={`flex-row items-center gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted ${
        props.disabled ? 'opacity-50' : ''
      }`}
    >
      <Icon as={props.icon} size={20} className="text-primary" />
      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <Text className="text-base font-bold text-card-foreground">{props.label}</Text>
          {props.tag ? (
            <View className="rounded-full bg-primary px-2 py-0.5">
              <Text className="text-xs font-bold text-primary-foreground">{props.tag}</Text>
            </View>
          ) : null}
        </View>
        <Text className="text-[13px] leading-5 text-muted-foreground">{props.hint}</Text>
      </View>
    </Pressable>
  );
}
