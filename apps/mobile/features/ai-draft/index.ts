// 이 기능이 밖으로 내보내는 것만 적어요. `feature`는 앱에 붙는 위치예요 (lib/feature.ts).
import { defineFeature } from '@/lib/feature';

export { DraftScreen } from './DraftScreen';
// 편집기 AI 시트(editor)가 쓰던 문서 안에서 카드로 채우기, 다시 쓰기를 할 때 불러요.
export { buildRequest, buildReviseRequest, REVISE_PRESETS } from './prompt';
export { resolveProvider } from './data';
// 일정끼리 묶는 쪽(캘린더)에서 읽어 가는 일정 키워드
export { listScheduleKeywords, type ScheduleKeywordRecord } from './keywords';
export type { ScheduleKeywords } from './organize';

export const feature = defineFeature({
  id: 'ai-draft',
  owner: 'B',
  screens: [{ route: 'draft', title: 'AI 초안', modal: true }],
});
