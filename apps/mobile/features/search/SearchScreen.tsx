import { CountTabs, Icon, NoteRow, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { FileTextIcon, MicIcon, SearchIcon, XIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { useThemeColors } from '@/lib/theme';

import { type SearchHit, searchItems, useItems } from './data';

// 검색 화면. 디자인 시스템 개편안(한 줄 검색창, 개수 붙는 탭, 상자 없는 결과 목록)을 따라요.
// 문서와 받아쓰기 기록을 같이 찾아요. 받아쓴 글에서 찾으면 그 말이 나온 시각으로 녹음을 열어요.
export function SearchScreen() {
  const { colors } = useThemeColors();
  const { items, loading } = useItems();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');

  const hits = useMemo(() => searchItems(items, query), [items, query]);
  const docs = hits.filter((h) => h.item.kind === 'doc');
  const stts = hits.filter((h) => h.item.kind === 'stt');
  const shown = tab === 'doc' ? docs : tab === 'stt' ? stts : hits;

  const open = (hit: SearchHit) => {
    if (hit.item.kind === 'stt') {
      router.push({
        pathname: '/stt',
        params: { note: hit.item.id, ...(hit.ms !== undefined ? { at: String(hit.ms) } : {}) },
      });
      return;
    }
    router.push(`/editor/${hit.item.id}`);
  };

  return (
    <View className="flex-1 bg-background">
      <View className="px-5 pb-3 pt-4">
        <View className="h-11 flex-row items-center gap-2 rounded-lg bg-muted px-3">
          <Icon as={SearchIcon} size={18} className="text-muted-foreground" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="문서, 받아쓴 글 찾기"
            placeholderTextColor={colors.mutedForeground}
            accessibilityLabel="전체 검색"
            returnKeyType="search"
            className="flex-1 text-base text-foreground"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} accessibilityLabel="검색어 지우기" hitSlop={8}>
              <Icon as={XIcon} size={18} className="text-muted-foreground" />
            </Pressable>
          ) : null}
        </View>
      </View>

      <CountTabs
        items={[
          { key: 'all', label: '전체', count: hits.length },
          { key: 'doc', label: '문서', count: docs.length },
          { key: 'stt', label: '받아쓰기', count: stts.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-12 pt-2">
        {loading ? (
          <Text className="py-6 text-center text-sm text-muted-foreground">불러오는 중</Text>
        ) : shown.length === 0 ? (
          <Text className="py-6 text-center text-sm text-muted-foreground">
            찾는 내용이 없어요.
          </Text>
        ) : (
          shown.map((hit, index) => (
            <View key={`${hit.item.kind}-${hit.item.id}`}>
              {index > 0 ? <View className="h-px bg-border" /> : null}
              <Pressable onPress={() => open(hit)} accessibilityRole="link">
                <NoteRow
                  icon={hit.item.kind === 'stt' ? MicIcon : FileTextIcon}
                  title={hit.item.title}
                  preview={hit.preview}
                  when={hit.item.when ?? ''}
                />
              </Pressable>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}
