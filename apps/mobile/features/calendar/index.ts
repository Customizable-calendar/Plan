// 이 기능이 밖으로 내보내는 것만 적어요. `feature`는 앱에 붙는 위치예요 (lib/feature.ts).
import { defineFeature } from '@/lib/feature';

import { HomeSchedule } from './HomeSchedule';
import { TodayEventsSection } from './TodayEventsSection';

export {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  extractDocumentAutoHashtags,
  parseDocumentForTagging,
  type DocumentAutoTagOptions,
  type DocumentAutoTagResult,
  type DocumentTemplateHint,
  type ParsedDocumentForTagging,
} from './autoTags';
export { CalendarScreen } from './CalendarScreen';
export { HashtagGraphSheet } from './HashtagGraphSheet';
export { HiddenTagDisclosure } from './HiddenTagDisclosure';
export { TodayEventsSection };
export {
  confirmAndSaveTimeSlot,
  listCalendarEvents,
  listCalendarTasks,
  loadCalendar,
  useCalendar,
} from './data';
export { useCalendarTagSimilarity } from './embeddingEngine';
export {
  computeGuardedSynonymSimilarity,
  computeLexicalSimilarity,
  createHybridTagSimilarity,
} from './embeddingMath';
export {
  getHdcTestConfig,
  loadHdcTestConfig,
  resetHdcTestConfig,
  setHdcAlgorithmMode,
  setHdcFeatureEnabled,
  setHdcMasterEnabled,
  setHdcTestConfig,
  useHdcTestConfig,
} from './hdcConfigStore';
export {
  buildCorpusDotHashBsc4096,
  buildCorpusRriBsc4096,
  canonicalizeTagWithHdc,
  computeHdcGoldenHourTransfer,
  computeJamoHdcSimilarity,
  createHdcTagSimilarity,
  decodeSuperposedTagSetBsc4096,
  DEFAULT_HDC_TEST_CONFIG,
  encodeJamoBsc8192,
  encodeSuperposedTagSetBsc4096,
  encodeTagFhrr1024,
  fhrrCircularHourSimilarity,
  getActiveHdcConfig,
  getAtomicItemMemorySize,
  isHdcFeatureActive,
  lshBscToEstimatedCosine,
  projectFloatVectorToBsc4096,
  splitWordsWithPureHdc,
  testTagInBundleBsc4096,
  trainOnlineHdcTagPrototypes,
  type HdcAlgorithmMode,
  type HdcDayType,
  type HdcFeatureKey,
  type HdcSimilarityTelemetry,
  type HdcTestConfig,
} from './hdcEngine';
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
  saveExecutionRecords,
  useExecutionRecords,
} from './executionStore';
export {
  dayKey,
  filterExecutionTasksForDay,
  shiftDay,
  splitTitleAndTags,
  suggestSlotsAcrossDays,
  timeLabel,
} from './model';
export { recordSlotChoiceFeedback, useSlotFeedbackEntries } from './slotFeedbackStore';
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
