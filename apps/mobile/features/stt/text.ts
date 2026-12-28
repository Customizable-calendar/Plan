import {
  cleanSpokenKorean,
  dedupeBoundaryOverlap,
  type DomainGlossaryId,
  normalizeSpokenNumbers,
  promptTermsForDomains,
} from '@noteapp/extractor';

import { MIXED_EXAMPLE, spellingOf } from './english';

// whisper·SenseVoice가 받아쓴 글을 다듬는 순수 함수들이에요. (담당: B)
// 네이티브 모듈 없이 돌아서 따로 시험해 볼 수 있어요.

/**
 * whisper에 먼저 들려주는 중립 한국어 예시 문장.
 * 특정 가짜 이름 대신 자연스러운 구두점, 숫자·단위 표기(오후 2시, 30%), 회의·메모 말투를 보여 줘서
 * 오인식 환각을 줄이고 숫자를 아라비아 숫자로 적도록 이끌어요.
 */
export const PROMPT =
  '안녕하세요. 오늘 회의를 시작하겠습니다. 다음 주 화요일 오후 2시에 디자인 리뷰를 진행해요. ' +
  '목표 달성률은 30%이고, 금요일까지 발표 자료를 정리해서 공유해 주세요. 질문 있으신가요?';

/** 앞 조각 끝에서 이만큼(글자)을 다음 조각 예시로 넘겨요. */
const TAIL_CHARS = 72;

/** 내 단어 줄 앞말. 이 말로 시작하는 글은 받아쓴 말이 아니라 예시가 그대로 나온 거예요. */
const WORDS_LEAD = '자주 쓰는 말:';
/** 내 단어 줄 길이 한도(글자). whisper 224토큰 한도 안에서 사람 이름·전문용어·태그를 넉넉히 넣어요. */
const WORDS_CHARS = 220;

/**
 * 사용자가 자주 쓰는 말(사람 카드·해시태그·카테고리·문서 제목·선택한 전문 분야 용어)을 예시 한 줄로 만들어요
 * (SimulStreaming의 static prompt 참고). 앞에 둔 말일수록 먼저 넣고, 한도를 넘으면 뒤는 빼요.
 */
export function wordsLine(words: string[], domains: readonly DomainGlossaryId[] = []): string {
  const picked: string[] = [];
  const seen = new Set<string>();
  let length = 0;
  for (const raw of [...words, ...promptTermsForDomains(domains)]) {
    const word = spellingOf(raw).replace(/^#/, '').replace(/[_-]+/g, ' ').trim();
    const key = word.toLowerCase();
    if (word.length < 2 || word.length > 20 || seen.has(key)) continue;
    if (length + word.length + 2 > WORDS_CHARS) break;
    seen.add(key);
    picked.push(word);
    length += word.length + 2;
  }
  return picked.length ? `${WORDS_LEAD} ${picked.join(', ')}.` : '';
}

/**
 * 다음 조각을 받아쓸 때 줄 예시 문장. 앞에서 받아쓴 글 끝을 같이 주면
 * 조각이 바뀌어도 말투·이름·주제가 이어져요. words: 사용자가 자주 쓰는 말(wordsLine)
 */
export function promptFor(
  previous: string[],
  words: string[] = [],
  mixedEnglish = false,
  domains: readonly DomainGlossaryId[] = [],
): string {
  const line = wordsLine(words, domains);
  const joined = previous.slice(-4).join(' ').trim();
  // 예시가 너무 길면 whisper가 앞부분부터 버려요. 그래서 꼭 남길 말을 뒤에 둬요.
  // 영어 섞어 말하거나 전문 분야를 골랐으면 영어·숫자·단위 예시를 함께 줘요.
  const useMixedExample = mixedEnglish || domains.length > 0;
  if (!joined)
    return [PROMPT, useMixedExample ? MIXED_EXAMPLE : '', line].filter(Boolean).join(' ');
  let tail = joined.slice(-TAIL_CHARS);
  if (tail.length < joined.length) {
    // 낱말 중간에서 시작하지 않게 첫 띄어쓰기 뒤부터 써요.
    const space = tail.indexOf(' ');
    if (space >= 0) tail = tail.slice(space + 1);
  }
  return [line, tail].filter(Boolean).join(' ');
}

/** 조용할 때 whisper가 자주 지어내는 말이에요(방송·영상 자막에서 배운 말). */
const MADE_UP =
  /시청해\s?주셔서\s?감사합니다|구독과\s?좋아요|좋아요와\s?구독|알람\s?설정|자막\s?(제공|협찬|번역)|영상\s?편집|다음\s?영상에서\s?(만나요|뵙겠습니다)|(MBC|KBS|SBS|YTN|JTBC)\s?뉴스/;

/** 예시 문장(PROMPT)이 그대로 나온 것도 지어낸 말로 봐요. */
const PROMPT_SENTENCES = PROMPT.split(/(?<=[.?])\s+/).filter((t) => t.length >= 14);

export const isMadeUp = (text: string) =>
  MADE_UP.test(text) || PROMPT_SENTENCES.includes(text) || text.startsWith(WORDS_LEAD);

/**
 * 같은 말이 세 번 넘게 이어지면 한 번만 남겨요.
 * whisper는 잡음이나 끊긴 말에서 "감사합니다. 감사합니다. 감사합니다…"처럼 같은 말을 되풀이해요.
 */
export function squashRepeats(text: string): string {
  return text.replace(/(.{2,40}?)(?:[\s,.!?]*\1){2,}/gu, '$1').trim();
}

/** 미리 받아쓴 문장 하나. endMs: 받아쓴 소리 시작부터 이 문장이 끝나는 곳 */
export interface PreviewSegment {
  text: string;
  endMs: number;
}

/** 소리 끝에서 이만큼 안쪽에서 끝난 문장만 고정해요. 끝에 붙은 문장은 말이 더 이어질 수 있어요. */
const SETTLE_MARGIN_MS = 1500;

/**
 * 미리 받아쓰기에서 고정해도 되는 앞 문장 수예요(LocalAgreement 방식, SimulStreaming 참고).
 * 같은 소리를 두 번 받아써서(previous, current) 앞에서부터 똑같이 나오고,
 * 소리 끝에서 조금 떨어져서 끝난 문장만 세요. 고정한 문장은 다시 받아쓰지 않아요.
 */
export function settledCount(
  previous: PreviewSegment[],
  current: PreviewSegment[],
  windowMs: number,
): number {
  let n = 0;
  while (
    n < current.length &&
    n < previous.length &&
    current[n]!.text === previous[n]!.text &&
    current[n]!.endMs <= windowMs - SETTLE_MARGIN_MS
  )
    n++;
  return n;
}

/** 말소리는 있었는데 문장으로 못 알아들은 곳에 남기는 글. 녹음 원본이 있으면 다시 들어 볼 수 있어요. */
export const UNCLEAR = '(잘 안 들린 말)';

/** 이보다 짧은 말("네", "좋아요")은 앞 문장과 같아도 남겨요. 실제로 두 번 말했을 때가 많아요. */
const SAME_AS_PREVIOUS_MIN = 6;

/** 받아쓴 조각 하나를 다듬어요. 경계 겹침, 음향 잡음, 숫자·단위 표기를 정리하고, 쓸 말이 없으면 빈 글이에요. */
export function cleanSegment(text: string, previous?: string): string {
  const cleaned = normalizeSpokenNumbers(cleanSpokenKorean(squashRepeats(text.trim())));
  if (!cleaned || isMadeUp(cleaned)) return '';
  // 0.45초 경계 겹침으로 앞 조각 끝과 겹치는 단어는 깔끔하게 이어 붙여요.
  const stitched = previous ? dedupeBoundaryOverlap(previous, cleaned) : cleaned;
  if (!stitched || isMadeUp(stitched)) return '';
  if (previous && stitched.length >= SAME_AS_PREVIOUS_MIN && stitched === previous.trim())
    return '';
  return stitched;
}
