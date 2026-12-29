import type { Card, ExecutionRecord } from '@noteapp/shared';

import {
  dayKey,
  filterExecutionTasksForDay,
  isExecutionRemote,
  listCalendarTasks,
  listExecutionRecords,
  onExecutionAccountChange,
  removeExecutionRecords,
  saveExecutionRecords,
} from '@/features/calendar';

export {
  isExecutionRemote,
  listExecutionRecords,
  onExecutionAccountChange,
  removeExecutionRecords,
  saveExecutionRecords,
};

export async function loadExecution(
  day: string,
  options?: { force?: boolean },
): Promise<{ tasks: Card[]; records: ExecutionRecord[] }> {
  const [tasks, records] = await Promise.all([
    listCalendarTasks(),
    listExecutionRecords(options?.force ? { force: true } : undefined),
  ]);
  const recordDayByCard = new Map<string, string>();
  for (const record of records) {
    if (!recordDayByCard.has(record.cardId) && Number.isFinite(Date.parse(record.recordedAt))) {
      recordDayByCard.set(record.cardId, dayKey(record.recordedAt));
    }
  }
  return {
    tasks: filterExecutionTasksForDay(tasks, recordDayByCard, day),
    records,
  };
}
