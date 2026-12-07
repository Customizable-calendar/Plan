-- 받아쓰기에서 나온 카드가 어느 녹음 노트(stt_notes)의 몇 초에서 나왔는지 남겨요. (담당: B)
-- 카드에서 "녹음 12:34에서 나왔어요"를 누르면 그 부분을 들어요. 받아쓰기가 아닌 카드는 둘 다 비워요.
-- 녹음 노트를 지워도 카드는 남겨요(링크만 끊겨요). 그래서 외래 키는 걸지 않아요.

alter table public.cards_cards
  add column source_stt_note_id text,
  add column source_ms integer check (source_ms is null or source_ms >= 0),
  add constraint cards_cards_source_recording_pair
    check ((source_stt_note_id is null) = (source_ms is null));
