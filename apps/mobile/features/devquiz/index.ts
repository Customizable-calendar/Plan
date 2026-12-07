// 이 기능이 밖으로 내보내는 것만 적어요. `feature`는 앱에 붙는 위치예요 (lib/feature.ts).
import { defineFeature } from '@/lib/feature';

import { DevquizSection } from './DevquizSection';

export { DevquizScreen } from './DevquizScreen';
export { DevquizSection };

// 개발자 계정(noteapp 계정 또는 팀원)으로 로그인했을 때만 왼쪽 메뉴에 보여요.
export const feature = defineFeature({
  id: 'devquiz',
  owner: 'B',
  lnb: [
    {
      section: 'more' as const,
      order: 20,
      label: '공부 퀴즈',
      icon: { ios: 'questionmark.circle', android: 'quiz', web: 'quiz' },
      href: '/devquiz',
      devOnly: true,
    },
  ],
  screens: [{ route: 'devquiz', title: '공부 퀴즈' }],
});
