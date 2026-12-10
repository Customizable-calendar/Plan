import { describe, expect, it } from 'vitest';

import {
  cleanSpokenKorean,
  dedupeBoundaryOverlap,
  extractCorrectedWords,
  extractPersonalVocabulary,
  pickCurrentEventTitle,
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

describe('extractCorrectedWords', () => {
  it('고친 고유명사, 복합명사, 영문 약어를 뽑고 조사와 호칭을 깔끔하게 떼어낸다', () => {
    expect(
      extractCorrectedWords(
        '오늘 플래넷 회의에서 지수님이랑 피알 머지하고 에이피아이를 확인했어요.',
        '오늘 플랜 앱 회의에서 김지수 님이랑 PR 머지하고 API를 확인했어요.',
      ),
    ).toEqual(['플랜 앱', '김지수', 'PR', 'API']);
  });

  it('3글자 한글 이름(김지은 등)의 끝 글자를 조사로 오인해 자르지 않는다', () => {
    expect(extractCorrectedWords('지은이한테 보낼게요.', '김지은한테 보낼게요.')).toEqual([
      '김지은',
    ]);
    expect(extractCorrectedWords('지은이랑 만나요.', '김지은이랑 만나요.')).toEqual(['김지은']);
  });

  it('띄어쓰기·조사·용언 어미만 바꾼 경우나 이미 등록된 단어는 제안하지 않는다', () => {
    expect(extractCorrectedWords('오늘회의가 끝났어요', '오늘 회의는 끝났어요.')).toEqual([]);
    expect(
      extractCorrectedWords('오르카 짱 데모 준비해요.', '오르카짱 데모 준비해요.', ['오르카짱']),
    ).toEqual([]);
    expect(extractCorrectedWords('오르카 짱 데모 준비해요.', '오르카짱 데모 준비해요.')).toEqual([
      '오르카짱',
    ]);
  });
});

describe('pickCurrentEventTitle', () => {
  const now = Date.parse('2026-12-10T05:00:00Z');
  const at = (min: number) => new Date(now + min * 60_000).toISOString();

  it('진행 중인 일정을 고르고, 겹치면 나중에 시작한 것을 골라요', () => {
    expect(
      pickCurrentEventTitle(
        [
          { title: '오전 워크숍', startAt: at(-120), endAt: at(60) },
          { title: '주간 회의', startAt: at(-10), endAt: at(50) },
        ],
        now,
      ),
    ).toBe('주간 회의');
  });

  it('진행 중이 없으면 15분 안에 시작할 일정을 골라요', () => {
    expect(
      pickCurrentEventTitle(
        [
          { title: '점심', startAt: at(40), endAt: at(100) },
          { title: '고객 미팅', startAt: at(10), endAt: at(70) },
        ],
        now,
      ),
    ).toBe('고객 미팅');
  });

  it('종일 일정, 끝난 일정, 먼 일정은 고르지 않아요', () => {
    expect(
      pickCurrentEventTitle(
        [
          { title: '휴가', startAt: at(-300), endAt: at(600), allDay: true },
          { title: '끝난 회의', startAt: at(-90), endAt: at(-5) },
          { title: '저녁', startAt: at(120) },
        ],
        now,
      ),
    ).toBeUndefined();
  });

  it('끝 시각이 없으면 1시간짜리로 봐요', () => {
    expect(pickCurrentEventTitle([{ title: '면담', startAt: at(-30) }], now)).toBe('면담');
  });
});
