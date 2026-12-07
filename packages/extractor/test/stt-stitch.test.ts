import { describe, expect, it } from 'vitest';

import {
  cleanSpokenKorean,
  dedupeBoundaryOverlap,
  extractPersonalVocabulary,
  pickNearbyEventTitles,
} from '../src';

describe('cleanSpokenKorean', () => {
  it('음향 꼬리표와 부호 앞 불필요한 공백을 정리한다', () => {
    expect(cleanSpokenKorean('안녕하세요 . [음악] 오늘 회의 시작할게요 ? ♪')).toBe(
      '안녕하세요. 오늘 회의 시작할게요?',
    );
    expect(cleanSpokenKorean('(박수) 발표 잘 들었습니다...')).toBe('발표 잘 들었습니다.');
  });
});

describe('dedupeBoundaryOverlap', () => {
  it('조각 경계에서 겹친 여러 단어를 깔끔하게 제거한다', () => {
    expect(
      dedupeBoundaryOverlap('다음 주 화요일에 회의하자', '화요일에 회의하자 그리고 자료 준비'),
    ).toBe('그리고 자료 준비');
  });

  it('부호가 붙거나 띄어쓰기가 조금 달라도 경계 겹침을 잡아낸다', () => {
    expect(
      dedupeBoundaryOverlap('디자인 리뷰 진행해요.', '디자인 리뷰 진행해요 일정도 잡을게요.'),
    ).toBe('일정도 잡을게요.');
    expect(dedupeBoundaryOverlap('내일 오전 열시에 만나요', '열 시에 만나요 장소는 강남')).toBe(
      '장소는 강남',
    );
  });

  it('짧은 맞장구나 관련 없는 말은 지우지 않는다', () => {
    expect(dedupeBoundaryOverlap('알겠어요 네', '네 바로 진행할게요')).toBe('네 바로 진행할게요');
    expect(dedupeBoundaryOverlap('어제 회의 끝났어요', '내일은 개발 집중')).toBe(
      '내일은 개발 집중',
    );
  });
});

describe('extractPersonalVocabulary', () => {
  it('진행 중 일정과 사람 이름을 우선으로 넣고 일반 양식 이름과 중복을 걸러낸다', () => {
    const words = extractPersonalVocabulary({
      eventTitles: ['스프린트 킥오프 미팅'],
      personNames: ['김지수', '박민호'],
      tagNames: ['#Expo', '개발', '김지수'],
      docTitles: ['업무일지 12/07', '캘린더 위젯 기획'],
    });
    expect(words.slice(0, 5)).toEqual(['스프린트', '킥오프', '미팅', '김지수', '박민호']);
    expect(words).toContain('Expo');
    expect(words).toContain('캘린더');
    expect(words).toContain('위젯');
    expect(words).not.toContain('업무일지');
    expect(words).not.toContain('12/07');
  });
});

describe('pickNearbyEventTitles', () => {
  it('진행 중 일정을 가장 앞에 두고 전후 90분 이내 일정을 가까운 순으로 고른다', () => {
    const now = Date.parse('2026-12-07T14:30:00+09:00');
    const picked = pickNearbyEventTitles(
      [
        {
          title: '아침 스탠드업',
          startAt: '2026-12-07T09:00:00+09:00',
          endAt: '2026-12-07T09:30:00+09:00',
        },
        {
          title: '디자인 리뷰',
          startAt: '2026-12-07T15:00:00+09:00',
          endAt: '2026-12-07T16:00:00+09:00',
        },
        {
          title: 'Plan 받아쓰기 회의',
          startAt: '2026-12-07T14:00:00+09:00',
          endAt: '2026-12-07T15:00:00+09:00',
        },
        {
          title: '저녁 약속',
          startAt: '2026-12-07T19:00:00+09:00',
          endAt: '2026-12-07T20:00:00+09:00',
        },
        {
          title: '출시 주간',
          startAt: '2026-12-07T00:00:00+09:00',
          endAt: '2026-12-07T23:59:59+09:00',
          allDay: true,
        },
      ],
      now,
    );
    expect(picked).toEqual(['Plan 받아쓰기 회의', '디자인 리뷰', '출시 주간']);
  });
});
