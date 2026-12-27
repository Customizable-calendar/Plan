import { Text, View } from 'react-native';

import { GlanceBox, GlanceEmpty, GlanceStats, GlanceLegend } from './GlanceBox';
import { dDayLabel } from './study';
import { parseStudyLog } from './studylog';
import type { TaskResult } from './tasks';
import { minutesLabel, REVIEW_DAYS } from './widgets';

// 학습일지 "한눈에 보기". 본문 md를 읽어서 숫자 결산, 공부한 시간대, 할 일 결과를 한 화면에 모아요.
// 읽기만 해요. 할 일 결과나 시간을 고치는 건 「쓰기」의 위젯(할 일 표, 시간 칸)에서 해요.

interface Props {
  body: string;
  /** 시험까지 남은 날. 시험 날짜를 안 적었으면 null */
  dDay: number | null;
  onWrite: () => void;
}

/** 결과 글자와 색. 색만으로 구분하지 않게 O, △, X 글자를 같이 써요. */
const RESULT_STYLE: Record<TaskResult, string> = {
  O: 'bg-primary-soft text-primary-soft-foreground',
  '△': 'bg-muted text-foreground',
  X: 'bg-destructive/10 text-destructive',
  '': 'bg-muted text-muted-foreground',
};

export function StudyLogView({ body, dDay, onWrite }: Props) {
  const log = parseStudyLog(body);
  const { summary } = log;

  return (
    <View className="gap-3">
      <GlanceStats
        items={[
          { label: '달성률', value: summary.rate === null ? '없음' : `${summary.rate}%` },
          { label: '순공부', value: log.studyMinutes ? minutesLabel(log.studyMinutes) : '0분' },
          { label: '컨디션', value: log.condition || '없음' },
        ]}
      />

      <GlanceBox title="오늘 목표" count={dDay !== null ? dDayLabel(dDay) : undefined}>
        {log.goal ? (
          <Text className="text-[15px] font-semibold text-foreground">{log.goal}</Text>
        ) : (
          <GlanceEmpty label="오늘 목표를 적어 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

      <GlanceBox
        title="공부한 시간"
        count={log.studyMinutes ? minutesLabel(log.studyMinutes) : undefined}
      >
        {log.studyMinutes ? (
          <>
            {/* 한 칸이 한 시간이에요. 60분 다 했으면 진하게, 조금 했으면 연하게 칠해요. */}
            <View className="h-7 flex-row gap-px overflow-hidden rounded-md">
              {log.hours.map((m, h) => (
                <View
                  key={h}
                  accessibilityLabel={`${h}시 ${minutesLabel(m)}`}
                  className={`flex-1 ${m >= 60 ? 'bg-primary' : m > 0 ? 'bg-primary/40' : 'bg-muted'}`}
                />
              ))}
            </View>
            <View className="mt-1 flex-row justify-between">
              {[0, 6, 12, 18, 24].map((h) => (
                <Text key={h} className="text-[11px] text-muted-foreground">
                  {h}시
                </Text>
              ))}
            </View>
            <GlanceLegend
              items={[
                { color: 'bg-primary', label: '1시간 다 함' },
                { color: 'bg-primary/40', label: '조금 함' },
                { color: 'bg-muted', label: '안 함' },
              ]}
            />
          </>
        ) : (
          <GlanceEmpty label="시간 기록에 공부한 시간을 칠해 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

      <GlanceBox
        title="할 일"
        count={log.tasks.length ? `${summary.done}/${log.tasks.length} 끝냄` : undefined}
      >
        {log.tasks.length ? (
          <>
            {log.tasks.map((t, i) => (
              <View
                key={i}
                className="flex-row items-center gap-3 border-t border-border py-2 first:border-t-0"
              >
                <View className="flex-1">
                  <Text className="text-[15px] font-semibold text-foreground">
                    {t.subject || t.task}
                  </Text>
                  {t.subject && t.task ? (
                    <Text className="text-sm text-muted-foreground">{t.task}</Text>
                  ) : null}
                </View>
                {t.plan || t.actual ? (
                  <Text className="text-xs text-muted-foreground">
                    {t.actual || 0}/{t.plan || 0}분
                  </Text>
                ) : null}
                <Text
                  className={`min-w-7 rounded-md px-1.5 py-0.5 text-center text-sm font-extrabold ${RESULT_STYLE[t.result]}`}
                >
                  {t.result || '-'}
                </Text>
              </View>
            ))}
            {summary.planMinutes ? (
              <Text className="mt-1 text-xs text-muted-foreground">
                예상 {minutesLabel(summary.planMinutes)}, 실제 {minutesLabel(summary.actualMinutes)}
              </Text>
            ) : null}
          </>
        ) : (
          <GlanceEmpty label="할 일 표에 과목과 할 일을 적어 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

      <GlanceBox title="복습">
        <View className="flex-row flex-wrap gap-1.5">
          {REVIEW_DAYS.map((d) => (
            <Text
              key={d}
              className={`rounded-full px-2.5 py-1 text-[13px] ${
                log.review[d]
                  ? 'bg-primary-soft text-primary-soft-foreground'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              {d}일 전 {log.review[d] ? '했어요' : '아직'}
            </Text>
          ))}
        </View>
      </GlanceBox>

      {log.retro.length ? (
        <GlanceBox title="회고">
          {log.retro.map((r, i) => (
            <View key={i} className="py-1">
              {r.label ? <Text className="text-xs text-muted-foreground">{r.label}</Text> : null}
              <Text className="text-[15px] text-foreground">{r.text}</Text>
            </View>
          ))}
        </GlanceBox>
      ) : null}
    </View>
  );
}
