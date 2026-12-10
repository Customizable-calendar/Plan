import { describe, expect, it } from 'vitest';

import { findInTranscript, transcriptDocBody } from '../src';

const lines = [
  { text: '오늘 회의를 시작하겠습니다.', startMs: 0, endMs: 4000, speaker: 0 },
  { text: '다음 주 화요일까지 견적서를 보내 주세요.', startMs: 5000, endMs: 9000, speaker: 1 },
  { text: '네 알겠습니다.', startMs: 65000, endMs: 67000, speaker: 0 },
];

describe('findInTranscript', () => {
  it('검색어가 나온 줄 시각과 앞뒤 글을 돌려줘요', () => {
    expect(findInTranscript(lines, '견적서', 4)).toEqual({
      ms: 5000,
      snippet: '...일까지 견적서를 보내...',
    });
  });

  it('대소문자와 앞뒤 공백을 가리지 않아요', () => {
    expect(findInTranscript([{ text: 'API 키 확인', startMs: 1, endMs: 2 }], '  api ')?.ms).toBe(1);
  });

  it('없거나 빈 검색어면 undefined', () => {
    expect(findInTranscript(lines, '예산')).toBeUndefined();
    expect(findInTranscript(lines, '  ')).toBeUndefined();
  });
});

describe('transcriptDocBody', () => {
  it('정보, 하이라이트와 메모, 시각 붙은 글 순서로 만들어요', () => {
    const body = transcriptDocBody({
      lines,
      marks: [{ ms: 66000, text: '담당자 확인' }, { ms: 6000, highlight: true }, { ms: 1000 }],
      names: { 1: '민지' },
      info: '12/10 14:00 녹음, 1분',
    });
    expect(body).toBe(
      [
        '12/10 14:00 녹음, 1분',
        '',
        '## 하이라이트와 메모',
        '- [0:06] 민지: 다음 주 화요일까지 견적서를 보내 주세요.',
        '- [1:06] 담당자 확인 (화자 1: 네 알겠습니다.)',
        '',
        '## 받아쓴 글',
        '[0:00] 화자 1: 오늘 회의를 시작하겠습니다.',
        '[0:05] 민지: 다음 주 화요일까지 견적서를 보내 주세요.',
        '[1:05] 화자 1: 네 알겠습니다.',
      ].join('\n'),
    );
  });

  it('마크가 없으면 하이라이트 칸을 빼요', () => {
    expect(transcriptDocBody({ lines: [{ text: '안녕', startMs: 0, endMs: 1 }] })).toBe(
      '## 받아쓴 글\n[0:00] 안녕',
    );
  });
});
