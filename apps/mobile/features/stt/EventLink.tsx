import { BottomSheet, cn, Icon, Scrim, Text } from '@noteapp/ui';
import { CalendarIcon, CheckIcon, XIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// 녹음을 일정에 잇는 칸(클로바노트, Noted의 캘린더 연동 참고). (담당: B)
// 지금 진행 중이거나 곧 시작할 일정을 알아서 골라 보여 주고, 그 일정 제목으로 노트를 남겨요.
// 칸을 누르면 근처 다른 일정으로 바꾸거나 일정 없이 기록할 수 있어요.

export function EventLink({
  linked,
  choices,
  onPick,
}: {
  /** 지금 이어진 일정 제목. 없으면 undefined */
  linked?: string;
  /** 고를 수 있는 근처 일정 제목(가까운 순) */
  choices: string[];
  /** 일정을 고르면 그 제목, 일정 없이 기록하면 null */
  onPick: (title: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const list = linked && !choices.includes(linked) ? [linked, ...choices] : choices;
  if (!linked && list.length === 0) return null;

  const pick = (title: string | null) => {
    setOpen(false);
    onPick(title);
  };

  return (
    <>
      {linked ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-primary-soft px-3 py-2.5">
          <Pressable
            onPress={() => setOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`이 일정으로 기록해요: ${linked}. 눌러서 바꾸기`}
            className="flex-1 flex-row items-center gap-2"
          >
            <Icon as={CalendarIcon} size={15} className="text-primary-soft-foreground" />
            <Text
              numberOfLines={1}
              className="flex-1 text-[13px] font-semibold text-primary-soft-foreground"
            >
              {`이 일정으로 기록해요: ${linked}`}
            </Text>
            <Text className="text-[13px] font-bold text-primary-soft-foreground">바꾸기</Text>
          </Pressable>
          <Pressable
            onPress={() => onPick(null)}
            accessibilityRole="button"
            accessibilityLabel="일정 연결 해제"
            hitSlop={8}
          >
            <Icon as={XIcon} size={14} className="text-primary-soft-foreground" />
          </Pressable>
        </View>
      ) : (
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="일정에 이어서 기록하기"
          className="flex-row items-center gap-2 rounded-xl border border-border px-3 py-2.5"
        >
          <Icon as={CalendarIcon} size={15} className="text-muted-foreground" />
          <Text className="flex-1 text-[13px] text-muted-foreground">일정에 이어서 기록하기</Text>
        </Pressable>
      )}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View className="flex-1 justify-end">
          <Pressable
            onPress={() => setOpen(false)}
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel="닫기"
          >
            <Scrim />
          </Pressable>
          <BottomSheet className="max-h-[70%]">
            <View className="gap-1 pb-3">
              <Text className="text-base font-bold text-foreground">어떤 일정의 기록인가요</Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                고른 일정 제목으로 노트를 남기고, 받아쓸 때 힌트로도 써요.
              </Text>
            </View>
            <ScrollView className="shrink">
              <View className="gap-1 pb-2">
                {list.map((title) => (
                  <Row
                    key={title}
                    label={title}
                    on={title === linked}
                    onPress={() => pick(title)}
                  />
                ))}
                <Row label="일정 없이 기록" on={!linked} muted onPress={() => pick(null)} />
              </View>
            </ScrollView>
            <View style={{ height: insets.bottom }} />
          </BottomSheet>
        </View>
      </Modal>
    </>
  );
}

function Row({
  label,
  on,
  muted = false,
  onPress,
}: {
  label: string;
  on: boolean;
  muted?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      className={cn(
        'min-h-12 flex-row items-center gap-3 rounded-xl px-3',
        on ? 'bg-primary-soft' : '',
      )}
    >
      <Icon
        as={CalendarIcon}
        size={16}
        className={muted ? 'text-muted-foreground' : 'text-foreground'}
      />
      <Text
        numberOfLines={1}
        className={cn('flex-1 text-[15px]', muted ? 'text-muted-foreground' : 'text-foreground')}
      >
        {label}
      </Text>
      {on ? <Icon as={CheckIcon} size={16} className="text-primary" /> : null}
    </Pressable>
  );
}
