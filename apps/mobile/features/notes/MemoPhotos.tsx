import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';

import { photoThumbUrl } from '@/features/editor';

// 메모 기록 말풍선 안에 붙인 사진을 작게 보여줘요. 주소는 사진함에서 받아 와요.

export function MemoPhotos({ ids }: { ids: string[] }) {
  if (ids.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {ids.map((id) => (
        <MemoPhoto key={id} id={id} />
      ))}
    </View>
  );
}

function MemoPhoto({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    photoThumbUrl(id)
      .then((u) => alive && setUrl(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);
  return (
    <View className="h-20 w-20 overflow-hidden rounded-lg bg-muted">
      {url ? (
        <Image
          source={{ uri: url }}
          className="h-20 w-20"
          resizeMode="cover"
          accessibilityLabel="붙인 사진"
        />
      ) : null}
    </View>
  );
}
