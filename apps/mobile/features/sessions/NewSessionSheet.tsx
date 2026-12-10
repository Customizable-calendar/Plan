import { palette } from '@noteapp/ui';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// 세션을 시작하는 방법 고르기. 「새 세션」과 미완성 세션의 「양식 고르기」에서 열어요.
// 사람마다 시작하는 방식이 달라서 세 가지를 나란히 보여줘요.

export type NewSessionWay = 'ai' | 'markdown' | 'template';

const WAYS: {
  way: NewSessionWay;
  label: string;
  hint: string;
  icon: SymbolViewProps['name'];
}[] = [
  {
    way: 'ai',
    label: 'AI 초안',
    hint: '줄글로 막 쓰면 AI가 맞는 양식을 골라 정리해요.',
    icon: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  },
  {
    way: 'markdown',
    label: '기존 .md 파일 불러오기',
    hint: '갖고 있던 마크다운 파일을 세션 문서로 가져와요.',
    icon: { ios: 'square.and.arrow.down', android: 'upload_file', web: 'upload_file' },
  },
  {
    way: 'template',
    label: '템플릿 고르기',
    hint: '업무일지, 회의록, 블로그처럼 정해진 양식에서 시작해요.',
    icon: { ios: 'list.bullet.rectangle', android: 'list_alt', web: 'list_alt' },
  },
];

interface Props {
  visible: boolean;
  /** 미완성 세션에서 열면 시트 제목 아래에 메모 첫 줄을 보여줘요. */
  memo?: string;
  onPick: (way: NewSessionWay) => void;
  onClose: () => void;
}

export function NewSessionSheet({ visible, memo, onPick, onClose }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-foreground/30" onPress={onClose} accessibilityLabel="닫기" />
      <View className="rounded-t-2xl bg-popover" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center gap-2 px-5 pb-2">
          <Text className="flex-1 text-lg font-bold text-popover-foreground">
            어떻게 시작할까요?
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>
        {memo ? (
          <Text className="px-5 pb-2 text-[13px] text-muted-foreground" numberOfLines={2}>
            {memo}
          </Text>
        ) : null}
        <View className="gap-2 px-5 pb-2">
          {WAYS.map((w) => (
            <Pressable
              key={w.way}
              accessibilityRole="button"
              accessibilityLabel={w.label}
              onPress={() => onPick(w.way)}
              className="flex-row items-center gap-3 rounded-lg border border-border bg-card p-4 active:bg-muted"
            >
              <View className="h-11 w-11 items-center justify-center rounded-md bg-primary-soft">
                <SymbolView name={w.icon} size={22} tintColor={palette.primary} />
              </View>
              <View className="flex-1 gap-1">
                <Text className="text-base font-bold text-card-foreground">{w.label}</Text>
                <Text className="text-[13px] leading-5 text-muted-foreground">{w.hint}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}
