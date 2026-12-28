import {
  clockOf,
  type SpeakerNames,
  speakerLabel,
  type TimedText,
  toSrt,
  toTimedText,
} from './transcript';

// 받아쓴 글을 찾고(검색 탭), 문서로 옮기는(편집기) 데 쓰는 글 다루기. (담당: B)

/** 북마크, 하이라이트, 메모 한 개(녹음 시작부터 ms) */
export interface TranscriptMark {
  ms: number;
  text?: string;
  highlight?: boolean;
}

export interface TranscriptHit {
  /** 찾은 말이 나온 줄의 시작 시각 */
  ms: number;
  /** 찾은 말 앞뒤를 잘라 보여 줄 글 */
  snippet: string;
}

/** 받아쓴 줄에서 검색어가 처음 나온 곳. 대소문자는 가리지 않아요. 없으면 undefined */
export function findInTranscript(
  lines: readonly TimedText[],
  query: string,
  radius = 24,
): TranscriptHit | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim();
    const at = text.toLowerCase().indexOf(q);
    if (at < 0) continue;
    const from = Math.max(0, at - radius);
    const to = Math.min(text.length, at + q.length + radius);
    const snippet = `${from > 0 ? '...' : ''}${text.slice(from, to)}${to < text.length ? '...' : ''}`;
    return { ms: line.startMs, snippet };
  }
  return undefined;
}

/** 줄 시각 안에 든 마크인지 */
const lineAt = (lines: readonly TimedText[], ms: number) =>
  lines.find((l) => ms >= l.startMs && ms < Math.max(l.endMs, l.startMs + 1)) ??
  [...lines].reverse().find((l) => l.startMs <= ms);

/**
 * 받아쓰기 기록을 편집기 문서 본문으로 만들어요.
 * 맨 위에 녹음 정보, 그다음 하이라이트와 메모(있을 때만), 마지막에 시각 붙은 받아쓴 글.
 */
export function transcriptDocBody(input: {
  lines: readonly TimedText[];
  marks?: readonly TranscriptMark[];
  names?: SpeakerNames;
  /** "12/10 14:00 녹음, 32분" 같은 한 줄 */
  info?: string;
}): string {
  const { lines, marks = [], names, info } = input;
  const parts: string[] = [];
  if (info?.trim()) parts.push(info.trim());

  const picked = [...marks]
    .filter((m) => m.highlight || m.text?.trim())
    .sort((a, b) => a.ms - b.ms)
    .map((m) => {
      const line = lineAt(lines, m.ms);
      const who = line?.speaker === undefined ? '' : `${speakerLabel(line.speaker, names)}: `;
      if (m.text?.trim()) {
        const said = line ? ` (${who}${line.text})` : '';
        return `- [${clockOf(m.ms)}] ${m.text.trim()}${said}`;
      }
      return `- [${clockOf(m.ms)}] ${who}${line?.text ?? ''}`.trimEnd();
    });
  if (picked.length > 0) parts.push(['## 하이라이트와 메모', ...picked].join('\n'));

  if (lines.length > 0) parts.push(['## 받아쓴 글', toTimedText([...lines], names)].join('\n'));
  return parts.join('\n\n');
}

// "[0:05] 텍스트" 또는 "[1:02:03] 화자 1: 텍스트" 형태의 시각 붙은 줄
const TIMED_LINE = /^\s*\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]\s*(.+)$/;
/** 다음 줄까지 간격이 너무 길거나 마지막 줄일 때 자막을 보여 줄 기본 길이(ms) */
const DEFAULT_CUE_MS = 3000;
/** 문서 본문에서 추정한 자막 한 줄의 최대 길이(ms) */
const MAX_INFERRED_CUE_MS = 7000;

function parseClockMs(a: string, b: string, c?: string): number {
  const first = Number(a);
  const second = Number(b);
  if (c !== undefined) {
    return (first * 3600 + second * 60 + Number(c)) * 1000;
  }
  return (first * 60 + second) * 1000;
}

/** 받아쓴 글 섹션(## 받아쓴 글)이 있으면 그 안의 줄만 뽑고, 없으면 문서 전체 줄을 돌려줘요. */
function candidateTranscriptLines(body: string): string[] {
  const all = body.replace(/\r\n?/g, '\n').split('\n');
  const start = all.findIndex((line) => /^##\s+받아쓴 글\s*$/.test(line.trim()));
  if (start === -1) return all;

  const section: string[] = [];
  for (let i = start + 1; i < all.length; i += 1) {
    if (/^#{1,2}\s+/.test(all[i].trim())) break;
    section.push(all[i]);
  }
  return section.some((line) => TIMED_LINE.test(line)) ? section : all;
}

/**
 * 문서 본문에서 시각이 붙은 받아쓰기 줄(`[0:05] ...`)을 읽어 자막(TimedText) 목록으로 바꿔요.
 * 하이라이트 목록(`- [0:05] ...`)처럼 불릿으로 시작하는 줄은 건너뛰어요.
 */
export function parseTimedLinesFromDocument(body: string): TimedText[] {
  const raw: { startMs: number; text: string }[] = [];
  for (const line of candidateTranscriptLines(body)) {
    const match = TIMED_LINE.exec(line);
    if (!match) continue;
    const text = match[4].trim();
    if (!text) continue;
    raw.push({
      startMs: parseClockMs(match[1], match[2], match[3]),
      text,
    });
  }

  return raw.map((item, i) => {
    const next = raw[i + 1];
    const endMs =
      next && next.startMs > item.startMs
        ? Math.min(next.startMs, item.startMs + MAX_INFERRED_CUE_MS)
        : item.startMs + DEFAULT_CUE_MS;
    return {
      text: item.text,
      startMs: item.startMs,
      endMs: Math.max(endMs, item.startMs + 500),
    };
  });
}

/**
 * 시각이 붙은 받아쓰기 문서 본문을 자막 파일(SRT) 문자열로 바꿔요.
 * 받아쓰기 시각 줄이 없는 일반 문서면 null을 돌려줘요.
 */
export function documentToSrt(body: string): string | null {
  const lines = parseTimedLinesFromDocument(body);
  if (lines.length === 0) return null;
  return toSrt(lines);
}
