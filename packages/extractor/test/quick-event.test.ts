import { describe, expect, it } from 'vitest';

import { extractPersonalVocabulary, quickEventFromSpeech, wordsFromEventTitles } from '../src';

// 2026-12-27(일) 12:00 한국 시간
const now = new Date('2026-12-27T03:00:00Z');

describe('quickEventFromSpeech', () => {
  it('시각, 장소, 사람이 있는 한마디를 일정으로', () => {
    const q = quickEventFromSpeech('내일 3시 강남역에서 김 과장이랑 미팅 잡아줘.', { now });
    expect(q).toMatchObject({
      kind: 'event',
      title: '미팅',
      startAt: '2026-12-28T06:00:00.000Z',
      endAt: '2026-12-28T07:00:00.000Z',
      location: '강남역',
      attendees: ['김 과장'],
    });
  });

  it('군말과 "일정 추가해 줘"를 떼요', () => {
    const q = quickEventFromSpeech('어 오늘 저녁 7시에 엄마랑 저녁 먹기 일정 추가해 줘', { now });
    expect(q?.title).toBe('저녁 먹기');
    expect(q?.startAt).toBe('2026-12-27T10:00:00.000Z');
    expect(q?.attendees).toEqual(['엄마']);
  });

  it('줌, 알림도 그대로', () => {
    const q = quickEventFromSpeech('내일 9시 줌으로 디자인 리뷰 30분 전에 알림', { now });
    expect(q?.title).toBe('디자인 리뷰');
    expect(q?.method).toBe('줌');
  });

  it('"까지"는 할 일 마감으로', () => {
    const q = quickEventFromSpeech('금요일까지 보고서 내기', { now });
    expect(q?.kind).toBe('task');
    expect(q?.title).toBe('보고서 내기');
    expect(q?.dueAt).toBe('2027-01-01T14:59:00.000Z');
  });

  it('날짜, 시각이 없거나 긴 말이면 한마디가 아님', () => {
    expect(quickEventFromSpeech('팀 회의', { now })).toBeUndefined();
    expect(
      quickEventFromSpeech('어 그러니까 이번 분기 매출이 좀 떨어졌는데요', { now }),
    ).toBeUndefined();
    const long =
      '내일 3시에 회의가 있는데 그 전에 자료를 다 같이 한 번 더 보고 수정할 부분이 있으면 미리 말씀해 주시고 끝나고 저녁도 같이 먹어요';
    expect(quickEventFromSpeech(long, { now })).toBeUndefined();
  });
});

describe('wordsFromEventTitles', () => {
  it('일정 제목에서 사람, 장소를 떼요', () => {
    const w = wordsFromEventTitles(['민수 선배와 함께 스터디', '강남역에서 김 과장이랑 미팅']);
    expect(w.people).toEqual(['민수 선배', '김 과장']);
    expect(w.places).toEqual(['강남역']);
    expect(w.titles).toEqual(['스터디', '미팅']);
  });

  it('내 단어에 "~랑" 조각 대신 이름이 들어가요', () => {
    const words = extractPersonalVocabulary({
      eventTitles: ['강남역에서 김 과장이랑 미팅'],
      keywords: ['분기 매출'],
    });
    expect(words).toContain('김 과장');
    expect(words).toContain('강남역');
    expect(words).toContain('분기 매출');
    expect(words.some((w) => w.includes('이랑'))).toBe(false);
  });
});
