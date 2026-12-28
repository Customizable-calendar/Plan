import type { Note } from '@noteapp/shared';
import { Link } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';

import { useThemeColors } from '@/lib/theme';

import { splitMemoPhotos } from './photos';
import { QuickNoteInput } from './QuickNoteInput';
import { useQuickMemoSync } from './quickMemoSync';
import { useChecklists } from './useNotes';

interface Props {
  /** 저장한 뒤 이어서 할 일. 카드 탭에서는 카드 찾기를 넘겨요. 돌려준 글은 입력칸 아래에 보여요. */
  onSaved?: (text: string) => Promise<string | void>;
  /** 더는 쓰지 않아요. 최근 메모는 메모 화면(/notes)에서만 봐요. 카드 탭이 넘기고 있어서 남겨 뒀어요. */
  showRecent?: boolean;
  /** 화면이 열리면 바로 입력할 수 있게 */
  autoFocus?: boolean;
}

/** 막 쓰기 입력 + 메모 화면 입구 + 바로 아래 체크리스트. 카드 탭이 맨 위에 붙여요. */
export function QuickNoteSection({ onSaved, autoFocus }: Props) {
  // 카드 찾기에는 사진 줄을 뺀 글만 넘겨요.
  const handleSaved = (note: Note) => onSaved?.(splitMemoPhotos(note.text).text);

  // Android 전원 버튼 오버레이에서 저장한 빠른 메모를 자동으로 가져와 카드 추출까지 이어 줘요.
  useQuickMemoSync({ onSaved: handleSaved });

  return (
    <View className="gap-2">
      <View className="flex-row items-baseline justify-between">
        <Text className="text-xl font-bold text-foreground">막 쓰기</Text>
        {/* 중요한 메모와 기록을 함께 보는 곳. 입력칸 아래에 계속 보이지 않게 따로 열어요. */}
        <Link href="/notes" className="text-[13px] font-bold text-primary">
          메모 모두 보기
        </Link>
      </View>
      <QuickNoteInput onSaved={handleSaved} autoFocus={autoFocus} />
      <ChecklistSection />
    </View>
  );
}

/** 기록에서 "체크리스트로 만들기"를 한 메모. 막 쓰기와 같이 볼 수 있게 바로 아래에 둬요. */
function ChecklistSection() {
  const { colors } = useThemeColors();
  const { checklists, toggleItem, remove } = useChecklists();
  if (checklists.length === 0) return null;

  return (
    <View className="gap-2">
      <Text className="text-[13px] font-semibold text-muted-foreground">체크리스트</Text>
      {checklists.map((cl) => (
        <View
          key={cl.id}
          className="flex-row items-start gap-2 rounded-lg border border-border bg-card p-3"
        >
          <View className="flex-1 gap-1.5">
            {cl.items.map((it, i) => (
              <Pressable
                key={i}
                onPress={() => toggleItem(cl, i)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: it.checked }}
                accessibilityLabel={it.text}
                className="flex-row items-start gap-2"
              >
                <View
                  className={`mt-0.5 h-5 w-5 items-center justify-center rounded-sm border-2 ${
                    it.checked ? 'border-primary bg-primary' : 'border-muted-foreground'
                  }`}
                >
                  {it.checked ? (
                    <SymbolView
                      name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                      size={12}
                      tintColor={colors.primaryForeground}
                    />
                  ) : null}
                </View>
                <Text
                  className={`flex-1 text-[15px] leading-6 ${
                    it.checked ? 'text-muted-foreground line-through' : 'text-card-foreground'
                  }`}
                >
                  {it.text}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            onPress={() => remove(cl.id)}
            accessibilityRole="button"
            accessibilityLabel="체크리스트 지우기"
            hitSlop={8}
            className="h-7 w-7 items-center justify-center rounded-full active:bg-muted"
          >
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={16}
              tintColor={colors.mutedForeground}
            />
          </Pressable>
        </View>
      ))}
    </View>
  );
}
