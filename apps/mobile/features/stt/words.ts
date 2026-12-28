import { DOMAIN_GLOSSARIES, type DomainGlossaryId } from '@noteapp/extractor';
import AsyncStorage from '@react-native-async-storage/async-storage';

// 내 단어(받아쓰기가 잘 알아듣게 미리 알려 주는 말)와 전문 분야 용어팩. (담당: B)
// 자동 단어: 사람 카드 이름, 해시태그, 최근 문서 제목에서 모아요(SttScreen).
// 여기에는 사용자가 더한 단어(added), 자동 단어 중 뺀 단어(hidden), 고른 전문 분야(domains)를 남겨요.

const KEY = 'stt.words.v1';
const VALID_DOMAINS = new Set<string>(DOMAIN_GLOSSARIES.map((g) => g.id));

export interface WordPrefs {
  added: string[];
  hidden: string[];
  domains?: DomainGlossaryId[];
}

const EMPTY: WordPrefs = { added: [], hidden: [], domains: [] };

const clean = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string' && !!w.trim()) : [];

const cleanDomains = (list: unknown): DomainGlossaryId[] =>
  Array.isArray(list)
    ? list.filter((d): d is DomainGlossaryId => typeof d === 'string' && VALID_DOMAINS.has(d))
    : [];

export async function loadWordPrefs(): Promise<WordPrefs> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<WordPrefs>;
    return {
      added: clean(parsed.added),
      hidden: clean(parsed.hidden),
      domains: cleanDomains(parsed.domains),
    };
  } catch {
    return EMPTY;
  }
}

/** 전문 분야 용어팩 하나를 켜거나 꺼요. */
export function toggleDomainInPrefs(prefs: WordPrefs, id: DomainGlossaryId): WordPrefs {
  const current = prefs.domains ?? [];
  const next = current.includes(id) ? current.filter((d) => d !== id) : [...current, id];
  return { ...prefs, domains: next };
}

export async function saveWordPrefs(prefs: WordPrefs): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // 못 남겨도 이번 받아쓰기에는 그대로 써요.
  }
}

/** 받아쓰기에 넘길 단어: 더한 단어 먼저, 그다음 뺀 단어를 제외한 자동 단어. 같은 말은 한 번만 */
export function mergeWords(auto: string[], prefs: WordPrefs): string[] {
  const hidden = new Set(prefs.hidden);
  return [...new Set([...prefs.added, ...auto.filter((w) => !hidden.has(w))])];
}

/** 단어 하나 다듬기: 앞뒤 공백, # 빼기. "쿠버=Kubernetes" 같은 긴 치환식도 32자까지 허용해요. */
export function tidyWord(raw: string): string {
  const w = raw.replace(/^#/, '').trim();
  const maxLen = w.includes('=') || w.includes('→') || w.includes('->') ? 36 : 20;
  return w.length >= 2 && w.length <= maxLen ? w : '';
}

/** 내 단어 설정에 단어 하나를 중복 없이 더해요(뺀 목록에 있으면 다시 살려요). */
export function addWordToPrefs(prefs: WordPrefs, raw: string): WordPrefs {
  const w = tidyWord(raw);
  if (!w) return prefs;
  const key = w.toLowerCase();
  const exists = prefs.added.some((item) => item.toLowerCase() === key);
  return {
    added: exists ? prefs.added : [w, ...prefs.added],
    hidden: prefs.hidden.filter((h) => h.toLowerCase() !== key),
  };
}

/** 받아쓰기 노트에서 고친 단어를 바로 기기 내 단어 사전에 저장해요. */
export async function learnWord(raw: string): Promise<WordPrefs> {
  const current = await loadWordPrefs();
  const next = addWordToPrefs(current, raw);
  if (next !== current) await saveWordPrefs(next);
  return next;
}
