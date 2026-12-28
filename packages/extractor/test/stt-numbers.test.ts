import { describe, expect, it } from 'vitest';

import { normalizeSpokenNumbers, parseNativeKoreanNumber, parseSinoKoreanNumber } from '../src';

describe('parseSinoKoreanNumber & parseNativeKoreanNumber', () => {
  it('한자어 수사를 정확히 숫자로 읽어요', () => {
    expect(parseSinoKoreanNumber('영')).toBe(0);
    expect(parseSinoKoreanNumber('삼십')).toBe(30);
    expect(parseSinoKoreanNumber('이백사십')).toBe(240);
    expect(parseSinoKoreanNumber('이천이십육')).toBe(2026);
    expect(parseSinoKoreanNumber('삼백오십만')).toBe(3_500_000);
    expect(parseSinoKoreanNumber('일억 이천만')).toBe(120_000_000);
    expect(parseSinoKoreanNumber('만 이천')).toBe(12_000);
  });

  it('고유어 수사를 정확히 숫자로 읽어요', () => {
    expect(parseNativeKoreanNumber('한')).toBe(1);
    expect(parseNativeKoreanNumber('세')).toBe(3);
    expect(parseNativeKoreanNumber('열두')).toBe(12);
    expect(parseNativeKoreanNumber('스물다섯')).toBe(25);
  });
});

describe('normalizeSpokenNumbers', () => {
  it('퍼센트, 무게, 길이, 부피, 데이터, 주파수, 시간 단위를 표준 기호로 바꿔요', () => {
    expect(normalizeSpokenNumbers('성장률이 삼십 퍼센트 올랐어요.')).toBe('성장률이 30% 올랐어요.');
    expect(normalizeSpokenNumbers('전환율은 3 점 5 프로예요.')).toBe('전환율은 3.5%예요.');
    expect(normalizeSpokenNumbers('약은 오백 밀리그램 먹고 물 이백 밀리리터 마셔요.')).toBe(
      '약은 500mg 먹고 물 200mL 마셔요.',
    );
    expect(
      normalizeSpokenNumbers('파일 크기가 이 점 오 기가바이트고 메모리는 이백사십 메가예요.'),
    ).toBe('파일 크기가 2.5GB고 메모리는 240MB예요.');
    expect(normalizeSpokenNumbers('응답 속도는 오백 밀리초, 샘플링은 십육 킬로헤르츠예요.')).toBe(
      '응답 속도는 500ms, 샘플링은 16kHz예요.',
    );
    expect(normalizeSpokenNumbers('길이는 이십오 센티미터, 거리는 백이십 킬로미터예요.')).toBe(
      '길이는 25cm, 거리는 120km예요.',
    );
    expect(normalizeSpokenNumbers('체온이 삼십육 점 오 도고 오차는 영 점 영 오예요.')).toBe(
      '체온이 36.5도고 오차는 0.05예요.',
    );
  });

  it('금액, 연도, 날짜, 시각, 수량을 읽기 좋게 바꿔요', () => {
    expect(normalizeSpokenNumbers('예산은 삼백오십만 원, 추가비는 만 이천 원이에요.')).toBe(
      '예산은 350만 원, 추가비는 12,000원이에요.',
    );
    expect(normalizeSpokenNumbers('매출은 일억 이천만 원, 구독료는 이십 달러예요.')).toBe(
      '매출은 1억 2,000만 원, 구독료는 20달러예요.',
    );
    expect(normalizeSpokenNumbers('이천이십육 년 십이 월 이십팔 일 오후 세 시 반에 만나요.')).toBe(
      '2026년 12월 28일 오후 3시 30분에 만나요.',
    );
    expect(normalizeSpokenNumbers('회의는 두 시간 동안 십오 분 쉬고 이십 명 참석해요.')).toBe(
      '회의는 2시간 동안 15분 쉬고 20명 참석해요.',
    );
  });

  it('일반 한국어 낱말과 관용 표현은 절대 오변환하지 않아요', () => {
    const safe = [
      '일부 기능만 먼저 확인해 봐요.',
      '일반적으로 사과와 삼겹살은 오후에 먹어요.',
      '한 번만 다시 확인하고 이유를 알려 주세요.',
      '백화점에서 천국 같은 시간을 보냈어요.',
      '이분은 우리 팀의 일원이자 제일 중요한 분이에요.',
      '새 프로그램과 프로그래밍 강의를 준비했어요.',
    ];
    for (const sentence of safe) {
      expect(normalizeSpokenNumbers(sentence)).toBe(sentence);
    }
  });
});
