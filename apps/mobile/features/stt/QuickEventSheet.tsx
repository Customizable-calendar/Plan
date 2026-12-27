import type { QuickEvent } from '@noteapp/extractor';
import type { Card } from '@noteapp/shared';
import { BottomSheet, Button, Icon, Input, Scrim, Text } from '@noteapp/ui';
import { CalendarPlusIcon, CheckIcon, ClockIcon, MapPinIcon, UsersIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadCalendar } from '@/features/calendar';
import { putCards } from '@/features/cards';

// 한마디 일정: "내일 3시 강남역에서 김 과장이랑 미팅"처럼 짧게 말하면 바로 일정으로 넣는 시트. (담당: B)
// 날짜, 시각, 장소, 사람은 메모 파서(A의 단어 사전)가 찾아요. 넣은 일정은 캘린더에 바로 보여요.

const DAY = '일월화수목금토';

function seoul(iso: string): { md: string; hm: string } {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return {
    md: `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${DAY[d.getUTCDay()]})`,
    hm: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
  };
}

/** "12/28 (월) 15:00~16:00", "12/28 (월) 하루 종일", "1/1 (금)까지" */
export function quickWhenLabel(q: QuickEvent): string {
  if (q.kind === 'task' && q.dueAt) {
    const due = seoul(q.dueAt);
    return q.allDay ? `${due.md}까지` : `${due.md} ${due.hm}까지`;
  }
  if (!q.startAt) return '';
  const s = seoul(q.startAt);
  if (q.allDay) return `${s.md} 하루 종일`;
  const e = q.endAt ? seoul(q.endAt) : null;
  return `${s.md} ${s.hm}${e && e.md === s.md ? `~${e.hm}` : ''}`;
}

/** 확인한 일정, 할 일 카드로 바꿔요. 캘린더가 이 카드를 읽어요. 장소는 제목 뒤에 붙여요. */
export function quickEventCard(
  q: QuickEvent,
  title: string,
  sttNoteId: string,
  now = new Date(),
): Card {
  const name = q.location ? `${title} (${q.location})` : title;
  const base = {
    id: `card-quick-${now.getTime()}`,
    status: 'confirmed' as const,
    title: name,
    source: {
      kind: 'note' as const,
      noteId: sttNoteId,
      span: [0, 0] as [number, number],
      recording: { sttNoteId, ms: 0 },
    },
    createdAt: now.toISOString(),
  };
  if (q.kind === 'task') return { ...base, type: 'task', ...(q.dueAt ? { dueAt: q.dueAt } : {}) };
  return { ...base, type: 'event', startAt: q.startAt, endAt: q.endAt };
}

export function QuickEventSheet({
  quick,
  sttNoteId,
  onClose,
}: {
  quick: QuickEvent;
  /** 이 한마디를 받아쓴 노트 id. 카드에서 "들어 보기"로 돌아와요. */
  sttNoteId: string;
  /** 닫을 때. 일정에 넣었으면 true */
  onClose: (added: boolean) => void;
}) {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(quick.title);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    const clean = title.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError(null);
    try {
      await putCards([quickEventCard(quick, clean, sttNoteId)]);
      // 캘린더는 불러 둔 것을 다시 써서, 새 일정이 바로 보이게 다시 불러요.
      await loadCalendar({ force: true, silent: true }).catch(() => {});
      setAdded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const people = [quick.method ? `${quick.method}으로` : '', ...quick.attendees]
    .filter(Boolean)
    .join(', ');

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => onClose(added)}>
      <View className="flex-1 justify-end">
        <Pressable
          onPress={() => onClose(added)}
          className="absolute inset-0"
          accessibilityRole="button"
          accessibilityLabel="닫기"
        >
          <Scrim />
        </Pressable>
        <BottomSheet>
          {added ? (
            <View className="items-center gap-3 py-4">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-primary-soft">
                <Icon as={CheckIcon} size={22} className="text-primary-soft-foreground" />
              </View>
              <Text className="text-base font-bold text-foreground">
                {quick.kind === 'task' ? '할 일에 넣었어요' : '캘린더에 넣었어요'}
              </Text>
              <Text className="text-[13px] text-muted-foreground">{`${title.trim()}, ${quickWhenLabel(quick)}`}</Text>
              <Button className="mt-2 self-stretch" onPress={() => onClose(true)}>
                <Text>확인</Text>
              </Button>
            </View>
          ) : (
            <View className="gap-4">
              <View className="gap-1">
                <Text className="text-base font-bold text-foreground">
                  {quick.kind === 'task' ? '이 할 일을 넣을까요' : '이 일정을 넣을까요'}
                </Text>
                <Text className="text-[13px] leading-5 text-muted-foreground">
                  말한 날짜와 시각으로 찾았어요. 제목은 고쳐서 넣을 수 있어요.
                </Text>
              </View>
              <Input
                value={title}
                onChangeText={setTitle}
                placeholder="일정 제목"
                returnKeyType="done"
                onSubmitEditing={() => void add()}
              />
              <View className="gap-2">
                <Line icon={ClockIcon} text={quickWhenLabel(quick)} />
                {quick.location ? <Line icon={MapPinIcon} text={quick.location} /> : null}
                {people ? <Line icon={UsersIcon} text={people} /> : null}
                {quick.alarms.length > 0 ? (
                  <Line icon={ClockIcon} text={`${quick.alarms[0]}분 전에 알림`} muted />
                ) : null}
              </View>
              {error ? <Text className="text-[13px] text-destructive">{error}</Text> : null}
              <View className="gap-2">
                <Button size="lg" onPress={() => void add()} disabled={saving || !title.trim()}>
                  <Icon as={CalendarPlusIcon} size={18} className="text-primary-foreground" />
                  <Text>
                    {saving ? '넣는 중' : quick.kind === 'task' ? '할 일에 넣기' : '일정에 넣기'}
                  </Text>
                </Button>
                <Button variant="ghost" onPress={() => onClose(false)}>
                  <Text>받아쓴 글로만 두기</Text>
                </Button>
              </View>
            </View>
          )}
          <View style={{ height: insets.bottom }} />
        </BottomSheet>
      </View>
    </Modal>
  );
}

function Line({
  icon,
  text,
  muted = false,
}: {
  icon: typeof ClockIcon;
  text: string;
  muted?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <Icon as={icon} size={15} className="text-muted-foreground" />
      <Text className={muted ? 'text-[13px] text-muted-foreground' : 'text-[14px] text-foreground'}>
        {text}
      </Text>
    </View>
  );
}
