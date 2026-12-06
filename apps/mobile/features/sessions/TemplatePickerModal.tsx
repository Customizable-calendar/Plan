import type { Template, TemplateCategory, TemplateFormat } from '@noteapp/shared';
import { palette } from '@noteapp/ui';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isMyTemplate, removeMyTemplate } from '@/lib/my-templates';

import { ConfirmDialog } from './ConfirmDialog';
import { FORMATS, formatsOf, GROUPS, TOPICS, topicsOf } from './groups';
import { formatIcon, templateIcon } from './icons';

interface Props {
  visible: boolean;
  templates: Template[];
  onPick: (template: Template) => void;
  onClose: () => void;
}

type Entry =
  | { kind: 'template'; template: Template }
  | { kind: 'group'; category: TemplateCategory; items: Template[] };

/** 양식 목록을 시트에 보여줄 칸으로 바꿔요. 묶을 분류는 처음 나온 자리에 한 칸만 둬요. */
function toEntries(templates: Template[]): Entry[] {
  const entries: Entry[] = [];
  for (const t of templates) {
    const category = t.category;
    const same = category ? templates.filter((x) => x.category === category) : [];
    if (category && GROUPS[category] && same.length > 1) {
      if (!entries.some((e) => e.kind === 'group' && e.category === category)) {
        entries.push({ kind: 'group', category, items: same });
      }
    } else {
      entries.push({ kind: 'template', template: t });
    }
  }
  return entries;
}

/**
 * 아래에서 올라오는 양식 고르기 시트. 양식을 누르면 onPick으로 알려줘요.
 * 블로그는 형식(줄글, 사진 위주)을 고르고, 그 형식에 주제가 둘 이상이면 주제 칩으로 한 번 더 골라요.
 */
export function TemplatePickerModal({ visible, templates: all, onPick, onClose }: Props) {
  const insets = useSafeAreaInsets();
  // 나만의 양식은 분류 묶음에 섞지 않고 아래 칸에 따로 모아요.
  const templates = all.filter((t) => !isMyTemplate(t));
  const mine = all.filter((t) => isMyTemplate(t));
  // 지울지 묻는 중인 나만의 양식
  const [removing, setRemoving] = useState<Template | null>(null);
  // 형식을 고르는 중인 분류. null이면 첫 목록이에요.
  const [open, setOpen] = useState<TemplateCategory | null>(null);
  // 주제를 고르는 중인 형식. null이면 형식 고르기예요.
  const [format, setFormat] = useState<TemplateFormat | null>(null);
  // 주제 칩에서 고른 양식 id. null이면 그 형식의 첫 주제(일반)예요.
  const [topicId, setTopicId] = useState<string | null>(null);
  const group = open ? GROUPS[open] : undefined;
  const items = open ? templates.filter((t) => t.category === open) : [];
  const formats = formatsOf(items);
  const topics = format ? topicsOf(items, format) : [];
  const chosen = topics.find((t) => t.id === topicId) ?? topics[0];

  function reset() {
    setOpen(null);
    setFormat(null);
    setTopicId(null);
  }

  function close() {
    reset();
    onClose();
  }

  function pick(template: Template) {
    reset();
    onPick(template);
  }

  /** 형식을 골랐을 때: 주제가 하나뿐이면 바로 그 양식으로, 여럿이면 주제 고르기로 */
  function pickFormat(next: TemplateFormat) {
    const list = topicsOf(items, next);
    if (list.length === 1) pick(list[0]);
    else {
      setFormat(next);
      setTopicId(null);
    }
  }

  function back() {
    if (format) setFormat(null);
    else setOpen(null);
  }

  const title = format ? '어떤 주제로 쓸까요?' : group ? group.ask : '어떤 문서를 쓸까요?';

  return (
    // Modal: 화면 위에 겹쳐 뜨는 창이에요. animationType="slide"면 아래에서 올라와요.
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View
        className="max-h-[80%] rounded-t-2xl bg-popover"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        {/* 끌어내리는 손잡이 모양 (모양만 있어요) */}
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center gap-2 px-5 pb-2">
          {group ? (
            <Pressable
              onPress={back}
              accessibilityRole="button"
              accessibilityLabel={format ? '형식 고르기로' : '양식 목록으로'}
              hitSlop={8}
            >
              <SymbolView
                name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
                size={20}
                tintColor={palette.foreground}
              />
            </Pressable>
          ) : null}
          <Text className="flex-1 text-lg font-bold text-popover-foreground">{title}</Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerClassName="gap-2 px-5 pb-2">
          {format && chosen ? (
            <>
              <View className="flex-row flex-wrap gap-2 pb-1">
                {topics.map((t) => (
                  <TopicChip
                    key={t.id}
                    label={t.topic ? TOPICS[t.topic] : t.name}
                    on={t.id === chosen.id}
                    onPress={() => setTopicId(t.id)}
                  />
                ))}
              </View>
              <TemplateRow
                template={chosen}
                icon={formatIcon(format)}
                onPress={() => pick(chosen)}
              />
            </>
          ) : group && formats.length ? (
            formats.map((f) => (
              <FormatRow
                key={f}
                format={f}
                topics={topicsOf(items, f).map((t) => (t.topic ? TOPICS[t.topic] : t.name))}
                onPress={() => pickFormat(f)}
              />
            ))
          ) : group ? (
            // 형식이 없는 묶음(예전 양식)은 양식을 그대로 나열해요.
            items.map((t) => (
              <TemplateRow
                key={t.id}
                template={t}
                icon={templateIcon(t.icon)}
                onPress={() => pick(t)}
              />
            ))
          ) : (
            <>
              {toEntries(templates).map((entry) =>
                entry.kind === 'template' ? (
                  <TemplateRow
                    key={entry.template.id}
                    template={entry.template}
                    icon={templateIcon(entry.template.icon)}
                    onPress={() => pick(entry.template)}
                  />
                ) : (
                  <GroupRow
                    key={entry.category}
                    name={GROUPS[entry.category]?.name ?? ''}
                    description={GROUPS[entry.category]?.description ?? ''}
                    formats={
                      formatsOf(entry.items).length
                        ? formatsOf(entry.items).map((f) => FORMATS[f].name)
                        : entry.items.map((t) => t.name)
                    }
                    icon={templateIcon(entry.items[0]?.icon)}
                    onPress={() => setOpen(entry.category)}
                  />
                ),
              )}
              <Text className="pt-3 text-sm font-semibold text-muted-foreground">나만의 양식</Text>
              {mine.length ? (
                mine.map((t) => (
                  <TemplateRow
                    key={t.id}
                    template={t}
                    icon={templateIcon(t.icon)}
                    onPress={() => pick(t)}
                    onRemove={() => setRemoving(t)}
                  />
                ))
              ) : (
                <Text className="text-[13px] leading-5 text-muted-foreground">
                  문서를 쓰다가 제목 아래 &quot;나만의 양식으로 저장&quot;을 누르면 여기에 모여요.
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                onPress={() => Alert.alert('AI로 새 양식 만들기', '이 기능은 나중에(P1) 만들어요.')}
                className="mt-1 h-12 items-center justify-center rounded-lg border border-dashed border-primary active:bg-muted"
              >
                <Text className="text-sm font-semibold text-primary">AI로 새 양식 만들기</Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </View>
      <ConfirmDialog
        visible={removing !== null}
        title="나만의 양식을 지울까요?"
        message={`"${removing?.name ?? ''}" 양식을 지워요. 이 양식으로 쓴 문서는 그대로 남아요.`}
        confirmLabel="지우기"
        onConfirm={() => {
          if (removing) void removeMyTemplate(removing.id);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </Modal>
  );
}

type IconName = ReturnType<typeof templateIcon>;

function TemplateRow(props: {
  template: Template;
  icon: IconName;
  onPress: () => void;
  /** 있으면 오른쪽에 지우기 버튼을 둬요 (나만의 양식) */
  onRemove?: () => void;
}) {
  const t = props.template;
  // 지우기 버튼은 줄 버튼 안에 넣지 않고 옆에 겹쳐 둬요 (버튼 안 버튼은 웹에서 오류예요).
  return (
    <View className="relative">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t.name} 양식으로 새 문서`}
        onPress={props.onPress}
        className={`flex-row gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted ${
          props.onRemove ? 'pr-16' : ''
        }`}
      >
        <View className="h-11 w-11 items-center justify-center rounded-md bg-primary-soft">
          <SymbolView name={props.icon} size={22} tintColor={palette.primary} />
        </View>
        <View className="flex-1 gap-1">
          <Text className="text-base font-bold text-card-foreground">{t.name}</Text>
          <Text className="text-[13px] leading-5 text-muted-foreground">{t.description}</Text>
          {t.tags?.length ? (
            <View className="flex-row flex-wrap gap-1 pt-0.5">
              {t.tags.map((tag) => (
                <TagBadge key={tag} tag={tag} />
              ))}
            </View>
          ) : null}
        </View>
      </Pressable>
      {props.onRemove ? (
        <Pressable
          onPress={props.onRemove}
          accessibilityRole="button"
          accessibilityLabel={`${t.name} 양식 지우기`}
          hitSlop={8}
          className="absolute right-3 top-3 rounded-md px-2 py-1 active:bg-muted"
        >
          <Text className="text-sm text-muted-foreground">지우기</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 형식이 여러 개인 분류 한 칸. 누르면 형식 고르기로 넘어가요. */
function GroupRow(props: {
  name: string;
  description: string;
  formats: string[];
  icon: IconName;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.name}, 형식 고르기`}
      onPress={props.onPress}
      className="flex-row items-center gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted"
    >
      <View className="h-11 w-11 items-center justify-center rounded-md bg-primary-soft">
        <SymbolView name={props.icon} size={22} tintColor={palette.primary} />
      </View>
      <View className="flex-1 gap-1">
        <Text className="text-base font-bold text-card-foreground">{props.name}</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">{props.description}</Text>
        <View className="flex-row flex-wrap gap-1 pt-0.5">
          {props.formats.map((f) => (
            <TagBadge key={f} tag={f} />
          ))}
        </View>
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        size={18}
        tintColor={palette.mutedForeground}
      />
    </Pressable>
  );
}

/** 형식 한 칸 (줄글 위주, 사진 위주). 그 형식에 있는 주제를 배지로 보여줘요. */
function FormatRow(props: { format: TemplateFormat; topics: string[]; onPress: () => void }) {
  const { name, description } = FORMATS[props.format];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${props.topics.length > 1 ? '주제 고르기' : '새 문서'}`}
      onPress={props.onPress}
      className="flex-row items-center gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted"
    >
      <View className="h-11 w-11 items-center justify-center rounded-md bg-primary-soft">
        <SymbolView name={formatIcon(props.format)} size={22} tintColor={palette.primary} />
      </View>
      <View className="flex-1 gap-1">
        <Text className="text-base font-bold text-card-foreground">{name}</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">{description}</Text>
        <View className="flex-row flex-wrap gap-1 pt-0.5">
          {props.topics.map((topic) => (
            <TagBadge key={topic} tag={topic} />
          ))}
        </View>
      </View>
      {props.topics.length > 1 ? (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={18}
          tintColor={palette.mutedForeground}
        />
      ) : null}
    </Pressable>
  );
}

/** 주제 칩 한 개. 고른 칩은 진한 색이에요. */
function TopicChip(props: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.on }}
      accessibilityLabel={props.label}
      className={`rounded-full border px-3.5 py-1.5 ${
        props.on ? 'border-primary bg-primary' : 'border-border bg-card active:bg-muted'
      }`}
    >
      <Text
        className={`text-sm font-medium ${props.on ? 'text-primary-foreground' : 'text-foreground'}`}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/** 작은 태그 배지 (목록 카드와 같이 써요) */
export function TagBadge({ tag }: { tag: string }) {
  return (
    <View className="rounded-full bg-muted px-2 py-0.5">
      <Text className="text-[11px] font-medium text-muted-foreground">{tag}</Text>
    </View>
  );
}
