// 한국어 받아쓰기 숫자·소수점·단위 정규화(ITN: Inverse Text Normalization). (담당: B)
// SenseVoice·Whisper가 한글 소리로 적은 숫자와 단위를 표준 숫자·기호 표기로 바꿔요.
// 예: "삼십 퍼센트" -> "30%", "이 점 오 기가바이트" -> "2.5GB", "오백 밀리그램" -> "500mg"
// 일반 한국어 낱말("일부", "일반", "이유", "사과", "오후", "한 번" 등)은 절대 건드리지 않아요.

const SINO_DIGIT: Record<string, number> = {
  영: 0,
  공: 0,
  일: 1,
  이: 2,
  삼: 3,
  사: 4,
  오: 5,
  육: 6,
  륙: 6,
  칠: 7,
  팔: 8,
  구: 9,
};

const SMALL_UNIT: Record<string, number> = {
  십: 10,
  백: 100,
  천: 1000,
};

const BIG_UNIT: Record<string, number> = {
  만: 10_000,
  억: 100_000_000,
  조: 1_000_000_000_000,
};

const NATIVE_TENS: Record<string, number> = {
  열: 10,
  스물: 20,
  스무: 20,
  서른: 30,
  마흔: 40,
  쉰: 50,
  예순: 60,
  일흔: 70,
  여든: 80,
  아흔: 90,
};

const NATIVE_ONES: Record<string, number> = {
  한: 1,
  하나: 1,
  두: 2,
  둘: 2,
  세: 3,
  셋: 3,
  네: 4,
  넷: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
};

/** 한자어 수사("이천이십육", "삼백오십만", "삼십", "영")를 숫자로 바꿔요. 못 읽으면 null */
export function parseSinoKoreanNumber(raw: string): number | null {
  const s = raw.replace(/\s+/g, '');
  if (!s) return null;
  if (s === '영' || s === '공') return 0;

  // 순수 자리수 나열("이공이육" 등)은 제외하고 표준 한자어 수사만 읽어요.
  let total = 0;
  let section = 0;
  let current = 0;
  let hasDigit = false;
  let usedAny = false;

  for (const ch of s) {
    if (ch in SINO_DIGIT) {
      if (hasDigit) return null;
      current = SINO_DIGIT[ch]!;
      hasDigit = true;
      usedAny = true;
    } else if (ch in SMALL_UNIT) {
      const unit = SMALL_UNIT[ch]!;
      const value = hasDigit ? current : 1;
      if (value === 0) return null;
      section += value * unit;
      current = 0;
      hasDigit = false;
      usedAny = true;
    } else if (ch in BIG_UNIT) {
      const unit = BIG_UNIT[ch]!;
      section += hasDigit ? current : 0;
      const factor = section === 0 ? 1 : section;
      total += factor * unit;
      section = 0;
      current = 0;
      hasDigit = false;
      usedAny = true;
    } else {
      return null;
    }
  }

  if (!usedAny) return null;
  return total + section + (hasDigit ? current : 0);
}

/** 고유어 수사("세", "열두", "스물다섯")를 숫자로 바꿔요. 못 읽으면 null */
export function parseNativeKoreanNumber(raw: string): number | null {
  const s = raw.replace(/\s+/g, '');
  if (!s) return null;
  if (s in NATIVE_ONES) return NATIVE_ONES[s]!;
  if (s in NATIVE_TENS) return NATIVE_TENS[s]!;

  for (const [tenWord, tenVal] of Object.entries(NATIVE_TENS)) {
    if (!s.startsWith(tenWord)) continue;
    const rest = s.slice(tenWord.length);
    if (rest in NATIVE_ONES) return tenVal + NATIVE_ONES[rest]!;
  }
  return null;
}

/** 숫자 문자열 앞이 한글·영문·숫자와 붙어 있지 않은지 확인해요(단어 중간 오변환 방지). */
const BOUNDARY_START = '(^|[^가-힣A-Za-z0-9.])';
const SINO_SEQ =
  '[영공일이삼사오육륙칠팔구십백천만억조]+(?:\\s+[영공일이삼사오육륙칠팔구십백천만억조]+)*';
const SINO_SMALL_SEQ =
  '[영공일이삼사오육륙칠팔구십백천]+(?:\\s+[영공일이삼사오육륙칠팔구십백천]+)*';

/** 소수점 뒤 한글 자리수("영 오" -> "05", "일 사" -> "14", "오" -> "5") */
function parseDecimalDigits(raw: string): string | null {
  const compact = raw.replace(/\s+/g, '');
  if (!compact || compact.length > 4) return null;
  let out = '';
  for (const ch of compact) {
    if (!(ch in SINO_DIGIT)) return null;
    out += String(SINO_DIGIT[ch]);
  }
  return out;
}

/**
 * 표준 과학·IT·비율 단위 매핑(긴 이름 먼저).
 * 숫자 바로 뒤에 이 단위가 오면 국제 표준 기호로 통일해요.
 */
const SYMBOL_UNITS: readonly [string, string][] = [
  ['퍼센트포인트', '%p'],
  ['퍼센트 포인트', '%p'],
  ['기가헤르츠', 'GHz'],
  ['메가헤르츠', 'MHz'],
  ['킬로헤르츠', 'kHz'],
  ['키로헤르츠', 'kHz'],
  ['테라바이트', 'TB'],
  ['기가바이트', 'GB'],
  ['메가바이트', 'MB'],
  ['킬로바이트', 'KB'],
  ['키로바이트', 'KB'],
  ['기가비피에스', 'Gbps'],
  ['메가비피에스', 'Mbps'],
  ['킬로칼로리', 'kcal'],
  ['키로칼로리', 'kcal'],
  ['마이크로그램', 'µg'],
  ['마이크로미터', 'µm'],
  ['마이크로초', 'µs'],
  ['밀리세컨드', 'ms'],
  ['밀리암페어', 'mA'],
  ['센티미터', 'cm'],
  ['센치미터', 'cm'],
  ['밀리미터', 'mm'],
  ['미리미터', 'mm'],
  ['밀리그램', 'mg'],
  ['미리그램', 'mg'],
  ['밀리리터', 'mL'],
  ['미리리터', 'mL'],
  ['나노미터', 'nm'],
  ['킬로미터', 'km'],
  ['키로미터', 'km'],
  ['킬로그램', 'kg'],
  ['키로그램', 'kg'],
  ['킬로와트', 'kW'],
  ['에프피에스', 'fps'],
  ['퍼센트', '%'],
  ['헤르츠', 'Hz'],
  ['데시벨', 'dB'],
  ['밀리초', 'ms'],
  ['나노초', 'ns'],
  ['피피엠', 'ppm'],
  ['암페어', 'A'],
  ['알피엠', 'rpm'],
  ['바이트', 'B'],
  ['리터', 'L'],
  ['그램', 'g'],
  ['그람', 'g'],
  ['미터', 'm'],
  ['센티', 'cm'],
  ['센치', 'cm'],
  ['와트', 'W'],
  ['볼트', 'V'],
  ['픽셀', 'px'],
  ['테라', 'TB'],
  ['기가', 'GB'],
  ['메가', 'MB'],
  ['프로', '%'],
  ['씨씨', 'cc'],
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SYMBOL_UNIT_MAP = new Map<string, string>(SYMBOL_UNITS);
const SYMBOL_UNIT_PATTERN = SYMBOL_UNITS.map(([k]) => escapeRe(k)).join('|');

// 단위 뒤에 붙을 수 있는 한국어 조사·서술격 어미(예: 3.5%예요, 20달러예요, 2.5GB고, 50%입니다)
// "프로그램", "프로그래밍" 같은 일반 명사 중간은 절대 건드리지 않아요.
const UNIT_TRAIL =
  '(?=$|[^가-힣A-Za-z0-9]|(?:예요|이에요|입니다|였어요|이었어요|이고|이며|이나|이라|인데|부터|까지|에서|으로|보다|처럼|만큼|정도|이상|이하|미만|초과|짜리|쯤|씩|당|[은는이가을를에의로도만과와고나]))';

const DECIMAL_RE = new RegExp(
  `${BOUNDARY_START}(${SINO_SMALL_SEQ}|\\d+)\\s*점\\s*([영공일이삼사오육륙칠팔구](?:\\s*[영공일이삼사오육륙칠팔구]){0,3}|\\d{1,4})(?=$|[^가-힣A-Za-z0-9]|\\s*(?:${SYMBOL_UNIT_PATTERN}|도|배|원|만|억|달러|점|초|분|시)|(?:예요|이에요|입니다|였어요|이었어요|이고|이며|이나|이라|인데|부터|까지|에서|으로|보다|처럼|만큼|정도|이상|이하|미만|초과|짜리|쯤|씩|당|[은는이가을를에의로도만과와고나]))`,
  'g',
);

const NUMERIC_KO_UNIT_RE = new RegExp(
  `(\\d+(?:\\.\\d+)?)\\s+(도|배|원|달러|분|초|시간|층|명|개|건|회|차|페이지|쪽)${UNIT_TRAIL}`,
  'g',
);

const NUMERIC_SYMBOL_UNIT_RE = new RegExp(
  `(\\d+(?:[.,]\\d+)?)\\s*(${SYMBOL_UNIT_PATTERN})${UNIT_TRAIL}`,
  'g',
);

const SINO_SYMBOL_UNIT_RE = new RegExp(
  `${BOUNDARY_START}(${SINO_SEQ})\\s*(${SYMBOL_UNIT_PATTERN})${UNIT_TRAIL}`,
  'g',
);

/** 금액을 한국어 읽기 좋은 모양으로 포맷해요 (예: 3500000 -> "350만 원", 12000 -> "12,000원"). */
function formatKoreanWon(amount: number): string {
  if (amount >= 100_000_000) {
    const eok = Math.floor(amount / 100_000_000);
    const rem = amount % 100_000_000;
    if (rem === 0) return `${eok.toLocaleString('en-US')}억 원`;
    if (rem % 10_000 === 0) {
      return `${eok.toLocaleString('en-US')}억 ${(rem / 10_000).toLocaleString('en-US')}만 원`;
    }
    return `${amount.toLocaleString('en-US')}원`;
  }
  if (amount >= 100_000 && amount % 10_000 === 0) {
    return `${(amount / 10_000).toLocaleString('en-US')}만 원`;
  }
  return `${amount.toLocaleString('en-US')}원`;
}

const CURRENCY_WON_RE = new RegExp(`${BOUNDARY_START}(${SINO_SEQ})\\s*원${UNIT_TRAIL}`, 'g');

const CURRENCY_DOLLAR_RE = new RegExp(`${BOUNDARY_START}(${SINO_SEQ})\\s*달러${UNIT_TRAIL}`, 'g');

// 한자어 수사 + 명확한 시간·날짜·온도·수량 단위
// 1글자 수사는 일반 단어와 겹치지 않도록 2글자 이상 수사나 명확한 단위만 허용해요.
const SINO_YEAR_RE = new RegExp(
  `${BOUNDARY_START}([일이][천]\\s*[영공일이삼사오육륙칠팔구십백]+)\\s*년${UNIT_TRAIL}`,
  'g',
);

const SINO_MONTH_DAY_RE = new RegExp(
  `${BOUNDARY_START}(십[일이]|[일이삼사오육칠팔구])\\s*월\\s*(삼십일|삼십|이십[일이삼사오육칠팔구]?|십[일이삼사오육칠팔구]?|[일이삼사오육칠팔구])\\s*일${UNIT_TRAIL}`,
  'g',
);

const SINO_COUNTER_UNITS = '분|초|시간|층|도|배|페이지|쪽|건|명|개|회|차';
const SINO_COUNTER_RE = new RegExp(
  `${BOUNDARY_START}(${SINO_SMALL_SEQ})\\s*(${SINO_COUNTER_UNITS})${UNIT_TRAIL}`,
  'g',
);

const NATIVE_TENS_PAT = '아흔|여든|일흔|예순|서른|마흔|스물|스무|열|쉰';
const NATIVE_ONES_PAT = '다섯|여섯|일곱|여덟|아홉|하나|한|두|둘|세|셋|네|넷';
const NATIVE_SEQ = `(?:(?:${NATIVE_TENS_PAT})\\s*(?:${NATIVE_ONES_PAT})?|(?:${NATIVE_ONES_PAT}))`;

// 시각: "세 시 반" -> "3시 30분", "열두 시" -> "12시"
const NATIVE_TIME_HALF_RE = new RegExp(
  `${BOUNDARY_START}(${NATIVE_SEQ})\\s*시\\s*반${UNIT_TRAIL}`,
  'g',
);

const NATIVE_TIME_RE = new RegExp(`${BOUNDARY_START}(${NATIVE_SEQ})\\s*시${UNIT_TRAIL}`, 'g');

const NATIVE_DURATION_RE = new RegExp(`${BOUNDARY_START}(${NATIVE_SEQ})\\s*시간${UNIT_TRAIL}`, 'g');

/**
 * 받아쓴 한국어 문장의 숫자, 소수점, 과학·IT·금액·날짜·시각 단위를 표준 표기로 정규화해요.
 * - "삼십 퍼센트" -> "30%"
 * - "이 점 오 기가바이트" -> "2.5GB"
 * - "오백 밀리그램" -> "500mg"
 * - "삼백오십만 원" -> "350만 원"
 * - "오후 세 시 반" -> "오후 3시 30분"
 */
export function normalizeSpokenNumbers(text: string): string {
  if (!text) return text;

  let out = text;

  // 1) 소수점: "영 점 영 오" -> "0.05", "이 점 오 기가" -> "2.5 기가", "3 점 5 프로" -> "3.5 프로"
  out = out.replace(DECIMAL_RE, (full, lead: string, intPart: string, fracPart: string) => {
    const intVal = /^\d+$/.test(intPart) ? Number(intPart) : parseSinoKoreanNumber(intPart);
    const fracStr = /^\d+$/.test(fracPart) ? fracPart : parseDecimalDigits(fracPart);
    if (intVal === null || fracStr === null) return full;
    return `${lead}${intVal}.${fracStr}`;
  });

  // 2) 아라비아 숫자 + 한글 단위 -> 표준 기호 ("30 퍼센트" -> "30%", "2.5 기가바이트" -> "2.5GB")
  out = out.replace(NUMERIC_SYMBOL_UNIT_RE, (_, num: string, unit: string) => {
    const sym = SYMBOL_UNIT_MAP.get(unit) ?? unit;
    return `${num}${sym}`;
  });
  // 아라비아 숫자 + 한국어 단위 공백 정리 ("36.5 도" -> "36.5도")
  out = out.replace(NUMERIC_KO_UNIT_RE, '$1$2');

  // 3) 한자어 수사 + 표준 기호 단위 ("삼십 퍼센트" -> "30%", "오백 밀리그램" -> "500mg")
  out = out.replace(SINO_SYMBOL_UNIT_RE, (full, lead: string, numText: string, unit: string) => {
    const val = parseSinoKoreanNumber(numText);
    if (val === null) return full;
    // "일 프로"(1%)는 자연스럽지만, 1글자 "이/사/오" + "프로"가 다른 말과 겹칠 일은 앞 경계로 막혀요.
    const sym = SYMBOL_UNIT_MAP.get(unit) ?? unit;
    return `${lead}${val}${sym}`;
  });

  // 4) 연도 & 날짜 ("이천이십육 년" -> "2026년", "십이 월 이십팔 일" -> "12월 28일")
  out = out.replace(SINO_YEAR_RE, (full, lead: string, yearText: string) => {
    const y = parseSinoKoreanNumber(yearText);
    if (y === null || y < 1900 || y > 2199) return full;
    return `${lead}${y}년`;
  });

  out = out.replace(SINO_MONTH_DAY_RE, (full, lead: string, mText: string, dText: string) => {
    const m = parseSinoKoreanNumber(mText);
    const d = parseSinoKoreanNumber(dText);
    if (m === null || d === null || m < 1 || m > 12 || d < 1 || d > 31) return full;
    return `${lead}${m}월 ${d}일`;
  });

  // 5) 금액 ("삼백오십만 원" -> "350만 원", "만 이천 원" -> "12,000원", "이십 달러" -> "20달러")
  out = out.replace(CURRENCY_WON_RE, (full, lead: string, numText: string) => {
    const compact = numText.replace(/\s+/g, '');
    // "일원"(하나의 원소/지역), "이원"(이원화) 같은 1글자 오탐 방지: 10원 이상 또는 2글자 이상만 변환
    if (compact.length === 1) return full;
    const val = parseSinoKoreanNumber(numText);
    if (val === null || val <= 0) return full;
    return `${lead}${formatKoreanWon(val)}`;
  });

  out = out.replace(CURRENCY_DOLLAR_RE, (full, lead: string, numText: string) => {
    const val = parseSinoKoreanNumber(numText);
    if (val === null || val <= 0) return full;
    return `${lead}${val.toLocaleString('en-US')}달러`;
  });

  // 6) 고유어 시각·시간 ("세 시 반" -> "3시 30분", "열두 시" -> "12시", "두 시간" -> "2시간")
  out = out.replace(NATIVE_TIME_HALF_RE, (full, lead: string, numText: string) => {
    const h = parseNativeKoreanNumber(numText);
    if (h === null || h < 1 || h > 12) return full;
    return `${lead}${h}시 30분`;
  });

  out = out.replace(NATIVE_TIME_RE, (full, lead: string, numText: string) => {
    const h = parseNativeKoreanNumber(numText);
    if (h === null || h < 1 || h > 12) return full;
    return `${lead}${h}시`;
  });

  out = out.replace(NATIVE_DURATION_RE, (full, lead: string, numText: string) => {
    const h = parseNativeKoreanNumber(numText);
    if (h === null || h < 1 || h > 24) return full;
    return `${lead}${h}시간`;
  });

  // 7) 한자어 수사 + 일반 단위 ("십오 분" -> "15분", "삼십육 도" -> "36도", "이백 건" -> "200건")
  // 1글자 수사(일/이/삼/사/오 등)는 "일부", "이분(이 사람)", "일도(하나도)", "이차", "일차", "삼분" 오탐을 막기 위해
  // 2글자 이상 수사(10 이상)나 소수점/온도/명확한 숫자 문맥만 변환해요.
  out = out.replace(SINO_COUNTER_RE, (full, lead: string, numText: string, unit: string) => {
    const compact = numText.replace(/\s+/g, '');
    if (compact.length < 2) return full;
    const val = parseSinoKoreanNumber(numText);
    if (val === null || val <= 0) return full;
    return `${lead}${val}${unit}`;
  });

  return out;
}
