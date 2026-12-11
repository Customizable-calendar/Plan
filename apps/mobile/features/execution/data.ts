import type { Card, ExecutionRecord } from '@noteapp/shared';

import {
  dayKey,
  filterExecutionTasksForDay,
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
    if (!recordDayByCard.has(record.cardId) && Number.isFinite(Date.parse(record.recordedAt))) {
      recordDayByCard.set(record.cardId, dayKey(record.recordedAt));
    }
  }
  return {
    tasks: filterExecutionTasksForDay(tasks, recordDayByCard, day),
    records,
  };
}
