import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ScheduleKeywords } from './organize';

// 캘린더에 넣은 일정의 키워드와 주제. 일정끼리 묶는 쪽(캘린더, C)이 읽어 가요.
// 어디에 둘지(계정 DB 칸, 임베딩) 정하기 전까지는 기기에만 둬요. 카드 id로 찾아요.

export interface ScheduleKeywordRecord {
  /** 캘린더에 넣은 카드 id */
  cardId: string;
  /** 일정이 나온 메모 id */
  noteId: string;
  topic: string;
  keywords: ScheduleKeywords;
  savedAt: string;
}

const KEY = 'ai-draft.schedule-keywords';

export async function listScheduleKeywords(): Promise<ScheduleKeywordRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as ScheduleKeywordRecord[]) : [];
  } catch {
    return [];
  }
}

export async function saveScheduleKeywords(records: ScheduleKeywordRecord[]): Promise<void> {
  if (records.length === 0) return;
  const ids = new Set(records.map((r) => r.cardId));
  const kept = (await listScheduleKeywords()).filter((r) => !ids.has(r.cardId));
  await AsyncStorage.setItem(KEY, JSON.stringify([...kept, ...records]));
}
