import { SymbolView } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';

import { useSession } from '@/lib/auth';
import { useDevDummyMode, useDevMode } from '@/lib/dev-mode';
import { useThemeColors } from '@/lib/theme';

// 왼쪽 메뉴 맨 위 회원 정보. 누르면 설정으로 가요.
// 로그인·로그아웃에 맞춰 즉시 바뀌고, 개발자 모드·더미 데이터 활성 시 배지를 표시해요.

export function Profile({ onNavigate }: { onNavigate: (href: string) => void }) {
  const session = useSession();
  const devMode = useDevMode();
  const devDummyMode = useDevDummyMode();
  const { colors } = useThemeColors();

  const email = session?.user.email;
  const signedIn = Boolean(email);
  const name = email ? email.split('@')[0] : '로그인 필요';
  const detail = email ?? '설정에서 로그인해요';

  return (
    <Pressable
      onPress={() => onNavigate('/settings')}
      accessibilityRole="button"
      accessibilityLabel={`회원 정보 ${name}, 설정 열기`}
      className="flex-row items-center gap-3 px-5 pb-3 pt-4 active:bg-muted"
    >
      <View className="h-10 w-10 items-center justify-center rounded-full bg-primary-soft">
        {signedIn ? (
          <Text className="font-bold text-primary-soft-foreground">
            {name.slice(0, 1).toUpperCase()}
          </Text>
        ) : (
          <SymbolView
            name={{ ios: 'person.fill', android: 'person', web: 'person' }}
            size={20}
            tintColor={colors.primary}
          />
        )}
      </View>
      <View className="flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-[15px] font-bold text-foreground" numberOfLines={1}>
            {name}
          </Text>
          {devMode ? (
            <View className="rounded-full bg-primary-soft px-2 py-0.5">
              <Text className="text-[11px] font-semibold text-primary-soft-foreground">
                {devDummyMode ? '개발자 · 더미' : '개발자'}
              </Text>
            </View>
          ) : null}
        </View>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}
