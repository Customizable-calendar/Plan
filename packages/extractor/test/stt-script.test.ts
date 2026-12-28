import { describe, expect, it } from 'vitest';

import { cleanSpokenKorean, foreignScriptRatio, isWrongLanguage, stripUnreadable } from '../src';

describe('깨진 글자와 다른 언어 글자', () => {
  it('whisper 조각 경계에서 깨진 글자(U+FFFD)와 보이지 않는 글자를 지운다', () => {
    const broken = String.fromCharCode(0xfffd);
    const zeroWidth = String.fromCharCode(0x200b);
    const bom = String.fromCharCode(0xfeff);
    const bell = String.fromCharCode(0x07);
    expect(cleanSpokenKorean(`오늘 회의는 ${broken}${broken} 세 시에 시작해요`)).toBe(
      '오늘 회의는 세 시에 시작해요',
    );
    expect(cleanSpokenKorean(`다음${zeroWidth} 주${bom} 화요일${bell}`)).toBe('다음 주 화요일');
  });

  it('이모지와 음악 기호를 지운다', () => {
    expect(cleanSpokenKorean('좋아요 😊 다음 안건이요 🎵')).toBe('좋아요 다음 안건이요');
  });

  it('한국어 사이에 섞인 다른 언어 글자를 지운다', () => {
    expect(cleanSpokenKorean('내일 发布会 준비하기')).toBe('내일 준비하기');
  });

  it('다른 언어로만 나온 조각은 빈 글이다', () => {
    expect(cleanSpokenKorean('明天下午三点开会。')).toBe('');
    expect(cleanSpokenKorean('ありがとうございます')).toBe('');
    expect(cleanSpokenKorean('Спасибо!')).toBe('');
  });

  it('한글·영문·숫자·문장부호는 그대로 둔다', () => {
    const text = 'API 배포는 3월 2일, 오후 2시 30%까지요!';
    expect(stripUnreadable(text)).toBe(text);
    expect(cleanSpokenKorean(text)).toBe(text);
  });

  it('다른 언어로 잘못 받아쓴 조각을 알아낸다', () => {
    expect(isWrongLanguage('明天下午三点开会')).toBe(true);
    expect(isWrongLanguage('今日はいい天気ですね')).toBe(true);
    expect(isWrongLanguage('Let me check the API docs')).toBe(false);
    expect(isWrongLanguage('오늘 회의 시작할게요')).toBe(false);
    // 한자 한두 글자가 드물게 섞인 건 다시 받아쓰지 않아요.
    expect(isWrongLanguage('이번 韓國 출장 일정을 정리해요')).toBe(false);
    expect(foreignScriptRatio('')).toBe(0);
  });
});
