import { Checkbox, Icon, Progress } from '@noteapp/ui';
import { CheckIcon, CircleAlertIcon } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { GlanceBox, GlanceEmpty } from './GlanceBox';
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
      <GlanceBox
        title="오늘의 목표"
        count={log.goals.length ? `${done}/${log.goals.length}` : undefined}
      >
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
          <GlanceEmpty label="오늘의 목표를 적어 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

      <GlanceBox title="한 일" count={log.did.length ? `${log.did.length}개` : undefined}>
        {log.did.length ? (
          log.did.map((text, i) => (
            <View key={i} className="flex-row items-start gap-2 py-1">
              <Icon as={CheckIcon} size={16} className="mt-0.5 text-primary" />
              <Text className="flex-1 text-[15px] text-foreground">{text}</Text>
            </View>
          ))
        ) : (
          <GlanceEmpty label="한 일을 적어 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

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
        <GlanceBox title="이슈와 공유할 것">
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
        </GlanceBox>
      ) : null}

      <GlanceBox
        title="내일 할 일"
        count={log.tomorrow.length ? `${log.tomorrow.length}개` : undefined}
      >
        {log.tomorrow.length ? (
          log.tomorrow.map((t, i) => <CheckRow key={i} item={t} onToggle={() => toggle(t)} />)
        ) : (
          <GlanceEmpty label="내일 할 일을 적어 보세요" onPress={onWrite} />
        )}
      </GlanceBox>

      {log.retro ? (
        <View className="border-l-[3px] border-primary py-1 pl-3">
          <Text className="text-[15px] text-foreground">{log.retro}</Text>
        </View>
      ) : null}

      {/* 양식에 없는 제목으로 쓴 칸은 글 그대로 보여줘요. */}
      {log.others
        .filter((o) => o.lines.length)
        .map((o, i) => (
          <GlanceBox key={i} title={o.title}>
            {o.lines.map((text, j) => (
              <Text key={j} className="py-0.5 text-[15px] text-foreground">
                {text}
              </Text>
            ))}
          </GlanceBox>
        ))}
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
