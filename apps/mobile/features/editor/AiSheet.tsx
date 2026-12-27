import type { AiRequest } from '@noteapp/ai-client';
import type { Template } from '@noteapp/shared';
import { AiNotice, Button, Icon, Text } from '@noteapp/ui';
import {
  CalendarPlusIcon,
  LayersIcon,
  type LucideIcon,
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

// 편집기 AI 시트. 쓰던 문서를 떠나지 않고 AI로 채우거나 다시 써요(#158).
// 양식은 지금 문서의 양식을 그대로 써서 다시 고르지 않아요.
// AI 결과는 바로 문서에 넣지 않고 "제안"으로 먼저 보여줘요. 「넣기」를 눌러야 문서가 바뀌고, Ctrl+Z로 되돌릴 수 있어요.
// 프롬프트와 AI 연결은 AI 초안 기능(ai-draft)이 index.ts로 내보낸 것을 그대로 써요.

/** 제안을 문서에 넣는 방법. append: 본문 끝에 붙이기, replace: 본문을 제안으로 바꾸기 */
export type ApplyMode = 'append' | 'replace';

interface Suggestion {
  text: string;
  /** 카드로 채우기는 끝에 붙이기와 바꾸기를 고를 수 있어요. 다시 쓰기는 바꾸기만 해요. */
  modes: ApplyMode[];
  /** 어떤 AI가 썼는지. 예: Claude, 팀 AI, 예시 미리보기 */
  sourceLabel: string;
  live: boolean;
}

interface Props {
  visible: boolean;
  template?: Template;
  body: string;
  onApply: (text: string, mode: ApplyMode) => void;
  /** 앞으로 할 일정 뽑기 (캘린더에 넣는 화면으로 가요) */
  onPullSchedules: () => void;
  onClose: () => void;
}

export function AiSheet({ visible, template, body, onApply, onPullSchedules, onClose }: Props) {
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
  async function ask(request: AiRequest, modes: ApplyMode[]) {
    setBusy(true);
    setError(null);
    try {
      const { provider, sourceLabel, live } = await resolveProvider();
      const text = (await provider.complete(request)).trim();
      setSuggestion({ text, modes, sourceLabel, live });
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
    if (!template || !body.trim()) return;
    void ask(buildReviseRequest(template, body, instruction, confirmed), ['replace']);
  }

  function apply(mode: ApplyMode) {
    if (!suggestion) return;
    onApply(suggestion.text, mode);
    setSuggestion(null);
    onClose();
  }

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
                제안이에요. 넣기를 눌러야 문서에 들어가요.
              </Text>
              <View className="rounded-lg bg-primary-soft p-3">
                <Text className="text-sm leading-6 text-foreground">{suggestion.text}</Text>
              </View>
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
                {suggestion.modes.includes('append') ? (
                  <Button variant="outline" className="flex-1" onPress={() => apply('append')}>
                    <Text>끝에 넣기</Text>
                  </Button>
                ) : null}
                <Button className="flex-1" onPress={() => apply('replace')}>
                  <Text>{suggestion.modes.includes('append') ? '본문 바꾸기' : '넣기'}</Text>
                </Button>
              </View>
            </>
          ) : (
            <>
              <Option
                icon={LayersIcon}
                label="확인한 카드로 채우기"
                hint={
                  !template
                    ? '양식이 있는 문서에서 쓸 수 있어요.'
                    : confirmed.length
                      ? `확인한 카드 ${confirmed.length}장을 ${template.name} 섹션에 맞춰 정리해요.`
                      : '확인한 카드가 없어요. 카드 탭에서 먼저 확인해 주세요.'
                }
                disabled={!template || confirmed.length === 0}
                onPress={fill}
              />
              <View className="gap-2 rounded-lg border border-border bg-card p-4">
                <View className="flex-row items-center gap-3">
                  <Icon as={WandSparklesIcon} size={20} className="text-primary" />
                  <View className="flex-1">
                    <Text className="text-base font-bold text-card-foreground">다시 쓰기</Text>
                    <Text className="text-[13px] leading-5 text-muted-foreground">
                      {template && body.trim()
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
                      disabled={!template || !body.trim()}
                      onPress={() => rewrite(preset)}
                      className={`rounded-full bg-primary-soft px-3.5 py-2 active:opacity-70 ${
                        !template || !body.trim() ? 'opacity-40' : ''
                      }`}
                    >
                      <Text className="text-sm font-semibold text-primary-soft-foreground">
                        {preset}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Option
                icon={CalendarPlusIcon}
                label="앞으로 할 일정 뽑기"
                hint="문서에서 일정을 찾아 캘린더에 넣어요."
                onPress={() => {
                  close();
                  onPullSchedules();
                }}
              />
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
        <Text className="text-base font-bold text-card-foreground">{props.label}</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">{props.hint}</Text>
      </View>
    </Pressable>
  );
}
