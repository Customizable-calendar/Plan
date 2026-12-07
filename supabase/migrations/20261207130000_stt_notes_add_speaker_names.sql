-- 녹음 노트의 화자 이름(화자 번호 0부터 → 이름). (담당: B)
-- 예: {"0": "민성", "1": "서현"}. 사람 카드에서 고르거나 직접 적어요. 없으면 앱이 "화자 1"처럼 보여요.

alter table public.stt_notes
  add column speaker_names jsonb not null default '{}'
    check (jsonb_typeof(speaker_names) = 'object');
