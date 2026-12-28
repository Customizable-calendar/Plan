// 한국어 받아쓰기 영어·전문용어 사전 및 분야별 용어팩. (담당: B)
// - COMMON_TERM_SPELLINGS: 일상·업무에서 자주 섞어 쓰는 영어 약어·도구 이름
// - DOMAIN_GLOSSARIES: 사용자가 분야(개발, 비즈니스, 의료, 공학)를 고르면
//   1) Whisper 프롬프트 힌트(wordsLine) 2) 한글 발음 -> 표준 철자 치환 3) AI 문맥 교정에 같이 써요.

export type DomainGlossaryId = 'dev' | 'business' | 'medical' | 'engineering';

export interface DomainGlossary {
  id: DomainGlossaryId;
  label: string;
  hint: string;
  /** Whisper 프롬프트와 AI 문맥 교정에 넣을 대표 용어 */
  promptTerms: readonly string[];
  /** 한글 소리 -> 영어/표준 전문용어 철자 */
  spellings: Readonly<Record<string, string>>;
}

/** 분야와 상관없이 자주 섞어 쓰는 공통 영어·약어 */
export const COMMON_TERM_SPELLINGS: Readonly<Record<string, string>> = {
  에이피아이: 'API',
  유아이: 'UI',
  유엑스: 'UX',
  피디에프: 'PDF',
  씨에스브이: 'CSV',
  에스알티: 'SRT',
  유에스비: 'USB',
  에이치디엠아이: 'HDMI',
  와이파이: 'Wi-Fi',
  큐알: 'QR',
  큐알코드: 'QR 코드',
  엔에프씨: 'NFC',
  지피에스: 'GPS',
  안드로이드: 'Android',
  아이폰: 'iPhone',
  아이패드: 'iPad',
  맥북: 'MacBook',
  윈도우즈: 'Windows',
  깃허브: 'GitHub',
  기트허브: 'GitHub',
  깃헙: 'GitHub',
  노션: 'Notion',
  피그마: 'Figma',
  슬랙: 'Slack',
  디스코드: 'Discord',
  옵시디언: 'Obsidian',
  클로드: 'Claude',
  챗지피티: 'ChatGPT',
  지피티: 'GPT',
  제미나이: 'Gemini',
  오픈에이아이: 'OpenAI',
  앤트로픽: 'Anthropic',
  리액트: 'React',
  리액트네이티브: 'React Native',
  '리액트 네이티브': 'React Native',
  타입스크립트: 'TypeScript',
  자바스크립트: 'JavaScript',
  파이썬: 'Python',
  슈파베이스: 'Supabase',
  수파베이스: 'Supabase',
  엑스포: 'Expo',
  풀리퀘: 'PR',
  케이피아이: 'KPI',
  오케이알: 'OKR',
  알오아이: 'ROI',
  피알디: 'PRD',
  엠브이피: 'MVP',
  비투비: 'B2B',
  비투씨: 'B2C',
  사스: 'SaaS',
};

export const DOMAIN_GLOSSARIES: readonly DomainGlossary[] = [
  {
    id: 'dev',
    label: '개발, IT, AI',
    hint: 'Docker, Kubernetes, SQL, AWS, LLM, RAG, ONNX 등',
    promptTerms: [
      'React',
      'TypeScript',
      'Python',
      'Docker',
      'Kubernetes',
      'PostgreSQL',
      'Redis',
      'AWS',
      'API',
      'JSON',
      'SQL',
      'OAuth',
      'JWT',
      'CI/CD',
      'SDK',
      'LLM',
      'RAG',
      'MCP',
      'ONNX',
      'PyTorch',
    ],
    spellings: {
      도커: 'Docker',
      도커파일: 'Dockerfile',
      쿠버네티스: 'Kubernetes',
      포스트그레스: 'PostgreSQL',
      포스트그레: 'PostgreSQL',
      포스트그레에스큐엘: 'PostgreSQL',
      마이에스큐엘: 'MySQL',
      레디스: 'Redis',
      몽고디비: 'MongoDB',
      파이어베이스: 'Firebase',
      에이더블유에스: 'AWS',
      지시피: 'GCP',
      애저: 'Azure',
      버셀: 'Vercel',
      넥스트제이에스: 'Next.js',
      노드제이에스: 'Node.js',
      테일윈드: 'Tailwind',
      일렉트론: 'Electron',
      코틀린: 'Kotlin',
      스위프트: 'Swift',
      플러터: 'Flutter',
      러스트: 'Rust',
      그래프큐엘: 'GraphQL',
      제이슨: 'JSON',
      야믈: 'YAML',
      에이치티엠엘: 'HTML',
      씨에스에스: 'CSS',
      에스큐엘: 'SQL',
      에이치티티피: 'HTTP',
      에이치티티피에스: 'HTTPS',
      오어스: 'OAuth',
      제이더블유티: 'JWT',
      씨아이씨디: 'CI/CD',
      에스디케이: 'SDK',
      씨엘아이: 'CLI',
      지피유: 'GPU',
      씨피유: 'CPU',
      엔피유: 'NPU',
      에스에스디: 'SSD',
      웹소켓: 'WebSocket',
      웹훅: 'Webhook',
      데브옵스: 'DevOps',
      엘엘엠: 'LLM',
      래그: 'RAG',
      오엔엔엑스: 'ONNX',
      파이토치: 'PyTorch',
      텐서플로: 'TensorFlow',
      텐서플로우: 'TensorFlow',
      허깅페이스: 'Hugging Face',
      코덱스: 'Codex',
      커서: 'Cursor',
      위스퍼: 'Whisper',
      엠씨피: 'MCP',
      오씨알: 'OCR',
      에스티티: 'STT',
      티티에스: 'TTS',
      엔엘피: 'NLP',
      브이에이디: 'VAD',
      지라: 'Jira',
      컨플루언스: 'Confluence',
      리니어: 'Linear',
    },
  },
  {
    id: 'business',
    label: '비즈니스, 금융',
    hint: 'KPI, OKR, ROI, EBITDA, PER, ARR, LTV, CAC 등',
    promptTerms: [
      'KPI',
      'OKR',
      'ROI',
      'PRD',
      'MVP',
      'SaaS',
      'B2B',
      'B2C',
      'CRM',
      'ERP',
      'SEO',
      'MAU',
      'DAU',
      'EBITDA',
      'PER',
      'PBR',
      'ROE',
      'IPO',
      'ESG',
      'ARR',
      'LTV',
      'CAC',
    ],
    spellings: {
      씨알엠: 'CRM',
      이알피: 'ERP',
      에스이오: 'SEO',
      씨티알: 'CTR',
      씨피씨: 'CPC',
      아르피유: 'ARPU',
      엠에이유: 'MAU',
      디에이유: 'DAU',
      에비타: 'EBITDA',
      이비아이티디에이: 'EBITDA',
      피이알: 'PER',
      피비알: 'PBR',
      알오이: 'ROE',
      아이피오: 'IPO',
      이에스지: 'ESG',
      큐오큐: 'QoQ',
      와이오와이: 'YoY',
      엠오엠: 'MoM',
      에이알알: 'ARR',
      엠알알: 'MRR',
      엘티비: 'LTV',
      씨에이씨: 'CAC',
      엔디에이: 'NDA',
      엠오유: 'MOU',
      에스엘에이: 'SLA',
      피엠에프: 'PMF',
      엔피에스: 'NPS',
      지엠브이: 'GMV',
      로아스: 'ROAS',
    },
  },
  {
    id: 'medical',
    label: '의료, 바이오',
    hint: 'DNA, RNA, mRNA, MRI, PCR, SpO2, HbA1c, FDA 등',
    promptTerms: [
      'DNA',
      'RNA',
      'mRNA',
      'MRI',
      'PCR',
      'ICU',
      'SpO2',
      'BMI',
      'LDL',
      'HDL',
      'HbA1c',
      'ECG',
      'EEG',
      'CRP',
      'WBC',
      'RBC',
      'FDA',
      'WHO',
      'EMR',
      'GMP',
    ],
    spellings: {
      디엔에이: 'DNA',
      알엔에이: 'RNA',
      엠알엔에이: 'mRNA',
      엠알아이: 'MRI',
      피씨알: 'PCR',
      아이씨유: 'ICU',
      비엠아이: 'BMI',
      엘디엘: 'LDL',
      에이치디엘: 'HDL',
      이씨지: 'ECG',
      이케이지: 'EKG',
      이이지: 'EEG',
      씨알피: 'CRP',
      더블유비씨: 'WBC',
      알비씨: 'RBC',
      에프디에이: 'FDA',
      케이에프디에이: 'KFDA',
      더블유에이치오: 'WHO',
      이엠알: 'EMR',
      지엠피: 'GMP',
    },
  },
  {
    id: 'engineering',
    label: '공학, 하드웨어',
    hint: 'IoT, CAD, PCB, PLC, PWM, PID, OLED, FPGA, LiDAR 등',
    promptTerms: [
      'IoT',
      'CAD',
      'PCB',
      'PLC',
      'PWM',
      'PID',
      'LED',
      'OLED',
      'LCD',
      'FPGA',
      'ASIC',
      'LiDAR',
      'MEMS',
      'CMOS',
      'ADC',
      'DAC',
      'SNR',
      'UART',
      'SPI',
      'BLE',
    ],
    spellings: {
      아이오티: 'IoT',
      캐드: 'CAD',
      피씨비: 'PCB',
      피엘씨: 'PLC',
      피더블유엠: 'PWM',
      피아이디: 'PID',
      엘이디: 'LED',
      오엘이디: 'OLED',
      올레드: 'OLED',
      엘씨디: 'LCD',
      에프피지에이: 'FPGA',
      에이식: 'ASIC',
      라이다: 'LiDAR',
      멤스: 'MEMS',
      씨모스: 'CMOS',
      에이디씨: 'ADC',
      디에이씨: 'DAC',
      에스엔알: 'SNR',
      유아트: 'UART',
      에스피아이: 'SPI',
      아이스퀘어씨: 'I2C',
      비엘이: 'BLE',
      엘티이: 'LTE',
    },
  },
];

const GLOSSARY_BY_ID = new Map<DomainGlossaryId, DomainGlossary>(
  DOMAIN_GLOSSARIES.map((g) => [g.id, g]),
);

const LETTER_SYLLABLES = [
  '더블유',
  '에이치',
  '에이',
  '에스',
  '에프',
  '알',
  '엠',
  '엔',
  '엘',
  '엑스',
  '와이',
  '제이',
  '케이',
  '아이',
  '티',
  '피',
  '비',
  '씨',
  '디',
  '이',
  '지',
  '오',
  '큐',
  '유',
  '브이',
  '제트',
];

/** "에이피아이"처럼 알파벳 읽기 음절로만 이뤄진 키는 띄어쓰기 변형("에이 피 아이")도 같이 잡아요. */
function spacedLetterVariant(sound: string): string | null {
  if (sound.includes(' ') || !/^[가-힣]+$/.test(sound)) return null;
  const parts: string[] = [];
  let at = 0;
  while (at < sound.length) {
    const found = LETTER_SYLLABLES.find((s) => sound.startsWith(s, at));
    if (!found) return null;
    parts.push(found);
    at += found.length;
  }
  return parts.length >= 2 ? parts.join(' ') : null;
}

export type TermSpellings = ReadonlyMap<string, string>;

/** 내 단어에서 "리액트=React", "쿠버→Kubernetes" 같은 발음=표기 줄을 읽어요. */
export function parseTermSpelling(word: string): { sound: string; spelling: string } | null {
  const m = /^(.+?)\s*(?:=|→|->)\s*(.+)$/.exec(word.trim());
  if (!m) return null;
  const sound = m[1]!.trim();
  const spelling = m[2]!.trim();
  return sound && spelling && sound !== spelling ? { sound, spelling } : null;
}

/** 내 단어를 프롬프트용 표기로 정리해요: "쿠버=Kubernetes" -> "Kubernetes" */
export function termSpellingOf(word: string): string {
  return parseTermSpelling(word)?.spelling ?? word;
}

/** 선택한 전문 분야의 Whisper 프롬프트·AI 문맥용 대표 용어를 돌려줘요. */
export function promptTermsForDomains(domains: readonly DomainGlossaryId[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of domains) {
    const g = GLOSSARY_BY_ID.get(id);
    if (!g) continue;
    for (const term of g.promptTerms) {
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(term);
    }
  }
  return out;
}

/**
 * 받아쓰기 후처리에 쓸 발음 -> 표기 사전을 만들어요.
 * 우선순위: 사용자 내 단어(발음=표기) > 선택한 분야 용어팩 > 공통 영어·전문용어(includeCommon).
 */
export function buildTermSpellings(
  words: readonly string[],
  options: { includeCommon?: boolean; domains?: readonly DomainGlossaryId[] } = {},
): TermSpellings {
  const map = new Map<string, string>();
  const addEntry = (sound: string, spelling: string) => {
    map.set(sound, spelling);
    const spaced = spacedLetterVariant(sound);
    if (spaced && !map.has(spaced)) map.set(spaced, spelling);
  };

  if (options.includeCommon !== false) {
    for (const [sound, spelling] of Object.entries(COMMON_TERM_SPELLINGS)) {
      addEntry(sound, spelling);
    }
  }

  for (const id of options.domains ?? []) {
    const glossary = GLOSSARY_BY_ID.get(id);
    if (!glossary) continue;
    for (const [sound, spelling] of Object.entries(glossary.spellings)) {
      addEntry(sound, spelling);
    }
  }

  for (const w of words) {
    const pair = parseTermSpelling(w);
    if (pair) {
      addEntry(pair.sound, pair.spelling);
    } else {
      // "오르카짱"처럼 사용자가 직접 넣은 3글자 이상 한글 고유명사도 비슷한 발음 오인식 보정에 써요.
      const cleanWord = w.replace(/^#/, '').trim();
      if (/^[가-힣]{3,}$/.test(cleanWord) && !map.has(cleanWord)) {
        map.set(cleanWord, cleanWord);
      }
    }
  }

  return map;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternCache = new WeakMap<TermSpellings, RegExp | null>();

function patternOf(spellings: TermSpellings): RegExp | null {
  if (patternCache.has(spellings)) return patternCache.get(spellings)!;
  const sounds = [...spellings.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  const re = sounds.length ? new RegExp(`(^|[^가-힣A-Za-z0-9])(${sounds.join('|')})`, 'g') : null;
  patternCache.set(spellings, re);
  return re;
}

// ── 한글 자모 발음 유사도 매칭 (비슷한 발음 오인식 보정) ──
// SenseVoice·Whisper가 "구버네티스", "수파 베이스", "리엑트", "타이프스크립트"처럼
// 한두 자모가 뭉개지거나 띄어쓰기가 갈라진 전문용어·내 단어를 정확히 되살려요.

const CHO = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
];
const JUNG = [
  'ㅏ',
  'ㅐ',
  'ㅑ',
  'ㅒ',
  'ㅓ',
  'ㅔ',
  'ㅕ',
  'ㅖ',
  'ㅗ',
  'ㅘ',
  'ㅙ',
  'ㅚ',
  'ㅛ',
  'ㅜ',
  'ㅝ',
  'ㅞ',
  'ㅟ',
  'ㅠ',
  'ㅡ',
  'ㅢ',
  'ㅣ',
];
const JONG = [
  '',
  'ㄱ',
  'ㄲ',
  'ㄳ',
  'ㄴ',
  'ㄵ',
  'ㄶ',
  'ㄷ',
  'ㄹ',
  'ㄺ',
  'ㄻ',
  'ㄼ',
  'ㄽ',
  'ㄾ',
  'ㄿ',
  'ㅀ',
  'ㅁ',
  'ㅂ',
  'ㅄ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
];

/** 한국어에서 발음이 사실상 같은 모음을 하나로 합쳐요(ㅐ=ㅔ, ㅒ=ㅖ, ㅚ=ㅙ=ㅞ). */
function normalizeJamo(j: string): string {
  if (j === 'ㅔ') return 'ㅐ';
  if (j === 'ㅖ') return 'ㅒ';
  if (j === 'ㅙ' || j === 'ㅞ') return 'ㅚ';
  return j;
}

/** 한글 문자열을 발음 정규화된 자모 배열로 풀어요. */
function toPhoneticJamo(text: string): string[] {
  const out: string[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = code - 0xac00;
      const c = Math.floor(idx / 588);
      const v = Math.floor((idx % 588) / 28);
      const t = idx % 28;
      out.push(normalizeJamo(CHO[c]!));
      out.push(normalizeJamo(JUNG[v]!));
      if (t > 0) out.push(normalizeJamo(JONG[t]!));
    } else if (!/\s/.test(ch)) {
      out.push(ch.toLowerCase());
    }
  }
  return out;
}

const CONFUSABLE_GROUPS = [
  new Set(['ㄱ', 'ㅋ', 'ㄲ']),
  new Set(['ㄷ', 'ㅌ', 'ㄸ']),
  new Set(['ㅂ', 'ㅍ', 'ㅃ']),
  new Set(['ㅈ', 'ㅊ', 'ㅉ']),
  new Set(['ㅅ', 'ㅆ']),
  new Set(['ㄹ', 'ㄴ']),
  new Set(['ㅓ', 'ㅗ']),
  new Set(['ㅜ', 'ㅡ']),
];

function jamoSubCost(a: string, b: string): number {
  if (a === b) return 0;
  for (const g of CONFUSABLE_GROUPS) {
    if (g.has(a) && g.has(b)) return 0.35;
  }
  return 1;
}

/** 두 한글 문자열의 발음 유사도(0~1). 1이면 발음이 같아요. */
export function koreanPhoneticSimilarity(a: string, b: string): number {
  const ja = toPhoneticJamo(a);
  const jb = toPhoneticJamo(b);
  const n = ja.length;
  const m = jb.length;
  if (n === 0 || m === 0) return 0;
  const maxLen = Math.max(n, m);
  if (Math.abs(n - m) > Math.ceil(maxLen * 0.35)) return 0;

  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i += 1) {
    const curr = new Array<number>(m + 1);
    curr[0] = i;
    for (let j = 1; j <= m; j += 1) {
      const cost = jamoSubCost(ja[i - 1]!, jb[j - 1]!);
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return Math.max(0, 1 - prev[m]! / maxLen);
}

const KO_TAIL_PARTICLE =
  /(?:에서는|에서도|으로는|으로도|에게서|한테서|에게는|에게도|에서|으로|에게|한테|부터|까지|처럼|만큼|보다|하고|이랑|예요|이에요|입니다|였어요|이었어요|이고|이며|이나|이라|인데|[은는이가을를에의로도만와과랑고])$/;

function splitKoStemAndTail(token: string): {
  leadPunct: string;
  stem: string;
  tail: string;
  trailPunct: string;
} {
  const m = /^([^가-힣A-Za-z0-9]*)([가-힣A-Za-z0-9]+)([^가-힣A-Za-z0-9]*)$/.exec(token);
  if (!m) return { leadPunct: '', stem: token, tail: '', trailPunct: '' };
  const [, leadPunct, core, trailPunct] = m;
  if (/^[가-힣]{3,}$/.test(core!)) {
    const pm = KO_TAIL_PARTICLE.exec(core!);
    if (pm && core!.length - pm[0].length >= 3) {
      return {
        leadPunct: leadPunct!,
        stem: core!.slice(0, -pm[0].length),
        tail: pm[0],
        trailPunct: trailPunct!,
      };
    }
  }
  return { leadPunct: leadPunct!, stem: core!, tail: '', trailPunct: trailPunct! };
}

interface FuzzyCandidate {
  compactSound: string;
  spelling: string;
  minSimilarity: number;
}

const fuzzyCache = new WeakMap<TermSpellings, FuzzyCandidate[]>();

function fuzzyCandidatesOf(spellings: TermSpellings): FuzzyCandidate[] {
  if (fuzzyCache.has(spellings)) return fuzzyCache.get(spellings)!;
  const list: FuzzyCandidate[] = [];
  const seen = new Set<string>();
  for (const [sound, spelling] of spellings.entries()) {
    const compact = sound.replace(/\s+/g, '');
    // 3음절 이상 한글 발음만 퍼지 매칭(짧은 2글자 일반어 오탐 방지)
    if (!/^[가-힣]{3,}$/.test(compact) || seen.has(compact)) continue;
    seen.add(compact);
    list.push({
      compactSound: compact,
      spelling,
      // 3글자는 0.84 이상(거의 같은 소리: 리엑트->리액트), 4글자 이상은 0.78 이상(구버네티스->쿠버네티스)
      minSimilarity: compact.length <= 3 ? 0.84 : 0.78,
    });
  }
  fuzzyCache.set(spellings, list);
  return list;
}

function findBestFuzzyMatch(
  compactHangul: string,
  candidates: readonly FuzzyCandidate[],
): string | null {
  if (!/^[가-힣]{3,}$/.test(compactHangul)) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    if (Math.abs(compactHangul.length - cand.compactSound.length) > 2) continue;
    const score = koreanPhoneticSimilarity(compactHangul, cand.compactSound);
    if (score >= cand.minSimilarity && score > bestScore) {
      bestScore = score;
      best = cand.spelling;
    }
  }
  return best;
}

/**
 * 한글 소리로 적힌 영어·전문용어를 표준 표기로 바꿔요.
 * 1) 정확한 사전 일치를 먼저 적용하고,
 * 2) 3음절 이상 전문용어·내 단어는 한글 자모 발음 유사도로 뭉개진 발음("구버네티스", "수파 베이스", "리엑트")까지 보정해요.
 */
export function applyTermSpellings(text: string, spellings: TermSpellings): string {
  if (!text || spellings.size === 0) return text;
  const re = patternOf(spellings);
  const exact = re
    ? text.replace(re, (_, lead: string, sound: string) => lead + (spellings.get(sound) ?? sound))
    : text;

  const candidates = fuzzyCandidatesOf(spellings);
  if (candidates.length === 0) return exact;

  const tokens = exact.split(/(\s+)/);
  const out: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (/^\s+$/.test(tok) || !tok) {
      out.push(tok);
      continue;
    }

    // 1) 띄어쓰기로 쪼개진 2어절 전문용어 먼저 확인("수파 베이스로" -> "Supabase로", "타입 스크립트가" -> "TypeScript가")
    if (i + 2 < tokens.length && /^\s+$/.test(tokens[i + 1]!) && tokens[i + 2]) {
      const first = splitKoStemAndTail(tok);
      const second = splitKoStemAndTail(tokens[i + 2]!);
      if (
        !first.trailPunct &&
        !second.leadPunct &&
        /^[가-힣]+$/.test(first.stem + first.tail) &&
        /^[가-힣]+$/.test(second.stem)
      ) {
        const mergedFull = first.stem + first.tail + second.stem;
        const matched = mergedFull.length >= 4 ? findBestFuzzyMatch(mergedFull, candidates) : null;
        if (matched) {
          out.push(`${first.leadPunct}${matched}${second.tail}${second.trailPunct}`);
          i += 2;
          continue;
        }
      }
    }

    // 2) 단일 어절 발음 유사도 보정("구버네티스에서" -> "Kubernetes에서", "리엑트로" -> "React로")
    const part = splitKoStemAndTail(tok);
    const matched = findBestFuzzyMatch(part.stem, candidates);
    if (matched) {
      out.push(`${part.leadPunct}${matched}${part.tail}${part.trailPunct}`);
      continue;
    }

    out.push(tok);
  }

  return out.join('');
}
