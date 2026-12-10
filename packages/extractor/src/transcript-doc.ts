import {
  clockOf,
  type SpeakerNames,
  speakerLabel,
  type TimedText,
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
