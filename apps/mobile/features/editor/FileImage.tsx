import { palette } from '@noteapp/ui';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  View,
} from 'react-native';

import { useThemeColors } from '@/lib/theme';

interface Props {
  fileId: string;
  /** 파일 id로 볼 수 있는 주소(서명된 URL)를 받아요. */
  resolve: (fileId: string) => Promise<string>;
  /** 여러 장을 옆으로 넘겨 볼 때는 정해진 칸을 채우고, 사진이 잘리지 않게 칸 안에 맞춰요. */
  inRow?: boolean;
}

/** 본문에 넣은 사진 한 장. 주소를 받아 오고, 사진 비율대로 보여줘요. */
export function FileImage({ fileId, resolve, inRow }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    resolve(fileId)
      .then((next) => {
        if (!alive) return;
        setUrl(next);
        // 사진의 가로세로 비율을 알아야 찌그러지지 않게 보여줄 수 있어요.
        Image.getSize(
          next,
          (w, h) => alive && h > 0 && setRatio(w / h),
          () => alive && setRatio(1),
        );
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [fileId, resolve]);

  if (failed) {
    return (
      <View className="items-center justify-center rounded-lg bg-muted px-4 py-6">
        <Text className="text-sm text-muted-foreground">사진을 불러오지 못했어요</Text>
      </View>
    );
  }
  if (!url || !ratio) {
    return (
      <View
        className={`items-center justify-center rounded-lg bg-muted ${inRow ? 'h-full w-full' : 'h-48'}`}
      >
        <ActivityIndicator color={palette.mutedForeground} />
      </View>
    );
  }
  if (inRow) {
    return (
      <Image
        source={{ uri: url }}
        accessibilityLabel="본문 사진"
        resizeMode="contain"
        className="h-full w-full rounded-lg bg-muted"
      />
    );
  }
  return (
    <Image
      source={{ uri: url }}
      accessibilityLabel="본문 사진"
      resizeMode="cover"
      className="w-full max-w-2xl rounded-lg bg-muted"
      // 비율은 사진마다 달라서 화면에서 계산한 값을 그대로 써요.
      style={{ aspectRatio: ratio }}
    />
  );
}

/**
 * 이어진 사진 여러 장. 한 장씩 옆으로 넘겨 봐요(SNS 게시물처럼).
 * 폰은 손가락으로 밀고, 마우스로는 양옆 화살표를 눌러요. 몇 번째 사진인지 숫자와 점으로 보여줘요.
 */
export function FileImageRow({
  fileIds,
  resolve,
  onPress,
}: {
  fileIds: string[];
  resolve: (fileId: string) => Promise<string>;
  /** 사진을 눌렀을 때 (넘기기와 따로 받아요) */
  onPress?: () => void;
}) {
  const { colors } = useThemeColors();
  const scroll = useRef<ScrollViewInstance>(null);
  // 한 장의 너비. 칸 너비를 재야 한 장씩 딱 맞게 넘어가요.
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const last = fileIds.length - 1;

  function go(next: number) {
    const target = Math.max(0, Math.min(last, next));
    scroll.current?.scrollTo({ x: target * width, animated: true });
    setPage(target);
  }

  return (
    <View className="gap-2">
      <View className="h-72" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 ? (
          <ScrollView
            ref={scroll}
            horizontal
            // pagingEnabled: 손을 떼면 가장 가까운 한 장에 멈춰요.
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
          >
            {fileIds.map((id) => (
              <Pressable key={id} onPress={onPress} style={{ width }} className="h-72 px-0.5">
                <FileImage fileId={id} resolve={resolve} inRow />
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        <View className="absolute right-2 top-2 rounded-full bg-foreground/60 px-2 py-0.5">
          <Text className="text-xs font-medium text-background">
            {page + 1} / {fileIds.length}
          </Text>
        </View>
        {page > 0 ? (
          <ArrowButton side="left" color={colors.foreground} onPress={() => go(page - 1)} />
        ) : null}
        {page < last ? (
          <ArrowButton side="right" color={colors.foreground} onPress={() => go(page + 1)} />
        ) : null}
      </View>

      <View className="flex-row justify-center gap-1.5">
        {fileIds.map((id, i) => (
          <Pressable
            key={id}
            onPress={() => go(i)}
            accessibilityRole="button"
            accessibilityLabel={`${i + 1}번째 사진 보기`}
            hitSlop={6}
            className={`h-1.5 rounded-full ${i === page ? 'w-4 bg-primary' : 'w-1.5 bg-border'}`}
          />
        ))}
      </View>
    </View>
  );
}

function ArrowButton({
  side,
  color,
  onPress,
}: {
  side: 'left' | 'right';
  color: string;
  onPress: () => void;
}) {
  const left = side === 'left';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={left ? '이전 사진' : '다음 사진'}
      hitSlop={8}
      className={`absolute top-1/2 -mt-4 h-8 w-8 items-center justify-center rounded-full bg-background/80 ${
        left ? 'left-2' : 'right-2'
      }`}
    >
      <SymbolView
        name={
          left
            ? { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }
            : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
        }
        size={20}
        tintColor={color}
      />
    </Pressable>
  );
}
