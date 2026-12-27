import type { Template, TemplateCategory, TemplateFormat } from '@noteapp/shared';
import { palette } from '@noteapp/ui';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FORMATS, formatsOf, GROUPS, TOPICS, topicsOf } from './groups';
import { formatIcon, templateIcon } from './icons';

// 새 문서 시트. 시작 방법(AI 초안, .md 불러오기)과 양식 고르기를 한 시트에 모았어요(#158).
// 맨 위에 최근에 쓴 양식을 칩으로 두어, 자주 쓰는 양식은 한 번에 열어요.
// 블로그는 형식 칸 안의 주제 칩을 누르면 바로 새 문서예요. 주제를 고른 뒤 다시 누르는 단계가 없어요.

/** 양식 말고 다른 시작 방법 */
export type NewSessionWay = 'ai' | 'markdown';

const WAYS: { way: NewSessionWay; label: string; icon: SymbolViewProps['name'] }[] = [
  {
    way: 'ai',
    label: 'AI 초안',
    icon: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  },
  {
    way: 'markdown',
    label: '.md 불러오기',
    icon: { ios: 'square.and.arrow.down', android: 'upload_file', web: 'upload_file' },
  },
];

interface Props {
  visible: boolean;
  templates: Template[];
  /** 최근에 쓴 양식. 비어 있으면 칸을 숨겨요. */
  recent?: Template[];
  /** 시트 제목. 없으면 '새 문서' */
  title?: string;
  onPick: (template: Template) => void;
  /** 없으면 AI 초안, .md 불러오기 버튼을 숨겨요. */
  onWay?: (way: NewSessionWay) => void;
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

export function NewSessionSheet(props: Props) {
  const { visible, templates, recent = [], onPick, onWay, onClose } = props;
  const insets = useSafeAreaInsets();
  // 형식을 고르는 중인 분류. null이면 첫 목록이에요.
  const [open, setOpen] = useState<TemplateCategory | null>(null);
  const group = open ? GROUPS[open] : undefined;
  const items = open ? templates.filter((t) => t.category === open) : [];
  const formats = formatsOf(items);

  function close() {
    setOpen(null);
    onClose();
  }

  function pick(template: Template) {
    setOpen(null);
    onPick(template);
  }

  function way(next: NewSessionWay) {
    setOpen(null);
    onWay?.(next);
  }

  const title = group ? group.ask : (props.title ?? '새 문서');

  return (
    // Modal: 화면 위에 겹쳐 뜨는 창이에요. animationType="slide"면 아래에서 올라와요.
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View
        className="max-h-[85%] rounded-t-2xl bg-popover"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        {/* 끌어내리는 손잡이 모양 (모양만 있어요) */}
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center gap-2 px-5 pb-2">
          {group ? (
            <Pressable
              onPress={() => setOpen(null)}
              accessibilityRole="button"
              accessibilityLabel="양식 목록으로"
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
          {group && formats.length ? (
            formats.map((f) => (
              <FormatCard key={f} format={f} templates={topicsOf(items, f)} onPick={pick} />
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
              {onWay ? (
                <View className="flex-row gap-2">
                  {WAYS.map((w) => (
                    <Pressable
                      key={w.way}
                      accessibilityRole="button"
                      accessibilityLabel={w.label}
                      onPress={() => way(w.way)}
                      className="h-12 flex-1 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card active:bg-muted"
                    >
                      <SymbolView name={w.icon} size={18} tintColor={palette.primary} />
                      <Text className="text-sm font-semibold text-card-foreground">{w.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {recent.length ? (
                <View className="gap-2 pt-2">
                  <Text className="text-[13px] font-semibold text-muted-foreground">
                    최근에 쓴 양식
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {recent.map((t) => (
                      <Chip
                        key={t.id}
                        label={t.name}
                        a11y={`${t.name} 양식으로 새 문서`}
                        onPress={() => pick(t)}
                      />
                    ))}
                  </View>
                </View>
              ) : null}

              <Text className="pt-2 text-[13px] font-semibold text-muted-foreground">양식</Text>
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
    </Modal>
  );
}

type IconName = ReturnType<typeof templateIcon>;

function TemplateRow(props: { template: Template; icon: IconName; onPress: () => void }) {
  const t = props.template;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t.name} 양식으로 새 문서`}
      onPress={props.onPress}
      className="flex-row gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted"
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

/**
 * 형식 한 칸 (줄글 위주, 사진 위주). 안의 주제 칩을 누르면 그 주제 양식으로 바로 새 문서예요.
 * 주제가 하나뿐이면 칸 전체를 눌러요.
 */
function FormatCard(props: {
  format: TemplateFormat;
  templates: Template[];
  onPick: (template: Template) => void;
}) {
  const { name, description } = FORMATS[props.format];
  const only = props.templates.length === 1 ? props.templates[0] : undefined;
  const head = (
    <View className="flex-row items-center gap-3">
      <View className="h-11 w-11 items-center justify-center rounded-md bg-primary-soft">
        <SymbolView name={formatIcon(props.format)} size={22} tintColor={palette.primary} />
      </View>
      <View className="flex-1 gap-1">
        <Text className="text-base font-bold text-card-foreground">{name}</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">{description}</Text>
      </View>
    </View>
  );
  if (only) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, 새 문서`}
        onPress={() => props.onPick(only)}
        className="rounded-lg border border-border bg-card p-4 active:bg-muted"
      >
        {head}
      </Pressable>
    );
  }
  return (
    <View className="gap-3 rounded-lg border border-border bg-card p-4">
      {head}
      <View className="flex-row flex-wrap gap-2">
        {props.templates.map((t) => {
          const label = t.topic ? TOPICS[t.topic] : t.name;
          return (
            <Chip
              key={t.id}
              label={label}
              a11y={`${name}, ${label} 새 문서`}
              onPress={() => props.onPick(t)}
            />
          );
        })}
      </View>
    </View>
  );
}

/** 눌러서 바로 새 문서를 여는 칩 (최근에 쓴 양식, 블로그 주제) */
function Chip(props: { label: string; a11y: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="button"
      accessibilityLabel={props.a11y}
      className="rounded-full bg-primary-soft px-3.5 py-2 active:opacity-70"
    >
      <Text className="text-sm font-semibold text-primary-soft-foreground">{props.label}</Text>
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
