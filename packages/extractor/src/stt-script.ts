// 받아쓴 글에서 깨진 글자와 엉뚱한 언어 글자를 찾아 지워요. (담당: B)
// - whisper.cpp는 한글 한 글자(UTF-8 3바이트)가 조각 경계에서 잘리면 '�'(U+FFFD)를 내요.
// - SenseVoice·Whisper를 언어 자동(영어 섞어 말하기)으로 돌리면 한국어를 중국어·일본어로 잘못 알아들을 때가 있어요.
// Hermes에서도 돌게 유니코드 속성(\p{…}) 대신 글자 범위로 나눠요.

/** 화면에 안 보이거나 깨진 글자: 대체 문자, 제어 문자, 폭 없는 글자, 짝 잃은 서로게이트 */
function isBroken(cp: number): boolean {
  return (
    cp === 0xfffd ||
    (cp < 0x20 && cp !== 0x0a && cp !== 0x09) ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    cp === 0x2060 ||
    cp === 0xfeff ||
    (cp >= 0xd800 && cp <= 0xdfff)
  );
}

/** 이모지·그림 기호. SenseVoice는 감정·소리 꼬리표를 이모지로 바꿔 낼 때가 있어요. */
function isEmoji(cp: number): boolean {
  return (
    (cp >= 0x1f000 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    cp === 0xfe0f ||
    cp === 0x200d
  );
}

/** 한국어 받아쓰기에 나오면 잘못 알아들은 글자(한자, 가나, 키릴, 그리스, 아랍, 히브리, 태국, 인도 문자) */
function isForeign(cp: number): boolean {
  return (
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ffff) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x31f0 && cp <= 0x31ff) ||
    (cp >= 0xff66 && cp <= 0xff9d) ||
    (cp >= 0x0370 && cp <= 0x03ff) ||
    (cp >= 0x0400 && cp <= 0x04ff) ||
    (cp >= 0x0590 && cp <= 0x06ff) ||
    (cp >= 0x0900 && cp <= 0x097f) ||
    (cp >= 0x0e00 && cp <= 0x0e7f)
  );
}

const isHangul = (cp: number) =>
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0x1100 && cp <= 0x11ff) ||
  (cp >= 0x3131 && cp <= 0x318e);
const isLatinOrDigit = (cp: number) =>
  (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a);

/** 글자(한글·영문·숫자·다른 문자) 중 다른 문자가 차지하는 비율. 글자가 없으면 0 */
export function foreignScriptRatio(text: string): number {
  let letters = 0;
  let foreign = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isForeign(cp)) {
      foreign++;
      letters++;
    } else if (isHangul(cp) || isLatinOrDigit(cp)) letters++;
  }
  return letters === 0 ? 0 : foreign / letters;
}

/**
 * 다른 언어로 잘못 받아쓴 조각인지. 한국어로 다시 받아쓸지 정할 때 써요.
 * 한자 한두 글자("韓國")처럼 드물게 섞인 건 넘기고, 다른 문자가 3글자 넘거나 30% 넘으면 그래요.
 */
export function isWrongLanguage(text: string): boolean {
  let foreign = 0;
  for (const ch of text) if (isForeign(ch.codePointAt(0)!)) foreign++;
  return foreign > 3 || (foreign > 0 && foreignScriptRatio(text) >= 0.3);
}

/** 깨진 글자, 이모지, 다른 언어 글자를 지워요. 한글·영문·숫자·문장부호는 그대로예요. */
export function stripUnreadable(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isBroken(cp) || isEmoji(cp)) continue;
    out += isForeign(cp) ? ' ' : ch;
  }
  return out;
}
