import { describe, expect, it } from 'vitest';

import {
  applyTermSpellings,
  buildTermSpellings,
  parseTermSpelling,
  promptTermsForDomains,
  termSpellingOf,
} from '../src';

describe('stt-terms', () => {
  it('공통 영어·약어와 띄어쓰기된 알파벳 발음을 표준 철자로 바꿔요', () => {
    const spellings = buildTermSpellings([], { includeCommon: true });
    expect(
      applyTermSpellings(
        '리액트 네이티브로 에이피아이 붙이고 피디에프를 에스알티로 바꿨어요.',
        spellings,
      ),
    ).toBe('React Native로 API 붙이고 PDF를 SRT로 바꿨어요.');
    expect(applyTermSpellings('에이 피 아이랑 케이 피 아이를 확인해요.', spellings)).toBe(
      'API랑 KPI를 확인해요.',
    );
  });

  it('선택한 전문 분야(개발, 비즈니스, 의료, 공학) 용어를 정확히 바꿔요', () => {
    const dev = buildTermSpellings([], { includeCommon: true, domains: ['dev'] });
    expect(
      applyTermSpellings('도커랑 쿠버네티스에 포스트그레스 올리고 엘엘엠 래그를 붙였어요.', dev),
    ).toBe('Docker랑 Kubernetes에 PostgreSQL 올리고 LLM RAG를 붙였어요.');

    const biz = buildTermSpellings([], { includeCommon: true, domains: ['business'] });
    expect(applyTermSpellings('에비타와 엠에이유를 보고 피이알 기준으로 정리해요.', biz)).toBe(
      'EBITDA와 MAU를 보고 PER 기준으로 정리해요.',
    );

    const med = buildTermSpellings([], { includeCommon: true, domains: ['medical'] });
    expect(applyTermSpellings('엠알엔에이 검사와 엠알아이 결과를 피씨알로 확인해요.', med)).toBe(
      'mRNA 검사와 MRI 결과를 PCR로 확인해요.',
    );

    const eng = buildTermSpellings([], { includeCommon: true, domains: ['engineering'] });
    expect(applyTermSpellings('아이오티 보드 피씨비에 에프피지에이와 라이다를 붙여요.', eng)).toBe(
      'IoT 보드 PCB에 FPGA와 LiDAR를 붙여요.',
    );
  });

  it('사용자 내 단어(발음=표기)가 기본 사전보다 우선해요', () => {
    expect(parseTermSpelling('쿠버=Kubernetes')).toEqual({
      sound: '쿠버',
      spelling: 'Kubernetes',
    });
    expect(termSpellingOf('쿠버 -> Kubernetes')).toBe('Kubernetes');

    const spellings = buildTermSpellings(['쿠버=Kubernetes', '클로드=Claude 4'], {
      includeCommon: true,
    });
    expect(applyTermSpellings('쿠버 위에서 클로드 호출했어요.', spellings)).toBe(
      'Kubernetes 위에서 Claude 4 호출했어요.',
    );
  });

  it('분야별 프롬프트 대표 용어를 중복 없이 돌려줘요', () => {
    const terms = promptTermsForDomains(['dev', 'business']);
    expect(terms).toContain('Kubernetes');
    expect(terms).toContain('EBITDA');
    expect(new Set(terms).size).toBe(terms.length);
  });

  it('한글 자모 발음이 비슷한 뭉개진 전문용어와 띄어쓰기 쪼개짐을 보정해요', () => {
    const spellings = buildTermSpellings(['오르카짱'], {
      includeCommon: true,
      domains: ['dev'],
    });
    expect(
      applyTermSpellings(
        '리엑트로 수파 베이스랑 구버네티스에서 타이프스크립트 쓰고 오르카 짱 정리했어요.',
        spellings,
      ),
    ).toBe('React로 Supabase랑 Kubernetes에서 TypeScript 쓰고 오르카짱 정리했어요.');

    // 일반 한국어 단어는 오교정하지 않아요.
    expect(
      applyTermSpellings('오늘 회의에서 자료를 깔끔하게 정리하고 공유했어요.', spellings),
    ).toBe('오늘 회의에서 자료를 깔끔하게 정리하고 공유했어요.');
  });
});
