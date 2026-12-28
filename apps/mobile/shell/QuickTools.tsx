import { Icon } from '@noteapp/ui';
import { router } from 'expo-router';
import { MicIcon, SparklesIcon } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

// 홈 오른쪽 아래 빠른 실행 플로팅 버튼이에요.
// 주 버튼(마이크)을 한 번 누르면 받아쓰기 화면으로 이동해 바로 녹음을 시작하고,
// 위의 작은 버튼은 AI 초안 화면으로 바로 이어 줘요.
export function QuickTools() {
  return (
    <View className="absolute bottom-6 right-5 items-center gap-3" pointerEvents="box-none">
      <Pressable
        onPress={() => router.push('/draft')}
        accessibilityRole="button"
        accessibilityLabel="AI 초안"
        className="h-11 w-11 items-center justify-center rounded-full bg-ai shadow-lg shadow-black/20 active:opacity-80"
      >
        <Icon as={SparklesIcon} size={18} className="text-ai-foreground" />
      </Pressable>
      <Pressable
        onPress={() => router.push({ pathname: '/stt', params: { start: '1' } })}
        accessibilityRole="button"
        accessibilityLabel="빠른 녹음 시작"
        className="h-14 w-14 items-center justify-center rounded-full bg-primary shadow-lg shadow-black/20 active:opacity-80"
      >
        <Icon as={MicIcon} size={24} className="text-primary-foreground" />
      </Pressable>
    </View>
  );
}
