import { describe, expect, it } from 'vitest';

import { meetingTranscript, parseMeetingSummary } from '../src';

const lines = Array.from({ length: 10 }, (_, i) => ({
  text: `${i}번째 말이에요.`,
  startMs: i * 10_000,
  endMs: i * 10_000 + 5_000,
  speaker: i % 2,
}));

describe('회의 정리', () => {
  it('대화를 시각·화자 이름이 붙은 줄로', () => {
    expect(meetingTranscript(lines.slice(0, 2), { 0: '김지수' })).toBe(
      '[0:00] 김지수: 0번째 말이에요.\n[0:10] 화자 2: 1번째 말이에요.',
    );
  });

  it('길면 앞뒤를 남기고 가운데를 줄여요', () => {
    const out = meetingTranscript(lines, undefined, 100);
    expect(out.length).toBeLessThanOrEqual(130);
    expect(out).toContain('[0:00] 화자 1: 0번째');
    expect(out).toContain('[1:30] 화자 2: 9번째');
    expect(out).toMatch(/가운데 \d+줄 줄임/);
  });

  it('AI 답을 읽고 틀린 칸은 버려요', () => {
    expect(
      parseMeetingSummary(
        '```json\n{"overview":" 배포  일정을 맞췄어요. ","decisions":["금요일 배포", 3, ""],"actions":[{"task":"릴리스 노트 쓰기","owner":"김지수","due":""},{"owner":"x"},"y"]}\n```',
      ),
    ).toEqual({
      overview: '배포 일정을 맞췄어요.',
      decisions: ['금요일 배포'],
      actions: [{ task: '릴리스 노트 쓰기', owner: '김지수' }],
    });
  });

  it('못 읽거나 비었으면 null', () => {
    expect(parseMeetingSummary('not json')).toBeNull();
    expect(parseMeetingSummary({ overview: '', decisions: [], actions: [] })).toBeNull();
    expect(parseMeetingSummary(null)).toBeNull();
  });
});
