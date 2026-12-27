import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';

import { useDataContextVersion } from '@/lib/local-first';
import { useThemeColors } from '@/lib/theme';

import { listMySessions, type SessionItem } from './data';

// 왼쪽 메뉴 세션 섹션 내용. 최근에 쓴 세션 3개와 「모든 세션」 줄이에요.
// 디자인 시스템 components/app/lnb.tsx처럼 섹션 제목 옆 ＋가 새 세션이에요(index.ts의 titleAction).
// 세션을 누르면 세션 화면과 똑같이 움직여요: 마지막 문서를 열고, 문서가 없으면 그 양식으로 새 문서를 열어요.
// 미완성 세션(양식 없음)은 메뉴에 두지 않아요. 세션 화면 맨 위에 모여 있어요.

/** 메뉴에 보여줄 최근 세션 수 */
const RECENT = 3;

function editorHref(s: SessionItem) {
  if (s.lastDocumentId) return `/editor/${s.lastDocumentId}`;
  return `/editor/new?templateId=${encodeURIComponent(s.templateId ?? '')}`;
}

export function LnbSessions({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [items, setItems] = useState<SessionItem[]>([]);
  const dataVersion = useDataContextVersion();
  useEffect(() => {
    listMySessions()
      .then(setItems)
      .catch(() => setItems([]));
  }, [dataVersion]);

  // listMySessions는 최근에 고친 세션이 위로 와요.
  const recent = items.filter((s) => s.templateId !== null).slice(0, RECENT);

  return (
    <>
      {recent.map((s) => (
        <Row
          key={s.id}
          // 블로그는 양식 이름("맛집 리뷰", "사진 포스트")이 세션을 더 잘 알려줘요.
          label={s.templateName}
          icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
          onPress={() => onNavigate(editorHref(s))}
        />
      ))}
      <Row
        label="모든 세션"
        icon={{ ios: 'folder', android: 'folder', web: 'folder' }}
        onPress={() => onNavigate('/sessions')}
      />
    </>
  );
}

function Row(props: { label: string; icon: SymbolViewProps['name']; onPress: () => void }) {
  const { colors } = useThemeColors();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="link"
      className="h-11 flex-row items-center gap-3 rounded-md px-2 active:bg-muted"
    >
      <SymbolView name={props.icon} size={19} tintColor={colors.mutedForeground} />
      <Text className="flex-1 text-[15px] text-foreground" numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
}
