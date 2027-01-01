import { cn, Icon, Text } from '@noteapp/ui';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from 'lucide-react-native';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { syncSubplanProgressToExecution } from './executionStore';
import { type SubplanProgress, toggleSubplanStepDone, useTaskSubplan } from './subplanStore';

/**
 * 할 일 아래에 펼쳐지는 최소 UI 체크리스트.
 * 별도 모달이나 중첩 카드 없이 구분선과 체크박스만으로 단계를 토글하고 학습 스토어에 반영해요.
 */
export const TaskSubplanChecklist = memo(function TaskSubplanChecklist({
  taskId,
  syncExecution = true,
  onProgressChange,
}: {
  taskId: string;
  syncExecution?: boolean;
  onProgressChange?: (progress: SubplanProgress) => void;
}) {
  const subplan = useTaskSubplan(taskId);
  if (!subplan || subplan.steps.length === 0) return null;

  const handleToggle = async (stepId: string) => {
    const progress = await toggleSubplanStepDone(taskId, stepId);
    if (syncExecution) {
      await syncSubplanProgressToExecution(taskId, progress);
    }
    onProgressChange?.(progress);
  };

  return (
    <View>
      {subplan.steps.map((step, index) => (
        <View key={step.id} className={cn(index > 0 && 'border-t border-border')}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={`${step.title}, ${step.estimatedMinutes}분`}
            accessibilityState={{ checked: step.done }}
            onPress={() => void handleToggle(step.id)}
            className="min-h-[40px] flex-row items-center gap-2.5 py-1.5 active:bg-muted/60"
          >
            <View
              className={cn(
                'h-[18px] w-[18px] items-center justify-center rounded border',
                step.done ? 'border-primary bg-primary' : 'border-input bg-background',
              )}
            >
              {step.done ? (
                <Icon as={CheckIcon} size={12} className="text-primary-foreground" />
              ) : null}
            </View>
            <Text
              className={cn(
                'flex-1 text-[13px] leading-5',
                step.done ? 'text-muted-foreground line-through' : 'text-foreground',
              )}
            >
              {step.title}
            </Text>
            <Text className="text-[11px] tabular-nums text-muted-foreground">
              {step.estimatedMinutes}분
            </Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
});

/**
 * 세부 계획이 있는 할 일에만 조용히 진행률을 표시하고 제자리에서 펼치는 접이식 행.
 * 세부 계획이 없는 할 일에는 아무 UI도 차지하지 않아요.
 */
export const TaskSubplanDisclosure = memo(function TaskSubplanDisclosure({
  taskId,
  indent = 'none',
  syncExecution = true,
  onProgressChange,
}: {
  taskId: string;
  indent?: 'none' | 'check' | 'rail';
  syncExecution?: boolean;
  onProgressChange?: (progress: SubplanProgress) => void;
}) {
  const subplan = useTaskSubplan(taskId);
  const [open, setOpen] = useState(false);

  if (!subplan || subplan.steps.length === 0) return null;

  const doneCount = subplan.steps.filter((s) => s.done).length;
  const totalCount = subplan.steps.length;
  const allDone = doneCount === totalCount;
  const indentClass = indent === 'check' ? 'pl-9' : indent === 'rail' ? 'pl-3' : '';

  return (
    <View className={cn('pb-1', indentClass)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`세부 계획 ${doneCount}/${totalCount} ${open ? '접기' : '펼치기'}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((prev) => !prev)}
        hitSlop={6}
        className="min-h-[30px] flex-row items-center gap-1 self-start py-0.5 active:opacity-70"
      >
        <Icon
          as={open ? ChevronDownIcon : ChevronRightIcon}
          size={13}
          className="text-muted-foreground"
        />
        <Text
          className={cn(
            'text-xs font-medium tabular-nums',
            allDone ? 'text-task' : 'text-muted-foreground',
          )}
        >
          세부 계획 {doneCount}/{totalCount}
        </Text>
      </Pressable>
      {open ? (
        <View className="mt-1 border-l border-border pl-3">
          <TaskSubplanChecklist
            taskId={taskId}
            syncExecution={syncExecution}
            onProgressChange={onProgressChange}
          />
        </View>
      ) : null}
    </View>
  );
});
