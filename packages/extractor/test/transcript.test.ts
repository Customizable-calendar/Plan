import { describe, expect, it } from 'vitest';

import {
  assignSpeakers,
  clockOf,
  mergeSpeakerIds,
  mergeSpeakerNames,
  mergeSpeakerTurnWindows,
  speakerLabel,
  timedLines,
  toSpeakerText,
  toSrt,
  toTimedText,
} from '../src';

describe('받아쓴 글을 시각 붙은 줄로', () => {
  it('덩어리 안 문장을 나누고 시간을 글자 수로 나눈다', () => {
    const lines = timedLines([
      { text: '회의 시작하겠습니다 오늘은 발표 준비예요', startMs: 0, endMs: 4000 },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['회의 시작하겠습니다.', '오늘은 발표 준비예요.']);
    expect(lines[0]!.startMs).toBe(0);
    expect(lines[0]!.endMs).toBeGreaterThan(1500);
    expect(lines[0]!.endMs).toBeLessThan(2500);
    expect(lines[1]!.endMs).toBe(4000);
  });

  it('문장이 안 끝난 덩어리는 다음 덩어리와 붙인다', () => {
    const lines = timedLines([
      { text: '다음 주 화요일 오후 2시에', startMs: 0, endMs: 2000 },
      { text: '디자인 리뷰를 해요', startMs: 2100, endMs: 4000 },
    ]);
    expect(lines).toEqual([
      { text: '다음 주 화요일 오후 2시에 디자인 리뷰를 해요.', startMs: 0, endMs: 4000 },
    ]);
  });

  it('오래 쉬었으면 문장이 안 끝나도 나눈다', () => {
    const lines = timedLines([
      { text: '그러니까 이건', startMs: 0, endMs: 1000 },
      { text: '나중에 정해요', startMs: 3000, endMs: 4000 },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['그러니까 이건', '나중에 정해요.']);
  });

  it('7초가 넘으면 나눈다', () => {
    const lines = timedLines([
      { text: '첫 번째 이야기를 하고 있고', startMs: 0, endMs: 5000 },
      { text: '두 번째 이야기를 이어서 하고', startMs: 5000, endMs: 10000 },
    ]);
    expect(lines).toHaveLength(2);
  });

  it('빈 글은 줄이 없다', () => {
    expect(timedLines([{ text: '  ', startMs: 0, endMs: 1000 }])).toEqual([]);
  });
});

describe('내보내기', () => {
  const lines = [
    { text: '회의를 시작할게요.', startMs: 5200, endMs: 7000 },
    { text: '질문 있나요?', startMs: 3_723_456, endMs: 3_723_600 },
  ];

  it('시각 붙은 글', () => {
    expect(toTimedText(lines)).toBe('[0:05] 회의를 시작할게요.\n[1:02:03] 질문 있나요?');
    expect(clockOf(63_000)).toBe('1:03');
  });

  it('SRT: 번호, 시각, 최소 0.5초', () => {
    expect(toSrt(lines)).toBe(
      '1\n00:00:05,200 --> 00:00:07,000\n회의를 시작할게요.\n\n' +
        '2\n01:02:03,456 --> 01:02:03,956\n질문 있나요?\n',
    );
  });
});

describe('화자 구분', () => {
  const segments = [
    { text: '회의 시작할게요', startMs: 0, endMs: 2000 },
    { text: '네 좋아요', startMs: 2200, endMs: 3000 },
    { text: '그럼 첫 안건부터 봐요', startMs: 3200, endMs: 5000 },
  ];
  const turns = [
    { startMs: 0, endMs: 2100, speaker: 3 },
    { startMs: 2100, endMs: 3100, speaker: 1 },
    { startMs: 3100, endMs: 5000, speaker: 3 },
  ];

  it('가장 오래 겹치는 사람을 붙이고 처음 말한 순서로 번호를 매긴다', () => {
    expect(assignSpeakers(segments, turns).map((s) => s.speaker)).toEqual([0, 1, 0]);
  });

  it('겹치는 사람이 없으면 제일 가까운 사람', () => {
    const far = [{ text: '음', startMs: 6000, endMs: 6500 }];
    expect(assignSpeakers(far, turns)[0]!.speaker).toBe(0);
  });

  it('구간이 없으면 그대로', () => {
    expect(assignSpeakers(segments, [])).toEqual(segments);
  });

  it('사람이 바뀌면 줄을 나누고 이름을 붙인다', () => {
    const lines = timedLines([
      { text: '다음 주 화요일에', startMs: 0, endMs: 1000, speaker: 0 },
      { text: '네 알겠어요', startMs: 1100, endMs: 2000, speaker: 1 },
    ]);
    expect(lines.map((l) => [l.text, l.speaker])).toEqual([
      ['다음 주 화요일에', 0],
      ['네 알겠어요.', 1],
    ]);
    expect(toTimedText(lines)).toBe('[0:00] 화자 1: 다음 주 화요일에\n[0:01] 화자 2: 네 알겠어요.');
    expect(toSrt(lines)).toContain('화자 2: 네 알겠어요.');
  });

  it('같은 사람이 이어 말하면 한 줄로', () => {
    const lines = [
      { text: '첫 문장이에요.', startMs: 0, endMs: 1000, speaker: 0 },
      { text: '둘째 문장이에요.', startMs: 1000, endMs: 2000, speaker: 0 },
      { text: '네.', startMs: 2000, endMs: 2500, speaker: 1 },
    ];
    expect(toSpeakerText(lines)).toBe('화자 1: 첫 문장이에요. 둘째 문장이에요.\n화자 2: 네.');
  });
});

describe('화자 이름', () => {
  const lines = [
    { text: '시작할게요.', startMs: 0, endMs: 1000, speaker: 0 },
    { text: '네 좋아요.', startMs: 1200, endMs: 2000, speaker: 1 },
  ];

  it('붙인 이름이 있으면 그 이름, 없으면 화자 번호', () => {
    expect(speakerLabel(0, { 0: '민성' })).toBe('민성');
    expect(speakerLabel(1, { 0: '민성' })).toBe('화자 2');
    expect(speakerLabel(1, { 1: '  ' })).toBe('화자 2');
  });

  it('내보내기에도 이름을 쓴다', () => {
    const names = { 0: '민성' };
    expect(toSpeakerText(lines, names)).toBe('민성: 시작할게요.\n화자 2: 네 좋아요.');
    expect(toTimedText(lines, names)).toBe('[0:00] 민성: 시작할게요.\n[0:01] 화자 2: 네 좋아요.');
    expect(toSrt(lines, names)).toContain('민성: 시작할게요.');
  });

  it('같은 사람으로 합치면 구간과 이름표가 정리된다', () => {
    const segs = [
      { text: '하나', startMs: 0, endMs: 1000, speaker: 0 },
      { text: '둘', startMs: 1000, endMs: 2000, speaker: 1 },
      { text: '셋', startMs: 2000, endMs: 3000, speaker: 2 },
    ];
    expect(mergeSpeakerIds(segs, 2, 0).map((s) => s.speaker)).toEqual([0, 1, 0]);
    expect(mergeSpeakerNames({ 0: '민성', 2: '민성2' }, 2, 0)).toEqual({ 0: '민성' });
    expect(mergeSpeakerNames({ 2: '서현' }, 2, 0)).toEqual({ 0: '서현' });
  });
});

describe('긴 녹음 겹침 창 화자 이어 붙이기', () => {
  it('겹치는 구간에서 뒤바뀐 로컬 화자 번호를 같은 전역 화자로 맞춘다', () => {
    // 첫 창: 0~100초, 두 번째 창: 80~180초 (20초 겹침, 창 안 로컬 번호는 0과 1이 뒤바뀜)
    const merged = mergeSpeakerTurnWindows([
      {
        offsetMs: 0,
        turns: [
          { startMs: 0, endMs: 50_000, speaker: 0 },
          { startMs: 50_000, endMs: 90_000, speaker: 1 },
          { startMs: 90_000, endMs: 100_000, speaker: 0 },
        ],
      },
      {
        offsetMs: 80_000,
        turns: [
          { startMs: 0, endMs: 10_000, speaker: 0 }, // 전역 80~90초 -> 첫 창 speaker 1과 일치
          { startMs: 10_000, endMs: 50_000, speaker: 1 }, // 전역 90~130초 -> 첫 창 speaker 0과 일치
          { startMs: 50_000, endMs: 80_000, speaker: 2 }, // 새 화자 -> 전역 speaker 2
        ],
      },
    ]);
    expect(merged).toEqual([
      { startMs: 0, endMs: 50_000, speaker: 0 },
      { startMs: 50_000, endMs: 90_000, speaker: 1 },
      { startMs: 90_000, endMs: 130_000, speaker: 0 },
      { startMs: 130_000, endMs: 160_000, speaker: 2 },
    ]);
  });

  it('빈 창은 건너뛰고 단일 창은 등장 순서대로 번호를 매긴다', () => {
    expect(mergeSpeakerTurnWindows([])).toEqual([]);
    expect(
      mergeSpeakerTurnWindows([
        { offsetMs: 0, turns: [] },
        {
          offsetMs: 10_000,
          turns: [
            { startMs: 0, endMs: 2000, speaker: 5 },
            { startMs: 2000, endMs: 4000, speaker: 2 },
          ],
        },
      ]),
    ).toEqual([
      { startMs: 10_000, endMs: 12_000, speaker: 0 },
      { startMs: 12_000, endMs: 14_000, speaker: 1 },
    ]);
  });
});
