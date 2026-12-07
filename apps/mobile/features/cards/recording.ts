import type { Card } from '@noteapp/shared';

import { extractFromText, getNoteText, rememberText } from './data';
import { putCards } from './store';

// 받아쓰기(stt)에서 나온 카드를 녹음 노트의 그 시각에 이어요. (담당: B)
// 카드에서 "녹음 12:34에서 나왔어요"를 누르면 그 부분을 듣고, 녹음 노트 요약에서도 카드 옆에 시각이 보여요.

interface TimedText {
  text: string;
  startMs: number;
}

/**
 * 원문(sourceText)의 글자 위치가 몇 ms에 말한 건지 찾아요.
 * 원문은 받아쓴 조각을 차례로 이은 글이라(화자 이름이 붙어도) 조각을 앞에서부터 찾아 위치를 맞춰요.
 */
export function msAt(sourceText: string, at: number, segments: TimedText[]): number | undefined {
  let cursor = 0;
  let found: number | undefined;
  for (const seg of segments) {
    const piece = seg.text.trim();
    if (!piece) continue;
    let i = sourceText.indexOf(piece, cursor);
    if (i < 0) i = sourceText.indexOf(piece.slice(0, 12), cursor);
    if (i < 0) continue;
    if (i > at) break;
    found = seg.startMs;
    cursor = i + 1;
  }
  return found;
}

/** 아직 녹음과 안 이어진 카드를 sttNoteId 녹음에 이어서 저장해요. 바뀐 카드 목록을 돌려줘요. */
export async function linkCardsToRecording(
  found: Card[],
  sttNoteId: string,
  segments: TimedText[],
): Promise<Card[]> {
  const linked: Card[] = [];
  const all = await Promise.all(
    found.map(async (card) => {
      if (card.source.recording) return card;
      const text = await getNoteText(card.source.noteId);
      const ms = (text ? msAt(text, card.source.span[0], segments) : undefined) ?? 0;
      const next: Card = { ...card, source: { ...card.source, recording: { sttNoteId, ms } } };
      linked.push(next);
      return next;
    }),
  );
  await putCards(linked);
  return all;
}

/**
 * 받아쓴 문장 하나로 카드를 만들어요. 일정·할 일이 보이면 그 카드로, 아니면 아이디어 카드로 넣어요.
 * 확인 기다리는 카드로 들어가요. 만든 카드를 돌려줘요.
 */
export async function addCardFromLine(
  line: string,
  recording?: { sttNoteId: string; ms: number },
): Promise<Card[]> {
  const text = line.trim();
  if (!text) return [];
  let cards = await extractFromText(text, { spoken: true });
  if (cards.length === 0) {
    cards = [
      {
        id: `line-${Date.now()}`,
        type: 'idea',
        status: 'suggested',
        title: text.length > 60 ? `${text.slice(0, 60)}...` : text,
        source: { kind: 'note', noteId: rememberText(text), span: [0, text.length] },
        createdAt: new Date().toISOString(),
      },
    ];
  }
  const out = recording ? cards.map((c) => ({ ...c, source: { ...c.source, recording } })) : cards;
  await putCards(out);
  return out;
}

/**
 * 받아쓰기 화자 이름으로 사람 카드를 찾거나 만들어요. 사용자가 직접 붙인 이름이라 확인한 카드로 넣어요.
 * 사람 카드 이름은 다음 받아쓰기의 내 단어로도 들어가요. 찾았거나 만든 카드를 돌려줘요.
 */
export async function ensurePersonCard(
  name: string,
  existing: Card[],
  recording?: { sttNoteId: string; ms: number },
): Promise<Card> {
  const clean = name.trim();
  const found = existing.find(
    (c) =>
      c.type === 'person' &&
      c.status !== 'dismissed' &&
      (c.title === clean || c.personName === clean),
  );
  if (found) return found;
  const card: Card = {
    id: `person-${Date.now()}`,
    type: 'person',
    status: 'confirmed',
    title: clean,
    personName: clean,
    source: {
      kind: 'note',
      noteId: rememberText(clean),
      span: [0, clean.length],
      ...(recording ? { recording } : {}),
    },
    createdAt: new Date().toISOString(),
  };
  await putCards([card]);
  return card;
}
