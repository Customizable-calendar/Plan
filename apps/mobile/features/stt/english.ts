import {
  applyTermSpellings,
  buildTermSpellings,
  type DomainGlossaryId,
  parseTermSpelling,
  type TermSpellings,
  termSpellingOf,
} from '@noteapp/extractor';

// 한국어 사이에 섞어 말한 영어와 전문용어. (담당: B)
// - 공통 영어·약어(API, PDF, React, KPI 등)와 사용자가 고른 전문 분야(개발, 비즈니스, 의료, 공학) 용어,
//   그리고 내 단어("쿠버=Kubernetes")를 표준 철자로 바꿔요.
// - 네이티브 모듈 없이 도는 순수 함수예요.

export type Spellings = TermSpellings;

/** 내 단어에서 "리액트=React", "리액트→React" 같은 줄을 찾아요. 앞이 소리, 뒤가 철자예요. */
export const parseSpelling = parseTermSpelling;

/** 내 단어를 받아쓰기 예시에 넣을 모양으로: "리액트=React" → "React" */
export const spellingOf = termSpellingOf;

/**
 * 바꿀 목록. 내 단어가 선택한 분야 용어팩과 기본 목록보다 앞서요.
 * 공통 영어·약어는 기본으로 켜 두고, mixedEnglish 또는 선택한 분야가 있으면 더 넓게 적용해요.
 */
export function spellingsFor(
  words: readonly string[],
  mixedEnglish: boolean,
  domains: readonly DomainGlossaryId[] = [],
): Spellings {
  return buildTermSpellings(words, {
    includeCommon: true,
    domains: mixedEnglish && domains.length === 0 ? ['dev'] : domains,
  });
}

/** 영어 철자와 숫자·단위가 자연스럽게 섞인 예시. whisper가 영어와 숫자를 그대로 적게 해요. */
export const MIXED_EXAMPLE =
  'React 화면이랑 API 응답 속도 250ms, 파일 크기 2.5GB 정리해서 GitHub에 PR 올렸어요.';

/** 한글 소리로 적힌 영어·전문용어를 표준 철자로 바꿔요. "리액트로 만들었어" → "React로 만들었어" */
export const spellEnglish = applyTermSpellings;
