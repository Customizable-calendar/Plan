// 온디바이스 받아쓰기 조각 이어 붙이기·한국어 후처리·개인 단어 사전 추출. (담당: B)
// 네이티브 모듈 없이 순수 문자열로 동작해 Vitest로 바로 검증할 수 있어요.

/** 자막/음향 표시 잡음([음악], (박수), ♪ 등) */
const SOUND_TAGS =
  /(?:\[[^\]]{1,16}\]|\((?:음악|박수|웃음|환호|한숨|기침|소음|배경음악)\)|[♪♬♩♫]+)/gu;

/**
 * SenseVoice·Whisper가 낸 한국어 문장의 사소한 기호·공백 어긋남을 정리해요.
 * 실제 단어와 숫자는 바꾸지 않고, 부호 앞 불필요한 공백과 음향 꼬리표만 깔끔하게 다듬어요.
 */
export function cleanSpokenKorean(text: string): string {
  return text
    .replace(SOUND_TAGS, ' ')
    .replace(/\s+([.,?!%])/g, '$1')
    .replace(/([.,?!])\1{2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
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

  for (const title of input.eventTitles ?? []) {
    for (const token of title.split(/[\s,/:|()-]+/)) {
      if (token.length >= 2) add(token);
    }
  }
  for (const name of input.personNames ?? []) add(name);
  for (const tag of input.tagNames ?? []) add(tag);
  for (const title of input.docTitles ?? []) {
    for (const token of title.split(/[\s,/:|()-]+/)) {
      if (token.length >= 2) add(token);
    }
  }

  return out;
}
