// 받아쓰기 점수판: 정답 글과 받아쓴 글을 비교해 글자 오류율(CER)을 내요. (담당: B)
// 한국어는 띄어쓰기가 사람마다 달라서 공백과 문장부호를 빼고 글자(음절)끼리 비교해요.
// 모델·설정을 바꾸기 전후를 같은 녹음으로 재서 "더 좋아졌다"를 숫자로 보여 주려고 써요.

export interface TranscriptScore {
  /** 글자 오류율. (바뀐 글자 + 빠진 글자 + 더 들어간 글자) / 정답 글자 수 */
  cer: number;
  /** 정답 글자 수(공백·문장부호 뺀 수) */
  refChars: number;
  /** 다른 글자로 받아쓴 수 */
  substitutions: number;
  /** 정답에 있는데 못 받아쓴 수 */
  deletions: number;
  /** 정답에 없는데 받아쓴 수(없는 말 지어내기) */
  insertions: number;
}

/** 점수에 넣는 글자: 숫자, 영문, 한글 자모·음절. 나머지(공백, 문장부호, 기호)는 빼요. */
const SCORED = /[0-9a-zㄱ-ㆎ가-힣]/;

/** 비교용 글자 목록. 유니코드 정규화(NFC) 뒤 소문자로 바꾸고 점수에 넣는 글자만 남겨요. */
export function scoringChars(text: string): string[] {
  return Array.from(text.normalize('NFC').toLowerCase()).filter((ch) => SCORED.test(ch));
}

interface Cell {
  cost: number;
  sub: number;
  del: number;
  ins: number;
}

const pick = (a: Cell, b: Cell) => (b.cost < a.cost ? b : a);

/**
 * 정답(ref)과 받아쓴 글(hyp)의 글자 오류를 세요(편집 거리).
 * 두 줄만 들고 계산해서 30분 녹음(글자 약 9천 개)도 메모리는 글자 수만큼만 써요.
 */
export function scoreTranscript(ref: string, hyp: string): TranscriptScore {
  const r = scoringChars(ref);
  const h = scoringChars(hyp);
  let prev: Cell[] = h.map((_, j) => ({ cost: j + 1, sub: 0, del: 0, ins: j + 1 }));
  prev.unshift({ cost: 0, sub: 0, del: 0, ins: 0 });
  for (let i = 1; i <= r.length; i++) {
    const row: Cell[] = [{ cost: i, sub: 0, del: i, ins: 0 }];
    for (let j = 1; j <= h.length; j++) {
      const diag = prev[j - 1]!;
      const same = r[i - 1] === h[j - 1];
      let best: Cell = same
        ? diag
        : { cost: diag.cost + 1, sub: diag.sub + 1, del: diag.del, ins: diag.ins };
      const up = prev[j]!;
      best = pick(best, { cost: up.cost + 1, sub: up.sub, del: up.del + 1, ins: up.ins });
      const left = row[j - 1]!;
      best = pick(best, { cost: left.cost + 1, sub: left.sub, del: left.del, ins: left.ins + 1 });
      row.push(best);
    }
    prev = row;
  }
  const end = prev[h.length]!;
  return {
    cer: r.length === 0 ? (h.length === 0 ? 0 : 1) : end.cost / r.length,
    refChars: r.length,
    substitutions: end.sub,
    deletions: end.del,
    insertions: end.ins,
  };
}

/** 처리 속도. 녹음 1초를 받아쓰는 데 든 시간(초). 1보다 작으면 녹음보다 빨라요. */
export function realTimeFactor(elapsedMs: number, audioMs: number): number {
  return audioMs > 0 ? elapsedMs / audioMs : 0;
}
