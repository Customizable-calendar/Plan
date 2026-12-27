import { Checkbox, Icon, Progress } from '@noteapp/ui';
import { CheckIcon, CircleAlertIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { parseWorkLog, toggleCheck, type WorkLogCheck } from './worklog';

// 업무일지 "한눈에 보기". 본문 md를 읽어서 칸마다 알맞은 모양으로 보여줘요.
// 원본은 md 그대로예요. 여기서 바꾸는 건 체크([ ] / [x])뿐이고, 글을 고치려면 「쓰기」로 가요.

interface Props {
  body: string;
  onChange: (body: string) => void;
  /** 빈 칸을 누르면 쓰기 화면으로 가요. */
  onWrite: () => void;
}

export function WorkLogView({ body, onChange, onWrite }: Props) {
  const log = parseWorkLog(body);
  const done = log.goals.filter((g) => g.done).length;
  const percent = log.goals.length ? Math.round((done / log.goals.length) * 100) : 0;
  const toggle = (item: WorkLogCheck) => {
    if (item.line >= 0) onChange(toggleCheck(body, item.line));
  };

  return (
    <View className="gap-3">
      <Box title="오늘의 목표" count={log.goals.length ? `${done}/${log.goals.length}` : undefined}>
        {log.goals.length ? (
          <>
            <View className="mb-1 flex-row items-center gap-3">
              <Text className="text-2xl font-extrabold text-foreground">{percent}%</Text>
              <Progress value={percent} className="flex-1" />
            </View>
            {log.goals.map((g, i) => (
              <CheckRow key={i} item={g} onToggle={() => toggle(g)} />
            ))}
          </>
        ) : (
          <Empty label="오늘의 목표를 적어 보세요" onPress={onWrite} />
        )}
      </Box>

      <Box title="한 일" count={log.did.length ? `${log.did.length}개` : undefined}>
        {log.did.length ? (
          log.did.map((text, i) => (
            <View key={i} className="flex-row items-start gap-2 py-1">
              <Icon as={CheckIcon} size={16} className="mt-0.5 text-primary" />
              <Text className="flex-1 text-[15px] text-foreground">{text}</Text>
            </View>
          ))
        ) : (
          <Empty label="한 일을 적어 보세요" onPress={onWrite} />
        )}
      </Box>

      {log.missed.length ? (
        <View className="flex-row gap-2 rounded-xl bg-destructive/10 px-3 py-2.5">
          <Icon as={CircleAlertIcon} size={16} className="mt-0.5 text-destructive" />
          <View className="flex-1">
            <Text className="text-[15px] font-semibold text-destructive">
              못 한 일: {log.missed.join(', ')}
            </Text>
            {log.missedReason ? (
              <Text className="text-sm text-destructive">이유: {log.missedReason}</Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {log.issues.length ? (
        <Box title="이슈와 공유할 것">
          <View className="flex-row flex-wrap gap-1.5">
            {log.issues.map((text, i) => (
              <Text
                key={i}
                className="rounded-full bg-primary-soft px-2.5 py-1 text-[13px] text-primary-soft-foreground"
              >
                {text}
              </Text>
            ))}
          </View>
        </Box>
      ) : null}

      <Box title="내일 할 일" count={log.tomorrow.length ? `${log.tomorrow.length}개` : undefined}>
        {log.tomorrow.length ? (
          log.tomorrow.map((t, i) => <CheckRow key={i} item={t} onToggle={() => toggle(t)} />)
        ) : (
          <Empty label="내일 할 일을 적어 보세요" onPress={onWrite} />
        )}
      </Box>

      {log.retro ? (
        <View className="border-l-[3px] border-primary py-1 pl-3">
          <Text className="text-[15px] text-foreground">{log.retro}</Text>
        </View>
      ) : null}

      {/* 양식에 없는 제목으로 쓴 칸은 글 그대로 보여줘요. */}
      {log.others
        .filter((o) => o.lines.length)
        .map((o, i) => (
          <Box key={i} title={o.title}>
            {o.lines.map((text, j) => (
              <Text key={j} className="py-0.5 text-[15px] text-foreground">
                {text}
              </Text>
            ))}
          </Box>
        ))}
    </View>
  );
}

function Box({ title, count, children }: { title: string; count?: string; children: ReactNode }) {
  return (
    <View className="rounded-xl border border-border bg-card px-3 py-3">
      <View className="mb-2 flex-row items-center justify-between">
        <Text className="text-sm font-bold text-muted-foreground">{title}</Text>
        {count ? <Text className="text-sm font-semibold text-foreground">{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function CheckRow({ item, onToggle }: { item: WorkLogCheck; onToggle: () => void }) {
  const canToggle = item.line >= 0;
  return (
    <Pressable
      onPress={onToggle}
      disabled={!canToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: item.done, disabled: !canToggle }}
      className="flex-row items-center gap-3 rounded-md px-1 py-2 active:bg-muted"
    >
      <Checkbox checked={item.done} onCheckedChange={onToggle} disabled={!canToggle} />
      <Text
        className={`flex-1 text-[15px] ${item.done ? 'text-muted-foreground line-through' : 'text-foreground'}`}
      >
        {item.text}
      </Text>
    </Pressable>
  );
}

function Empty({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" className="py-1">
      <Text className="text-sm text-muted-foreground">{label}</Text>
    </Pressable>
  );
}
