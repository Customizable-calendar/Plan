import type { Template } from '@noteapp/shared';
import { palette } from '@noteapp/ui';
import { useState } from 'react';
import { Modal, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isMyTemplate, newMyTemplateId, saveMyTemplate } from '@/lib/my-templates';

import { makeMyTemplate } from './templateBody';

// 지금 문서를 "나만의 양식"으로 저장하는 시트. 저장한 양식은 새 세션을 만들 때 골라요.

interface Props {
  visible: boolean;
  body: string;
  /** 문서가 쓴 양식. 분류, 아이콘, AI 지침, 칸 안내를 물려받아요. */
  template?: Template;
  onClose: () => void;
}

function defaultName(template?: Template): string {
  if (!template) return '내 양식';
  return isMyTemplate(template) ? template.name : `${template.name} (내 양식)`;
}

export function SaveTemplateSheet({ visible, ...rest }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={rest.onClose}>
      {/* 열 때마다 새로 그려서 이름과 설명을 처음 값으로 되돌려요. */}
      {visible ? <SaveForm {...rest} /> : null}
    </Modal>
  );
}

function SaveForm({ body, template, onClose }: Omit<Props, 'visible'>) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(() => defaultName(template));
  const [description, setDescription] = useState(template?.description ?? '');
  const [clear, setClear] = useState(true);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // 저장한 뒤에는 같은 양식이 두 번 생기지 않게 버튼이 닫기로 바뀌어요.
  const [saved, setSaved] = useState(false);

  const trimmed = name.trim();

  async function save() {
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await saveMyTemplate(
        makeMyTemplate({
          id: newMyTemplateId(),
          name: trimmed.slice(0, 40),
          description: description.trim(),
          body,
          source: template,
          clear,
        }),
      );
      setSaved(true);
      setDone('나만의 양식에 저장했어요. 새 세션을 만들 때 "나만의 양식"에서 골라요.');
    } catch {
      setDone('저장하지 못했어요. 다시 해 볼까요?');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Pressable className="flex-1 bg-foreground/30" onPress={onClose} accessibilityLabel="닫기" />
      <View className="rounded-t-2xl bg-popover px-5" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between pb-3">
          <Text className="text-lg font-bold text-popover-foreground">나만의 양식으로 저장</Text>
          <Pressable onPress={onClose} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <Text className="pb-1 text-sm font-medium text-foreground">양식 이름</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={40}
          placeholder="예: 동네 카페 리뷰"
          placeholderTextColor={palette.mutedForeground}
          accessibilityLabel="양식 이름"
          className="rounded-xl border border-border bg-card px-3 py-2.5 text-base text-foreground web:outline-none"
        />
        <Text className="pb-1 pt-3 text-sm font-medium text-foreground">설명 (선택)</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          maxLength={100}
          placeholder="어떤 글을 쓸 때 쓰는 양식인지 적어요"
          placeholderTextColor={palette.mutedForeground}
          accessibilityLabel="양식 설명"
          className="rounded-xl border border-border bg-card px-3 py-2.5 text-base text-foreground web:outline-none"
        />

        <View className="flex-row items-center justify-between gap-3 pt-4">
          <View className="flex-1">
            <Text className="text-base font-medium text-foreground">
              쓴 내용은 비우고 칸만 남기기
            </Text>
            <Text className="mt-0.5 text-sm text-muted-foreground">
              {clear
                ? '소제목, 안내 글, 정보 줄 이름, 체크 항목, 사진 자리만 남겨요.'
                : '지금 쓴 내용까지 그대로 양식에 넣어요.'}
            </Text>
          </View>
          <Switch value={clear} onValueChange={setClear} accessibilityLabel="쓴 내용 비우기" />
        </View>

        {done ? (
          <Text className="pt-3 text-sm font-medium text-primary" accessibilityLiveRegion="polite">
            {done}
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !trimmed || saving }}
          disabled={!trimmed || saving}
          onPress={() => (saved ? onClose() : void save())}
          className={`mt-4 items-center rounded-xl py-3 ${trimmed ? 'bg-primary active:opacity-80' : 'bg-muted'}`}
        >
          <Text
            className={`text-base font-semibold ${trimmed ? 'text-primary-foreground' : 'text-muted-foreground'}`}
          >
            {saved ? '닫기' : saving ? '저장하는 중' : '저장'}
          </Text>
        </Pressable>
      </View>
    </>
  );
}
