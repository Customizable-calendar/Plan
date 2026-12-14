-- 캘린더·카드·세션(C/B/A): 메모(notes_notes)와 동일한 규격의 해시태그(#포함) 배열 컬럼을 추가해요.
-- 앱 타입은 packages/shared/src/types/{calendar,card,document,session}.ts,
-- 변환은 packages/shared/src/db/mappers/{calendar,cards,docs}.ts예요.

alter table public.calendar_events
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index calendar_events_tags_idx on public.calendar_events using gin (tags);

alter table public.cards_cards
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index cards_cards_tags_idx on public.cards_cards using gin (tags);

alter table public.docs_documents
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index docs_documents_tags_idx on public.docs_documents using gin (tags);

alter table public.docs_sessions
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index docs_sessions_tags_idx on public.docs_sessions using gin (tags);
