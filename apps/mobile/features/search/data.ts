import { findInTranscript, type TimedText } from '@noteapp/extractor';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { listSttNotes } from '@/features/stt';
import { listAllDocuments } from '@/lib/documents';
import { useDataContextVersion } from '@/lib/local-first';

// 이 기능의 데이터는 여기서만 가져와요. 화면은 아래 함수·훅만 써요.
// 사용자 본인의 문서(lib/documents)와 받아쓰기 기록(stt)을 검색하고, 예시 데이터는 개발자 더미 모드에서만 나와요.
export type SearchKind = 'doc' | 'stt';

export interface SearchItem {
  id: string;
  kind: SearchKind;
  title: string;
  preview?: string;
  when?: string;
  /** 정렬 기준 시각(ISO) */
  at: string;
  /** 문서 본문(검색용) */
  body?: string;
  /** 받아쓰기 줄(검색용, 찾은 시각으로 열어요) */
  lines?: TimedText[];
}

/** 검색 결과 한 줄. 받아쓰기면 찾은 말이 나온 시각(ms)도 있어요. */
export interface SearchHit {
  item: SearchItem;
  preview?: string;
  ms?: number;
}

export async function listSearchItems(): Promise<SearchItem[]> {
  const [docs, notes] = await Promise.all([listAllDocuments(), listSttNotes().catch(() => [])]);
  const docItems: SearchItem[] = docs.map((doc) => ({
    id: doc.id,
    kind: 'doc',
    title: doc.title,
    preview: doc.body.replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
    when: doc.updatedAt.slice(5, 10),
    at: doc.updatedAt,
    body: doc.body,
  }));
  const sttItems: SearchItem[] = notes.map((note) => ({
    id: note.id,
    kind: 'stt',
    title: note.title,
    preview: note.text.replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
    when: note.createdAt.slice(5, 10),
    at: note.createdAt,
    lines: note.segments.length
      ? note.segments.map((s) => ({ ...s }))
      : [{ text: note.text, startMs: 0, endMs: note.durationMs }],
  }));
  // 최근 것부터 섞어요(문서는 고친 때, 받아쓰기는 녹음한 때).
  return [...docItems, ...sttItems].sort((a, b) => b.at.localeCompare(a.at));
}

/** 제목, 문서 본문, 받아쓴 글에서 찾아요. 받아쓴 글에서 찾으면 그 부분 앞뒤를 미리보기로 보여 줘요. */
export function searchItems(items: SearchItem[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.map((item) => ({ item, preview: item.preview }));
  const hits: SearchHit[] = [];
  for (const item of items) {
    const inTitle = item.title.toLowerCase().includes(q);
    if (item.kind === 'stt') {
      const hit = findInTranscript(item.lines ?? [], q);
      if (hit) hits.push({ item, preview: hit.snippet, ms: hit.ms });
      else if (inTitle) hits.push({ item, preview: item.preview });
      continue;
    }
    const inBody = item.body
      ? findInTranscript([{ text: item.body, startMs: 0, endMs: 0 }], q)
      : undefined;
    if (inBody) hits.push({ item, preview: inBody.snippet });
    else if (inTitle) hits.push({ item, preview: item.preview });
  }
  return hits;
}

export function useItems() {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const dataVersion = useDataContextVersion();

  useFocusEffect(useCallback(() => setReload((n) => n + 1), []));

  useEffect(() => {
    let alive = true;
    listSearchItems()
      .then((list) => {
        if (alive) setItems(list);
      })
      .catch(() => {
        if (alive) setItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reload, dataVersion]);

  return { items, loading };
}
