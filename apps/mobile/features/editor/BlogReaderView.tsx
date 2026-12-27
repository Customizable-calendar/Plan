import { Icon } from '@noteapp/ui';
import { ImageIcon } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { isEmptyPost, readerPost, type ReaderBlock } from './exportText';
import { FileImage } from './FileImage';

// 블로그 "미리보기". 독자가 보는 모습만 보여줘요. 작업 메모 칸(발행 관리, 점검, 회고),
// 안내 글, 빈 칸은 빼요. 읽기만 하고, 고치려면 「쓰기」로 가요.

interface Props {
  title: string;
  body: string;
  /** 양식의 기본 본문. 손대지 않은 안내 글과 예시 해시태그를 빼는 데 써요. */
  template?: string;
  /** 사진 주소를 받아요. 파일을 못 쓰는 환경이면 없어요(사진 자리로 보여줘요). */
  imageUrl?: (fileId: string) => Promise<string>;
  onWrite: () => void;
}

export function BlogReaderView({ title, body, template = '', imageUrl, onWrite }: Props) {
  const post = readerPost(body, template);

  if (isEmptyPost(post, template)) {
    return (
      <Pressable
        onPress={onWrite}
        accessibilityRole="button"
        className="items-center gap-1 rounded-xl border border-border bg-card px-4 py-8"
      >
        <Text className="text-sm font-semibold text-foreground">아직 독자가 볼 글이 없어요</Text>
        <Text className="text-xs text-muted-foreground">서론과 본론을 적어 보세요</Text>
      </Pressable>
    );
  }

  return (
    <View className="gap-3 rounded-xl border border-border bg-card px-4 py-5">
      <View className="gap-1">
        <Text className="text-2xl font-bold text-foreground">{title || '제목 없음'}</Text>
        {post.date ? <Text className="text-xs text-muted-foreground">{post.date}</Text> : null}
      </View>
      <View className="h-px bg-border" />
      {post.blocks.map((block, i) => (
        <Block key={i} block={block} imageUrl={imageUrl} />
      ))}
      {post.tags.length ? (
        <Text className="mt-2 text-sm leading-6 text-primary">{post.tags.join(' ')}</Text>
      ) : null}
    </View>
  );
}

function Block({
  block,
  imageUrl,
}: {
  block: ReaderBlock;
  imageUrl?: (fileId: string) => Promise<string>;
}) {
  switch (block.kind) {
    case 'heading':
      return <Text className="mt-3 text-lg font-bold text-foreground">{block.text}</Text>;
    case 'subheading':
      return <Text className="mt-1 text-base font-semibold text-foreground">{block.text}</Text>;
    case 'paragraph':
      return <Text className="text-[15px] leading-7 text-foreground">{block.text}</Text>;
    case 'item':
      return (
        <View className="flex-row gap-2 pl-1">
          <Text className="text-[15px] leading-7 text-muted-foreground">-</Text>
          <Text className="flex-1 text-[15px] leading-7 text-foreground">{block.text}</Text>
        </View>
      );
    case 'caption':
      return <Text className="-mt-1 text-center text-xs text-muted-foreground">{block.text}</Text>;
    case 'photo':
      // 사진은 블로그처럼 가운데에 놓아요. 아래 사진 설명도 가운데라 줄이 맞아요.
      return imageUrl ? (
        <View className="items-center">
          <FileImage fileId={block.fileId} resolve={imageUrl} />
        </View>
      ) : (
        <PhotoSlot label={block.alt} />
      );
    case 'slot':
      return <PhotoSlot label={`${block.alt} 자리`} empty />;
    case 'break':
      return <View className="h-4" />;
  }
}

/** 아직 사진이 없는 자리. 발행 전에 채울 곳을 알려줘요. */
function PhotoSlot({ label, empty }: { label: string; empty?: boolean }) {
  return (
    <View
      className={`items-center justify-center gap-1 rounded-lg py-8 ${
        empty ? 'border border-dashed border-border bg-muted' : 'bg-muted'
      }`}
    >
      <Icon as={ImageIcon} size={20} className="text-muted-foreground" />
      <Text className="text-xs text-muted-foreground">{label}</Text>
    </View>
  );
}
