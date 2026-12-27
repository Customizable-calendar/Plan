import { Pressable, Text, View } from 'react-native';

import { GlanceBox, GlanceStats, GlanceLegend } from './GlanceBox';
import type { StudyWeek } from './studylog';
import { minutesLabel } from './widgets';

// 학습일지 "이번 주" 보기. 같은 주(월요일부터 일요일) 학습일지를 모아서 날마다 공부 시간, 연속 기록,
// 과목별 시간을 보여줘요. 하루 막대를 누르면 그날 일지로 가요.

interface Props {
  week: StudyWeek;
  onOpen: (docId: string) => void;
}

/** 과목 막대 색. 디자인 시스템 토큰만 써요(앞에서부터 차례로). */
const SUBJECT_COLORS = ['bg-primary', 'bg-primary/70', 'bg-primary/40', 'bg-primary/20'];

/** 막대가 가장 높을 때 높이(px). 퍼센트 높이는 웹에서 안 잡혀서 숫자로 정해요. */
const BAR_MAX = 96;

export function StudyWeekView({ week, onOpen }: Props) {
  const max = Math.max(...week.days.map((d) => d.minutes), 60);
  const subjectTotal = week.subjects.reduce((sum, s) => sum + s.minutes, 0);
  // 과목이 많으면 앞 3개만 따로, 나머지는 "그 밖"으로 묶어요.
  const subjects =
    week.subjects.length > 4
      ? [
          ...week.subjects.slice(0, 3),
          {
            name: '그 밖',
            minutes: week.subjects.slice(3).reduce((sum, s) => sum + s.minutes, 0),
          },
        ]
      : week.subjects;

  return (
    <View className="gap-3">
      <GlanceStats
        items={[
          { label: '이번 주', value: minutesLabel(week.totalMinutes) },
          {
            label: '하루 평균',
            value: minutesLabel(
              week.writtenDays ? Math.round(week.totalMinutes / week.writtenDays) : 0,
            ),
          },
          { label: '연속 기록', value: `${week.streak}일` },
        ]}
      />

      <GlanceBox title="날마다 공부한 시간" count={`${week.writtenDays}일 씀`}>
        <View className="flex-row items-end gap-1.5">
          {week.days.map((d) => {
            const height = d.minutes ? Math.max(6, Math.round((d.minutes / max) * BAR_MAX)) : 0;
            const hours = Math.round(d.minutes / 6) / 10;
            return (
              <Pressable
                key={d.label}
                disabled={!d.docId}
                onPress={() => d.docId && onOpen(d.docId)}
                accessibilityRole={d.docId ? 'button' : undefined}
                accessibilityLabel={`${d.label}요일 ${d.minutes ? minutesLabel(d.minutes) : '기록 없음'}`}
                className="flex-1 items-center justify-end gap-1"
              >
                <Text className="text-[11px] font-semibold text-foreground">
                  {d.minutes ? `${hours}h` : ''}
                </Text>
                <View
                  style={{ height }}
                  className={`w-6 rounded-md ${d.isBase ? 'bg-primary' : 'bg-primary/40'}`}
                />
                {/* 기록이 없는 날은 얇은 바닥선만 보여요. */}
                {!d.minutes ? <View className="h-1 w-6 rounded-full bg-muted" /> : null}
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

      <GlanceBox title="쓴 날">
        <View className="flex-row gap-1.5">
          {week.days.map((d) => (
            <View
              key={d.label}
              className={`h-8 flex-1 items-center justify-center rounded-md ${
                d.docId ? 'bg-primary' : 'bg-muted'
              }`}
            >
              <Text
                className={`text-xs font-semibold ${d.docId ? 'text-primary-foreground' : 'text-muted-foreground'}`}
              >
                {d.label}
              </Text>
            </View>
          ))}
        </View>
        <Text className="mt-2 text-xs text-muted-foreground">
          {week.rate === null
            ? '이번 주 할 일 결과를 적으면 달성률이 나와요.'
            : `이번 주 할 일 달성률 ${week.rate}%`}
        </Text>
      </GlanceBox>

      <GlanceBox title="과목별 시간">
        {subjects.length ? (
          <>
            <View className="h-3.5 flex-row overflow-hidden rounded-full">
              {subjects.map((s, i) => (
                <View
                  key={s.name}
                  style={{ width: `${(s.minutes / subjectTotal) * 100}%` }}
                  className={SUBJECT_COLORS[i] ?? 'bg-muted'}
                />
              ))}
            </View>
            <View className="mt-2 gap-1">
              {subjects.map((s, i) => (
                <View key={s.name} className="flex-row items-center gap-2">
                  <View className={`h-2.5 w-2.5 rounded-sm ${SUBJECT_COLORS[i] ?? 'bg-muted'}`} />
                  <Text className="flex-1 text-sm text-foreground">{s.name}</Text>
                  <Text className="text-sm text-muted-foreground">{minutesLabel(s.minutes)}</Text>
                </View>
              ))}
            </View>
          </>
        ) : (
          <Text className="text-sm text-muted-foreground">
            할 일 표에 과목과 실제 분을 적으면 과목별로 모아요.
          </Text>
        )}
      </GlanceBox>
    </View>
  );
}
