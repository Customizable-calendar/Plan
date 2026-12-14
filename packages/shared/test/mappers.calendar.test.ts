import { describe, expect, it } from 'vitest';

import {
  type CalendarEventRow,
  toCalendarEvent,
  toCalendarEventInsert,
} from '../src/db/mappers/calendar';
import { fixtures } from '../src';

function asRow(insert: ReturnType<typeof toCalendarEventInsert>): CalendarEventRow {
  return {
    user_id: '00000000-0000-0000-0000-000000000001',
    all_day: false,
    source: 'google',
    tags: [],
    ...insert,
    // DB는 시각을 +00:00 형태로 돌려줘요.
    start_at: insert.start_at.replace('Z', '+00:00'),
    end_at: insert.end_at.replace('Z', '+00:00'),
  } as CalendarEventRow;
}

describe('calendar mapper', () => {
  it('예시 일정이 DB를 다녀와도 같다', () => {
    for (const event of fixtures.events) {
      const back = toCalendarEvent(asRow(toCalendarEventInsert(event)));
      expect(back).toEqual(event);
    }
  });

  it('일정 해시태그는 # 규격으로 정리되어 오가고 비어 있으면 필드를 생략한다', () => {
    const base = fixtures.events[0];
    const insert = toCalendarEventInsert({ ...base, tags: ['회의', '#회의', '주간 점검'] });
    expect(insert.tags).toEqual(['#회의', '#주간_점검']);
    expect(toCalendarEvent(asRow(insert)).tags).toEqual(['#회의', '#주간_점검']);

    const empty = toCalendarEvent(asRow(toCalendarEventInsert({ ...base, tags: [] })));
    expect(empty).not.toHaveProperty('tags');
  });
});
