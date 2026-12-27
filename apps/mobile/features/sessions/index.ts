// 이 기능이 밖으로 내보내는 것만 적어요. `feature`는 앱에 붙는 위치예요 (lib/feature.ts).
import { defineFeature } from '@/lib/feature';

import { LnbSessions } from './LnbSessions';
import { RecentDocs } from './RecentDocs';

export { SessionsListScreen } from './SessionsListScreen';
// 막 쓰기(notes)가 기록을 오른쪽으로 넘기면 불러요.
export { createDraftSession } from './data';
// AI 초안(ai-draft)이 미완성 세션의 메모를 읽고, 문서로 만든 뒤 지울 때 불러요.
export { listDraftSessions, removeDraftSession } from './data';

// 세션은 왼쪽 메뉴 세션 섹션에서, 최근 문서는 홈에서 들어가요.
export const feature = defineFeature({
  id: 'sessions',
  owner: 'A',
  screens: [{ route: 'sessions', title: '세션' }],
  homeWidget: { slot: 'recent', Component: RecentDocs },
  lnb: [
    {
      section: 'sessions',
      order: 10,
      Component: LnbSessions,
      // 세션 제목 옆 ＋: 세션 화면을 열면서 새 문서 시트를 바로 띄워요(누를 때마다 새 시각을 붙여요).
      titleAction: { label: '새 세션', href: () => `/sessions?new=${Date.now()}` },
    },
  ],
});
