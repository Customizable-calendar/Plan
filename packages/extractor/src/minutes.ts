import { clockOf, type SpeakerNames, speakerLabel, type TimedText } from './transcript';

// 받아쓴 글을 회의록 모양(일시·길이·참석자·요약·대화)으로 바꿔요. 화면 없이 쓰는 순수 함수예요. (담당: B)
// Markdown은 그대로 파일로, Word는 minutesBlocks를 docx.ts가 문서로 만들어요.

/** 회의 정리(meeting-summary). 없으면 회의록에 대화만 들어가요. */
export interface MeetingSummary {
  overview?: string;
  decisions: string[];
  actions: { task: string; owner?: string; due?: string }[];
}

export interface MinutesInput {
  title: string;
  startedAt: Date;
  durationMs: number;
  lines: readonly TimedText[];
  names?: SpeakerNames;
  summary?: MeetingSummary;
}

/** 회의록 한 덩어리. 문서 형식(Markdown, Word)마다 모양만 달라요. */
export type MinutesBlock =
  | { kind: 'title'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'meta'; label: string; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'turn'; at: string; speaker?: string; text: string };

const pad = (n: number) => String(n).padStart(2, '0');

/** 2026-12-28 09:30 */
export function minutesDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 42분, 1시간 5분 (1분 안 되면 1분) */
export function minutesLength(ms: number): string {
  const total = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? (m > 0 ? `${h}시간 ${m}분` : `${h}시간`) : `${m}분`;
}

/** 같은 사람이 이어 말한 줄은 한 덩어리로 묶어요. 시각은 첫 줄 시각이에요. */
function turnsOf(lines: readonly TimedText[], names?: SpeakerNames): MinutesBlock[] {
  const out: { at: number; speaker?: number; text: string }[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && l.speaker !== undefined && last.speaker === l.speaker) last.text += ` ${l.text}`;
    else out.push({ at: l.startMs, speaker: l.speaker, text: l.text });
  }
  return out.map((t) => ({
    kind: 'turn' as const,
    at: clockOf(t.at),
    ...(t.speaker !== undefined ? { speaker: speakerLabel(t.speaker, names) } : {}),
    text: t.text,
  }));
}

export function minutesBlocks(input: MinutesInput): MinutesBlock[] {
  const blocks: MinutesBlock[] = [
    { kind: 'title', text: input.title },
    { kind: 'meta', label: '일시', text: minutesDate(input.startedAt) },
    { kind: 'meta', label: '길이', text: minutesLength(input.durationMs) },
  ];
  const speakers = [
    ...new Set(input.lines.flatMap((l) => (l.speaker === undefined ? [] : [l.speaker]))),
  ];
  if (speakers.length > 0) {
    blocks.push({
      kind: 'meta',
      label: '참석',
      text: speakers
        .sort((a, b) => a - b)
        .map((s) => speakerLabel(s, input.names))
        .join(', '),
    });
  }
  const s = input.summary;
  if (s?.overview?.trim()) {
    blocks.push({ kind: 'heading', text: '요약' }, { kind: 'paragraph', text: s.overview.trim() });
  }
  if (s && s.decisions.length > 0) {
    blocks.push({ kind: 'heading', text: '결정 사항' });
    for (const d of s.decisions) blocks.push({ kind: 'bullet', text: d });
  }
  if (s && s.actions.length > 0) {
    blocks.push({ kind: 'heading', text: '할 일' });
    for (const a of s.actions) {
      const who = [a.owner, a.due].filter(Boolean).join(', ');
      blocks.push({ kind: 'bullet', text: who ? `${a.task} (${who})` : a.task });
    }
  }
  blocks.push({ kind: 'heading', text: '대화' }, ...turnsOf(input.lines, input.names));
  return blocks;
}

/** Markdown 회의록 */
export function toMinutesMarkdown(input: MinutesInput): string {
  const out: string[] = [];
  let prev: MinutesBlock['kind'] | null = null;
  for (const b of minutesBlocks(input)) {
    // 목록·정보 줄은 붙여 쓰고, 다른 덩어리 사이엔 빈 줄을 둬요.
    const tight = prev === b.kind && (b.kind === 'meta' || b.kind === 'bullet');
    if (prev !== null && !tight) out.push('');
    if (b.kind === 'title') out.push(`# ${b.text}`);
    else if (b.kind === 'heading') out.push(`## ${b.text}`);
    else if (b.kind === 'meta') out.push(`- ${b.label}: ${b.text}`);
    else if (b.kind === 'bullet') out.push(`- ${b.text}`);
    else if (b.kind === 'paragraph') out.push(b.text);
    else out.push(`**[${b.at}]${b.speaker ? ` ${b.speaker}` : ''}** ${b.text}`);
    prev = b.kind;
  }
  return `${out.join('\n')}\n`;
}
