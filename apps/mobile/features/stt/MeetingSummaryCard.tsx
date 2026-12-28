import type { MeetingSummary } from '@noteapp/extractor';
import { Text, View } from 'react-native';

// 회의 정리 카드: 요약, 결정 사항, 할 일(담당·기한). 노트 화면 대화 위에 보여요. (담당: B)
export function MeetingSummaryCard({ summary }: { summary: MeetingSummary }) {
  return (
    <View className="gap-3 rounded-xl border border-border bg-card p-4">
      {summary.overview ? (
        <Section title="요약">
          <Text className="text-[15px] leading-6 text-foreground">{summary.overview}</Text>
        </Section>
      ) : null}
      {summary.decisions.length > 0 ? (
        <Section title="결정 사항">
          {summary.decisions.map((d, i) => (
            <Text key={i} className="text-[15px] leading-6 text-foreground">
              • {d}
            </Text>
          ))}
        </Section>
      ) : null}
      {summary.actions.length > 0 ? (
        <Section title="할 일">
          {summary.actions.map((a, i) => (
            <Text key={i} className="text-[15px] leading-6 text-foreground">
              ☐ {a.task}
              {a.owner || a.due ? (
                <Text className="text-muted-foreground">
                  {'  '}
                  {[a.owner, a.due].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </Text>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-1">
      <Text className="text-[13px] font-bold text-muted-foreground">{title}</Text>
      {children}
    </View>
  );
}
