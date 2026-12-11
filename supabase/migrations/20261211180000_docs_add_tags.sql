-- 세션 문서·세션(A): 캘린더·메모와 같은 해시태그(#포함)를 세션 노트에도 저장해요.
-- 앱 타입은 packages/shared/src/types/document.ts, session.ts, 변환은 packages/shared/src/db/mappers/docs.ts예요.

alter table public.docs_documents
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index docs_documents_tags_idx on public.docs_documents using gin (tags);

alter table public.docs_sessions
  add column tags text[] not null default '{}'
    check (array_to_string(tags, ' ') ~ '^(#[^[:space:]#]+( |$))*$');

create index docs_sessions_tags_idx on public.docs_sessions using gin (tags);
