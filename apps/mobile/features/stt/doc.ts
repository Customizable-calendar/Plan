import {
  type SpeakerNames,
  type TimedText,
  type TranscriptMark,
  transcriptDocBody,
} from '@noteapp/extractor';
import type { Document } from '@noteapp/shared';

import { findDocument, putDocument } from '@/lib/documents';

// 받아쓰기 기록을 편집기 문서로 옮겨요(클로바노트 "노트로 보내기", Craft 녹음 블록 참고). (담당: B)
// 문서 id를 녹음 노트 id로 정해서, 같은 녹음은 문서 하나로만 남아요. 이미 있으면 고친 글을 덮지 않고 그 문서를 열어요.

const pad = (n: number) => String(n).padStart(2, '0');

export const docIdOfNote = (noteId: string) => `stt-doc-${noteId}`;

function infoLine(createdAt: string | undefined, durationMs: number | undefined): string {
  const parts: string[] = [];
  if (createdAt) {
    const d = new Date(createdAt);
    if (!Number.isNaN(d.getTime()))
      parts.push(
        `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} 녹음`,
      );
  }
  if (durationMs && durationMs > 0) parts.push(`${Math.max(1, Math.round(durationMs / 60000))}분`);
  return parts.join(', ');
}

/** 받아쓰기 기록을 문서로 만들고 그 문서를 돌려줘요. 이미 만들었으면 있는 문서를 그대로 돌려줘요. */
export async function saveTranscriptDocument(input: {
  noteId: string;
  title: string;
  lines: TimedText[];
  marks: TranscriptMark[];
  names?: SpeakerNames;
  createdAt?: string;
  durationMs?: number;
}): Promise<Document> {
  const id = docIdOfNote(input.noteId);
  const existing = await findDocument(id);
  if (existing) return existing;
  const iso = new Date().toISOString();
  // 새 녹음 노트 id는 stt-note-<시각>이라 녹음한 때를 알 수 있어요.
  const fromId = /^stt-note-(\d{12,})$/.exec(input.noteId)?.[1];
  const createdAt =
    input.createdAt ?? (fromId ? new Date(Number(fromId)).toISOString() : undefined);
  return putDocument({
    id,
    templateId: 'meeting-notes',
    title: input.title.trim() || '받아쓰기',
    body: transcriptDocBody({
      lines: input.lines,
      marks: input.marks,
      names: input.names,
      info: infoLine(createdAt, input.durationMs),
    }),
    cardIds: [],
    createdAt: iso,
    updatedAt: iso,
  });
}
