import { Icon, Progress } from '@noteapp/ui';
import { CircleAlertIcon } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { GlanceBox, GlanceLegend, GlanceStats } from './GlanceBox';
import type { WorkWeek } from './worklog';

// 업무일지 "이번 주" 보기. 같은 주(월요일부터 일요일) 업무일지를 모아서 날마다 한 일, 날마다 목표,
// 이번 주 못 한 일과 공유할 것을 보여줘요. 하루를 누르면 그날 일지로 가요.

interface Props {
  week: WorkWeek;
  onOpen: (docId: string) => void;
}

/** 막대가 가장 높을 때 높이(px). 퍼센트 높이는 웹에서 안 잡혀서 숫자로 정해요. */
const BAR_MAX = 96;

export function WorkWeekView({ week, onOpen }: Props) {
  const max = Math.max(...week.days.map((d) => d.did), 3);

  return (
    <View className="gap-3">
      <GlanceStats
        items={[
          { label: '쓴 날', value: `${week.writtenDays}일` },
          { label: '목표 달성', value: week.goalRate === null ? '없음' : `${week.goalRate}%` },
          { label: '한 일', value: `${week.didCount}개` },
        ]}
      />

      <GlanceBox title="날마다 한 일" count={`${week.didCount}개`}>
        <View className="flex-row items-end gap-1.5">
          {week.days.map((d) => {
            const height = d.did ? Math.max(6, Math.round((d.did / max) * BAR_MAX)) : 0;
            return (
              <Pressable
                key={d.label}
                disabled={!d.docId}
                onPress={() => d.docId && onOpen(d.docId)}
                accessibilityRole={d.docId ? 'button' : undefined}
                accessibilityLabel={`${d.label}요일 ${d.docId ? `한 일 ${d.did}개` : '기록 없음'}`}
                className="flex-1 items-center justify-end gap-1"
              >
                <Text className="text-[11px] font-semibold text-foreground">
                  {d.did ? `${d.did}개` : ''}
                </Text>
                <View
                  style={{ height }}
                  className={`w-6 rounded-md ${d.isBase ? 'bg-primary' : 'bg-primary/40'}`}
                />
                {/* 한 일이 없는 날은 얇은 바닥선만 보여요. */}
                {!d.did ? <View className="h-1 w-6 rounded-full bg-muted" /> : null}
                <Text
                  className={`text-xs ${d.isBase ? 'font-bold text-foreground' : 'text-muted-foreground'}`}
                >
                  {d.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <GlanceLegend
          items={[
            { color: 'bg-primary', label: '보고 있는 날' },
            { color: 'bg-primary/40', label: '이번 주 다른 날' },
          ]}
        />
      </GlanceBox>

      <GlanceBox title="날마다 목표">
        <View className="gap-2">
          {week.days.map((d) => (
            <Pressable
              key={d.label}
              disabled={!d.docId}
              onPress={() => d.docId && onOpen(d.docId)}
              accessibilityRole={d.docId ? 'button' : undefined}
              className="flex-row items-center gap-3"
            >
              <Text
                className={`w-5 text-sm ${d.isBase ? 'font-bold text-foreground' : 'text-muted-foreground'}`}
              >
                {d.label}
              </Text>
              {d.goalsTotal ? (
                <>
                  <Progress value={(d.goalsDone / d.goalsTotal) * 100} className="flex-1" />
                  <Text className="w-10 text-right text-sm font-semibold text-foreground">
                    {d.goalsDone}/{d.goalsTotal}
                  </Text>
                </>
              ) : (
                <Text className="flex-1 text-sm text-muted-foreground">
                  {d.docId ? '목표 없음' : '안 씀'}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
      </GlanceBox>

      <GlanceBox
        title="이번 주 못 한 일"
        count={week.missed.length ? `${week.missed.length}개` : undefined}
      >
        {week.missed.length ? (
          <View className="gap-2">
            {week.missed.map((m, i) => (
              <View key={i} className="flex-row gap-2 rounded-lg bg-destructive/10 px-3 py-2">
                <Icon as={CircleAlertIcon} size={16} className="mt-0.5 text-destructive" />
                <View className="flex-1">
                  <Text className="text-sm font-semibold text-destructive">
                    {m.label}요일, {m.text}
                  </Text>
                  {m.reason ? (
                    <Text className="text-xs text-destructive">이유: {m.reason}</Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text className="text-sm text-muted-foreground">이번 주에 못 한 일이 없어요.</Text>
        )}
      </GlanceBox>

      {week.issues.length ? (
        <GlanceBox title="이번 주 공유할 것" count={`${week.issues.length}개`}>
          <View className="flex-row flex-wrap gap-2">
            {week.issues.map((text) => (
              <View key={text} className="rounded-full bg-primary-soft px-3 py-1">
                <Text className="text-xs font-medium text-primary-soft-foreground">{text}</Text>
              </View>
            ))}
          </View>
        </GlanceBox>
      ) : null}
    </View>
  );
}
