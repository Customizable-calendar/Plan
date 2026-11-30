import type { Card, ExecutionRecord } from '@noteapp/shared';

import {
  dayKey,
  isExecutionRemote,
  listCalendarTasks,
  listExecutionRecords,
  onExecutionAccountChange,
  saveExecutionRecords,
} from '@/features/calendar';

export { isExecutionRemote, listExecutionRecords, onExecutionAccountChange, saveExecutionRecords };

export async function loadExecution(
  day: string,
): Promise<{ tasks: Card[]; records: ExecutionRecord[] }> {
  const [tasks, records] = await Promise.all([listCalendarTasks(), listExecutionRecords()]);
  const recordDayByCard = new Map<string, string>();
  for (const record of records) {
    if (!recordDayByCard.has(record.cardId)) {
      recordDayByCard.set(record.cardId, dayKey(record.recordedAt));
    }
  }
  return {
    tasks: tasks.filter((task) => {
      const planned = task.startAt ?? task.dueAt;
      const recordedDay = recordDayByCard.get(task.id);
      return planned
        ? dayKey(planned) === day && (task.status === 'confirmed' || recordedDay !== undefined)
        : recordedDay === day;
    }),
    records,
  };
}
