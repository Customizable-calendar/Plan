import { describe, expect, it } from 'vitest';

import { realTimeFactor, scoreTranscript, scoringChars } from '../src';

describe('받아쓰기 점수판', () => {
  it('공백과 문장부호는 세지 않는다', () => {
    expect(scoringChars('내일 오후 3시, 회의!')).toEqual(Array.from('내일오후3시회의'));
    expect(scoreTranscript('내일 오후 3시 회의', '내일오후 3시회의.').cer).toBe(0);
  });

  it('바뀐·빠진·더 들어간 글자를 나눠 센다', () => {
    // 정답 8글자: 내일오후세시회의 → "내일 오우 세시 회의요"
    const score = scoreTranscript('내일 오후 세시 회의', '내일 오우 세시 회의요');
    expect(score).toMatchObject({ refChars: 8, substitutions: 1, deletions: 0, insertions: 1 });
    expect(score.cer).toBeCloseTo(2 / 8);

    const missing = scoreTranscript('민수랑 점심', '민수 점심');
    expect(missing).toMatchObject({ substitutions: 0, deletions: 1, insertions: 0 });
  });

  it('정답이 비면 받아쓴 게 없을 때만 0이다', () => {
    expect(scoreTranscript('', '').cer).toBe(0);
    expect(scoreTranscript('', '감사합니다').cer).toBe(1);
  });

  it('없는 말을 지어내면 1을 넘을 수 있다', () => {
    expect(scoreTranscript('네', '네 감사합니다 감사합니다').cer).toBeGreaterThan(1);
  });

  it('긴 글도 계산한다', () => {
    const ref = '오늘 회의에서는 다음 분기 계획을 정했습니다 '.repeat(100);
    const hyp = ref.replace(/분기/g, '분게');
    const score = scoreTranscript(ref, hyp);
    expect(score.substitutions).toBe(100);
    expect(score.cer).toBeCloseTo(100 / score.refChars);
  });

  it('처리 속도는 녹음 길이에 대한 비율이다', () => {
    expect(realTimeFactor(30_000, 60_000)).toBe(0.5);
    expect(realTimeFactor(1000, 0)).toBe(0);
  });
});
