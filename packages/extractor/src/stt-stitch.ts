// 온디바이스 받아쓰기 조각 이어 붙이기·한국어 후처리·개인 단어 사전 추출. (담당: B)
// 네이티브 모듈 없이 순수 문자열로 동작해 Vitest로 바로 검증할 수 있어요.
import { wordsFromEventTitles } from './quick-event';
import { stripUnreadable } from './stt-script';

/** 자막/음향 표시 잡음([음악], (박수), ♪ 등) */
const SOUND_TAGS =
  /(?:\[[^\]]{1,16}\]|\((?:음악|박수|웃음|환호|한숨|기침|소음|배경음악)\)|[♪♬♩♫]+)/gu;

/** 한글·영문·숫자가 하나라도 있는지. 다 지우고 부호만 남으면 쓸 말이 없어요. */
const HAS_WORD = /[0-9A-Za-z가-힣ㄱ-ㆎ]/;

/**
 * SenseVoice·Whisper가 낸 한국어 문장의 사소한 기호·공백 어긋남을 정리해요.
 * 실제 단어와 숫자는 바꾸지 않고, 깨진 글자(�)·이모지·다른 언어 글자, 부호 앞 불필요한 공백과
 * 음향 꼬리표만 다듬어요. 다듬고 나서 쓸 말이 없으면 빈 글이에요.
 */
export function cleanSpokenKorean(text: string): string {
  const cleaned = stripUnreadable(text)
    .replace(SOUND_TAGS, ' ')
    .replace(/\s+([.,?!%])/g, '$1')
    .replace(/([.,?!])\1{2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return HAS_WORD.test(cleaned) ? cleaned : '';
}

const STRIP_PUNCT = /[.,?!~…'"()[\]{}:;·-]/g;

/** 단어 비교용 정규화(부호 제거·소문자 통일) */
function normWord(word: string): string {
  return word.replace(STRIP_PUNCT, '').toLowerCase();
}

/**
 * 조각 경계(0.45초 겹침) 때문에 앞 조각 끝과 이번 조각 앞이 겹치면 중복 앞부분을 잘라내요.
 * 예: previous = "다음 주 화요일에 회의하자", current = "화요일에 회의하자 그리고 자료 준비"
 *  -> "그리고 자료 준비"
 * 짧은 맞장구("네", "좋아요")는 실제 반복 발화가 많아 겹침 제거에서 제외해요.
 */
export function dedupeBoundaryOverlap(previous: string, current: string): string {
  const prevClean = previous.trim();
  const currClean = current.trim();
  if (!prevClean || !currClean) return currClean;

  const prevWords = prevClean.split(/\s+/);
  const currWords = currClean.split(/\s+/);
  const prevNorm = prevWords.map(normWord);
  const currNorm = currWords.map(normWord);

  // 최대 8단어까지 긴 겹침부터 확인해요.
  const maxOverlap = Math.min(8, prevWords.length, currWords.length);
  for (let len = maxOverlap; len >= 1; len -= 1) {
    let matched = true;
    let totalChars = 0;
    for (let i = 0; i < len; i += 1) {
      const a = prevNorm[prevNorm.length - len + i]!;
      const b = currNorm[i]!;
      if (!a || a !== b) {
        matched = false;
        break;
      }
      totalChars += a.length;
    }
    if (!matched) continue;
    // 1단어만 겹칠 때는 4글자 이상일 때만 경계 중복으로 봐요("네", "그리고" 오탐 방지).
    if (len === 1 && totalChars < 4) continue;
    return currWords.slice(len).join(' ').trim();
  }

  // 띄어쓰기가 다르게 끊긴 한국어 경계 겹침(공백 제거 기준 4~18글자)도 한 번 더 확인해요.
  const prevCompact = prevNorm.join('');
  const currCompact = currNorm.join('');
  const maxChars = Math.min(18, prevCompact.length, currCompact.length);
  for (let charLen = maxChars; charLen >= 4; charLen -= 1) {
    const suffix = prevCompact.slice(-charLen);
    if (!currCompact.startsWith(suffix)) continue;
    // currWords에서 charLen 글자만큼 소비한 지점이 정확히 단어 경계일 때만 잘라요.
    let consumed = 0;
    for (let w = 0; w < currNorm.length; w += 1) {
      consumed += currNorm[w]!.length;
      if (consumed === charLen) {
        return currWords
          .slice(w + 1)
          .join(' ')
          .trim();
      }
      if (consumed > charLen) break;
    }
  }

  return currClean;
}

export interface PersonalVocabularyInput {
  /** 녹음 시각 전후 캘린더 일정 제목(가장 먼저 힌트로 넣어요) */
  eventTitles?: readonly string[];
  /** 사람 카드 이름(가장 오인식이 잦아 최우선으로 넣어요) */
  personNames?: readonly string[];
  /** 태그 및 카테고리 이름 */
  tagNames?: readonly string[];
  /** 최근 문서 제목(프로젝트·주제 키워드 추출) */
  docTitles?: readonly string[];
  /** 메모를 일정으로 정리할 때 남긴 주제와 키워드(AI 초안의 육하원칙 칸) */
  keywords?: readonly string[];
}

export interface NearbyEventCandidate {
  title: string;
  startAt?: string;
  endAt?: string;
  allDay?: boolean;
}

const DEFAULT_NEARBY_WINDOW_MS = 90 * 60_000;

/**
 * 기준 시각(nowMs)에 진행 중이거나 전후 windowMs 안에 있는 일정 제목을 가까운 순으로 골라요.
 * 녹음 직전/진행 중 회의 제목을 STT 프롬프트와 AI 후보정 문맥에 자동 주입할 때 써요.
 */
export function pickNearbyEventTitles(
  events: readonly NearbyEventCandidate[],
  nowMs: number,
  windowMs = DEFAULT_NEARBY_WINDOW_MS,
  limit = 5,
): string[] {
  const scored: { title: string; priority: number; distance: number }[] = [];
  const nowDay = new Date(nowMs);
  const startOfDay = new Date(nowDay.getFullYear(), nowDay.getMonth(), nowDay.getDate()).getTime();
  const endOfDay = startOfDay + 24 * 60 * 60_000;

  for (const ev of events) {
    const title = ev.title.trim();
    if (!title || !ev.startAt) continue;
    const startMs = Date.parse(ev.startAt);
    if (!Number.isFinite(startMs)) continue;
    const parsedEnd = ev.endAt ? Date.parse(ev.endAt) : NaN;
    const endMs =
      Number.isFinite(parsedEnd) && parsedEnd >= startMs ? parsedEnd : startMs + 60 * 60_000;

    if (ev.allDay) {
      if (startMs < endOfDay && endMs >= startOfDay) {
        scored.push({ title, priority: 2, distance: Math.abs(nowMs - startMs) });
      }
      continue;
    }

    if (nowMs >= startMs && nowMs <= endMs) {
      scored.push({ title, priority: 0, distance: nowMs - startMs });
      continue;
    }

    const distance = nowMs < startMs ? startMs - nowMs : nowMs - endMs;
    if (distance <= windowMs) {
      scored.push({ title, priority: 1, distance });
    }
  }

  scored.sort((a, b) => a.priority - b.priority || a.distance - b.distance);

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of scored) {
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item.title);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * 지금 녹음하는 일정 하나를 골라요. 진행 중인 일정(나중에 시작한 것 먼저), 없으면 leadMs 안에 시작할 일정.
 * 종일 일정은 회의가 아니라서 빼요. 노트 제목과 "이 일정으로 기록해요" 칸에 써요.
 */
export function pickCurrentEventTitle(
  events: readonly NearbyEventCandidate[],
  nowMs: number,
  leadMs = 15 * 60_000,
): string | undefined {
  let live: { title: string; start: number } | undefined;
  let soon: { title: string; start: number } | undefined;
  for (const ev of events) {
    const title = ev.title.trim();
    if (!title || !ev.startAt || ev.allDay) continue;
    const start = Date.parse(ev.startAt);
    if (!Number.isFinite(start)) continue;
    const parsedEnd = ev.endAt ? Date.parse(ev.endAt) : NaN;
    const end = Number.isFinite(parsedEnd) && parsedEnd > start ? parsedEnd : start + 60 * 60_000;
    if (nowMs >= start && nowMs < end) {
      if (!live || start > live.start) live = { title, start };
    } else if (start > nowMs && start - nowMs <= leadMs) {
      if (!soon || start < soon.start) soon = { title, start };
    }
  }
  return (live ?? soon)?.title;
}

const GENERIC_DOC_WORDS = new Set([
  '업무일지',
  '회의록',
  '학습일지',
  '블로그',
  '연구논문',
  '문서',
  '메모',
  '정리',
  '요약',
  '오늘',
  '내일',
  '주간',
  '월간',
  '일지',
  '노트',
]);

/**
 * 사용자의 진행 중 일정·사람 카드·태그·최근 문서 제목에서 받아쓰기 힌트 단어 목록을 뽑아요.
 * 중복과 너무 짧거나 일반적인 양식 이름은 걸러내고, 일정 제목과 고유명사(사람 이름)를 앞쪽에 배치해요.
 */
export function extractPersonalVocabulary(input: PersonalVocabularyInput): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (raw: string) => {
    const word = raw
      .replace(/^#/, '')
      .replace(/[()[\]{}.,?!:/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (word.length < 2 || word.length > 15) return;
    if (/^\d+(?:\s*[-/.]\s*\d+)*$/.test(word)) return;
    if (GENERIC_DOC_WORDS.has(word)) return;
    const key = word.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(word);
  };

  // 일정 제목은 메모 파서로 사람과 장소를 먼저 떼요. "김 과장이랑 미팅" → "김 과장", "미팅"
  const fromEvents = wordsFromEventTitles(input.eventTitles ?? []);
  for (const name of fromEvents.people) add(name);
  for (const place of fromEvents.places) add(place);
  for (const title of fromEvents.titles) {
    for (const token of title.split(/[\s,/:|()-]+/)) {
      if (token.length >= 2) add(token);
    }
  }
  for (const name of input.personNames ?? []) add(name);
  for (const tag of input.tagNames ?? []) add(tag);
  for (const word of input.keywords ?? []) add(word);
  for (const title of input.docTitles ?? []) {
    for (const token of title.split(/[\s,/:|()-]+/)) {
      if (token.length >= 2) add(token);
    }
  }

  return out;
}

const CORRECTION_STOPWORDS = new Set([
  ...GENERIC_DOC_WORDS,
  '그리고',
  '그래서',
  '하지만',
  '그런데',
  '그러면',
  '그러나',
  '그래도',
  '또한',
  '또는',
  '혹은',
  '아니면',
  '지금',
  '여기',
  '거기',
  '저기',
  '이거',
  '그거',
  '저거',
  '이것',
  '그것',
  '저것',
  '우리',
  '저희',
  '제가',
  '내가',
  '그냥',
  '일단',
  '약간',
  '조금',
  '많이',
  '매우',
  '너무',
  '진짜',
  '정말',
  '다시',
  '바로',
  '같이',
  '함께',
  '먼저',
  '나중',
  '다음',
  '이번',
  '지난',
  '어제',
  '모레',
  '오전',
  '오후',
  '시간',
  '회의',
  '진행',
  '확인',
  '공유',
  '준비',
  '완료',
  '시작',
  '부분',
  '내용',
  '정도',
  '관련',
  '기준',
  '문제',
  '생각',
  '얘기',
  '이야기',
  '말씀',
  '때문',
  '경우',
  '사람',
  '분들',
  '님들',
  '님이',
  '님은',
  '님을',
  '님의',
  '님께',
  '님도',
  '님만',
  '님과',
  '님이랑',
]);

/** 용언 어미·서술어로 끝나는 토큰은 고유명사 후보에서 제외해요. */
const PREDICATE_ENDING =
  /(?:합니다|입니다|됩니다|습니다|ㅂ니다|했어요|할게요|하세요|주세요|보세요|갈게요|올게요|볼게요|있어요|없어요|같아요|됐어요|이에요|예요|해요|네요|군요|거든요|잖아요|했어|었어|았어|할래|하자|하죠|하고|해서|하면|하니|해야|하는|했던|되는|된|적인)$/;

/** 2글자 이상 명확한 한국어 조사·호칭 꼬리 */
const LONG_KO_PARTICLE =
  /(?:에서는|에서도|으로는|으로도|에게서|한테서|에게는|에게도|님이랑|에서|으로|에게|한테|부터|까지|처럼|만큼|보다|하고|이랑|님은|님이|님을|님의|님께|님도|님만|님과)$/;

/** 한글 3글자 이름(김지은 등)을 건드리지 않으면서 안전하게 떼는 1글자 조사 */
const SAFE_SHORT_PARTICLE = /[을를에의랑님]$/;
const FOUR_PLUS_PARTICLE = /[은는이가을를에의로도만와과랑님]$/;

function stripKoreanParticle(raw: string): string {
  const token = raw.replace(/^[.,?!~…'"()[\]{}:;·#]+|[.,?!~…'"()[\]{}:;·]+$/g, '').trim();
  if (!token) return '';
  // 영문/숫자 뒤에 붙은 한국어 조사(예: API를, PR은, Expo에서)는 안전하게 떼어요.
  const latinWithKo = token.match(/^([A-Za-z][A-Za-z0-9.+-]*)[가-힣]+$/);
  if (latinWithKo) {
    const tail = token.slice(latinWithKo[1]!.length);
    if (LONG_KO_PARTICLE.test(tail) || /^[은는이가을를에의로도만와과랑님]$/.test(tail)) {
      return latinWithKo[1]!;
    }
  }
  if (/^[가-힣]+$/.test(token)) {
    const longMatch = token.match(LONG_KO_PARTICLE);
    if (longMatch && token.length - longMatch[0].length >= 2) {
      return token.slice(0, -longMatch[0].length);
    }
    if (token.length >= 4 && FOUR_PLUS_PARTICLE.test(token)) {
      return token.slice(0, -1);
    }
    if (token.length === 3 && SAFE_SHORT_PARTICLE.test(token)) {
      return token.slice(0, -1);
    }
  }
  return token;
}

function isLearnCandidate(word: string): boolean {
  if (word.length < 2 || word.length > 20) return false;
  if (/^\d+(?:[.,:/-]\d+)*$/.test(word)) return false;
  if (/^\d+(?:시|분|초|일|월|년|개|명|원|회|차|층|번)$/.test(word)) return false;
  const lower = word.toLowerCase();
  if (CORRECTION_STOPWORDS.has(lower)) return false;
  if (/^[가-힣]{3}$/.test(word) && FOUR_PLUS_PARTICLE.test(word)) {
    if (CORRECTION_STOPWORDS.has(word.slice(0, -1))) return false;
  }
  if (/^[가-힣]+$/.test(word) && PREDICATE_ENDING.test(word)) return false;
  return true;
}

/**
 * 사용자가 직접 고치거나 AI 문맥 교정으로 바뀐 문장(before -> after)에서
 * 내 단어(MyWords)에 등록할 만한 고유명사·전문용어 후보를 뽑아요.
 * 단순 조사 변경, 용언 어미, 일반 어휘, 이미 등록된 단어는 걸러내요.
 */
export function extractCorrectedWords(
  before: string,
  after: string,
  existing: readonly string[] = [],
  limit = 6,
): string[] {
  const bTokens = before.trim().split(/\s+/).filter(Boolean);
  const aTokens = after.trim().split(/\s+/).filter(Boolean);
  if (aTokens.length === 0) return [];

  const bNorm = bTokens.map(normWord);
  const aNorm = aTokens.map(normWord);

  // LCS로 일치하는 단어를 찾고, 그 사이 바뀐 구간(chunk)만 비교해요.
  const n = bNorm.length;
  const m = aNorm.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        bNorm[i] === aNorm[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const matchedA = new Set<number>();
  const matchedB = new Set<number>();
  let bi = 0;
  let aj = 0;
  while (bi < n && aj < m) {
    if (bNorm[bi] === aNorm[aj]) {
      matchedB.add(bi);
      matchedA.add(aj);
      bi += 1;
      aj += 1;
    } else if (dp[bi + 1]![aj]! >= dp[bi]![aj + 1]!) {
      bi += 1;
    } else {
      aj += 1;
    }
  }

  const beforeStems = new Set<string>();
  for (const t of bTokens) {
    const stem = stripKoreanParticle(t);
    if (stem) beforeStems.add(stem.toLowerCase());
    const nToken = normWord(t);
    if (nToken) beforeStems.add(nToken);
  }

  const seen = new Set<string>();
  for (const w of existing) {
    const clean = w.trim().toLowerCase();
    if (clean) seen.add(clean);
  }

  const out: string[] = [];
  const push = (word: string) => {
    if (out.length >= limit) return;
    if (!isLearnCandidate(word)) return;
    const key = word.toLowerCase();
    if (seen.has(key) || beforeStems.has(key)) return;
    seen.add(key);
    out.push(word);
  };

  // 바뀐 구간을 순서대로 훑으며 1단어 -> 2단어 복합 고유명사(예: 플래넷 -> 플랜 앱)도 잡아요.
  let bCur = 0;
  let aCur = 0;
  while (aCur < m) {
    if (matchedA.has(aCur)) {
      while (bCur < n && !matchedB.has(bCur)) bCur += 1;
      bCur += 1;
      aCur += 1;
      continue;
    }
    const bChunk: string[] = [];
    while (bCur < n && !matchedB.has(bCur)) {
      bChunk.push(bTokens[bCur]!);
      bCur += 1;
    }
    const aChunk: string[] = [];
    while (aCur < m && !matchedA.has(aCur)) {
      aChunk.push(aTokens[aCur]!);
      aCur += 1;
    }

    const bCompact = bChunk.map(normWord).join('');
    const aCompact = aChunk.map(normWord).join('');

    // 예: "플래넷" -> "플랜 앱", "비에스코드" -> "VS Code"
    if (bChunk.length === 1 && aChunk.length === 2 && bCompact !== aCompact) {
      const first = stripKoreanParticle(aChunk[0]!);
      const second = stripKoreanParticle(aChunk[1]!);
      const phrase = `${first} ${second}`.trim();
      const validSecond =
        second.length >= 1 &&
        !CORRECTION_STOPWORDS.has(second.toLowerCase()) &&
        !(second.length >= 2 && /^[가-힣]+$/.test(second) && PREDICATE_ENDING.test(second));
      if (first && isLearnCandidate(first) && validSecond && phrase.length <= 14) {
        push(phrase);
        continue;
      }
    }

    for (const raw of aChunk) {
      const stem = stripKoreanParticle(raw);
      if (!stem) continue;
      // 단순 띄어쓰기 분리("오늘회의" -> "오늘 회의")처럼 이미 같은 글자열이면 영문·복합병합만 남겨요.
      if (bCompact && bCompact === aCompact && aChunk.length > 1 && !/[A-Za-z]/.test(stem)) {
        continue;
      }
      push(stem);
    }
  }

  return out;
}
