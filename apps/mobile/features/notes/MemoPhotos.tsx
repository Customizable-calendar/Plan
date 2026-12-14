import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fileUrl, photoThumbUrl } from '@/features/editor';

// 메모 기록 말풍선 안에 붙인 사진을 작게 보여줘요. 주소는 사진함에서 받아 와요.
// 작은 사진을 누르면 화면 가득 크게 보고, 그 메모의 사진끼리 옆으로 넘겨 봐요.

export function MemoPhotos({ ids }: { ids: string[] }) {
  // 크게 보고 있는 사진의 순서. null이면 닫혀 있어요.
  const [open, setOpen] = useState<number | null>(null);
  if (ids.length === 0) return null;
  return (
    <>
      <View className="flex-row flex-wrap gap-1.5">
        {ids.map((id, i) => (
          <MemoPhoto key={id} id={id} onPress={() => setOpen(i)} />
        ))}
      </View>
      {open !== null ? <PhotoViewer ids={ids} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** 사진 id로 주소를 받아 와요. 실패하면 'failed'예요. */
function usePhotoUrl(id: string, resolve: (id: string) => Promise<string>) {
  const [url, setUrl] = useState<string | null | 'failed'>(null);
  useEffect(() => {
    let alive = true;
    resolve(id)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setUrl('failed'));
    return () => {
      alive = false;
    };
  }, [id, resolve]);
  return url;
}

function MemoPhoto({ id, onPress }: { id: string; onPress: () => void }) {
  const url = usePhotoUrl(id, photoThumbUrl);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="imagebutton"
      accessibilityLabel="붙인 사진 크게 보기"
      className="h-20 w-20 overflow-hidden rounded-lg bg-muted active:opacity-80"
    >
      {url && url !== 'failed' ? (
        <Image source={{ uri: url }} className="h-20 w-20" resizeMode="cover" />
      ) : null}
    </Pressable>
  );
}

/** 화면 가득 사진 보기. 옆으로 밀거나 화살표로 넘기고, 닫기나 뒤로 가기로 닫아요. */
function PhotoViewer({
  ids,
  start,
  onClose,
}: {
  ids: string[];
  start: number;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(start);
  const last = ids.length - 1;

  function go(next: number, animated = true) {
    const target = Math.max(0, Math.min(last, next));
    scroll.current?.scrollTo({ x: target * width, animated });
    setPage(target);
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View className="flex-1 bg-black">
        <ScrollView
          ref={scroll}
          horizontal
          // pagingEnabled: 손을 떼면 가장 가까운 한 장에 멈춰요.
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          // 처음에 누른 사진부터 보여줘요. 웹은 contentOffset을 안 따라서 onLayout에서 한 번 더 옮겨요.
          contentOffset={{ x: start * width, y: 0 }}
          onLayout={() => go(start, false)}
          onScroll={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
        >
          {ids.map((id) => (
            <Pressable key={id} onPress={onClose} style={{ width, height }} accessible={false}>
              <BigPhoto id={id} />
            </Pressable>
          ))}
        </ScrollView>

        <View
          className="absolute left-0 right-0 flex-row items-center justify-between px-4"
          style={{ top: insets.top + 8 }}
        >
          <Text className="text-sm font-medium text-white">
            {ids.length > 1 ? `${page + 1} / ${ids.length}` : ''}
          </Text>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="사진 닫기"
            hitSlop={10}
            className="h-10 w-10 items-center justify-center rounded-full bg-white/15"
          >
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={22}
              tintColor="#ffffff"
            />
          </Pressable>
        </View>

        {page > 0 ? <Arrow side="left" onPress={() => go(page - 1)} /> : null}
        {page < last ? <Arrow side="right" onPress={() => go(page + 1)} /> : null}
      </View>
    </Modal>
  );
}

/**
 * 크게 보는 사진 한 장. 작은 그림이 아니라 원본을 받아서, 잘리지 않게 화면 안에 맞춰요.
 * 원본은 받는 데 몇 초 걸릴 수 있어서, 그동안 이미 받은 작은 그림을 같은 자리에 보여줘요.
 */
function BigPhoto({ id }: { id: string }) {
  const url = usePhotoUrl(id, fileUrl);
  const thumb = usePhotoUrl(id, photoThumbUrl);
  if (url === 'failed') {
    return (
      <View className="flex-1 items-center justify-center">
        <Text className="text-sm text-white/70">사진을 불러오지 못했어요</Text>
      </View>
    );
  }
  if (!url) {
    return (
      <View className="flex-1 items-center justify-center">
        {thumb && thumb !== 'failed' ? (
          <Image
            source={{ uri: thumb }}
            resizeMode="contain"
            className="absolute inset-0 opacity-60"
          />
        ) : null}
        <ActivityIndicator color="#ffffff" />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: url }}
      resizeMode="contain"
      accessibilityLabel="붙인 사진"
      className="flex-1"
    />
  );
}

function Arrow({ side, onPress }: { side: 'left' | 'right'; onPress: () => void }) {
  const left = side === 'left';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={left ? '이전 사진' : '다음 사진'}
      hitSlop={8}
      className={`absolute top-1/2 -mt-5 h-10 w-10 items-center justify-center rounded-full bg-white/15 ${
        left ? 'left-3' : 'right-3'
      }`}
    >
      <SymbolView
        name={
          left
            ? { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }
            : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
        }
        size={24}
        tintColor="#ffffff"
      />
    </Pressable>
  );
}
