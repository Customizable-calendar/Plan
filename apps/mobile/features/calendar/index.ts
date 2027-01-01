// 이 기능이 밖으로 내보내는 것만 적어요. `feature`는 앱에 붙는 위치예요 (lib/feature.ts).
import { defineFeature } from '@/lib/feature';

import { HomeSchedule } from './HomeSchedule';
import { TodayEventsSection } from './TodayEventsSection';

export {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
  filterCleanHashtags,
  isUnnaturalHashtagToken,
  parseDocumentForTagging,
  type DocumentAutoTagOptions,
  type DocumentAutoTagResult,
  type DocumentTemplateHint,
  type ParsedDocumentForTagging,
} from './autoTags';
export { CalendarScreen } from './CalendarScreen';
export {
  buildClusterNamingPayload,
  clusterDocuments,
  extractDocumentZoneFeatures,
  type ClusterNamingPayloadItem,
  type DocumentClusterGroup,
  type DocumentClusterInput,
  type DocumentClusterMode,
  type DocumentClusterResult,
  type DocumentClusterSnapshot,
} from './documentClustering';
export {
  canNameDocumentClustersWithAi,
  sanitizeClusterLabel,
  suggestDocumentClusterNamesWithAi,
} from './documentClusterNamingAi';
export { DocumentClusterView } from './DocumentClusterView';
export {
  HashtagGraphSheet,
  type HashtagGraphSource,
  type HashtagGraphViewMode,
} from './HashtagGraphSheet';
export { HiddenTagDisclosure } from './HiddenTagDisclosure';
export { TodayEventsSection };
export {
  confirmAndSaveTimeSlot,
  listCalendarEvents,
  listCalendarTasks,
  loadCalendar,
  saveCalendarTask,
  useCalendar,
} from './data';
export {
  embedDocumentsWithLocalModel,
  useCalendarTagSimilarity,
  useLocalDocumentEmbeddings,
  type LocalDocumentEmbedding,
} from './embeddingEngine';
export {
  centerDocumentVectors,
  computeGuardedSynonymSimilarity,
  computeLexicalSimilarity,
  createHybridTagSimilarity,
} from './embeddingMath';
export {
  buildDurationChipOptions,
  buildRescheduleOptions,
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  getSeoulDayType,
  type DurationChipOption,
  type RescheduleOption,
} from './executionIntelligence';
export {
  isExecutionRemote,
  listExecutionRecords,
  onExecutionAccountChange,
  removeExecutionRecords,
  saveExecutionRecords,
  syncSubplanProgressToExecution,
  useExecutionRecords,
} from './executionStore';
export {
  dayKey,
  diffExecutionRecordDrafts,
  type ExecutionDraftDiff,
  filterExecutionTasksForDay,
  formatKoreanDayHeader,
  removeExecutionRecordsByCardIds,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
} from './model';
export { recordSlotChoiceFeedback, useSlotFeedbackEntries } from './slotFeedbackStore';
export {
  markAllSubplanStepsDone,
  recommendSubplanForTask,
  recordSubplanExecutionFeedback,
  saveTaskSubplanWithLearning,
  toggleSubplanStepDone,
  useAllTaskSubplans,
  useSubplanEpisodes,
  useTaskSubplan,
  type SubplanProgress,
} from './subplanStore';
export type { SubplanRecommendation, SubplanStep, TaskSubplan } from './subplanEngine';
export { TaskSubplanChecklist, TaskSubplanDisclosure } from './TaskSubplanDisclosure';
export { useResolvedCalendarTags } from './tagStore';

// 캘린더는 하단 탭이 아니라 왼쪽 메뉴 빠른 실행과 홈 「전체 보기」로 들어가요.
export const feature = defineFeature({
  id: 'calendar',
  owner: 'C',
  screens: [{ route: 'calendar', title: '캘린더' }],
  homeWidget: { slot: 'schedule', Component: HomeSchedule },
  lnb: [
    {
      section: 'quick',
      order: 20,
      label: '캘린더',
      icon: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
      href: '/calendar',
    },
  ],
});
