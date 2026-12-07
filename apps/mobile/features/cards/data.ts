import { cardHints, extractCards } from '@noteapp/extractor';
import { type Card, type CardRow, fixtures, toCard, toCardInsert } from '@noteapp/shared';

import { isDevDummyMode } from '@/lib/dev-mode';
import { localFirstTable } from '@/lib/local-first';

// 카드 데이터는 여기서만 가져오고 저장해요. 화면은 store.ts를 거쳐요.
// 로그인 전: 이 기기에만 저장해요. 로그인 후: 기기와 계정(cards_cards, RLS로 본인 것만) 둘 다에 저장해요.
// 저장 방식은 lib/local-first.ts, 행 변환은 mapper(@noteapp/shared)예요.

// TODO(B, M2): 사용자 설정의 시간대로 바꿔요. (format.ts와 같이)
const timezone = 'Asia/Seoul';

const cards = localFirstTable<Card>({
  feature: 'cards',
  table: 'cards_cards',
  toRow: toCardInsert,
  fromRow: (row) => toCard(row as CardRow),
  seed: () => fixtures.cards,
});

const newestFirst = (a: Card, b: Card) => b.createdAt.localeCompare(a.createdAt);

export async function listCards(): Promise<Card[]> {
  return (await cards.list()).sort(newestFirst);
}

/** 확인·고치기·버리기 결과나 새로 찾은 카드를 저장해요. 같은 카드면 덮어써요. */
export async function saveCards(list: Card[]): Promise<void> {
  await cards.put(list);
}

export const saveCard = (card: Card) => saveCards([card]);

/** 카드를 지워요. AI가 찾은 카드로 바꿀 때 규칙으로 찾은 카드를 빼요. */
export async function deleteCards(ids: string[]): Promise<void> {
  await cards.remove(ids);
}

// "메모로 카드 만들기"로 넣어 본 메모. M2에는 메모(A)가 저장하고, 여기서는 noteId만 받아요.
const tried = new Map<string, string>();

/** 메모 원문으로 카드 후보를 만들어요. 규칙 추출기(@noteapp/extractor)를 기기에서 바로 돌려요. */
export async function extractFromText(
  text: string,
  options: { spoken?: boolean } = {},
): Promise<Card[]> {
  const now = new Date();
  const note = { id: `try-${now.getTime()}`, text, createdAt: now.toISOString() };
  tried.set(note.id, text);
  // spoken: 받아쓴 말(회의록). 마침표 없이도 말끝으로 나누고 지난 일은 빼요.
  return extractCards(note, { now, timezone, spoken: options.spoken });
}

/** AI가 찾은 카드의 원문을 기억해요(카드에서 원문으로 돌아갈 때 써요). 원문 id를 돌려줘요. */
export function rememberText(text: string): string {
  const id = `try-${Date.now()}`;
  tried.set(id, text);
  return id;
}

/** 카드가 나온 메모 원문. 개발자 더미 모드가 켜졌을 때만 예시 메모를 참조해요. */
export async function getNoteText(noteId: string): Promise<string | undefined> {
  if (tried.has(noteId)) return tried.get(noteId);
  if (isDevDummyMode()) {
    return fixtures.notes.find((n) => n.id === noteId)?.text;
  }
  return undefined;
}

/** 파서가 짐작한 부분 안내 ("오전·오후가 없어서 오후로 봤어요"). 확인 전 일정·할 일 카드만 */
export async function getHints(card: Card): Promise<string[]> {
  if (card.status !== 'suggested') return [];
  const text = await getNoteText(card.source.noteId);
  return text ? cardHints(card, text, timezone) : [];
}
