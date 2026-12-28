// 한국어 사이에 섞어 말한 영어. (담당: B)
// 받아쓰기 모델은 한국어로 맞춰 두면 영어 단어를 "리액트", "깃허브"처럼 한글 소리로 적어요.
// 1) "영어 섞어 말해요"를 켜면 자주 쓰는 영어 낱말을 영어 철자로 되돌려요(BUILTIN).
// 2) 내 단어에 "리액트=React"처럼 적으면 그 말도 그렇게 바꿔요. 켜고 끄기와 상관없이 늘 써요.
// 네이티브 모듈 없이 도는 순수 함수예요.

/**
 * 한글 소리 → 영어 철자. 이름과 줄임말만 넣어요.
 * 미팅, 피드백처럼 한글로 쓰는 게 자연스러운 말과 다른 뜻과 헷갈릴 짧은 말(피알 등)은 빼요.
 */
const BUILTIN: Record<string, string> = {
  리액트: 'React',
  리액트네이티브: 'React Native',
  '리액트 네이티브': 'React Native',
  타입스크립트: 'TypeScript',
  자바스크립트: 'JavaScript',
  파이썬: 'Python',
  깃허브: 'GitHub',
  기트허브: 'GitHub',
  깃헙: 'GitHub',
  슈파베이스: 'Supabase',
  수파베이스: 'Supabase',
  엑스포: 'Expo',
  피그마: 'Figma',
  노션: 'Notion',
  슬랙: 'Slack',
  디스코드: 'Discord',
  옵시디언: 'Obsidian',
  안드로이드: 'Android',
  아이폰: 'iPhone',
  에이피아이: 'API',
  유아이: 'UI',
  유엑스: 'UX',
  풀리퀘: 'PR',
  클로드: 'Claude',
  챗지피티: 'ChatGPT',
  지피티: 'GPT',
  제미나이: 'Gemini',
};

export type Spellings = ReadonlyMap<string, string>;

/** 내 단어에서 "리액트=React", "리액트→React" 같은 줄을 찾아요. 앞이 소리, 뒤가 철자예요. */
export function parseSpelling(word: string): { sound: string; spelling: string } | null {
  const m = /^(.+?)\s*(?:=|→|->)\s*(.+)$/.exec(word.trim());
  if (!m) return null;
  const sound = m[1]!.trim();
  const spelling = m[2]!.trim();
  return sound && spelling && sound !== spelling ? { sound, spelling } : null;
}

/** 내 단어를 받아쓰기 예시에 넣을 모양으로: "리액트=React" → "React" */
export function spellingOf(word: string): string {
  return parseSpelling(word)?.spelling ?? word;
}

/** 바꿀 목록. 내 단어가 기본 목록보다 앞서요. */
export function spellingsFor(words: readonly string[], mixedEnglish: boolean): Spellings {
  const map = new Map<string, string>(mixedEnglish ? Object.entries(BUILTIN) : []);
  for (const w of words) {
    const pair = parseSpelling(w);
    if (pair) map.set(pair.sound, pair.spelling);
  }
  return map;
}

/** 영어 철자로 말을 시작하는 예시. whisper가 영어 낱말을 영어로 적게 해요. */
export const MIXED_EXAMPLE = 'React 화면이랑 API 정리해서 GitHub에 PR 올렸어요.';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const cache = new WeakMap<Spellings, RegExp | null>();

function patternOf(spellings: Spellings): RegExp | null {
  if (cache.has(spellings)) return cache.get(spellings)!;
  // 긴 말부터 찾아요("리액트 네이티브"가 "리액트"보다 먼저).
  const sounds = [...spellings.keys()].sort((a, b) => b.length - a.length).map(escape);
  // 낱말 앞쪽만 맞춰요: 앞이 글자가 아니어야 하고, 뒤에는 조사(는, 로, 에서…)가 붙어도 돼요.
  const re = sounds.length ? new RegExp(`(^|[^가-힣A-Za-z0-9])(${sounds.join('|')})`, 'g') : null;
  cache.set(spellings, re);
  return re;
}

/** 한글 소리로 적힌 영어를 철자로 바꿔요. "리액트로 만들었어" → "React로 만들었어" */
export function spellEnglish(text: string, spellings: Spellings): string {
  const re = patternOf(spellings);
  if (!re || !text) return text;
  return text.replace(
    re,
    (_, lead: string, sound: string) => lead + (spellings.get(sound) ?? sound),
  );
}
