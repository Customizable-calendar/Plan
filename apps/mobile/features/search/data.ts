import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { listAllDocuments } from '@/lib/documents';
import { useDataContextVersion } from '@/lib/local-first';

// 이 기능의 데이터는 여기서만 가져와요. 화면은 아래 함수·훅만 써요.
// 사용자 본인의 문서(lib/documents)를 검색하고, 예시 데이터는 개발자 더미 모드에서만 나와요.
export interface SearchItem {
  id: string;
  title: string;
  preview?: string;
  when?: string;
}

export async function listSearchItems(): Promise<SearchItem[]> {
  const docs = await listAllDocuments();
  return docs.map((doc) => ({
    id: doc.id,
    title: doc.title,
    preview: doc.body.replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
    when: doc.updatedAt.slice(5, 10),
  }));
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
