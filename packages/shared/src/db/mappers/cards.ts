// cards_cards 행(snake_case) ↔ 앱 Card(camelCase). (담당: B)
import { normalizeHashtagList } from '../../tags';
import type { Card } from '../../types';
import type { Tables, TablesInsert } from '../database.types';

export type CardRow = Tables<'cards_cards'>;
export type CardInsert = TablesInsert<'cards_cards'>;

/** DB는 +00:00으로 돌려줘요. 앱 약속(ISO 8601, UTC, Z)에 맞춰요. */
const iso = (value: string) => new Date(value).toISOString();
const isoOrUndefined = (value: string | null) => (value === null ? undefined : iso(value));

export function toCard(row: CardRow): Card {
  const card: Card = {
    id: row.id,
    type: row.type,
    status: row.status,
    title: row.title,
    startAt: isoOrUndefined(row.start_at),
    endAt: isoOrUndefined(row.end_at),
    dueAt: isoOrUndefined(row.due_at),
    personName: row.person_name ?? undefined,
    source: {
      kind: 'note',
      noteId: row.source_note_id,
      span: [row.source_start, row.source_end],
      ...(row.source_stt_note_id !== null && row.source_ms !== null
        ? { recording: { sttNoteId: row.source_stt_note_id, ms: row.source_ms } }
        : {}),
    },
    createdAt: iso(row.created_at),
  };
  if (row.tags.length > 0) card.tags = row.tags;
  return card;
}

/** user_id는 DB가 auth.uid()로 채워요. RLS가 본인 것만 넣게 막아요. */
export function toCardInsert(card: Card): CardInsert {
  return {
    id: card.id,
    type: card.type,
    status: card.status,
    title: card.title,
    start_at: card.startAt ?? null,
    end_at: card.endAt ?? null,
    due_at: card.dueAt ?? null,
    person_name: card.personName ?? null,
    tags: normalizeHashtagList(card.tags),
    source_note_id: card.source.noteId,
    source_start: card.source.span[0],
    source_end: card.source.span[1],
    source_stt_note_id: card.source.recording?.sttNoteId ?? null,
    source_ms: card.source.recording?.ms ?? null,
    created_at: card.createdAt,
  };
}
