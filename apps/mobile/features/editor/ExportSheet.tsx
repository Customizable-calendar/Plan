import { useState } from 'react';
import { Modal, Platform, Pressable, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type ExportKind, exportText } from './exportText';

// 블로그 양식 문서의 공유 버튼: 블로그용, 인스타 캡션, 그대로 공유 중에 골라요.
// 웹은 클립보드에 복사하고, 폰은 공유 시트에 넘겨요(시트에서 복사하거나 앱으로 바로 보내요).
// 클립보드 라이브러리를 넣으면 네이티브 지문이 바뀌어 APK를 새로 빌드해야 해서, 공유 시트를 써요.

interface Props {
  visible: boolean;
  title: string;
  body: string;
  /** 양식의 기본 본문. 안내 글과 예시 해시태그를 걸러 내는 데 써요. */
  template?: string;
  onClose: () => void;
}

const CHOICES: { kind: ExportKind | 'raw'; label: string; hint: string; copied: string }[] = [
  {
    kind: 'blog',
    label: '블로그용 글',
    hint: '마크다운 기호 없이 소제목과 문단으로 정리하고, 사진 넣을 곳을 표시해요.',
    copied: '블로그용 글을 복사했어요. 네이버 블로그 글쓰기에 붙여 넣으면 돼요.',
  },
  {
    kind: 'instagram',
    label: '인스타 캡션',
    hint: '짧은 글과 정보 줄 뒤에 점 세 줄을 띄우고 해시태그를 붙여요.',
    copied: '인스타 캡션을 복사했어요. 게시물 문구에 붙여 넣으면 돼요.',
  },
  {
    kind: 'raw',
    label: '쓴 그대로',
    hint: '쓴 마크다운을 그대로 보내요.',
    copied: '쓴 글을 그대로 복사했어요.',
  },
];

export function ExportSheet({ visible, title, body, template, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [done, setDone] = useState<string | null>(null);
  const web = Platform.OS === 'web';

  async function pick({ kind, copied }: (typeof CHOICES)[number]) {
    const text = kind === 'raw' ? `${title}\n\n${body}` : exportText(kind, title, body, template);
    if (web && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        setDone(copied);
        return;
      } catch {
        // 권한이 없으면 아래 공유로 넘겨요.
      }
    }
    await Share.share({ title, message: text });
    close();
  }

  function close() {
    setDone(null);
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View className="rounded-t-2xl bg-popover px-5" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between pb-3">
          <Text className="text-lg font-bold text-popover-foreground">
            {web ? '어디에 붙여 넣을까요?' : '어디로 보낼까요?'}
          </Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>
        <View className="gap-2">
          {CHOICES.map((c) => (
            <Pressable
              key={c.kind}
              accessibilityRole="button"
              accessibilityLabel={`${c.label} ${web ? '복사' : '공유'}`}
              onPress={() => void pick(c)}
              className="rounded-xl border border-border bg-card px-4 py-3 active:bg-muted"
            >
              <Text className="text-base font-semibold text-foreground">{c.label}</Text>
              <Text className="mt-0.5 text-sm text-muted-foreground">{c.hint}</Text>
            </Pressable>
          ))}
        </View>
        {done ? (
          <Text className="pt-3 text-sm font-medium text-primary" accessibilityLiveRegion="polite">
            {done}
          </Text>
        ) : null}
      </View>
    </Modal>
  );
}
