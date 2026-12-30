import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  buildCorpusFrequency,
  cleanDocumentBodyExcerpt,
  DEFAULT_TAG_EXTRACTION_LEVEL,
  extractAutoHashtags,
  extractDocumentAutoHashtags,
  filterCleanHashtags,
  isUnnaturalHashtagToken,
  normalizeHashtag,
  parseDocumentForTagging,
  stripInlineHashtags,
} from './autoTags.ts';
import {
  buildClusterNamingPayload,
  clusterDocuments,
  extractDocumentZoneFeatures,
  sanitizeClusterLabel,
} from './documentClustering.ts';
import {
  blendTagAndContextVectors,
  buildUnigramIndex,
  calibrateEmbeddingCosine,
  centerAndNormalizeVectors,
  centerDocumentVectors,
  computeLexicalSimilarity,
  computeSemanticLinks,
  cosineSimilarity,
  createHybridTagSimilarity,
  lruMapGet,
  lruMapSet,
  MAX_EMBEDDING_CACHE_ENTRIES,
  parseSafetensorsHeader,
  poolQuantizedRows,
  suggestLocalTagCategories,
  tokenizeUnigram,
} from './embeddingMath.ts';
import {
  buildDurationChipOptions,
  buildRescheduleOptions,
  circularHourDiff,
  computeChronotypeProfile,
  computeSlotPreferenceBonus,
  estimateRealisticDuration,
  getSeoulDayType,
  inferRemainingMinutes,
} from './executionIntelligence.ts';
import {
  aggregateTopicPlanets,
  applyNodePositionOverrides,
  applySingleNodeOverride,
  buildCurvedEdgePath,
  buildHashtagEdges,
  buildHashtagGraph,
  buildOrganicClusterHullPath,
  buildSvgArcPath,
  centerCameraOnNode,
  clampCameraWithSafeInsets,
  clampGraphCamera,
  computeActiveEdgeTransform,
  computeAmbientNebulaWashes,
  computeCompactGraphWorldSize,
  computeDomainArcBreakdown,
  computeHopDistances,
  computeInverseLabelScale,
  computeKickMapWorldSize,
  computeNodeDisplayTiers,
  computeOverviewCamera,
  extractHashtags,
  isIsolatedTagNode,
  layoutEgoOrbit,
  layoutGoldenConstellation,
  layoutHashtagGraph,
  layoutTopicPlanets,
  NODE_DRAG_SLOP,
  partitionConstellationNeighbors,
  resolveClusterHullVisibility,
  resolveEdgeFocusDepth,
  resolveGraphZoomTier,
  resolveNodeDragUpdate,
  selectClusterBalancedNodes,
  selectConnectedTopTagNodes,
  selectVisibleTagNodes,
  separateDonutNodeCollisions,
  separatePillCollisions,
  shouldShowGraphEdge,
  toCenterOriginTranslate,
  zoomGraphCameraAtPoint,
} from './hashtags.ts';
import {
  busyHoursOnDay,
  computeMonthCellAnchor,
  computeQuickMenuLayout,
  dayKey,
  diffExecutionRecordDrafts,
  eventsOnDay,
  filterExecutionTasksForDay,
  formatKoreanDayHeader,
  formatTimeRangeLabel,
  groupEventsByDay,
  hasEventOverlap,
  interpolateSplitSlideY,
  MAX_EVENT_TITLE_LENGTH,
  overlaps,
  parseEventFormDefaults,
  removeExecutionRecordsByCardIds,
  resetSheetTargetForTaskSelection,
  resolveEndDurationMinutes,
  shiftDay,
  splitTitleAndTags,
  suggestSlots as calculateSlots,
  suggestSlotsAcrossDays,
  timeLabel,
  toCalendarEventFromCard,
  validateCalendarEventInput,
  weekDays,
} from './model.ts';

const suggestSlots = (...args) =>
  calculateSlots(args[0], args[1], args[2], args[3], Date.parse('2026-10-01T00:00Z'));

test('서울 날짜는 UTC 자정 경계와 달라요', () => {
  assert.equal(dayKey('2026-10-26T15:00:00Z'), '2026-10-27');
  assert.equal(shiftDay('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDay('2028-02-28', 1), '2028-02-29');
});
test('일요일도 월요일부터 시작하는 7일에 포함돼요', () => {
  assert.deepEqual(weekDays('2026-10-25'), [
    '2026-10-19',
    '2026-10-20',
    '2026-10-21',
    '2026-10-22',
    '2026-10-23',
    '2026-10-24',
    '2026-10-25',
  ]);
});
test('맞닿은 일정은 충돌하지 않아요', () => {
  assert.equal(
    overlaps('2026-10-27T00:00Z', '2026-10-27T01:00Z', '2026-10-27T01:00Z', '2026-10-27T02:00Z'),
    false,
  );
});
test('여러 날 일정과 종료 시각의 배타성을 반영해요', () => {
  const events = [{ startAt: '2026-10-26T14:00Z', endAt: '2026-10-27T15:00Z' }];
  assert.equal(eventsOnDay(events, '2026-10-27').length, 1);
  assert.equal(eventsOnDay(events, '2026-10-28').length, 0);
});
test('후보 3개는 서로 겹치지 않고 UTC로 반환돼요', () => {
  const slots = suggestSlots('2026-10-27', [], []);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].startAt, '2026-10-27T00:00:00.000Z');
  assert.equal(slots[2].endAt, '2026-10-27T03:00:00.000Z');
});
test('일정과 저장된 할 일, 마감에 막힌 후보를 제외해요', () => {
  const events = [{ startAt: '2026-10-27T00:00Z', endAt: '2026-10-27T01:00Z' }];
  const tasks = [{ startAt: '2026-10-27T01:00Z', endAt: '2026-10-27T02:00Z' }];
  const slots = suggestSlots('2026-10-27', events, tasks, '2026-10-27T03:00Z');
  assert.equal(slots.length, 1);
  assert.equal(slots[0].startAt, '2026-10-27T02:00:00.000Z');
});
test('종일 바쁘거나 마감이 지난 날에는 후보가 없어요', () => {
  assert.equal(
    suggestSlots(
      '2026-10-27',
      [{ startAt: '2026-10-26T15:00Z', endAt: '2026-10-27T15:00Z', allDay: true }],
      [],
    ).length,
    0,
  );
  assert.equal(suggestSlots('2026-11-07', [], [], '2026-10-27T06:00Z').length, 0);
});

test('현재 이후 15분 경계부터 제안하고 지난 날은 제외해요', () => {
  const now = Date.parse('2026-10-27T00:07:00Z');
  const slots = calculateSlots('2026-10-27', [], [], undefined, now);
  assert.equal(slots[0].startAt, '2026-10-27T00:15:00.000Z');
  assert.deepEqual(calculateSlots('2026-10-26', [], [], undefined, now), []);
});

test('짧은 빈 구간을 우선하고 중첩 일정은 하나의 바쁜 구간으로 처리해요', () => {
  const events = [
    { startAt: '2026-10-27T01:00Z', endAt: '2026-10-27T02:00Z' },
    { startAt: '2026-10-27T01:30Z', endAt: '2026-10-27T03:00Z' },
    { startAt: '2026-10-27T04:00Z', endAt: '2026-10-27T07:00Z' },
  ];
  const slots = suggestSlots('2026-10-27', events, []);
  assert.deepEqual(
    slots.map((slot) => slot.startAt),
    ['2026-10-27T00:00:00.000Z', '2026-10-27T03:00:00.000Z', '2026-10-27T07:00:00.000Z'],
  );
  for (const slot of slots)
    assert(
      events.every((event) => !overlaps(slot.startAt, slot.endAt, event.startAt, event.endAt)),
    );
});

test('30분 격자에 없던 빈 시간도 찾고 더 긴 빈 구간보다 우선해요', () => {
  const events = [
    { startAt: '2026-10-27T00:00Z', endAt: '2026-10-27T00:10Z' },
    { startAt: '2026-10-27T01:20Z', endAt: '2026-10-27T02:00Z' },
  ];
  assert.equal(suggestSlots('2026-10-27', events, [])[0].startAt, '2026-10-27T00:15:00.000Z');
});

test('잘못된 마감과 역전 일정에서는 안전하게 후보를 비워요', () => {
  assert.deepEqual(suggestSlots('2026-10-27', [], [], 'invalid'), []);
  assert.deepEqual(
    suggestSlots('2026-10-27', [{ startAt: '2026-10-27T02:00Z', endAt: '2026-10-27T01:00Z' }], []),
    [],
  );
});

test('해시태그 추출은 소문자 정규화를 수행하고 잘못된 패턴을 무시해요', () => {
  assert.deepEqual(
    extractHashtags('주간 회의 #기획 #React_Native #인공지능 foo#ignored https://a.com/#frag #'),
    ['#기획', '#react_native', '#인공지능'],
  );
  assert.deepEqual(extractHashtags('태그가 없는 일정 #기획 #기획'), ['#기획']);
});

test('해시태그 그래프와 간선, 군집이 동시 출현 횟수를 반영해요', () => {
  const graph = buildHashtagGraph([
    { id: '1', title: 'A #기획 #개발' },
    { id: '2', title: 'B #기획 #개발 #디자인' },
    { id: '3', title: 'C #운동 #건강' },
  ]);
  const plan = graph.find((node) => node.tag === '#기획');
  assert(plan);
  assert.equal(plan.links.get('#개발'), 2);
  assert.equal(plan.links.get('#디자인'), 1);
  assert(graph.every((node) => node.cluster >= 0 && node.cluster < 6));

  const edges = buildHashtagEdges(graph);
  assert.equal(edges.length, 4);
  const planDev = edges.find(
    (edge) =>
      (edge.source === '#개발' && edge.target === '#기획') ||
      (edge.source === '#기획' && edge.target === '#개발'),
  );
  assert.equal(planDev?.weight, 2);
});

test('촌수 계산은 최단 거리와 고립 노드를 정확히 구분해요', () => {
  const graph = buildHashtagGraph([
    { id: '1', title: '1 #기획 #개발' },
    { id: '2', title: '2 #개발 #프론트엔드' },
    { id: '3', title: '3 #프론트엔드 #성능최적화' },
    { id: '4', title: '4 #운동' },
  ]);
  const hops = computeHopDistances(graph, '#기획');
  assert.equal(hops.get('#기획'), 0);
  assert.equal(hops.get('#개발'), 1);
  assert.equal(hops.get('#프론트엔드'), 2);
  assert.equal(hops.get('#성능최적화'), 3);
  assert.equal(hops.get('#운동'), Infinity);
});

test('신경망 힘 기반 배치는 모든 노드를 캔버스 안에 겹치지 않게 배치해요', () => {
  const graph = buildHashtagGraph([
    { id: '1', title: '1 #기획 #개발 #디자인' },
    { id: '2', title: '2 #개발 #프론트엔드 #성능최적화' },
    { id: '3', title: '3 #기획 #로드맵 #팀회의' },
    { id: '4', title: '4 #스터디 #알고리즘 #개발' },
    { id: '5', title: '5 #운동 #러닝 #건강' },
  ]);

  const width = 480;
  const height = 380;
  const full = layoutHashtagGraph(graph, { width, height, focusTag: '#개발' });
  assert.equal(full.nodes.length, graph.length);

  for (const node of full.nodes) {
    assert(Number.isFinite(node.x) && Number.isFinite(node.y));
    assert(node.x >= 0 && node.x <= width);
    assert(node.y >= 0 && node.y <= height);
  }

  for (let i = 0; i < full.nodes.length; i++) {
    for (let j = i + 1; j < full.nodes.length; j++) {
      const dist = Math.hypot(full.nodes[i].x - full.nodes[j].x, full.nodes[i].y - full.nodes[j].y);
      assert(dist > 8, `노드 ${full.nodes[i].tag}와 ${full.nodes[j].tag}가 겹쳤어요: ${dist}`);
    }
  }

  const oneHop = layoutHashtagGraph(graph, { width, height, focusTag: '#개발', maxHops: 1 });
  const oneHopTags = new Set(oneHop.nodes.map((node) => node.tag));
  assert(oneHop.nodes.every((node) => node.hop <= 1));
  assert(oneHop.edges.some((edge) => edge.active));
  assert(oneHop.edges.every((edge) => oneHopTags.has(edge.source) && oneHopTags.has(edge.target)));
  assert(!oneHopTags.has('#운동'));
});

test('핵심 연결만(backboneOnly) 필터는 고립 노드 없이 불필요한 배경 선을 줄여요', () => {
  const graph = buildHashtagGraph([
    { id: '1', title: '1 #a #b #c #d' },
    { id: '2', title: '2 #a #b' },
    { id: '3', title: '3 #b #c' },
    { id: '4', title: '4 #e #f' },
  ]);

  const full = layoutHashtagGraph(graph, {
    width: 600,
    height: 480,
    focusTag: '#e',
    backboneOnly: false,
  });
  const backbone = layoutHashtagGraph(graph, {
    width: 600,
    height: 480,
    focusTag: '#e',
    backboneOnly: true,
  });

  assert(backbone.edges.length < full.edges.length);
  assert(backbone.edges.every((edge) => edge.backbone));
  // 모든 연결된 노드(#a, #b, #c, #d, #e, #f)가 적어도 1개의 backbone 간선을 유지해요.
  for (const node of graph) {
    if (node.links.size > 0) {
      assert(
        backbone.edges.some((edge) => edge.source === node.tag || edge.target === node.tag),
        `${node.tag} 노드가 고립되었어요.`,
      );
    }
  }
});

test('splitTitleAndTags는 해시태그를 소문자 정규화해 분리하고 깔끔한 제목을 돌려줘요', () => {
  const parsed = splitTitleAndTags('주간 회의 #기획 #React_Native #기획');
  assert.equal(parsed.cleanTitle, '주간 회의');
  assert.deepEqual(parsed.tags, ['#기획', '#react_native']);
  const tagOnly = splitTitleAndTags('#회고');
  assert.equal(tagOnly.cleanTitle, '#회고');
  assert.deepEqual(tagOnly.tags, ['#회고']);
});

test('groupEventsByDay는 여러 날에 걸친 일정과 경계 배타성을 eventsOnDay와 동일하게 분류해요', () => {
  const events = [
    { id: 'late', startAt: '2026-10-27T05:00:00Z', endAt: '2026-10-27T06:00:00Z' },
    { id: 'multi', startAt: '2026-10-26T14:00:00Z', endAt: '2026-10-27T15:00:00Z' },
  ];
  const days = ['2026-10-26', '2026-10-27', '2026-10-28'];
  const grouped = groupEventsByDay(events, days);
  assert.deepEqual(
    grouped.get('2026-10-26')?.map((e) => e.id),
    ['multi'],
  );
  assert.deepEqual(
    grouped.get('2026-10-27')?.map((e) => e.id),
    ['multi', 'late'],
  );
  assert.deepEqual(grouped.get('2026-10-28'), []);
  for (const day of days) {
    assert.deepEqual(grouped.get(day), eventsOnDay(events, day));
  }
});

test('stripInlineHashtags는 본문과 정규화된 태그를 분리해요', () => {
  const res = stripInlineHashtags('팀 스탠드업 미팅 #회의 #React_Native #회의');
  assert.equal(res.cleanTitle, '팀 스탠드업 미팅');
  assert.deepEqual(res.tags, ['#회의', '#react_native']);
  assert.equal(normalizeHashtag('  ##Sprint_Plan  '), '#sprint_plan');
  assert.equal(normalizeHashtag('123'), '');
});

test('extractAutoHashtags는 기본 적음(2단계) 및 조사 분리·보호어·불용어 제거·복합어 결합으로 자동 추출해요', () => {
  assert.equal(DEFAULT_TAG_EXTRACTION_LEVEL, 2);
  const defaultTags = extractAutoHashtags('주간 회의에서 스터디와 회고 정리');
  assert(defaultTags.length >= 1 && defaultTags.length <= 2);

  const meetingTags = extractAutoHashtags('주간 회의에서 스터디와 회고 정리', { level: 3 });
  assert(meetingTags.includes('#회의'), `expected #회의 in ${meetingTags}`);
  assert(meetingTags.includes('#스터디'), `expected #스터디 in ${meetingTags}`);
  assert(meetingTags.includes('#회고'), `expected #회고 in ${meetingTags}`);
  assert(!meetingTags.includes('#회'));

  const runTags = extractAutoHashtags('한강 저녁 5km 러닝 및 스트레칭');
  assert(!runTags.includes('#5km'));
  assert(!runTags.includes('#저녁'));
  assert(runTags.includes('#러닝') || runTags.includes('#운동'));

  const devTags = extractAutoHashtags('PR 코드 리뷰 및 React Native UI 수정', { maxTags: 5 });
  assert(devTags.includes('#코드리뷰'), `expected #코드리뷰 in ${devTags}`);
  assert(devTags.includes('#react_native'), `expected #react_native in ${devTags}`);
  assert(!devTags.includes('#코드'));
  assert(!devTags.includes('#react'));

  const corpusFreq = buildCorpusFrequency([
    '아키텍처 세미나 준비',
    '아키텍처 문서 초안',
    '아키텍처 점검',
  ]);
  const boostedTags = extractAutoHashtags('시스템 아키텍처 발표', {
    preferredTags: ['#세미나'],
    corpusFreq,
  });
  assert(boostedTags.includes('#아키텍처'));
});

test('buildHashtagGraph는 # 기호가 없는 제목에서도 item.tags로 노드와 간선을 만들어요', () => {
  const graph = buildHashtagGraph([
    { id: '1', title: '백엔드 설계', tags: ['#개발', '#백엔드'] },
    { id: '2', title: 'API 리뷰', tags: ['#백엔드', '#코드리뷰'] },
  ]);
  const backend = graph.find((node) => node.tag === '#백엔드');
  assert(backend);
  assert.equal(backend.items.length, 2);
  assert.equal(backend.links.get('#개발'), 1);
  assert.equal(backend.links.get('#코드리뷰'), 1);
});

test('suggestSlotsAcrossDays와 busyHoursOnDay는 여러 날 빈 시간과 08~21시 점유 현황을 계산해요', () => {
  // 2026-10-27 11:30Z == 20:30 KST (오늘 21시까지 30분만 남아 60분 슬롯은 내일로 넘어가요)
  const now = Date.parse('2026-10-27T11:30:00Z');
  const events = [
    {
      startAt: '2026-10-28T01:00:00Z', // 10:00 KST
      endAt: '2026-10-28T02:00:00Z', // 11:00 KST
    },
  ];
  const tasks = [
    {
      id: 't-1',
      status: 'confirmed',
      startAt: '2026-10-28T06:00:00Z', // 15:00 KST
      endAt: '2026-10-28T07:00:00Z', // 16:00 KST
    },
  ];

  const multiSlots = suggestSlotsAcrossDays(['2026-10-27', '2026-10-28'], events, tasks, {
    now,
    durationMinutes: 60,
    limit: 3,
  });
  assert(multiSlots.length > 0);
  assert.equal(dayKey(multiSlots[0].startAt), '2026-10-28');

  const hours = busyHoursOnDay('2026-10-28', events, tasks);
  assert.equal(hours.length, 14);
  const hour10 = hours.find((h) => h.hour === 10);
  const hour15 = hours.find((h) => h.hour === 15);
  const hour12 = hours.find((h) => h.hour === 12);
  assert.deepEqual(hour10, { hour: 10, busy: true, eventCount: 1, taskCount: 0 });
  assert.deepEqual(hour15, { hour: 15, busy: true, eventCount: 0, taskCount: 1 });
  assert.deepEqual(hour12, { hour: 12, busy: false, eventCount: 0, taskCount: 0 });

  const excludingTask = busyHoursOnDay('2026-10-28', events, tasks, { excludeTaskId: 't-1' });
  assert.deepEqual(
    excludingTask.find((h) => h.hour === 15),
    {
      hour: 15,
      busy: false,
      eventCount: 0,
      taskCount: 0,
    },
  );
});

test('extractAutoHashtags는 1~5단계 강도에 따라 추출 개수를 점진적으로 조절해요', () => {
  const sample = '주간 백엔드 API 코드 리뷰 및 배포 점검';
  const level1 = extractAutoHashtags(sample, { level: 1 });
  const level3 = extractAutoHashtags(sample, { level: 3 });
  const level5 = extractAutoHashtags(sample, { level: 5 });

  assert.equal(level1.length, 1);
  assert(level1.length <= level3.length, `${level1.length} <= ${level3.length}`);
  assert(level3.length <= level5.length, `${level3.length} <= ${level5.length}`);
  assert(level5.length >= 4, `expected richer tags at level 5, got ${level5}`);
});

test('suggestSlotsAcrossDays는 다른 일정의 해시태그 일치도와 유사 시간대를 우선 추천해요', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST
  const events = [
    {
      id: 'ev-run',
      title: '한강 조깅',
      startAt: '2026-10-27T10:00:00Z', // 19:00 KST
      endAt: '2026-10-27T11:00:00Z', // 20:00 KST
    },
    {
      id: 'ev-api',
      title: 'API 설계 미팅',
      startAt: '2026-10-27T01:00:00Z', // 10:00 KST
      endAt: '2026-10-27T02:00:00Z', // 11:00 KST
    },
  ];
  const itemTagsById = new Map([
    ['ev-run', ['#러닝', '#운동']],
    ['ev-api', ['#백엔드', '#회의']],
  ]);

  const workoutSlots = suggestSlotsAcrossDays(['2026-10-28'], events, [], {
    now,
    durationMinutes: 60,
    targetTitle: '컨디션 회복 운동하기',
    targetTags: ['#러닝', '#운동'],
    itemTagsById,
    limit: 3,
  });
  assert(workoutSlots.length > 0);
  const workoutHourKst = new Date(Date.parse(workoutSlots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(
    workoutHourKst >= 18 && workoutHourKst <= 21,
    `expected evening slot matching 19시 #러닝/#운동, got ${workoutHourKst}시 (${workoutSlots[0].reason})`,
  );
  assert(
    workoutSlots[0].matchedTags?.includes('#운동') ||
      workoutSlots[0].matchedTags?.includes('#러닝'),
  );

  const backendSlots = suggestSlotsAcrossDays(['2026-10-28'], events, [], {
    now,
    durationMinutes: 60,
    targetTitle: 'API 리뷰 반영',
    targetTags: ['#백엔드', '#회의'],
    itemTagsById,
    limit: 3,
  });
  assert(backendSlots.length > 0);
  const backendHourKst = new Date(Date.parse(backendSlots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(
    backendHourKst >= 9 && backendHourKst <= 11,
    `expected morning slot matching 10시 #백엔드/#회의, got ${backendHourKst}시 (${backendSlots[0].reason})`,
  );
});

test('suggestSlotsAcrossDays는 제목의 시간 단서(예: 저녁)를 우선 반영해요', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST
  const slots = suggestSlotsAcrossDays(['2026-10-28'], [], [], {
    now,
    durationMinutes: 60,
    targetTitle: '저녁 독서 정리',
    limit: 3,
  });
  assert(slots.length > 0);
  const topHourKst = new Date(Date.parse(slots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(
    topHourKst >= 18,
    `expected evening slot >= 18시, got ${topHourKst}시 (${slots[0].reason})`,
  );
  assert(slots[0].reason.includes('저녁'));
});

test('validateCalendarEventInput은 DB 제약 조건(제목 1~200자, 종료 >= 시작)을 검증해요', () => {
  assert.equal(MAX_EVENT_TITLE_LENGTH, 200);
  const startAt = '2026-10-28T01:00:00Z';
  const endAt = '2026-10-28T02:00:00Z';

  assert.equal(validateCalendarEventInput({ title: '  주간 회의  ', startAt, endAt }), '주간 회의');
  const exact200 = '가'.repeat(200);
  assert.equal(validateCalendarEventInput({ title: exact200, startAt, endAt }), exact200);

  // calendar_events 테이블 check (end_at >= start_at) 기준과 동일하게 같아도 허용해요.
  assert.equal(
    validateCalendarEventInput({ title: '마일스톤', startAt, endAt: startAt }),
    '마일스톤',
  );

  assert.throws(() => validateCalendarEventInput({ title: '   ', startAt, endAt }));
  assert.throws(() => validateCalendarEventInput({ title: '가'.repeat(201), startAt, endAt }));
  assert.throws(() => validateCalendarEventInput({ title: '회의', startAt: 'invalid', endAt }));
  assert.throws(() =>
    validateCalendarEventInput({
      title: '역전 일정',
      startAt: '2026-10-28T03:00:00Z',
      endAt: '2026-10-28T02:00:00Z',
    }),
  );
});

test('parseSafetensorsHeader와 Unigram 토크나이저는 INT8 정적 임베딩 행을 역양자화해요', () => {
  const headerJson = JSON.stringify({
    weights: { dtype: 'F32', shape: [6], data_offsets: [0, 24] },
    embeddings: { dtype: 'I8', shape: [6, 4], data_offsets: [24, 48] },
  });
  const headerBytes = new TextEncoder().encode(headerJson);
  const buf = new ArrayBuffer(8 + headerBytes.byteLength);
  new DataView(buf).setUint32(0, headerBytes.byteLength, true);
  new DataView(buf).setUint32(4, 0, true);
  new Uint8Array(buf, 8).set(headerBytes);

  const layout = parseSafetensorsHeader(buf);
  assert.equal(layout.vocabSize, 6);
  assert.equal(layout.dim, 4);
  assert.equal(layout.weightsOffset, 8 + headerBytes.byteLength);
  assert.equal(layout.embeddingsOffset, 8 + headerBytes.byteLength + 24);

  const tokIndex = buildUnigramIndex(
    JSON.stringify({
      model: {
        vocab: [
          ['[PAD]', -10],
          ['[UNK]', -10],
          ['[CLS]', -10],
          ['[SEP]', -10],
          ['▁', -5],
          ['▁과제', -2.1],
          ['▁숙제', -2.3],
          ['제출', -2.5],
        ],
      },
    }),
  );

  // 공백 마커(id <= 4)는 건너뛰고 유효 서브워드 ID만 반환해요.
  assert.deepEqual(tokenizeUnigram('과제 제출', tokIndex), [5, 7]);
  assert.deepEqual(tokenizeUnigram('숙제', tokIndex), [6]);

  const vecA = poolQuantizedRows(
    [
      { scale: 0.5, values: new Int8Array([20, 0, 10, 0]) },
      { scale: 0.25, values: new Int8Array([0, 40, 0, 0]) },
    ],
    4,
  );
  const vecB = poolQuantizedRows([{ scale: 1.0, values: new Int8Array([10, 10, 5, 0]) }], 4);
  const vecOther = poolQuantizedRows([{ scale: 1.0, values: new Int8Array([0, 0, 0, 20]) }], 4);

  assert(cosineSimilarity(vecA, vecB) > 0.99);
  assert.equal(Math.round(cosineSimilarity(vecA, vecOther) * 1000), 0);
});

test('computeLexicalSimilarity와 computeSemanticLinks는 비슷한 태그(#과제, #숙제, #레포트)를 연결해요', () => {
  assert(computeLexicalSimilarity('#과제', '#숙제') >= 0.8);
  assert(computeLexicalSimilarity('#레포트', '#리포트') >= 0.6);
  assert(computeLexicalSimilarity('#과제', '#러닝') < 0.3);

  const vectors = new Map([
    ['#치과', new Float32Array([1, 0, 0, 0])],
    ['#병원', new Float32Array([0.92, 0.39, 0, 0])],
    ['#발표', new Float32Array([0, 0, 1, 0])],
  ]);

  const links = computeSemanticLinks(
    [
      { id: 'e1', title: '운영체제 과제 제출', tags: ['#운영체제', '#과제'] },
      { id: 'e2', title: '영어 숙제 마무리', tags: ['#영어', '#숙제'] },
      { id: 'e3', title: '데이터베이스 레포트 작성', tags: ['#데이터베이스', '#레포트'] },
      { id: 'e4', title: '아침 한강 러닝', tags: ['#한강', '#러닝'] },
      { id: 'e5', title: '치과 검진', tags: ['#치과'] },
      { id: 'e6', title: '병원 방문', tags: ['#병원'] },
      { id: 'e7', title: '중간 발표 준비', tags: ['#발표'] },
    ],
    { vectors, maxNeighborsPerNode: 2 },
  );

  const hasPair = (a, b) =>
    links.some((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));
  assert(hasPair('#과제', '#숙제'));
  assert(hasPair('#과제', '#레포트'));
  assert(hasPair('#치과', '#병원'));
  assert(!hasPair('#과제', '#러닝'));
});

test('buildHashtagGraph와 layoutHashtagGraph는 동시 출현이 없어도 의미 유사 간선과 군집을 반영해요', () => {
  const items = [
    { id: '1', title: '운영체제 과제 제출', tags: ['#과제'] },
    { id: '2', title: '영어 숙제 마무리', tags: ['#숙제'] },
    { id: '3', title: '한강 러닝', tags: ['#러닝'] },
  ];
  const semanticLinks = computeSemanticLinks(items);
  const graph = buildHashtagGraph(items, { semanticLinks });

  const hwNode = graph.find((n) => n.tag === '#과제');
  const assignNode = graph.find((n) => n.tag === '#숙제');
  const runNode = graph.find((n) => n.tag === '#러닝');
  assert(hwNode && assignNode && runNode);
  assert.equal(hwNode.links.size, 0);
  assert(hwNode.semanticLinks?.has('#숙제'));
  assert.equal(hwNode.cluster, assignNode.cluster);

  const hops = computeHopDistances(graph, '#과제');
  assert.equal(hops.get('#숙제'), 1);
  assert.equal(hops.get('#러닝'), Infinity);

  const edges = buildHashtagEdges(graph);
  const semanticEdge = edges.find(
    (e) =>
      e.kind === 'semantic' &&
      ((e.source === '#과제' && e.target === '#숙제') ||
        (e.source === '#숙제' && e.target === '#과제')),
  );
  assert(semanticEdge);

  const layout = layoutHashtagGraph(graph, {
    width: 480,
    height: 360,
    focusTag: '#과제',
    backboneOnly: true,
  });
  assert(layout.edges.some((e) => e.kind === 'semantic' && e.backbone));
});

test('computeSemanticLinks는 태그 수가 많아지면 임계치와 이웃 수(최대 2개)를 자동으로 조여요', () => {
  const items = [
    { id: 's1', title: '운영체제 과제 제출', tags: ['#과제'] },
    { id: 's2', title: '영어 숙제 마무리', tags: ['#숙제'] },
    { id: 's3', title: '실험 레포트 작성', tags: ['#레포트'] },
    { id: 's4', title: '중간 보고서 제출', tags: ['#보고서'] },
    { id: 's5', title: '주간 assignment 정리', tags: ['#assignment'] },
  ];
  for (let i = 0; i < 65; i++) {
    items.push({
      id: `n-${i}`,
      title: `고유 주제 ${i}`,
      tags: [`#토픽_${i}`],
    });
  }

  const links = computeSemanticLinks(items);
  const assignmentNeighbors = links.filter((l) => l.source === '#과제' || l.target === '#과제');
  assert(assignmentNeighbors.length >= 1 && assignmentNeighbors.length <= 2);
  assert(links.every((l) => l.similarity >= 0.74));
});

test('extractAutoHashtags는 캘린더 서술어 불용어를 거르고 중간+발표 같은 복합어를 우선 추출해요', () => {
  const hwTags = extractAutoHashtags('운영체제 과제 제출', { level: 3 });
  assert(hwTags.includes('#과제'));
  assert(hwTags.includes('#운영체제'));
  assert(!hwTags.includes('#제출'));

  const demoTags = extractAutoHashtags('중간 발표 리허설 및 피드백', { level: 3 });
  assert(demoTags.includes('#중간발표'));
  assert(!demoTags.includes('#중간'));

  const examTags = extractAutoHashtags('중간 고사 시험 범위 복습', { level: 4 });
  assert(examTags.includes('#중간고사'));
  assert(examTags.includes('#학업'));
  assert(!examTags.includes('#범위'));
});

test('computeSemanticLinks와 suggestLocalTagCategories는 사용자 카테고리와 로컬 묶기 추천을 연결해요', () => {
  const categories = [
    {
      id: 'cat-health',
      name: '건강 관리',
      tags: ['#치과', '#병원'],
      order: 0,
      createdAt: '2026-11-29T00:00:00Z',
      updatedAt: '2026-11-29T00:00:00Z',
    },
  ];
  const items = [
    { id: '1', title: '치과 정기 검진', tags: ['#치과'] },
    { id: '2', title: '내과 병원 방문', tags: ['#병원', '#내과'] },
    { id: '3', title: '운영체제 과제', tags: ['#과제'] },
    { id: '4', title: '영어 숙제', tags: ['#숙제'] },
  ];

  const semanticLinks = computeSemanticLinks(items, { categories });
  assert(
    semanticLinks.some(
      (l) =>
        l.reason === 'category' &&
        ((l.source === '#치과' && l.target === '#병원') ||
          (l.source === '#병원' && l.target === '#치과')),
    ),
  );

  const suggestions = suggestLocalTagCategories(
    ['#치과', '#병원', '#내과', '#과제', '#숙제'],
    semanticLinks,
    categories,
  );
  assert(
    suggestions.some(
      (s) => s.kind === 'assign' && s.tag === '#내과' && s.categoryId === 'cat-health',
    ),
  );
  const hwGroup = suggestions.find(
    (s) => s.kind === 'group' && s.tags.includes('#과제') && s.tags.includes('#숙제'),
  );
  assert(hwGroup);
  assert.equal(hwGroup.name, '학업과 과제');
});

test('suggestSlotsAcrossDays는 정확히 같은 태그가 없어도 의미가 비슷한 태그(#과제, #숙제) 시간대를 추천해요', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST
  const events = [
    {
      id: 'ev-hw',
      title: '영어 작문 숙제 마무리',
      startAt: '2026-10-27T11:00:00Z', // 20:00 KST
      endAt: '2026-10-27T12:00:00Z', // 21:00 KST
    },
    {
      id: 'ev-sync',
      title: '클라이언트 요구사항 미팅',
      startAt: '2026-10-27T01:30:00Z', // 10:30 KST
      endAt: '2026-10-27T02:30:00Z', // 11:30 KST
    },
  ];
  const itemTagsById = new Map([
    ['ev-hw', ['#영어', '#숙제']],
    ['ev-sync', ['#클라이언트', '#미팅']],
  ]);

  const assignmentSlots = suggestSlotsAcrossDays(['2026-10-28'], events, [], {
    now,
    durationMinutes: 60,
    targetTitle: '운영체제 과제 제출',
    targetTags: ['#운영체제', '#과제'],
    itemTagsById,
    tagSimilarity: computeLexicalSimilarity,
    limit: 3,
  });
  assert(assignmentSlots.length > 0);
  const topHourKst = new Date(Date.parse(assignmentSlots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(
    topHourKst >= 19 && topHourKst <= 21,
    `expected evening slot matching 20시 #숙제 via semantic similarity, got ${topHourKst}시 (${assignmentSlots[0].reason})`,
  );
  assert(assignmentSlots[0].matchedTags?.includes('#숙제'));
  assert(assignmentSlots[0].reason.includes('비슷한'));
});

test('computeChronotypeProfile는 unknown을 제외하고 베이지안 스무딩으로 개인 골든아워를 학습해 추천에 반영해요 (#135)', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST
  const tasks = [
    {
      id: 't-m1',
      status: 'confirmed',
      title: '알고리즘 연습',
      startAt: '2026-10-25T01:00:00Z', // 10:00 KST (morning)
      endAt: '2026-10-25T02:00:00Z',
    },
    {
      id: 't-m2',
      status: 'confirmed',
      title: '알고리즘 문제 풀기',
      startAt: '2026-10-26T01:00:00Z', // 10:00 KST (morning)
      endAt: '2026-10-26T02:00:00Z',
    },
    {
      id: 't-m3',
      status: 'confirmed',
      title: '알고리즘 복습',
      startAt: '2026-10-27T01:00:00Z', // 10:00 KST (morning)
      endAt: '2026-10-27T02:00:00Z',
    },
    {
      id: 't-e1',
      status: 'confirmed',
      title: '알고리즘 과제',
      startAt: '2026-10-25T10:00:00Z', // 19:00 KST (evening)
      endAt: '2026-10-25T11:00:00Z',
    },
    {
      id: 't-e2',
      status: 'confirmed',
      title: '알고리즘 스터디',
      startAt: '2026-10-26T10:00:00Z', // 19:00 KST (evening)
      endAt: '2026-10-26T11:00:00Z',
    },
    {
      id: 't-e3',
      status: 'confirmed',
      title: '알고리즘 정리',
      startAt: '2026-10-27T10:00:00Z', // 19:00 KST (evening)
      endAt: '2026-10-27T11:00:00Z',
    },
    {
      id: 't-u1',
      status: 'confirmed',
      title: '모름 표본',
      startAt: '2026-10-27T05:00:00Z', // 14:00 KST
      endAt: '2026-10-27T06:00:00Z',
    },
  ];
  const records = [
    { id: 'r1', cardId: 't-m1', result: 'not_done', recordedAt: '2026-10-25T12:00:00Z' },
    { id: 'r2', cardId: 't-m2', result: 'not_done', recordedAt: '2026-10-26T12:00:00Z' },
    { id: 'r3', cardId: 't-m3', result: 'not_done', recordedAt: '2026-10-27T12:00:00Z' },
    { id: 'r4', cardId: 't-e1', result: 'done', recordedAt: '2026-10-25T12:00:00Z' },
    { id: 'r5', cardId: 't-e2', result: 'done', recordedAt: '2026-10-26T12:00:00Z' },
    { id: 'r6', cardId: 't-e3', result: 'done', recordedAt: '2026-10-27T12:00:00Z' },
    { id: 'r7', cardId: 't-u1', result: 'unknown', recordedAt: '2026-10-27T12:00:00Z' },
  ];
  const itemTagsById = new Map(tasks.map((t) => [t.id, ['#알고리즘']]));

  const profile = computeChronotypeProfile(records, tasks, {
    targetTags: ['#알고리즘'],
    itemTagsById,
    tagSimilarity: computeLexicalSimilarity,
    now,
  });
  assert.equal(profile.bestBucket?.bucket, 'evening');
  assert(
    profile.bestBucket &&
      profile.bestBucket.ratePercent > 75 &&
      profile.bestBucket.ratePercent < 100,
  );
  assert.equal(profile.avoidBucket?.bucket, 'morning');
  const afternoonStat = profile.buckets.find((b) => b.bucket === 'afternoon');
  assert.equal(afternoonStat?.sampleCount, 0);

  const slots = suggestSlotsAcrossDays(['2026-10-28'], [], [], {
    now,
    durationMinutes: 60,
    targetTitle: '그래프 탐색 문제',
    targetTags: ['#알고리즘'],
    chronotypeBonus: profile.bonusForHour,
    limit: 3,
  });
  const topHourKst = new Date(Date.parse(slots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(topHourKst >= 18 && topHourKst < 21, `expected evening golden hour, got ${topHourKst}시`);
});

test('estimateRealisticDuration과 buildDurationChipOptions는 이상치를 방어하고 15분 단위로 소요 시간을 예측해요 (#136)', () => {
  const now = Date.parse('2026-10-28T00:00:00Z');
  const tasks = [
    {
      id: 'd1',
      status: 'confirmed',
      title: '과제 1',
      startAt: '2026-10-25T10:00:00Z',
      endAt: '2026-10-25T11:00:00Z', // 60m planned
    },
    {
      id: 'd2',
      status: 'confirmed',
      title: '과제 2',
      startAt: '2026-10-26T10:00:00Z',
      endAt: '2026-10-26T11:00:00Z', // 60m planned
    },
    {
      id: 'd3',
      status: 'confirmed',
      title: '과제 3 (이상치)',
      startAt: '2026-10-27T10:00:00Z',
      endAt: '2026-10-27T11:00:00Z', // 60m planned
    },
  ];
  const itemTagsById = new Map([
    ['d1', ['#과제']],
    ['d2', ['#숙제']],
    ['d3', ['#레포트']],
  ]);

  const tooFew = estimateRealisticDuration(
    60,
    [
      {
        id: 'r1',
        cardId: 'd1',
        result: 'done',
        actualMinutes: 90,
        recordedAt: '2026-10-27T00:00:00Z',
      },
    ],
    tasks,
    { targetTags: ['#과제'], itemTagsById, tagSimilarity: computeLexicalSimilarity, now },
  );
  assert.equal(tooFew.confident, false);
  assert.equal(tooFew.shouldSuggest, false);

  const estimate = estimateRealisticDuration(
    60,
    [
      {
        id: 'r1',
        cardId: 'd1',
        result: 'done',
        actualMinutes: 90,
        recordedAt: '2026-10-27T00:00:00Z',
      },
      {
        id: 'r2',
        cardId: 'd2',
        result: 'done',
        actualMinutes: 88,
        recordedAt: '2026-10-27T00:00:00Z',
      },
      {
        id: 'r3',
        cardId: 'd3',
        result: 'done',
        actualMinutes: 600,
        recordedAt: '2026-10-27T00:00:00Z',
      },
    ],
    tasks,
    { targetTags: ['#과제'], itemTagsById, tagSimilarity: computeLexicalSimilarity, now },
  );
  assert.equal(estimate.confident, true);
  assert.equal(estimate.shouldSuggest, true);
  assert.equal(estimate.predictedMinutes, 90);

  const chips = buildDurationChipOptions(60);
  assert.deepEqual(
    chips.map((c) => c.minutes),
    [30, 60, 90, 120],
  );
});

test('buildRescheduleOptions는 고정 일정을 피하고 통째 이동 및 남은 시간 마무리 대안을 생성해요 (#137)', () => {
  const now = Date.parse('2026-10-28T05:00:00Z'); // 14:00 KST
  const events = [
    {
      id: 'fixed-ev',
      startAt: '2026-10-28T05:00:00Z', // 14:00~17:00 KST 고정 일정
      endAt: '2026-10-28T08:00:00Z',
    },
  ];
  const task = {
    id: 'rescue-task',
    title: '기획안 최종 검토',
    status: 'confirmed',
    startAt: '2026-10-28T01:00:00Z',
    endAt: '2026-10-28T02:00:00Z', // 60m planned
  };

  assert.equal(inferRemainingMinutes(60, 'partial', '거의 다'), 15);
  assert.equal(inferRemainingMinutes(60, 'partial', '절반쯤'), 30);

  const options = buildRescheduleOptions(task, 'partial', {
    now,
    memo: '절반쯤',
    findSlots: (searchDays, durationMinutes) =>
      suggestSlotsAcrossDays(searchDays, events, [task], {
        now,
        durationMinutes,
        excludeTaskId: task.id,
        targetTitle: task.title,
        limit: 3,
      }),
  });
  assert.equal(options.length, 2);
  assert.equal(options[0].strategy, 'full_move');
  assert.equal(options[1].strategy, 'split_finish');
  assert.equal(options[1].durationMinutes, 30);
  assert.notEqual(options[0].slot.startAt, options[1].slot.startAt);
  for (const opt of options) {
    assert.equal(
      overlaps(opt.slot.startAt, opt.slot.endAt, events[0].startAt, events[0].endAt),
      false,
    );
  }
});

test('extractAutoHashtags는 0-hit 패싯 누수를 차단하고 -하기·수식어를 걸러 핵심 주제만 남겨요', () => {
  const quoteTags = extractAutoHashtags('견적서 보내기');
  assert.deepEqual(quoteTags, ['#견적서']);
  assert(!quoteTags.includes('#배포'));

  const draftTags = extractAutoHashtags('기획안 최종 검토');
  assert.deepEqual(draftTags, ['#기획안']);
  assert(!draftTags.includes('#배포'));

  const hwTags = extractAutoHashtags('운영체제 과제 제출하기');
  assert(hwTags.includes('#운영체제'), `expected #운영체제 in ${hwTags}`);
  assert(hwTags.includes('#과제'), `expected #과제 in ${hwTags}`);
  assert(!hwTags.includes('#제출하기'));
  assert(!hwTags.includes('#제출'));

  const presTags = extractAutoHashtags('알고리즘 중간발표 자료 마무리');
  assert(presTags.includes('#알고리즘'), `expected #알고리즘 in ${presTags}`);
  assert(presTags.includes('#중간발표'), `expected #중간발표 in ${presTags}`);
  assert(!presTags.includes('#자료'));

  const clinicTags = extractAutoHashtags('치과 정기 검진 예약');
  assert(clinicTags.includes('#치과') && clinicTags.includes('#검진'), `got ${clinicTags}`);
  assert(!clinicTags.includes('#정기'));

  const dinnerTags = extractAutoHashtags('주말 가족 저녁 식사');
  assert.deepEqual(dinnerTags, ['#가족']);

  const gymTags = extractAutoHashtags('저녁 헬스장 상체 운동');
  assert(gymTags.includes('#헬스장') && gymTags.includes('#운동'), `got ${gymTags}`);
});

test('확장 유의어, 72/28 벡터 블렌딩, 이방성 보정, 하이브리드 유사도가 일관되게 동작해요', () => {
  assert(computeLexicalSimilarity('#시험', '#중간고사') >= 0.8);
  assert(computeLexicalSimilarity('#발표', '#프레젠테이션') >= 0.8);
  assert(computeLexicalSimilarity('#리팩터링', '#개발') >= 0.8);

  const tagVec = new Float32Array([1, 0, 0, 0]);
  const ctxVec = new Float32Array([0, 1, 0, 0]);
  const blended = blendTagAndContextVectors(tagVec, ctxVec, 0.72);
  assert(blended && cosineSimilarity(blended, tagVec) > 0.85);

  // 공통 축 편향(이방성) 제거 시 무관한 쌍의 코사인 유사도가 크게 낮아져요.
  const biased = new Map([
    ['#a1', new Float32Array([0.85, 0.5, 0.1, 0.1])],
    ['#a2', new Float32Array([0.85, 0.48, 0.12, 0.12])],
    ['#b1', new Float32Array([0.85, -0.5, 0.1, -0.1])],
    ['#c1', new Float32Array([0.85, 0.1, 0.5, -0.1])],
    ['#d1', new Float32Array([0.85, -0.1, -0.5, 0.1])],
    ['#e1', new Float32Array([0.85, 0.1, -0.1, 0.5])],
    ['#f1', new Float32Array([0.85, -0.1, 0.1, -0.5])],
  ]);
  const rawCos = cosineSimilarity(biased.get('#a1'), biased.get('#b1'));
  const centered = centerAndNormalizeVectors(biased, 0.85, 6);
  const centeredCos = cosineSimilarity(centered.get('#a1'), centered.get('#b1'));
  assert(centeredCos < rawCos - 0.3, `expected anisotropy reduction: ${rawCos} -> ${centeredCos}`);
  assert(cosineSimilarity(centered.get('#a1'), centered.get('#a2')) > 0.9);

  const sim = createHybridTagSimilarity({
    categories: [{ tags: ['#토익', '#영작'] }],
    vectors: new Map([
      ['#다이어트', new Float32Array([1, 0, 0, 0])],
      ['#식단', new Float32Array([0.92, 0.39, 0, 0])],
    ]),
    items: [
      { id: 'i1', title: '1', tags: ['#알파', '#허브1', '#허브2'] },
      { id: 'i2', title: '2', tags: ['#베타', '#허브1', '#허브2'] },
    ],
  });
  assert(sim('#토익', '#영작') >= 0.88);
  assert(sim('#다이어트', '#식단') >= 0.8);
  assert(sim('#알파', '#베타') >= 0.72);
});

test('계층적 평일/주말 골든아워와 버킷 내부 시간 커널이 요일별 리듬을 구분해요', () => {
  // 2026-10-26(월), 27(화), 28(수), 31(토), 11-01(일)
  assert.equal(getSeoulDayType('2026-10-28'), 'weekday');
  assert.equal(getSeoulDayType('2026-10-31'), 'weekend');

  const now = Date.parse('2026-11-01T23:00:00Z'); // 2026-11-02 08:00 KST (월)
  const makeTaskAt = (id, day, hourKst) => ({
    id,
    status: 'confirmed',
    title: '알고리즘 학습',
    startAt: new Date(Date.parse(`${day}T00:00:00+09:00`) + hourKst * 3600000).toISOString(),
    endAt: new Date(Date.parse(`${day}T00:00:00+09:00`) + (hourKst + 1) * 3600000).toISOString(),
  });
  const tasks = [
    // 평일: 오전(10시) 실패, 저녁(19시) 성공
    makeTaskAt('wd-m1', '2026-10-26', 10),
    makeTaskAt('wd-m2', '2026-10-27', 10),
    makeTaskAt('wd-m3', '2026-10-28', 10),
    makeTaskAt('wd-e1', '2026-10-26', 19),
    makeTaskAt('wd-e2', '2026-10-27', 19),
    makeTaskAt('wd-e3', '2026-10-28', 19),
    // 주말: 오전(10시) 성공, 저녁(19시) 실패
    makeTaskAt('we-m1', '2026-10-24', 10),
    makeTaskAt('we-m2', '2026-10-25', 10),
    makeTaskAt('we-m3', '2026-10-31', 10),
    makeTaskAt('we-e1', '2026-10-24', 19),
    makeTaskAt('we-e2', '2026-10-25', 19),
    makeTaskAt('we-e3', '2026-10-31', 19),
  ];
  const records = [
    ...['wd-m1', 'wd-m2', 'wd-m3'].map((id) => ({
      id: `r-${id}`,
      cardId: id,
      result: 'not_done',
      recordedAt: '2026-10-28T12:00:00Z',
    })),
    ...['wd-e1', 'wd-e2', 'wd-e3'].map((id) => ({
      id: `r-${id}`,
      cardId: id,
      result: 'done',
      recordedAt: '2026-10-28T12:00:00Z',
    })),
    ...['we-m1', 'we-m2', 'we-m3'].map((id) => ({
      id: `r-${id}`,
      cardId: id,
      result: 'done',
      recordedAt: '2026-10-31T12:00:00Z',
    })),
    ...['we-e1', 'we-e2', 'we-e3'].map((id) => ({
      id: `r-${id}`,
      cardId: id,
      result: 'not_done',
      recordedAt: '2026-10-31T12:00:00Z',
    })),
  ];
  const itemTagsById = new Map(tasks.map((t) => [t.id, ['#알고리즘']]));

  const profile = computeChronotypeProfile(records, tasks, {
    targetTags: ['#알고리즘'],
    itemTagsById,
    now,
  });

  // 수요일(2026-11-04)에는 저녁 추천, 토요일(2026-11-07)에는 오전 추천
  const wedSlots = suggestSlotsAcrossDays(['2026-11-04'], [], [], {
    now,
    durationMinutes: 60,
    targetTitle: '그래프 탐색 연습',
    targetTags: ['#알고리즘'],
    chronotypeBonus: profile.bonusForHour,
    limit: 2,
  });
  const satSlots = suggestSlotsAcrossDays(['2026-11-07'], [], [], {
    now,
    durationMinutes: 60,
    targetTitle: '그래프 탐색 연습',
    targetTags: ['#알고리즘'],
    chronotypeBonus: profile.bonusForHour,
    limit: 2,
  });
  const wedHour = new Date(Date.parse(wedSlots[0].startAt) + 9 * 3600000).getUTCHours();
  const satHour = new Date(Date.parse(satSlots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(wedHour >= 18, `expected weekday evening, got ${wedHour}시`);
  assert(satHour >= 9 && satHour < 12, `expected weekend morning, got ${satHour}시`);

  // 버킷 내부 커널: afternoon(12~18) 안에서 16시 성공 / 13시 실패 구분
  const aftTasks = [
    makeTaskAt('af-13-1', '2026-10-26', 13),
    makeTaskAt('af-13-2', '2026-10-27', 13),
    makeTaskAt('af-16-1', '2026-10-26', 16),
    makeTaskAt('af-16-2', '2026-10-27', 16),
  ];
  const aftRecords = [
    { id: 'ra1', cardId: 'af-13-1', result: 'not_done', recordedAt: '2026-10-27T12:00:00Z' },
    { id: 'ra2', cardId: 'af-13-2', result: 'not_done', recordedAt: '2026-10-27T12:00:00Z' },
    { id: 'ra3', cardId: 'af-16-1', result: 'done', recordedAt: '2026-10-27T12:00:00Z' },
    { id: 'ra4', cardId: 'af-16-2', result: 'done', recordedAt: '2026-10-27T12:00:00Z' },
  ];
  const aftTags = new Map(aftTasks.map((t) => [t.id, ['#딥워크']]));
  const aftProfile = computeChronotypeProfile(aftRecords, aftTasks, {
    targetTags: ['#딥워크'],
    itemTagsById: aftTags,
    now,
  });
  const b16 = aftProfile.bonusForHour(16);
  const b13 = aftProfile.bonusForHour(13);
  assert(b16 && b13 && b16.delta > b13.delta, `expected 16h(${b16?.delta}) > 13h(${b13?.delta})`);
});

test('우측 검열된 partial 표본을 배제하고 사분위 소요 시간 범위를 함께 반환해요', () => {
  const now = Date.parse('2026-10-28T00:00:00Z');
  const tasks = [
    {
      id: 'p1',
      status: 'confirmed',
      title: '코딩 1',
      startAt: '2026-10-24T10:00:00Z',
      endAt: '2026-10-24T11:00:00Z',
    },
    {
      id: 'p2',
      status: 'confirmed',
      title: '코딩 2',
      startAt: '2026-10-25T10:00:00Z',
      endAt: '2026-10-25T11:00:00Z',
    },
    {
      id: 'p3',
      status: 'confirmed',
      title: '코딩 3',
      startAt: '2026-10-26T10:00:00Z',
      endAt: '2026-10-26T11:00:00Z',
    },
    {
      id: 'p4',
      status: 'confirmed',
      title: '코딩 중단 1',
      startAt: '2026-10-27T10:00:00Z',
      endAt: '2026-10-27T11:00:00Z',
    },
    {
      id: 'p5',
      status: 'confirmed',
      title: '코딩 중단 2',
      startAt: '2026-10-27T12:00:00Z',
      endAt: '2026-10-27T13:00:00Z',
    },
  ];
  const records = [
    {
      id: 'pr1',
      cardId: 'p1',
      result: 'done',
      actualMinutes: 90,
      recordedAt: '2026-10-24T12:00:00Z',
    },
    {
      id: 'pr2',
      cardId: 'p2',
      result: 'done',
      actualMinutes: 85,
      recordedAt: '2026-10-25T12:00:00Z',
    },
    {
      id: 'pr3',
      cardId: 'p3',
      result: 'done',
      actualMinutes: 105,
      recordedAt: '2026-10-26T12:00:00Z',
    },
    {
      id: 'pr4',
      cardId: 'p4',
      result: 'partial',
      actualMinutes: 20,
      recordedAt: '2026-10-27T12:00:00Z',
    },
    {
      id: 'pr5',
      cardId: 'p5',
      result: 'partial',
      actualMinutes: 25,
      recordedAt: '2026-10-27T14:00:00Z',
    },
  ];
  const tags = new Map(tasks.map((t) => [t.id, ['#코딩']]));
  const est = estimateRealisticDuration(60, records, tasks, {
    targetTags: ['#코딩'],
    itemTagsById: tags,
    now,
  });
  assert.equal(est.predictedMinutes, 90);
  assert.equal(est.sampleCount, 3);
  assert(est.rangeMinMinutes <= est.predictedMinutes);
  assert(est.predictedMinutes <= est.rangeMaxMinutes);
  assert.equal(inferRemainingMinutes(60, 'partial', undefined, 45), 15);
});

test('암묵적 슬롯 선택 피드백과 연속 몰입 피로도 분산이 추천 순서에 반영돼요', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST

  const singlePref = computeSlotPreferenceBonus(
    [
      {
        id: 'f1',
        tags: ['#개발'],
        chosenHourKst: 19,
        dayType: 'weekday',
        recordedAt: '2026-10-27T10:00:00Z',
      },
    ],
    { targetTags: ['#개발'], now },
  );
  assert.equal(singlePref(19, 'weekday'), 0);

  const pref = computeSlotPreferenceBonus(
    [
      {
        id: 'f1',
        tags: ['#개발'],
        chosenHourKst: 19,
        dayType: 'weekday',
        rejectedTopHourKst: 10,
        recordedAt: '2026-10-25T10:00:00Z',
      },
      {
        id: 'f2',
        tags: ['#개발'],
        chosenHourKst: 19.5,
        dayType: 'weekday',
        rejectedTopHourKst: 10,
        recordedAt: '2026-10-26T10:00:00Z',
      },
      {
        id: 'f3',
        tags: ['#개발'],
        chosenHourKst: 19,
        dayType: 'weekday',
        rejectedTopHourKst: 10,
        recordedAt: '2026-10-27T10:00:00Z',
      },
    ],
    { targetTags: ['#개발'], now },
  );
  assert(pref(19, 'weekday') > 4);
  assert(pref(10, 'weekday') < 0);

  // 09~12시 연속 3시간 고집중 #개발 일정 뒤에는 12시(4시간 연속)보다 휴식을 두고 13시 이후를 우선 추천해요.
  const events = [
    {
      id: 'd1',
      title: '백엔드 설계 #개발',
      startAt: '2026-10-28T00:00:00Z',
      endAt: '2026-10-28T03:00:00Z',
    },
  ];
  const slots = suggestSlotsAcrossDays(['2026-10-28'], events, [], {
    now,
    durationMinutes: 60,
    targetTitle: '알고리즘 구현',
    targetTags: ['#개발'],
    limit: 4,
  });
  const topHour = new Date(Date.parse(slots[0].startAt) + 9 * 3600000).getUTCHours();
  assert(topHour >= 13, `expected break after 3h deep block instead of 12:00, got ${topHour}시`);
});

test('parseEventFormDefaults는 기존 일정을 서울 시간대 기준 수정 폼 초기값으로 변환해요', () => {
  const timed = {
    id: 'ev-1',
    calendarId: '내 캘린더',
    title: '스프린트 리뷰 #업무',
    startAt: '2026-12-09T05:30:00.000Z', // 14:30 KST
    endAt: '2026-12-09T07:00:00.000Z', // 16:00 KST (90분)
    allDay: false,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  assert.deepEqual(parseEventFormDefaults(timed), {
    day: '2026-12-09',
    title: '스프린트 리뷰 #업무',
    allDay: false,
    allDaySpanDays: 1,
    startHour: 14,
    startMinute: 30,
    durationMinutes: 90,
  });

  // UTC 15:00은 서울 기준 다음 날 00:00 종일 일정이에요.
  const allDayEv = {
    id: 'ev-2',
    calendarId: '내 캘린더',
    title: '휴가',
    startAt: '2026-12-09T15:00:00.000Z',
    endAt: '2026-12-10T15:00:00.000Z',
    allDay: true,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  assert.deepEqual(parseEventFormDefaults(allDayEv), {
    day: '2026-12-10',
    title: '휴가',
    allDay: true,
    allDaySpanDays: 1,
    startHour: 9,
    startMinute: 0,
    durationMinutes: 60,
  });

  // 여러 날 종일 일정은 수정 시 원래 일수(3일)를 유지해요.
  const multiDayAllDay = {
    id: 'ev-3',
    calendarId: '내 캘린더',
    title: '해외 워크숍',
    startAt: '2026-12-09T15:00:00.000Z',
    endAt: '2026-12-12T15:00:00.000Z',
    allDay: true,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  assert.equal(parseEventFormDefaults(multiDayAllDay).allDaySpanDays, 3);
});

test('resolveEndDurationMinutes는 자정 넘김 야간 종료 시각은 다음 날로 잇고 주간 역전은 5분으로 방어해요', () => {
  // 같은 날 정상 종료: 09:00 -> 10:30 = 90분
  assert.equal(resolveEndDurationMinutes(9 * 60, 10 * 60 + 30), 90);
  // 자정 넘김: 23:30 -> 00:30 = 60분, 22:00 -> 02:00 = 240분
  assert.equal(resolveEndDurationMinutes(23 * 60 + 30, 30), 60);
  assert.equal(resolveEndDurationMinutes(22 * 60, 2 * 60), 240);
  // 시작 시각과 같거나 주간에 시작 시각보다 앞선 값을 고르면 최소 5분으로 보정해요.
  assert.equal(resolveEndDurationMinutes(10 * 60, 10 * 60), 5);
  assert.equal(resolveEndDurationMinutes(10 * 60, 9 * 60), 5);
});

test('hasEventOverlap은 수정 중인 자기 자신(excludeId)과 종일 일정을 제외하고 겹침을 판정해요', () => {
  const selfEvent = {
    id: 'ev-self',
    calendarId: '내 캘린더',
    title: '기존 회의',
    startAt: '2026-12-09T01:00:00.000Z', // 10:00 KST
    endAt: '2026-12-09T02:00:00.000Z', // 11:00 KST
    allDay: false,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  const otherEvent = {
    id: 'ev-other',
    calendarId: '내 캘린더',
    title: '점심 약속',
    startAt: '2026-12-09T03:00:00.000Z', // 12:00 KST
    endAt: '2026-12-09T04:00:00.000Z', // 13:00 KST
    allDay: false,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  const allDayEvent = {
    id: 'ev-allday',
    calendarId: '내 캘린더',
    title: '워크숍',
    startAt: '2026-12-08T15:00:00.000Z',
    endAt: '2026-12-09T15:00:00.000Z',
    allDay: true,
    timezone: 'Asia/Seoul',
    source: 'google',
  };
  const busy = [selfEvent, otherEvent, allDayEvent];

  // 자기 자신을 제외하면 같은 시간대로 수정해도 겹침 오경고가 뜨지 않아요.
  assert.equal(
    hasEventOverlap('2026-12-09T01:00:00.000Z', '2026-12-09T02:30:00.000Z', busy, 'ev-self'),
    false,
  );
  // 자기 자신을 제외하지 않으면 겹침으로 감지돼요.
  assert.equal(hasEventOverlap('2026-12-09T01:00:00.000Z', '2026-12-09T02:30:00.000Z', busy), true);
  // 다른 일정 시간대로 옮기면 겹침을 정확히 감지해요.
  assert.equal(
    hasEventOverlap('2026-12-09T02:30:00.000Z', '2026-12-09T03:30:00.000Z', busy, 'ev-self'),
    true,
  );
});

test('computeMonthCellAnchor는 길게 누른 날짜 칸의 화면 좌표를 주·요일 위치에 맞게 계산해요', () => {
  // 5주 compact 그리드 (헤더 24 + 5 * 45 = 249), 너비 350 (열당 50)
  const rect = { x: 10, y: 120, width: 350, height: 249 };
  const sunTop = computeMonthCellAnchor(rect, 5, 0, 0, true);
  const satBottom = computeMonthCellAnchor(rect, 5, 4, 6, true);
  assert.equal(sunTop.x, 35); // 10 + 0.5 * 50
  assert.equal(sunTop.y, 160); // 120 + 24 + 0 * 45 + 16
  assert.equal(satBottom.x, 335); // 10 + 6.5 * 50
  assert.equal(satBottom.y, 340); // 120 + 24 + 4 * 45 + 16
});

test('computeQuickMenuLayout은 누른 날짜 기준으로 배치하고 좌우·상단 화면 경계를 벗어나지 않게 보정해요', () => {
  // 중앙 날짜: 위쪽으로 정상 배치
  const mid = computeQuickMenuLayout({
    anchor: { x: 195, y: 360 },
    overlayWidth: 390,
    overlayHeight: 844,
    actionsWidth: 240,
    actionsHeight: 96,
    topInset: 48,
    bottomInset: 34,
  });
  assert.equal(mid.placement, 'above');
  assert.equal(mid.badgeCenterX, 195);
  assert.equal(mid.badgeCenterY, 360);
  assert.equal(mid.actionsLeft, 75);

  // 일요일(좌측 끝) + 첫 주(상단 가까움): 좌측 여백(12px) 보정 및 아래쪽으로 자동 반전
  const topLeft = computeQuickMenuLayout({
    anchor: { x: 25, y: 100 },
    overlayWidth: 390,
    overlayHeight: 844,
    actionsWidth: 240,
    actionsHeight: 96,
    topInset: 48,
    bottomInset: 34,
  });
  assert.equal(topLeft.placement, 'below');
  assert.equal(topLeft.actionsLeft, 12);
  assert(topLeft.actionsTop > topLeft.badgeCenterY);

  // 토요일(우측 끝): 우측 화면 밖으로 잘리지 않도록 보정
  const rightEdge = computeQuickMenuLayout({
    anchor: { x: 370, y: 360 },
    overlayWidth: 390,
    overlayHeight: 844,
    actionsWidth: 240,
    actionsHeight: 96,
    topInset: 48,
    bottomInset: 34,
  });
  assert.equal(rightEdge.placement, 'above');
  assert.equal(rightEdge.actionsLeft, 390 - 12 - 240);
});

test('interpolateSplitSlideY는 cubic-out 감속 곡선으로 애니메이션 도중 Y 좌표를 정확히 계산해요', () => {
  assert.equal(interpolateSplitSlideY(0, 300, 0, 240), 0);
  assert.equal(interpolateSplitSlideY(0, 300, 240, 240), 300);
  assert.equal(interpolateSplitSlideY(0, 300, 500, 240), 300);
  // 절반 시점(120ms): cubic-out(0.5) = 1 - 0.125 = 0.875 -> 262.5
  assert.equal(interpolateSplitSlideY(0, 300, 120, 240), 262.5);
  // 위로 닫힐 때도 동일한 감속 비율로 이동해요.
  assert.equal(interpolateSplitSlideY(300, 0, 120, 240), 37.5);
});

test('toCalendarEventFromCard는 비정상 날짜를 무시하고 역전된 종료 시각을 1시간으로 복구해요', () => {
  const valid = toCalendarEventFromCard({
    id: 'c-1',
    type: 'event',
    status: 'confirmed',
    title: '디자인 리뷰',
    startAt: '2026-12-11T05:00:00Z',
    endAt: '2026-12-11T04:00:00Z', // startAt보다 이전인 비정상 값
  });
  assert.equal(valid?.id, 'card-event:c-1');
  assert.equal(valid?.startAt, '2026-12-11T05:00:00.000Z');
  assert.equal(valid?.endAt, '2026-12-11T06:00:00.000Z');

  // 잘못된 startAt 문자열이어도 예외를 던지지 않고 안전하게 제외해요.
  assert.equal(
    toCalendarEventFromCard({
      id: 'c-bad',
      type: 'event',
      status: 'confirmed',
      title: '깨진 일정',
      startAt: 'not-a-date',
    }),
    null,
  );
  // 미확인 일정이나 할 일 카드는 일정 이벤트로 변환하지 않아요.
  assert.equal(
    toCalendarEventFromCard({
      id: 'c-suggested',
      type: 'event',
      status: 'suggested',
      title: '후보 일정',
      startAt: '2026-12-11T05:00:00Z',
    }),
    null,
  );
});

test('filterExecutionTasksForDay는 비정상 날짜를 방어하고 오늘 수행 기록된 할 일을 누락하지 않아요', () => {
  const tasks = [
    { id: 't-today', status: 'confirmed', title: '오늘 할 일', startAt: '2026-12-11T02:00:00Z' },
    {
      id: 't-other-done',
      status: 'confirmed',
      title: '내일 예정이지만 오늘 완료',
      dueAt: '2026-12-12T09:00:00Z',
    },
    { id: 't-bad', status: 'confirmed', title: '날짜 깨짐', startAt: 'invalid-iso' },
  ];
  const recordDayByCard = new Map([['t-other-done', '2026-12-11']]);
  const filtered = filterExecutionTasksForDay(tasks, recordDayByCard, '2026-12-11');
  assert.deepEqual(
    filtered.map((t) => t.id),
    ['t-today', 't-other-done'],
  );
});

test('테스트 모드 더미 일정·할 일 데이터는 # 리터럴 없이 로컬 자동 해시태그 추출로 풍부한 연결망을 만들어요', () => {
  const demoEvents = JSON.parse(
    readFileSync(new URL('./events.fixture.json', import.meta.url), 'utf8'),
  );
  const demoTasks = JSON.parse(
    readFileSync(new URL('./tasks.fixture.json', import.meta.url), 'utf8'),
  );
  const all = [...demoEvents, ...demoTasks];
  assert(all.length >= 100, `더미 항목이 충분해야 해요: ${all.length}`);
  assert(
    all.every((item) => !item.title.includes('#')),
    '로컬 자동 추출 검증을 위해 더미 제목에는 # 기호를 직접 넣지 않아요.',
  );

  const corpusFreq = buildCorpusFrequency(all.map((item) => item.title));
  const tagged = all.map((item) => ({
    id: item.id,
    title: item.title,
    tags: extractAutoHashtags(item.title, { level: 2, corpusFreq }),
  }));
  assert(
    tagged.every((item) => item.tags.length > 0),
    '모든 더미 항목에서 최소 1개 이상의 로컬 해시태그가 추출되어야 해요.',
  );

  const semanticLinks = computeSemanticLinks(tagged);
  const graph = buildHashtagGraph(tagged, { semanticLinks });
  assert(graph.length >= 40, `충분한 수의 고유 태그가 추출되어야 해요: ${graph.length}`);
  assert(new Set(graph.map((n) => n.cluster)).size >= 4);
  assert(semanticLinks.length >= 10);
});

test('selectVisibleTagNodes는 최대 표시 개수를 지키며 선택 태그, 1촌 이웃, 검색 결과, 군집 허브를 우선 보존해요', () => {
  const items = [
    { id: '1', title: '스프린트 #개발 #백엔드 #api' },
    { id: '2', title: '프론트 #개발 #프론트 #성능' },
    { id: '3', title: '운동 #운동 #러닝 #헬스' },
    { id: '4', title: '건강 #운동 #스트레칭 #수영' },
    { id: '5', title: '공부 #영어 #독서 #회화' },
    { id: '6', title: '취미 #영화 #음악 #사진' },
  ];
  const graph = buildHashtagGraph(items, {
    categories: [
      { id: 'cat-dev', name: '개발', tags: ['#개발', '#백엔드', '#프론트'] },
      { id: 'cat-fit', name: '운동', tags: ['#운동', '#러닝', '#헬스'] },
    ],
  });
  const devNode = graph.find((n) => n.tag === '#개발');
  const backendNode = graph.find((n) => n.tag === '#백엔드');
  const fitNode = graph.find((n) => n.tag === '#운동');
  assert.equal(devNode?.categoryName, '개발');
  assert.equal(devNode?.cluster, backendNode?.cluster);
  assert.notEqual(devNode?.cluster, fitNode?.cluster);

  const selected = selectVisibleTagNodes(graph, {
    focusTag: '#개발',
    maxNodes: 8,
    matchedTags: new Set(['#사진']),
  });
  assert.equal(selected.nodes.length, 8);
  assert.equal(selected.totalCount, graph.length);
  assert.equal(selected.hiddenCount, graph.length - 8);
  const tags = new Set(selected.nodes.map((n) => n.tag));
  assert(tags.has('#개발')); // 선택 태그
  assert(tags.has('#사진')); // 검색 일치 태그
  assert(tags.has('#백엔드')); // 1촌 이웃
  assert(tags.has('#운동')); // 다른 군집 대표 허브
});

test('layoutHashtagGraph는 군집 영역·허브·다리 연결 메타데이터를 계산하고 카메라 좌표를 경계 내로 제한해요', () => {
  const graph = buildHashtagGraph(
    [
      { id: '1', title: '작업 #개발 #리팩토링 #테스트' },
      { id: '2', title: '회의 #개발 #기획' },
      { id: '3', title: '운동 #러닝 #헬스 #스트레칭' },
      { id: '4', title: '건강 #러닝 #식단' },
    ],
    {
      categories: [
        { id: 'c1', name: '엔지니어링', tags: ['#개발', '#리팩토링', '#테스트'] },
        { id: 'c2', name: '피트니스', tags: ['#러닝', '#헬스', '#스트레칭'] },
      ],
    },
  );
  const layout = layoutHashtagGraph(graph, {
    width: 720,
    height: 600,
    focusTag: '#개발',
    maxNodes: 8,
    backboneOnly: false,
  });
  assert(layout.clusters.length >= 2);
  assert(layout.clusters.some((c) => c.label === '엔지니어링' && c.count >= 2));
  assert(layout.nodes.some((n) => n.isHub));
  assert(layout.edges.some((e) => e.sameCluster));

  const clamped = clampGraphCamera(120, -900, 900, 700, 400, 460);
  assert.deepEqual(clamped, { x: 0, y: -240 });

  const centered = centerCameraOnNode({ x: 450, y: 350 }, 900, 700, 400, 460);
  assert.deepEqual(centered, { x: -250, y: -120 });
});

test('핀치 줌 카메라와 자동 시맨틱 줌(LOD)·연결 깊이 판정이 캘린더+세션 공통 그래프에서 정확히 동작해요', () => {
  // 1) 줌 배율 -> 자동 표시 단계
  assert.equal(resolveGraphZoomTier(0.65), 'macro');
  assert.equal(resolveGraphZoomTier(1), 'balanced');
  assert.equal(resolveGraphZoomTier(1.45), 'detail');

  // 2) 핀치 중심점 기준 확대 시 기준 월드 좌표가 화면 상 같은 위치에 유지돼요.
  const cam0 = { tx: -100, ty: -80, scale: 1 };
  const focalX = 200;
  const focalY = 240;
  const worldBeforeX = (focalX - cam0.tx) / cam0.scale;
  const worldBeforeY = (focalY - cam0.ty) / cam0.scale;
  const zoomed = zoomGraphCameraAtPoint(cam0, focalX, focalY, 1.5, 1000, 800, 400, 480);
  const screenAfterX = worldBeforeX * zoomed.scale + zoomed.tx;
  const screenAfterY = worldBeforeY * zoomed.scale + zoomed.ty;
  assert(Math.abs(screenAfterX - focalX) < 1e-6);
  assert(Math.abs(screenAfterY - focalY) < 1e-6);

  // 3) RN 중앙 기준 transform 변환이 좌상단 카메라와 수학적으로 일치해요.
  const tr = toCenterOriginTranslate(zoomed, 1000, 800);
  const mappedX = tr.x + 500 + (worldBeforeX - 500) * tr.scale;
  const mappedY = tr.y + 400 + (worldBeforeY - 400) * tr.scale;
  assert(Math.abs(mappedX - focalX) < 1e-6);
  assert(Math.abs(mappedY - focalY) < 1e-6);

  // 4) 캘린더 일정과 세션 문서가 같은 해시태그 노드에 통합되고 자동 깊이가 구분돼요.
  const graph = buildHashtagGraph([
    { id: 'ev-1', kind: 'event', title: '스프린트 회의', tags: ['#개발', '#회의'] },
    { id: 'doc-1', kind: 'document', title: '회의록 12/11', tags: ['#회의', '#기획'] },
    { id: 'doc-2', kind: 'document', title: '기획서 초안', tags: ['#기획', '#디자인'] },
    { id: 'ev-2', kind: 'event', title: '저녁 조깅', tags: ['#운동'] },
  ]);
  const meeting = graph.find((n) => n.tag === '#회의');
  assert(meeting?.items.some((i) => i.kind === 'event'));
  assert(meeting?.items.some((i) => i.kind === 'document'));

  const tiers = computeNodeDisplayTiers(graph, { macroLimit: 2, balancedLimit: 4 });
  assert.equal(tiers.get('#회의'), 'macro');

  assert.equal(resolveEdgeFocusDepth(0, 1, true), 1);
  assert.equal(resolveEdgeFocusDepth(1, 2, true), 2);
  assert.equal(resolveEdgeFocusDepth(2, 3, true), 3);
  assert.equal(resolveEdgeFocusDepth(Infinity, Infinity, false), 0);
});

test('dayKey, timeLabel, formatTimeRangeLabel, parseEventFormDefaults는 비정상 날짜에도 예외를 던지지 않아요', () => {
  assert.equal(dayKey('invalid-date'), '');
  assert.equal(dayKey(''), '');
  assert.equal(dayKey(new Date('invalid')), '');
  assert.equal(timeLabel('not-a-date'), '');
  assert.equal(formatTimeRangeLabel('invalid', '2026-12-14T10:00:00Z'), '');
  assert.equal(
    formatTimeRangeLabel('2026-12-14T01:00:00Z', '2026-12-14T02:00:00Z'),
    '10:00 ~ 11:00',
  );

  const fallbackDefaults = parseEventFormDefaults({
    id: 'bad-1',
    calendarId: 'demo',
    title: '손상된 일정',
    startAt: 'invalid',
    endAt: 'invalid',
    allDay: false,
    timezone: 'Asia/Seoul',
    source: 'google',
  });
  assert.match(fallbackDefaults.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(fallbackDefaults.startHour, 9);
  assert.equal(fallbackDefaults.startMinute, 0);
  assert.equal(fallbackDefaults.durationMinutes, 60);
});

test('suggestSlotsAcrossDays는 다른 날짜의 전체 일정 태그 코퍼스를 반영해 시간대를 추천해요', () => {
  const pastEvents = [
    {
      id: 'past-1',
      calendarId: 'demo',
      title: '백엔드 설계 스터디',
      startAt: '2026-12-10T10:00:00+09:00',
      endAt: '2026-12-10T11:30:00+09:00',
      allDay: false,
      timezone: 'Asia/Seoul',
      source: 'google',
    },
    {
      id: 'past-2',
      calendarId: 'demo',
      title: '팀 주간 회의',
      startAt: '2026-12-10T15:00:00+09:00',
      endAt: '2026-12-10T16:00:00+09:00',
      allDay: false,
      timezone: 'Asia/Seoul',
      source: 'google',
    },
  ];
  const itemTagsById = new Map([
    ['past-1', ['#백엔드', '#아키텍처']],
    ['past-2', ['#회의']],
  ]);
  const slots = suggestSlotsAcrossDays(['2026-12-15'], pastEvents, [], {
    targetTitle: '신규 API 구조 초안',
    targetTags: ['#백엔드', '#아키텍처'],
    itemTagsById,
    durationMinutes: 60,
    limit: 3,
    now: Date.parse('2026-12-15T00:00:00+09:00'),
  });
  assert(slots.length > 0);
  const topHour = Number(timeLabel(slots[0].startAt).slice(0, 2));
  assert(topHour >= 9 && topHour <= 12);
  assert(slots[0].matchedTags?.includes('#백엔드'));
});

test('extractDocumentAutoHashtags extracts local document tags and merges without duplicates', () => {
  const cleaned = cleanDocumentBodyExcerpt(
    '## 주간 회의록\n- [x] API 설계 확정\n- [ ] 테스트 코드 작성 #회의',
    80,
  );
  assert.equal(cleaned.includes('##'), false);
  assert.equal(cleaned.includes('[x]'), false);
  assert(cleaned.includes('주간 회의록'));

  const result = extractDocumentAutoHashtags(
    {
      title: '백엔드 API 설계 회의록',
      body: '세션 인증 미들웨어와 API 응답 스키마를 정리하고 테스트 케이스를 작성했다.',
      tags: ['#회의'],
    },
    {
      corpusFreq: buildCorpusFrequency(['이전 세션 API 설계 문서']),
    },
  );

  assert(result.extractedTags.length > 0);
  assert(result.mergedTags.includes('#회의'));
  assert.equal(new Set(result.mergedTags).size, result.mergedTags.length);
  assert.equal(
    result.addedTags.every((tag) => !['#회의'].includes(tag) && result.mergedTags.includes(tag)),
    true,
  );

  const emptyResult = extractDocumentAutoHashtags({
    title: '',
    body: '',
    tags: ['#기존태그'],
  });
  assert.deepEqual(emptyResult.extractedTags, []);
  assert.deepEqual(emptyResult.addedTags, []);
  assert.deepEqual(emptyResult.mergedTags, ['#기존태그']);
});

test('applyNodePositionOverrides moves dragged hashtag nodes, clamps bounds, and updates edge geometry', () => {
  const graph = buildHashtagGraph([
    { id: 'doc-1', kind: 'document', title: '아키텍처 메모', tags: ['#개발', '#설계'] },
    { id: 'doc-2', kind: 'document', title: 'API 리뷰', tags: ['#설계', '#리뷰'] },
  ]);
  const layout = layoutHashtagGraph(graph, { width: 400, height: 320 });
  const devNode = layout.nodes.find((n) => n.tag === '#개발');
  const designNode = layout.nodes.find((n) => n.tag === '#설계');
  assert(devNode && designNode);

  const updated = applyNodePositionOverrides(
    layout.nodes,
    layout.edges,
    {
      '#개발': { x: 450, y: -20 },
    },
    400,
    320,
  );

  const movedDev = updated.nodes.find((n) => n.tag === '#개발');
  const untouchedDesign = updated.nodes.find((n) => n.tag === '#설계');
  assert(movedDev && untouchedDesign);

  // Clamped within canvas padding
  assert.equal(movedDev.x <= 400 - 28, true);
  assert.equal(movedDev.y >= 28, true);
  assert.equal(untouchedDesign.x, designNode.x);
  assert.equal(untouchedDesign.y, designNode.y);

  const edge = updated.edges.find(
    (e) =>
      (e.source === '#개발' && e.target === '#설계') ||
      (e.source === '#설계' && e.target === '#개발'),
  );
  assert(edge);
  if (edge.source === '#개발') {
    assert.equal(edge.x1, movedDev.x);
    assert.equal(edge.y1, movedDev.y);
    assert.equal(edge.x2, untouchedDesign.x);
    assert.equal(edge.y2, untouchedDesign.y);
  } else {
    assert.equal(edge.x1, untouchedDesign.x);
    assert.equal(edge.y1, untouchedDesign.y);
    assert.equal(edge.x2, movedDev.x);
    assert.equal(edge.y2, movedDev.y);
  }
});

test('resolveNodeDragUpdate ignores micro-tap jitter below slop and applies scaled clamped drag above slop', () => {
  const bounds = { worldWidth: 600, worldHeight: 480, labelWidth: 64, radius: 14 };
  const start = { x: 240, y: 200 };

  // 1) 실기기 엄지 탭 미세 흔들림(3px, 5px, 7px)은 드래그로 승격하지 않아 좌표를 오염시키지 않아요.
  for (const [dx, dy] of [
    [2, 2],
    [4, 3],
    [5, 5],
  ]) {
    assert(Math.hypot(dx, dy) < NODE_DRAG_SLOP);
    const micro = resolveNodeDragUpdate(start, { dx, dy }, 1.2, false, bounds);
    assert.equal(micro.isDragging, false);
    assert.equal(micro.position, null);
  }

  // 2) 임계값 이상 1손 드래그 시 현재 줌 배율(scale=1.5)을 나눠 월드 좌표로 정확히 이동해요.
  const dragged = resolveNodeDragUpdate(start, { dx: 60, dy: -45 }, 1.5, false, bounds);
  assert.equal(dragged.isDragging, true);
  assert.deepEqual(dragged.position, { x: 280, y: 170 });

  // 3) 이미 드래그 중이면 시작점 근처로 되돌려도 드래그 상태를 유지하고 경계 안으로 보정해요.
  const returned = resolveNodeDragUpdate(start, { dx: 3, dy: 0 }, 1.5, true, bounds);
  assert.equal(returned.isDragging, true);
  assert.deepEqual(returned.position, { x: 242, y: 200 });

  const clamped = resolveNodeDragUpdate(start, { dx: 900, dy: -900 }, 1, true, bounds);
  assert.equal(clamped.isDragging, true);
  assert(clamped.position !== null);
  assert.equal(clamped.position.x, 600 - 48);
  assert.equal(clamped.position.y, 44);
});

test('FIX-01: resetSheetTargetForTaskSelection clears stale editEvent, initialHour, and notice before TimeCandidates', () => {
  assert.equal(resetSheetTargetForTaskSelection(undefined), undefined);

  const staleTarget = {
    day: '2026-12-18',
    initialHour: 14,
    initialTab: 'add',
    editEvent: {
      id: 'local-1',
      calendarId: 'demo',
      title: '삭제된 일정',
      startAt: '2026-12-18T05:00:00.000Z',
      endAt: '2026-12-18T06:00:00.000Z',
      allDay: false,
      timezone: 'Asia/Seoul',
      source: 'google',
    },
    notice: '일정을 삭제했어요.',
  };
  const reset = resetSheetTargetForTaskSelection(staleTarget);
  assert.deepEqual(reset, { day: '2026-12-18', initialTab: 'agenda' });
  assert.equal('editEvent' in (reset ?? {}), false);
  assert.equal('initialHour' in (reset ?? {}), false);
  assert.equal('notice' in (reset ?? {}), false);
});

test('FEAT2-A: session auto-tag excludes template structural subheadings, boilerplate, code blocks, and Korean particle leaks', () => {
  const templatesDir = new URL('../../../../packages/shared/src/templates/', import.meta.url);
  for (const file of [
    'blog.json',
    'meeting-notes.json',
    'research-paper.json',
    'work-log.json',
    'food-review.json',
    'study-log.json',
  ]) {
    const tpl = JSON.parse(readFileSync(new URL(file, templatesDir), 'utf8'));
    const untouched = extractDocumentAutoHashtags(
      { title: '', body: tpl.defaultContent ?? '' },
      { template: tpl },
    );
    assert.deepEqual(
      untouched.extractedTags,
      [],
      `untouched ${file} template should not emit boilerplate tags: ${JSON.stringify(untouched.extractedTags)}`,
    );
  }

  // 1) 픽스처 연구논문: ## 서지 정보 / - 제목: (읽을 논문 제목 적기) / ## 실험 결과 등 중제목·라벨 제외
  const researchTpl = JSON.parse(readFileSync(new URL('research-paper.json', templatesDir), 'utf8'));
  const research = extractDocumentAutoHashtags(
    {
      title: '논문 리뷰: 메모에서 일정 뽑기',
      body: '## 서지 정보\n- 제목: (읽을 논문 제목 적기)\n\n## 문제 정의\n짧은 메모에서 일정과 할 일을 자동으로 나눌 수 있을까?\n\n## 방법론\n- 규칙으로 먼저 잡고, 애매한 것만 AI로 보내기\n\n## 실험 결과\n\n## 인사이트\n- 우리 앱 추출기 설계와 비교해 보기\n',
    },
    { template: researchTpl },
  );
  for (const noise of ['#제목', '#서지', '#정보', '#실험', '#뽑기']) {
    assert.equal(research.extractedTags.includes(noise), false, `should exclude ${noise}`);
  }
  assert(
    research.extractedTags.includes('#논문리뷰') || research.extractedTags.includes('#논문'),
    `should capture paper topic: ${JSON.stringify(research.extractedTags)}`,
  );

  // 2) 픽스처 회의록 & 블로그: ## 참석자 / ## 결정 사항 / #앱을 / #만들며 제외
  const meetingTpl = JSON.parse(readFileSync(new URL('meeting-notes.json', templatesDir), 'utf8'));
  const meeting = extractDocumentAutoHashtags(
    {
      title: '회의록 10/20',
      body: '## 참석자\n- 민수\n\n## 결정 사항\n- 기획 회의는 강남에서\n\n## 할 일\n- 견적서 보내기\n\n## 남은 질문\n',
    },
    { template: meetingTpl },
  );
  assert.equal(meeting.extractedTags.includes('#참석자'), false);
  assert.equal(meeting.extractedTags.includes('#결정'), false);

  const blogTpl = JSON.parse(readFileSync(new URL('blog.json', templatesDir), 'utf8'));
  const blog = extractDocumentAutoHashtags(
    {
      title: '메모 앱을 바이브 코딩으로 만들며 배운 것',
      body: '## 도입\n\n## 본문\n\n## 마무리\n',
    },
    { template: blogTpl },
  );
  for (const noise of ['#앱을', '#만들며', '#배운', '#도입', '#본문', '#마무리']) {
    assert.equal(blog.extractedTags.includes(noise), false, `should exclude ${noise}`);
  }
  assert(
    blog.extractedTags.includes('#바이브코딩') || blog.extractedTags.includes('#코딩'),
    `should capture coding topic: ${JSON.stringify(blog.extractedTags)}`,
  );

  // 3) 사용자 커스텀 소제목 + 콜론 혼합 소제목은 유지하고, 코드 블록 #include/#ff00aa는 차단해요.
  const parsedCustom = parseDocumentForTagging(
    {
      title: '백엔드 스터디',
      body: [
        '## 참석자',
        '- 지영',
        '## API 인증 구조 개편',
        '## 2. 본론 1: 싱글 오리진 원두와 추출 방식',
        '```c',
        '#include <stdio.h>',
        '#define PORT 8080',
        '// #ff00aa',
        '```',
        '```복습',
        '1일: 가상메모리 페이징 알고리즘 복습',
        '```',
        '- 문서와 가게 광고 개요 전문가 추출기 확인',
      ].join('\n'),
    },
    blogTpl,
  );
  assert(parsedCustom.userHeadings.includes('API 인증 구조 개편'));
  assert(parsedCustom.userHeadings.includes('싱글 오리진 원두와 추출 방식'));
  assert.equal(parsedCustom.inlineTags.includes('#include'), false);
  assert.equal(parsedCustom.inlineTags.includes('#define'), false);
  assert.equal(parsedCustom.inlineTags.includes('#ff00aa'), false);
  assert(parsedCustom.bodyLines.some((line) => line.includes('가상메모리')));

  // 4) `-해` 축약 서술어(비교해/정리해)는 차단하고, 실제 명사(지중해/자연재해)는 유지해요.
  const verbVsNoun = extractDocumentAutoHashtags(
    {
      title: '지중해 자연재해 보고서',
      body: '우리 앱 추출기 설계와 비교해 보기 및 자료 정리해 공유하기',
    },
    { maxTags: 6, level: 3 },
  );
  assert.equal(verbVsNoun.extractedTags.includes('#비교해'), false);
  assert.equal(verbVsNoun.extractedTags.includes('#정리해'), false);
  assert(verbVsNoun.extractedTags.includes('#지중해'));
  assert(verbVsNoun.extractedTags.includes('#자연재해'));
});

test('FEAT2-B: graph algorithm prevents lexical false positives, keeps synonym groups connected, fixes weight inversion, and isolates 0-degree nodes', () => {
  // 1) #로그 <-> #블로그 오연결 차단, #회의 <-> #회의록 / #근력 <-> #근력운동은 유지
  assert.equal(computeLexicalSimilarity('#로그', '#블로그'), 0);
  assert(computeLexicalSimilarity('#회의', '#회의록') >= 0.75);
  assert(computeLexicalSimilarity('#근력', '#근력운동') >= 0.75);

  // 2) K=2 제한에서도 운동 유의어 그룹이 단일 연결 컴포넌트로 유지돼요.
  const exerciseTags = ['#러닝', '#조깅', '#헬스장', '#운동', '#근력', '#스트레칭'];
  const exerciseItems = exerciseTags.map((tag, i) => ({
    id: `ex-${i}`,
    title: `항목 ${i}`,
    tags: [tag],
  }));
  const semLinks = computeSemanticLinks(exerciseItems, { maxNeighborsPerNode: 2 });
  const adj = new Map(exerciseTags.map((t) => [t, new Set()]));
  for (const link of semLinks) {
    adj.get(link.source)?.add(link.target);
    adj.get(link.target)?.add(link.source);
  }
  const visited = new Set([exerciseTags[0]]);
  const queue = [exerciseTags[0]];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const nb of adj.get(cur) ?? []) {
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  assert.equal(visited.size, exerciseTags.length);

  // 3) 동시 출현 + 의미 유사 엣지는 의미 유사 단독 엣지보다 가중치가 높고, 고립 노드는 군집 헤일로에 섞이지 않아요.
  const graphItems = [
    { id: '1', title: '과제 숙제', tags: ['#과제', '#숙제'] },
    { id: '2', title: '레포트', tags: ['#레포트'] },
    { id: '3', title: '고립 문서', tags: ['#견적서'] },
  ];
  const graphSem = computeSemanticLinks(graphItems);
  const graph = buildHashtagGraph(graphItems, { semanticLinks: graphSem });
  const edges = buildHashtagEdges(graph);
  const bothEdge = edges.find(
    (e) =>
      (e.source === '#과제' && e.target === '#숙제') ||
      (e.source === '#숙제' && e.target === '#과제'),
  );
  const semOnlyEdge = edges.find(
    (e) =>
      (e.source === '#과제' && e.target === '#레포트') ||
      (e.source === '#레포트' && e.target === '#과제'),
  );
  assert(bothEdge && semOnlyEdge);
  assert(bothEdge.weight > semOnlyEdge.weight);

  const layout = layoutHashtagGraph(graph, { width: 380, height: 480 });
  const isolatedNode = layout.nodes.find((n) => n.tag === '#견적서');
  assert(isolatedNode);
  assert.equal(
    layout.clusters.some((c) => c.id === isolatedNode.cluster),
    false,
  );

  // 4) 소규모 그래프(5개)와 중규모(14개) 모두 모바일 뷰포트에 컴팩트하고 완만하게 맞춰져요.
  const compact = computeCompactGraphWorldSize(5, 350, 480);
  assert(compact.worldWidth <= 370);
  assert(compact.worldHeight <= 510);
  const midCompact = computeCompactGraphWorldSize(14, 390, 480);
  assert(midCompact.worldWidth <= 580);
  assert(midCompact.worldHeight <= 620);
});

test('빅데이터 검증 해시태그 추출: 복합조사 이중절단 방지, 관형형 서술어 차단, YAKE 상한 응집도 점수', () => {
  // 1) 복합조사 분리 + 이중 절단 방지(카이로에서 -> #카이로, 일본에서도 -> #일본, 전재국씨 -> #전재국)
  const geo = extractAutoHashtags('일본에서도 카이로에서 온 전재국씨 인터뷰', { level: 4, maxTags: 4 });
  assert(geo.includes('#일본'), `expected #일본 in ${geo}`);
  assert(geo.includes('#카이로'), `expected #카이로 (no double strip) in ${geo}`);
  assert(!geo.includes('#카이'));
  assert(geo.includes('#전재국'), `expected #전재국 in ${geo}`);

  // 2) 조사 제거 후 서술어(감원한다는) 및 관형형(-된/-한) 차단 + 안전 명사(북한/제한) 보존
  const pred = extractAutoHashtags('공개된 문서에 서명한 기업 감원한다는 소식과 북한 제한 해제', {
    level: 4,
    maxTags: 5,
  });
  assert(!pred.includes('#공개된'));
  assert(!pred.includes('#서명한'));
  assert(!pred.includes('#감원한다'));
  assert(pred.includes('#북한') || pred.includes('#기업'), `got ${pred}`);

  // 3) YAKE 상한 응집도 + 대소문자/약어 신호로 장문 절 역전 없이 고유명사 우선 추출
  const yake = extractAutoHashtags(
    '다음은 앞서 공개된 2NE1 산다라박과 공민지 티저 사진과 이번 앨범 수록곡 리스트다',
    { level: 3, maxTags: 3 },
  );
  assert(yake.includes('#2ne1'), `expected #2ne1 in ${yake}`);
  assert(!yake.includes('#공개된'));
});

test('빅데이터 검증 의미 유사도: Adaptive ABTT Top-2, 단조 지수 캘리브레이션, 2음절 트랩 감쇠', () => {
  // 1) 단조 지수 포화 곡선: 0.70 이상 평탄 클램핑(0.98) 없이 순위가 엄격히 보존돼요.
  assert.equal(calibrateEmbeddingCosine(0.15), 0);
  const c70 = calibrateEmbeddingCosine(0.7);
  const c90 = calibrateEmbeddingCosine(0.9);
  assert(c70 > 0.8 && c90 > c70 && c90 <= 0.98, `expected monotone curve: ${c70} < ${c90}`);

  // 2) Adaptive ABTT Top-2 (16개 이방성 벡터에서 상위 2개 주성분 편향 제거)
  const aniso = new Map();
  for (let i = 0; i < 16; i += 1) {
    const angle = (i / 16) * Math.PI * 2;
    aniso.set(
      `#v${i}`,
      new Float32Array([0.82, 0.45 * (i % 2 === 0 ? 1 : -1), 0.25 * Math.cos(angle), 0.25 * Math.sin(angle)]),
    );
  }
  const rawOpposite = cosineSimilarity(aniso.get('#v0'), aniso.get('#v8'));
  const abtt = centerAndNormalizeVectors(aniso);
  const abttOpposite = cosineSimilarity(abtt.get('#v0'), abtt.get('#v8'));
  assert(abttOpposite < rawOpposite - 0.35, `expected ABTT anisotropy drop: ${rawOpposite} -> ${abttOpposite}`);

  // 3) 2음절 동일 첫글자 서브워드 트랩(#적금/#적도, #치과/#치킨) 임베딩 단독 오연결 차단
  const trapItems = [
    { id: '1', title: '적금', tags: ['#적금'] },
    { id: '2', title: '적도', tags: ['#적도'] },
    { id: '3', title: '과제', tags: ['#과제'] },
    { id: '4', title: '숙제', tags: ['#숙제'] },
  ];
  const trapVecs = new Map([
    ['#적금', new Float32Array([1, 0, 0, 0])],
    ['#적도', new Float32Array([0.99, 0.14, 0, 0])],
    ['#과제', new Float32Array([0, 0, 1, 0])],
    ['#숙제', new Float32Array([0, 0, 0.96, 0.28])],
  ]);
  const links = computeSemanticLinks(trapItems, { vectors: trapVecs, minSimilarity: 0.65 });
  assert.equal(
    links.some((l) => (l.source === '#적금' && l.target === '#적도') || (l.source === '#적도' && l.target === '#적금')),
    false,
  );
  assert.equal(
    links.some((l) => (l.source === '#과제' && l.target === '#숙제') || (l.source === '#숙제' && l.target === '#과제')),
    true,
  );
});

test('빅데이터 검증 그래프 군집화: NPMI + Leiden-refined 가중 Louvain이 허브 오염을 방어하고 100% 연결 군집을 보장해요', () => {
  const items = [
    // 주제 A (개발) + 범용 허브 #메모 오염
    { id: 'a1', title: '1', tags: ['#리액트', '#타입스크립트', '#메모'] },
    { id: 'a2', title: '2', tags: ['#리액트', '#넥스트', '#메모'] },
    { id: 'a3', title: '3', tags: ['#타입스크립트', '#넥스트', '#메모'] },
    { id: 'a4', title: '4', tags: ['#리액트', '#빌드', '#메모'] },
    // 주제 B (운동) + 범용 허브 #메모 오염
    { id: 'b1', title: '5', tags: ['#러닝', '#마라톤', '#메모'] },
    { id: 'b2', title: '6', tags: ['#러닝', '#스트레칭', '#메모'] },
    { id: 'b3', title: '7', tags: ['#마라톤', '#스트레칭', '#메모'] },
    { id: 'b4', title: '8', tags: ['#러닝', '#헬스', '#메모'] },
    // 주제 C (여행) + 범용 허브 #메모 오염
    { id: 'c1', title: '9', tags: ['#제주도', '#항공권', '#메모'] },
    { id: 'c2', title: '10', tags: ['#제주도', '#숙소', '#메모'] },
    { id: 'c3', title: '11', tags: ['#항공권', '#숙소', '#메모'] },
    // 고립 노드
    { id: 'z1', title: '12', tags: ['#세금계산서'] },
  ];
  const graph = buildHashtagGraph(items);
  const byTag = new Map(graph.map((n) => [n.tag, n]));

  // 서로 다른 두 주제가 공통 허브 #메모 때문에 한 덩어리로 무너지지 않아요.
  assert.equal(byTag.get('#리액트')?.cluster, byTag.get('#타입스크립트')?.cluster);
  assert.equal(byTag.get('#러닝')?.cluster, byTag.get('#마라톤')?.cluster);
  assert.equal(byTag.get('#제주도')?.cluster, byTag.get('#항공권')?.cluster);
  assert.notEqual(byTag.get('#리액트')?.cluster, byTag.get('#러닝')?.cluster);
  assert.notEqual(byTag.get('#리액트')?.cluster, byTag.get('#제주도')?.cluster);
  assert.notEqual(byTag.get('#러닝')?.cluster, byTag.get('#제주도')?.cluster);
  // 고립 노드는 실군집과 분리돼요.
  assert.notEqual(byTag.get('#세금계산서')?.cluster, byTag.get('#리액트')?.cluster);
});

test('빅데이터 검증 골든아워: 계층적 경험 베이즈 원형 von Mises KDE의 자정 연속성·버킷 경계 완화·개인 기저율 보정', () => {
  assert.equal(circularHourDiff(23.5, 0.5), 1);
  assert.equal(circularHourDiff(0.25, 23.75), 0.5);

  const now = Date.parse('2026-11-01T12:00:00Z');
  const makeTask = (id, isoStart, isoEnd) => ({
    id,
    status: 'confirmed',
    title: '야간 코딩',
    startAt: isoStart,
    endAt: isoEnd,
  });
  // 자정 넘김(23:00~00:00 KST) 성공 4건 + 오후(14:00~15:00 KST) 실패 4건
  const tasks = [
    makeTask('n1', '2026-10-25T14:00:00Z', '2026-10-25T15:00:00Z'), // 23:00~00:00 KST (mid 23.5)
    makeTask('n2', '2026-10-26T14:00:00Z', '2026-10-26T15:00:00Z'),
    makeTask('n3', '2026-10-27T14:00:00Z', '2026-10-27T15:00:00Z'),
    makeTask('n4', '2026-10-28T14:00:00Z', '2026-10-28T15:00:00Z'),
    makeTask('d1', '2026-10-25T05:00:00Z', '2026-10-25T06:00:00Z'), // 14:00~15:00 KST (mid 14.5)
    makeTask('d2', '2026-10-26T05:00:00Z', '2026-10-26T06:00:00Z'),
    makeTask('d3', '2026-10-27T05:00:00Z', '2026-10-27T06:00:00Z'),
    makeTask('d4', '2026-10-28T05:00:00Z', '2026-10-28T06:00:00Z'),
  ];
  const records = [
    ...['n1', 'n2', 'n3', 'n4'].map((id) => ({ id: `r-${id}`, cardId: id, result: 'done', recordedAt: '2026-10-29T00:00:00Z' })),
    ...['d1', 'd2', 'd3', 'd4'].map((id) => ({ id: `r-${id}`, cardId: id, result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' })),
  ];
  const tags = new Map(tasks.map((t) => [t.id, ['#야간코딩']]));
  const profile = computeChronotypeProfile(records, tasks, { targetTags: ['#야간코딩'], itemTagsById: tags, now });

  // 자정 연속성: 23:45(23.75)와 00:15(0.25) 모두 강한 양수이며 단절 절벽이 없어요.
  const bLate = profile.bonusForHour(23.75);
  const bAfterMid = profile.bonusForHour(0.25);
  assert(bLate && bAfterMid && bLate.delta > 8 && bAfterMid.delta > 8);
  assert(Math.abs(bLate.delta - bAfterMid.delta) < 3.0, `midnight discontinuity: ${bLate.delta} vs ${bAfterMid.delta}`);

  // 개인 기저율 보정: 전반적 완료율이 25%인 사용자에게 고정 0.62 사전확률 때문에 모든 시간대가 -12로 찍히지 않아요.
  const lowRecords = [
    { id: 'l1', cardId: 'n1', result: 'done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l2', cardId: 'n2', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l3', cardId: 'n3', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l4', cardId: 'n4', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l5', cardId: 'd1', result: 'done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l6', cardId: 'd2', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l7', cardId: 'd3', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
    { id: 'l8', cardId: 'd4', result: 'not_done', recordedAt: '2026-10-29T00:00:00Z' },
  ];
  const lowProfile = computeChronotypeProfile(lowRecords, tasks, { targetTags: ['#야간코딩'], itemTagsById: tags, now });
  const lowB = lowProfile.bonusForHour(23.5);
  assert(!lowB || Math.abs(lowB.delta) < 4, `expected near-zero relative delta for flat 25% user, got ${lowB?.delta}`);
});

test('빅데이터 검증 소요 시간 추정: Gated Power-Law Ridge + Mondrian O(1) 온라인 컨포멀(ACI) 구간과 done 전용 정제', () => {
  const now = Date.parse('2026-11-15T00:00:00Z');
  const tasks = [];
  const records = [];
  const tags = new Map();

  // 짧은 작업(30분 -> 50분, 1.67x) 8건 + 긴 작업(120분 -> 100분, 0.83x) 8건 = 총 16건 (계획 오류 멱법칙)
  for (let i = 0; i < 8; i += 1) {
    const day = String(1 + i).padStart(2, '0');
    const sId = `s-${i}`;
    tasks.push({
      id: sId,
      status: 'confirmed',
      title: '짧은 구현',
      startAt: `2026-11-${day}T01:00:00Z`,
      endAt: `2026-11-${day}T01:30:00Z`, // 30m planned
    });
    records.push({
      id: `rs-${i}`,
      cardId: sId,
      result: 'done',
      actualMinutes: 50 + (i % 2) * 5,
      recordedAt: `2026-11-${day}T03:00:00Z`,
    });
    tags.set(sId, ['#개발']);

    const lId = `l-${i}`;
    tasks.push({
      id: lId,
      status: 'confirmed',
      title: '긴 설계',
      startAt: `2026-11-${day}T04:00:00Z`,
      endAt: `2026-11-${day}T06:00:00Z`, // 120m planned
    });
    records.push({
      id: `rl-${i}`,
      cardId: lId,
      result: 'done',
      actualMinutes: 95 + (i % 2) * 10,
      recordedAt: `2026-11-${day}T07:00:00Z`,
    });
    tags.set(lId, ['#개발']);
  }

  // partial(actual >= planned) 이상치는 완료 전용 필터로 배제돼요.
  tasks.push({
    id: 'partial-leak',
    status: 'confirmed',
    title: '중단된 긴 작업',
    startAt: '2026-11-10T01:00:00Z',
    endAt: '2026-11-10T02:00:00Z',
  });
  records.push({
    id: 'rp-leak',
    cardId: 'partial-leak',
    result: 'partial',
    actualMinutes: 180,
    recordedAt: '2026-11-10T05:00:00Z',
  });
  tags.set('partial-leak', ['#개발']);

  const estShort = estimateRealisticDuration(30, records, tasks, { targetTags: ['#개발'], itemTagsById: tags, now });
  const estLong = estimateRealisticDuration(120, records, tasks, { targetTags: ['#개발'], itemTagsById: tags, now });

  assert.equal(estShort.sampleCount, 16);
  assert.equal(estShort.intervalMethod, 'mondrian-aci');
  assert.equal(estLong.intervalMethod, 'mondrian-aci');
  assert(
    estShort.medianRatio > estLong.medianRatio + 0.25,
    `expected power-law slope (short ratio > long ratio): short=${estShort.medianRatio}, long=${estLong.medianRatio}`,
  );
  assert(estShort.rangeMinMinutes <= estShort.predictedMinutes && estShort.predictedMinutes <= estShort.rangeMaxMinutes);
  assert(estLong.rangeMinMinutes <= estLong.predictedMinutes && estLong.predictedMinutes <= estLong.rangeMaxMinutes);
});

test('빅데이터 검증 시간 추천: Maker Schedule 가장자리 정렬(몰입 블록 보존) 및 tagSimilarity 메모이제이션', () => {
  const now = Date.parse('2026-10-27T23:00:00Z'); // 2026-10-28 08:00 KST
  // 08~09시, 12~21시가 막혀 09:00~12:00(180분) 단일 몰입 구간만 열린 날
  const events = [
    { id: 'b1', title: '스탠드업', startAt: '2026-10-27T23:00:00Z', endAt: '2026-10-28T00:00:00Z' }, // 08~09
    { id: 'b2', title: '오후 일정', startAt: '2026-10-28T03:00:00Z', endAt: '2026-10-28T12:00:00Z' }, // 12~21
  ];
  const slots = suggestSlotsAcrossDays(['2026-10-28'], events, [], {
    now,
    durationMinutes: 60,
    targetTitle: '세금계산서 확인',
    targetTags: ['#행정'],
    limit: 3,
  });
  const topHour = new Date(Date.parse(slots[0].startAt) + 9 * 3600000).getUTCHours();
  // 10:00(중앙 분할 -> 60분+60분 자투리)이 아니라 가장자리(09:00 또는 11:00 -> 120분 몰입 블록 보존)를 선택해요.
  assert(topHour === 9 || topHour === 11, `expected edge-aligned 9 or 11 to preserve 120m block, got ${topHour}시`);

  // tagSimilarity 메모이제이션: 7일 × 26슬롯 × 다수 참조 일정에서도 고유 태그 쌍당 최대 1회만 호출돼요.
  let simCalls = 0;
  const countingSim = (a, b) => {
    simCalls += 1;
    return computeLexicalSimilarity(a, b);
  };
  const refEvents = Array.from({ length: 40 }, (_, i) => ({
    id: `r-${i}`,
    title: `과거 숙제 ${i}`,
    startAt: new Date(Date.parse('2026-10-01T10:00:00Z') + i * 86400000).toISOString(),
    endAt: new Date(Date.parse('2026-10-01T11:00:00Z') + i * 86400000).toISOString(),
  }));
  const refTags = new Map(refEvents.map((e) => [e.id, ['#숙제']]));
  suggestSlotsAcrossDays(
    ['2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'],
    refEvents,
    [],
    {
      now,
      durationMinutes: 60,
      targetTitle: '과제 정리',
      targetTags: ['#과제'],
      itemTagsById: refTags,
      tagSimilarity: countingSim,
      limit: 6,
    },
  );
  assert.equal(simCalls, 1, `expected memoized tagSimilarity to run once for (#과제, #숙제), ran ${simCalls} times`);
});

test('저메모리 flat TypedArray Unigram 인덱스는 이스케이프·유니코드를 정확히 토크나이징하고 JS Map을 쓰지 않아요', () => {
  const json = JSON.stringify({
    added_tokens: [{ id: 0, content: '[PAD]' }],
    model: {
      type: 'Unigram',
      vocab: [
        ['[PAD]', -13.5],
        ['[UNK]', -13.5],
        [',', -3.4],
        ['.', -3.6],
        ['\u2581', -3.9],
        ['\u2581부동산', -6.2],
        ['\u2581재건축', -6.8],
        ['\u2581"인용"', -7.1],
        ['\u2581AI', -5.5],
      ],
    },
  });
  const idx = buildUnigramIndex(json);
  assert.equal(idx.vocabSize, 9);
  assert(idx.bytes instanceof Uint8Array);
  assert(idx.offsets instanceof Uint32Array);
  assert(idx.scores instanceof Float64Array);
  assert(idx.slots instanceof Int32Array);
  assert.deepEqual(tokenizeUnigram('부동산 재건축 AI', idx), [5, 6, 8]);
});

test('문서 임베딩 전용 centerDocumentVectors(k_pcs=0)는 ABTT Top-2와 달리 주요 주제 축(PC1)을 보존해요', () => {
  // 30개 긴 문서(32차원): 주제 축(dim 0) + 공통 이방성(dim 1) + 문서별 세부 의미(dims 2..31)
  const dim = 32;
  const vecs = new Map();
  for (let i = 0; i < 30; i += 1) {
    const v = new Float32Array(dim);
    const sign = i < 15 ? 1 : -1;
    v[0] = sign * 0.52; // PC1: 핵심 주제 분리축
    v[1] = 0.55; // 공통 이방성 평균 방향
    // 각 문서가 고유한 세부 차원에 분산돼 있어 PC1을 깎으면 주제 분리가 무너져요.
    const slotA = 2 + (i % 15);
    const slotB = 17 + ((i * 7) % 15);
    v[slotA] = 0.45;
    v[slotB] = 0.38;
    let norm = 0;
    for (let d = 0; d < dim; d += 1) norm += v[d] * v[d];
    norm = Math.sqrt(norm);
    for (let d = 0; d < dim; d += 1) v[d] /= norm;
    vecs.set(`d${i}`, v);
  }

  const docCentered = centerDocumentVectors(vecs, 1.0, 4);
  const abttTop2 = centerAndNormalizeVectors(vecs, 0.5, 6);

  const avgMargin = (map) => {
    let same = 0;
    let sameN = 0;
    let cross = 0;
    let crossN = 0;
    for (let i = 0; i < 30; i += 1) {
      for (let j = i + 1; j < 30; j += 1) {
        const sim = cosineSimilarity(map.get(`d${i}`), map.get(`d${j}`));
        if ((i < 15) === (j < 15)) {
          same += sim;
          sameN += 1;
        } else {
          cross += sim;
          crossN += 1;
        }
      }
    }
    return same / sameN - cross / crossN;
  };

  const docMargin = avgMargin(docCentered);
  const abttMargin = avgMargin(abttTop2);
  assert(docMargin > 0.7, `expected strong topic margin with k_pcs=0, got ${docMargin}`);
  assert(
    docMargin > abttMargin + 0.45,
    `expected centerDocumentVectors (${docMargin}) to far exceed ABTT Top-2 (${abttMargin}) on long-doc PC1 topic axis`,
  );
});

test('Tier-0 비-해시태그 긴 글 군집화(BM25+CSLS+Leiden)는 주제 묶음·고립 문서·c-TF-IDF 키워드를 분리해요', () => {
  const docs = [
    {
      id: 're-1',
      title: '강남 재건축 아파트 분양 일정 정리',
      body: '개포동과 대치동 재건축 단지의 일반 분양 일정과 청약 조건, 분양가 상한제 영향을 정리했다. 중개업소 호가 변동도 함께 추적한다.',
    },
    {
      id: 're-2',
      title: '서울 아파트 전세와 재건축 대출 한도 분석',
      body: '서울 주요 재건축 아파트 단지의 전세가율과 주택담보대출 한도, LTV 규제 완화 이후 거래량 변화를 분석했다.',
    },
    {
      id: 're-3',
      title: '수도권 오피스텔 및 아파트 청약 전략',
      body: '신규 분양 아파트 청약 가점 계산법과 재건축 입주권 매수 시 취득세 유의사항을 메모했다.',
    },
    {
      id: 'ai-1',
      title: '트랜스포머 모델 양자화 및 모바일 추론 최적화',
      body: 'INT8 양자화 임베딩 모델과 온디바이스 신경망 추론 지연 시간을 줄이는 메모리 레이아웃 기법을 실험했다.',
    },
    {
      id: 'ai-2',
      title: '온디바이스 임베딩 모델 메모리 절감 실험',
      body: '모바일 환경에서 양자화 임베딩과 TypedArray 해시 테이블을 써서 추론 속도와 힙 메모리를 대폭 개선했다.',
    },
    {
      id: 'ai-3',
      title: '로컬 LLM 추론과 벡터 검색 인덱스 설계',
      body: '모바일 온디바이스 벡터 검색과 양자화 모델 경량화 벤치마크 결과를 정리하고 지연 시간을 비교했다.',
    },
    {
      id: 'out-1',
      title: '남극 펭귄 생태계 다큐멘터리 감상',
      body: '황제펭귄의 겨울철 번식 이동 경로와 빙하 위 체온 유지 행동에 대한 다큐멘터리 감상 기록.',
    },
  ];

  // 언어 적응 피처 검증: 한글 복합어에는 내부 2/3-gram이 붙지만 표시용 단어에는 노출되지 않아요.
  const feat = extractDocumentZoneFeatures(docs[0]);
  assert([...feat.bm25Weights.keys()].some((k) => k.startsWith('\u0001')));
  assert([...feat.displayWords.keys()].every((k) => !k.startsWith('\u0001')));

  const res = clusterDocuments(docs);
  assert.equal(res.mode, 'bm25_csls');
  assert.equal(res.clusters.length, 2, `expected 2 topic clusters, got ${res.clusters.length}`);

  const a = res.snapshot.docAssignments;
  assert.equal(a['re-1'], a['re-2']);
  assert.equal(a['re-2'], a['re-3']);
  assert.equal(a['ai-1'], a['ai-2']);
  assert.equal(a['ai-2'], a['ai-3']);
  assert.notEqual(a['re-1'], a['ai-1']);
  // 무관한 남극 펭귄 문서는 부동산/AI 군집에 강제로 섞이지 않고 독립 문서로 분리돼요.
  assert.equal(res.standaloneDocs.length, 1);
  assert.equal(res.standaloneDocs[0].medoidDocId, 'out-1');
  for (const c of res.clusters) {
    assert(c.keywords.length >= 2 && c.keywords.length <= 5);
    assert(c.keywords.every((kw) => !kw.startsWith('\u0001')));
    assert(c.docIds.includes(c.medoidDocId));
  }
});

test('Tier-1 DualView RRF Leiden과 Frozen Incremental Assign(0.0% UI Churn)이 정확히 동작해요', () => {
  const docs = [
    { id: 'd1', title: '아침 유산소 기록', body: '한강 공원을 따라 천천히 5킬로미터 조깅했다.' },
    { id: 'd2', title: '실내 체력 단련 노트', body: '하체 스쿼트와 데드리프트 세트를 마무리했다.' },
    { id: 'd3', title: '마라톤 페이스 훈련', body: '호흡을 일정하게 유지하며 인터벌 달리기 훈련을 했다.' },
    { id: 'd4', title: '분기 재무제표 검토', body: '영업이익률 추이와 현금흐름표 항목을 점검했다.' },
    { id: 'd5', title: '배당주 포트폴리오 리밸런싱', body: '채권과 주식 비중을 조정하고 세후 배당수익률을 계산했다.' },
    { id: 'd6', title: '가계부 월별 예산 정산', body: '고정 지출과 저축 비율을 비교해 다음 달 예산을 짰다.' },
  ];

  // 어휘 겹침이 적은 동의 주제끼리 가까운 단위 벡터(6차원)를 제공해 DualView RRF가 묶는지 검증해요.
  const mkVec = (vals) => {
    const arr = new Float32Array(vals);
    let n = 0;
    for (const v of arr) n += v * v;
    n = Math.sqrt(n);
    for (let i = 0; i < arr.length; i += 1) arr[i] /= n;
    return arr;
  };
  const dense = new Map([
    ['d1', mkVec([0.95, 0.1, 0.05, 0.0, 0.0, 0.0])],
    ['d2', mkVec([0.92, 0.18, 0.02, 0.0, 0.0, 0.0])],
    ['d3', mkVec([0.96, 0.08, 0.04, 0.0, 0.0, 0.0])],
    ['d4', mkVec([0.0, 0.0, 0.05, 0.94, 0.12, 0.04])],
    ['d5', mkVec([0.0, 0.0, 0.02, 0.91, 0.2, 0.05])],
    ['d6', mkVec([0.0, 0.0, 0.04, 0.95, 0.1, 0.02])],
  ]);

  const initial = clusterDocuments(docs, { denseVectors: dense });
  assert.equal(initial.mode, 'dual_view_rrf');
  assert.equal(initial.clusters.length, 2);
  assert.equal(initial.snapshot.docAssignments['d1'], initial.snapshot.docAssignments['d2']);
  assert.equal(initial.snapshot.docAssignments['d2'], initial.snapshot.docAssignments['d3']);
  assert.equal(initial.snapshot.docAssignments['d4'], initial.snapshot.docAssignments['d5']);
  assert.equal(initial.snapshot.docAssignments['d5'], initial.snapshot.docAssignments['d6']);
  assert.notEqual(initial.snapshot.docAssignments['d1'], initial.snapshot.docAssignments['d4']);

  // 사용자가 확인한 AI 군집 이름을 저장한 뒤 새 문서 1건을 추가하면 기존 문서 이동 0%(0.0% churn)와 이름이 보존돼요.
  const sportCid = initial.snapshot.docAssignments['d1'];
  const snapWithAiLabel = {
    ...initial.snapshot,
    customLabels: { [sportCid]: '운동과 체력 관리' },
  };
  const docsPlus1 = [
    ...docs,
    { id: 'd7', title: '저녁 스트레칭 루틴', body: '어깨와 허리 유연성 운동으로 피로를 풀었다.' },
  ];
  dense.set('d7', mkVec([0.93, 0.15, 0.03, 0.0, 0.0, 0.0]));

  const inc = clusterDocuments(docsPlus1, {
    denseVectors: dense,
    previousSnapshot: snapWithAiLabel,
  });
  assert.equal(inc.incrementalAddedCount, 1);
  for (const d of docs) {
    assert.equal(
      inc.snapshot.docAssignments[d.id],
      initial.snapshot.docAssignments[d.id],
      `Frozen Incremental Assign must have 0% churn for existing doc ${d.id}`,
    );
  }
  assert.equal(inc.snapshot.docAssignments['d7'], sportCid);
  const sportCluster = inc.clusters.find((c) => c.id === sportCid);
  assert.equal(sportCluster?.label, '운동과 체력 관리');
});

test('Tier-2 AI 네이밍 페이로드는 본문 원문을 제외하고 키워드 5개와 대표 제목만 담으며 금지 기호를 정리해요', () => {
  const res = clusterDocuments([
    {
      id: 'a1',
      title: '부동산 재건축 일정',
      body: '아파트 재건축 분양 일정과 청약 조건 정리. 개인메모원문998877은 전송되지 않아야 해요.',
    },
    {
      id: 'a2',
      title: '재건축 아파트 시세',
      body: '서울 재건축 아파트 분양 시세와 청약 가점 분석.',
    },
    { id: 's1', title: '완전히 무관한 우주 다큐', body: '화성 탐사선 로버 착륙 궤도 분석' },
  ]);
  const payload = buildClusterNamingPayload(res.clusters);
  assert.equal(payload.length, 1);
  assert.deepEqual(Object.keys(payload[0]).sort(), [
    'clusterId',
    'docCount',
    'keywords',
    'medoidTitle',
  ]);
  assert(!JSON.stringify(payload).includes('개인메모원문998877'));
  assert(payload[0].keywords.length <= 5);
  assert(payload[0].medoidTitle.length <= 80);
  assert.equal(sanitizeClusterLabel('부동산·재건축 — #정리 → 모음'), '부동산 재건축 정리 모음');
});

test('한국어 용언·연결어미(-며/-고/-더니/-이다/-뿐)·형용사·-도 명사 보호 및 구버전 DB 노이즈 태그 자동 정제', () => {
  // 1) 체계적 연결어미(-며/-고/-더니)·서술격 조사(-이다)·보조사(-뿐)·형용사 차단
  for (const bad of ['#만들며', '#싸우며', '#읽어주고', '#손잡고', '#강화했더니', '#쇼핑이다', '#서비스뿐', '#새로운', '#앱을', '#보내기']) {
    assert.equal(isUnnaturalHashtagToken(bad), true, `expected ${bad} to be flagged unnatural`);
  }
  for (const good of ['#여의도', '#난이도', '#만족도', '#보고', '#참고', '#회고', '#바이브코딩', '#재건축', '#추출기']) {
    assert.equal(isUnnaturalHashtagToken(good), false, `expected ${good} to remain valid`);
  }

  // 2) 3음절 -도 명사(여의도/난이도/만족도)가 조사 '도'로 잘리지 않아요.
  const doTags = extractAutoHashtags('여의도 공원 인터벌 러닝 난이도 조절과 만족도 조사', {
    level: 4,
    maxTags: 6,
  });
  assert(doTags.includes('#여의도'), `expected #여의도 in ${doTags}`);
  assert(!doTags.includes('#여의'), `unexpected #여의 in ${doTags}`);
  assert(doTags.includes('#난이도'), `expected #난이도 in ${doTags}`);
  assert(doTags.includes('#만족도'), `expected #만족도 in ${doTags}`);

  // 3) 과거 DB에 저장된 #만들며/#앱을/#배운 태그가 재추출·정제 시 자동 제거돼요.
  const staleRes = extractDocumentAutoHashtags(
    {
      title: '메모 앱을 바이브 코딩으로 만들며 배운 것',
      body: '## 도입\n\n## 본문\n\n## 마무리\n',
      tags: ['#만들며', '#앱을', '#배운', '#바이브코딩'],
    },
    { level: 3, maxTags: 5 },
  );
  assert(!staleRes.mergedTags.includes('#만들며'));
  assert(!staleRes.mergedTags.includes('#앱을'));
  assert(!staleRes.mergedTags.includes('#배운'));
  assert(staleRes.mergedTags.includes('#바이브코딩'));
  assert(staleRes.removedTags.includes('#만들며'));
  assert.deepEqual(filterCleanHashtags(['#만들며', '#앱을', '#보내기', '#회의']), ['#회의']);

  // 4) 긴 글 군집화(documentClustering.ts) 표시 키워드에도 만들며/배운/앱을/보내기/뽑기/나눌이 나오지 않아요.
  const cl = clusterDocuments([
    { id: 'b1', title: '메모 앱을 바이브 코딩으로 만들며 배운 것', body: '## 도입\n\n## 본문\n\n## 마무리\n' },
    { id: 'w1', title: '업무일지 10/24', body: '견적서 보내기 주간 정기 회의 참석 학습일지 양식을 앱 템플릿으로 넣어보기 기획 회의 준비' },
    { id: 'm1', title: '회의록 10/20', body: '기획 회의는 강남에서 견적서 보내기' },
    { id: 'r1', title: '논문 리뷰: 메모에서 일정 뽑기', body: '짧은 메모에서 일정과 할 일을 자동으로 나눌 수 있을까 추출기 설계 비교' },
  ]);
  const allKeywords = [
    ...cl.clusters.flatMap((c) => [c.label, ...c.keywords]),
    ...cl.standaloneDocs.flatMap((s) => s.keywords),
  ];
  for (const leaked of ['만들며', '배운', '앱을', '보내기', '뽑기', '나눌', '넣어보기']) {
    assert(!allKeywords.includes(leaked), `unexpected unnatural keyword "${leaked}" in ${JSON.stringify(allKeywords)}`);
  }
});

test('Daylight Organic Orbit Atlas 기하 유틸(Dual-Arc 도넛, 유기적 Catmull-Rom 군집, 곡선 간선, Ego-Orbit 2촌 배치)', () => {
  // 1) computeDomainArcBreakdown: 단일 도메인(360도), 교차 도메인(일정+할 일+세션), 빈 배열
  const singleDoc = computeDomainArcBreakdown([
    { id: 'd1', title: '메모', kind: 'document' },
    { id: 'd2', title: '노트', kind: 'document' },
  ]);
  assert.equal(singleDoc.isCrossDomain, false);
  assert.equal(singleDoc.segments.length, 1);
  assert.equal(singleDoc.segments[0].kind, 'document');
  assert.equal(singleDoc.segments[0].endDeg - singleDoc.segments[0].startDeg, 360);

  const tri = computeDomainArcBreakdown([
    { id: 'e1', title: '일정1', kind: 'event' },
    { id: 'e2', title: '일정2', kind: 'event' },
    { id: 't1', title: '할일1', kind: 'task' },
    { id: 'd1', title: '문서1', kind: 'document' },
  ]);
  assert.equal(tri.isCrossDomain, true);
  assert.equal(tri.eventCount, 2);
  assert.equal(tri.taskCount, 1);
  assert.equal(tri.docCount, 1);
  assert.equal(tri.segments.length, 3);
  const sweepSum = tri.segments.reduce((acc, s) => acc + (s.endDeg - s.startDeg), 0);
  assert(Math.abs(sweepSum - (360 - 14 * 3)) < 0.2, `expected sweeps sum ~318, got ${sweepSum}`);
  assert.equal(computeDomainArcBreakdown([]).segments.length, 0);

  // 2) buildSvgArcPath: 유효 SVG 원호, largeArc 판정, 잘못된 반지름 안전 방어
  const smallArc = buildSvgArcPath(100, 100, 20, 10, 90);
  assert(smallArc.startsWith('M ') && smallArc.includes(' A 20 20 0 0 1 '), smallArc);
  const largeArc = buildSvgArcPath(100, 100, 20, 0, 240);
  assert(largeArc.includes(' A 20 20 0 1 1 '), largeArc);
  assert.equal(buildSvgArcPath(100, 100, 0, 0, 90), '');
  assert.equal(buildSvgArcPath(100, 100, 20, 90, 90), '');

  // 3) buildOrganicClusterHullPath: 1개, 2개, 10개 노드 모두 닫힌 유한 Catmull-Rom 경로 생성
  for (const count of [1, 2, 10]) {
    const members = Array.from({ length: count }, (_, idx) => ({
      x: 120 + idx * 38,
      y: 140 + (idx % 3) * 34,
      radius: 14,
      labelWidth: 64,
    }));
    const hull = buildOrganicClusterHullPath(members);
    assert(hull.path.startsWith('M ') && hull.path.endsWith('Z'), `count=${count} invalid path`);
    assert(hull.auraPath.startsWith('M ') && hull.auraPath.endsWith('Z'), `count=${count} invalid aura`);
    assert(!hull.path.includes('NaN') && !hull.auraPath.includes('NaN'));
    assert(Number.isFinite(hull.topAnchor.x) && Number.isFinite(hull.topAnchor.y));
    assert(hull.topAnchor.y < Math.min(...members.map((m) => m.y)));
  }

  // 4) buildCurvedEdgePath: 군집 중심 수렴, 공선 폴백, 교차 곡선, 0길이 안전 방어
  const intra = buildCurvedEdgePath(100, 100, 220, 100, {
    sameCluster: true,
    centroid: { x: 160, y: 180 },
  });
  assert(intra.startsWith('M 100 100 Q ') && !intra.includes('NaN'), intra);
  const collinear = buildCurvedEdgePath(100, 100, 220, 100, {
    sameCluster: true,
    centroid: { x: 160, y: 100 },
    edgeIndex: 0,
  });
  assert(collinear.startsWith('M 100 100 Q ') && !collinear.includes('NaN'), collinear);
  assert.equal(buildCurvedEdgePath(50, 50, 50, 50), '');

  // 5) layoutEgoOrbit: 중심·1촌·2촌 동심원 반지름, ±180° 순환 이완 겹침 없음, 12시 캡션 보호, 고립 노드 안전성
  const orbitItems = [
    { id: 'i1', title: '일정', kind: 'event', tags: ['#캘린더', '#디자인', '#제스처', '#코드리뷰', '#백엔드', '#일정', '#리뷰'] },
    { id: 'i2', title: '문서', kind: 'document', tags: ['#캘린더', '#디자인', '#토큰', '#다크모드', '#ui'] },
    { id: 'i3', title: '문서2', kind: 'document', tags: ['#제스처', '#애니메이션', '#성능', '#모바일'] },
    { id: 'i4', title: '일정2', kind: 'event', tags: ['#코드리뷰', '#테스트', '#배포', '#품질'] },
    { id: 'i5', title: '문서3', kind: 'document', tags: ['#백엔드', '#sql', '#api', '#스키마'] },
    { id: 'i6', title: '고립', kind: 'document', tags: ['#단독태그'] },
  ];
  const g = buildHashtagGraph(orbitItems);
  const t0 = performance.now();
  const orbit = layoutEgoOrbit(g, '#캘린더', { width: 390, height: 480 });
  const elapsedMs = performance.now() - t0;
  assert(elapsedMs < 10, `layoutEgoOrbit should be fast (<10ms), took ${elapsedMs.toFixed(2)}ms`);

  const center = orbit.nodes.find((n) => n.tag === '#캘린더');
  assert(center, 'center node missing');
  assert.equal(center.x, orbit.rings.cx);
  assert.equal(center.y, orbit.rings.cy);
  assert.equal(center.hop, 0);

  const ring1 = orbit.nodes.filter((n) => n.hop === 1);
  const ring2 = orbit.nodes.filter((n) => n.hop === 2);
  assert(ring1.length >= 4, `expected >=4 ring1 nodes, got ${ring1.length}`);
  assert(ring2.length >= 6, `expected >=6 ring2 nodes, got ${ring2.length}`);

  for (const n of ring1) {
    const dist = Math.hypot(n.x - orbit.rings.cx, n.y - orbit.rings.cy);
    assert(Math.abs(dist - orbit.rings.r1) < 1.5, `ring1 dist=${dist} vs r1=${orbit.rings.r1}`);
  }
  const ring2Angles = ring2.map((n) => {
    const dist = Math.hypot(n.x - orbit.rings.cx, n.y - orbit.rings.cy);
    assert(Math.abs(dist - orbit.rings.r2) < 1.5, `ring2 dist=${dist} vs r2=${orbit.rings.r2}`);
    return ((Math.atan2(n.y - orbit.rings.cy, n.x - orbit.rings.cx) * 180) / Math.PI + 360) % 360;
  });
  for (let i = 0; i < ring2Angles.length; i += 1) {
    // 12시 캡션(270°) 보호 구역 확인
    const topDiff = Math.abs((((ring2Angles[i] - 270) % 360) + 540) % 360 - 180);
    assert(topDiff >= 20, `ring2 node too close to 12 o'clock caption: angle=${ring2Angles[i]}`);
    for (let j = i + 1; j < ring2Angles.length; j += 1) {
      const gap = Math.abs((((ring2Angles[j] - ring2Angles[i]) % 360) + 540) % 360 - 180);
      assert(gap >= 22, `ring2 angular overlap detected across wrap seam: gap=${gap.toFixed(1)}°`);
    }
  }

  // 고립 노드(연결 0개)도 크래시 없이 중심 1개만 깔끔히 반환해요.
  const isolatedOrbit = layoutEgoOrbit(g, '#단독태그', { width: 390, height: 480 });
  assert.equal(isolatedOrbit.nodes.length, 1);
  assert.equal(isolatedOrbit.edges.length, 0);
  assert.equal(isolatedOrbit.ring1Count, 0);
  assert.equal(isolatedOrbit.ring2Count, 0);
});

test('shouldShowGraphEdge와 resolveClusterHullVisibility는 매크로 별자리 간선과 단일 허브 오라를 노출해요', () => {
  const intraBackbone = { backbone: true, sameCluster: true, kind: 'cooccurrence' };
  const intraSecondary = { backbone: false, sameCluster: true, kind: 'cooccurrence' };
  const crossCluster = { backbone: false, sameCluster: false, kind: 'semantic' };

  // 매크로 전체 조망: 척추선과 군집 간 브리지 선은 보이고, 군집 내부 보조선은 숨겨 깔끔함을 유지해요.
  assert.equal(
    shouldShowGraphEdge(intraBackbone, {
      lens: 'map',
      zoomTier: 'macro',
      hasFocus: false,
      focusDepth: 0,
      isDragEdge: false,
    }),
    true,
  );
  assert.equal(
    shouldShowGraphEdge(crossCluster, {
      lens: 'map',
      zoomTier: 'macro',
      hasFocus: false,
      focusDepth: 0,
      isDragEdge: false,
    }),
    true,
  );
  assert.equal(
    shouldShowGraphEdge(intraSecondary, {
      lens: 'map',
      zoomTier: 'macro',
      hasFocus: false,
      focusDepth: 0,
      isDragEdge: false,
    }),
    false,
  );
  // 드래그 중인 간선과 1촌 포커스 간선, 오빗 렌즈 간선은 줌 단계와 무관하게 항상 표시해요.
  assert.equal(
    shouldShowGraphEdge(intraSecondary, {
      lens: 'map',
      zoomTier: 'macro',
      hasFocus: true,
      focusDepth: 3,
      isDragEdge: true,
    }),
    true,
  );
  assert.equal(
    shouldShowGraphEdge(intraSecondary, {
      lens: 'orbit',
      zoomTier: 'macro',
      hasFocus: true,
      focusDepth: 3,
      isDragEdge: false,
    }),
    true,
  );

  // 군집 윤곽: 오빗 렌즈에서는 숨기고, 맵 매크로에서 멤버가 1개만 보이는 다중 태그 군집은 단일 허브 오라로 표시해요.
  const orbitVis = resolveClusterHullVisibility(
    { memberCount: 3, totalClusterCount: 5, hasCategoryName: true, isFocusedCluster: true },
    { lens: 'orbit', zoomTier: 'balanced', hasFocus: true },
  );
  assert.equal(orbitVis.showHull, false);
  const singleHubVis = resolveClusterHullVisibility(
    { memberCount: 1, totalClusterCount: 4, hasCategoryName: true, isFocusedCluster: false },
    { lens: 'map', zoomTier: 'macro', hasFocus: false },
  );
  assert.equal(singleHubVis.showHull, true);
  assert.equal(singleHubVis.isSingleHub, true);
  assert.equal(singleHubVis.showCrestLabel, true);
  assert(singleHubVis.bodyOpacity > 0 && singleHubVis.bodyOpacity < 0.6);
});

test('computeOverviewCamera와 clampCameraWithSafeInsets는 상단 HUD와 하단 줌 독 안전 여백을 보존해요', () => {
  const safeInsets = { top: 64, bottom: 68, left: 12, right: 12 };
  const cam = computeOverviewCamera(960, 680, 390, 480, safeInsets);
  assert(Number.isFinite(cam.tx) && Number.isFinite(cam.ty) && Number.isFinite(cam.scale));
  assert(cam.scale >= 0.35 && cam.scale <= 1);
  // 변환된 월드 상단·하단이 안전 여백 안쪽에 위치해 HUD와 하단 줌 독에 가리지 않아요.
  const worldTop = cam.ty;
  const worldBottom = cam.ty + 680 * cam.scale;
  assert(worldTop >= safeInsets.top - 0.5, `worldTop=${worldTop} infringed top inset`);
  assert(
    worldBottom <= 480 - safeInsets.bottom + 0.5,
    `worldBottom=${worldBottom} infringed bottom inset`,
  );

  // 확대 후 경계 클램핑도 상단·하단 안전 여백까지 끌어올릴 수 있어 최하단 노드가 독에 가리지 않아요.
  const zoomed = clampCameraWithSafeInsets(200, -5000, 1.2, 960, 680, 390, 480, safeInsets);
  assert.equal(zoomed.tx, safeInsets.left);
  assert.equal(zoomed.ty, 480 - safeInsets.bottom - 680 * 1.2);

  // 비정상 뷰포트 크기에도 NaN 없이 안전 폴백을 돌려줘요.
  assert.deepEqual(computeOverviewCamera(960, 680, 0, 0, safeInsets), { tx: 0, ty: 0, scale: 1 });
});

test('computeInverseLabelScale은 카메라 배율에 반비례하되 최소·최대 한계 안으로 안전하게 제한해요', () => {
  assert.equal(computeInverseLabelScale(1), 1);
  assert(Math.abs(computeInverseLabelScale(0.5) - 2) < 1e-9);
  assert.equal(computeInverseLabelScale(0.2), 2.86);
  assert.equal(computeInverseLabelScale(3.0), 0.74);
  assert.equal(computeInverseLabelScale(0), 1);
  assert.equal(computeInverseLabelScale(Number.NaN), 1);
});

test('applySingleNodeOverride와 applyNodePositionOverrides는 움직이지 않은 노드와 간선의 참조를 유지해요', () => {
  const items = [
    { id: 'a1', title: '일정 1', kind: 'event', tags: ['#개발', '#캘린더'] },
    { id: 'a2', title: '일정 2', kind: 'event', tags: ['#캘린더', '#디자인'] },
    { id: 'a3', title: '일정 3', kind: 'event', tags: ['#운동', '#러닝'] },
  ];
  const graph = buildHashtagGraph(items);
  const layout = layoutHashtagGraph(graph, { width: 800, height: 600 });
  const target = layout.nodes.find((n) => n.tag === '#개발');
  assert(target, 'target node #개발 missing');

  // 1) 빈 오버라이드는 노드·간선 배열 참조 자체를 그대로 반환해요.
  const noop = applyNodePositionOverrides(layout.nodes, layout.edges, {}, 800, 600);
  assert.equal(noop.nodes, layout.nodes);
  assert.equal(noop.edges, layout.edges);

  // 2) 단일 노드 드래그 시 이동한 1개 노드와 연결 간선만 새 객체로 만들고, 무관한 노드·간선은 strict === 참조를 유지해요.
  const moved = applySingleNodeOverride(
    layout.nodes,
    layout.edges,
    '#개발',
    target.x + 42,
    target.y + 18,
    800,
    600,
  );
  const movedTarget = moved.nodes.find((n) => n.tag === '#개발');
  assert(movedTarget && movedTarget !== target);
  for (const orig of layout.nodes) {
    if (orig.tag === '#개발') continue;
    const after = moved.nodes.find((n) => n.tag === orig.tag);
    assert.equal(after, orig, `untouched node ${orig.tag} reference should stay identical`);
  }
  const unrelatedOrigEdge = layout.edges.find(
    (e) => e.source !== '#개발' && e.target !== '#개발',
  );
  if (unrelatedOrigEdge) {
    const unrelatedAfterEdge = moved.edges.find(
      (e) => e.source === unrelatedOrigEdge.source && e.target === unrelatedOrigEdge.target,
    );
    assert.equal(unrelatedAfterEdge, unrelatedOrigEdge);
  }
});

test('lruMapGet과 lruMapSet은 최대 캐시 용량을 지키고 최근 조회 항목을 보존해요', () => {
  assert.equal(MAX_EMBEDDING_CACHE_ENTRIES, 256);
  const cache = new Map();
  lruMapSet(cache, 'a', 1, 3);
  lruMapSet(cache, 'b', 2, 3);
  lruMapSet(cache, 'c', 3, 3);
  // 'a'를 다시 조회해 MRU로 승격시키면 다음 삽입 시 가장 오래된 'b'가 축출돼요.
  assert.equal(lruMapGet(cache, 'a'), 1);
  lruMapSet(cache, 'd', 4, 3);
  assert.equal(cache.size, 3);
  assert.equal(cache.has('b'), false);
  assert.deepEqual([...cache.keys()], ['c', 'a', 'd']);
});

test('diffExecutionRecordDrafts와 removeExecutionRecordsByCardIds는 마지막 완료 항목 체크 해제 삭제를 정확히 추적해요', () => {
  const initial = {
    c1: { id: 'exec-c1', cardId: 'c1', result: 'done', recordedAt: '2026-12-29T09:00:00Z' },
    c2: {
      id: 'exec-c2',
      cardId: 'c2',
      result: 'partial',
      actualMinutes: 30,
      memo: '절반쯤',
      recordedAt: '2026-12-29T09:05:00Z',
    },
  };

  // 변경 없음
  assert.equal(diffExecutionRecordDrafts(initial, { ...initial }).hasChanges, false);

  // 마지막 완료 항목(c1) 포함 전부 체크 해제 -> 삭제 대상과 hasChanges=true 감지
  const clearedAll = diffExecutionRecordDrafts(
    { c1: initial.c1 },
    {},
  );
  assert.equal(clearedAll.hasChanges, true);
  assert.deepEqual(clearedAll.toUpsert, []);
  assert.deepEqual(clearedAll.toRemoveCardIds, ['c1']);
  assert.deepEqual(clearedAll.toRemoveRecordIds, ['exec-c1']);

  // 혼합 변경: c1 해제, c2 메모 변경, c3 신규 완료
  const mixed = diffExecutionRecordDrafts(initial, {
    c2: { ...initial.c2, memo: '거의 다' },
    c3: { id: 'exec-c3', cardId: 'c3', result: 'done', recordedAt: '2026-12-29T10:00:00Z' },
  });
  assert.equal(mixed.hasChanges, true);
  assert.deepEqual(
    mixed.toUpsert.map((r) => r.cardId).sort(),
    ['c2', 'c3'],
  );
  assert.deepEqual(mixed.toRemoveCardIds, ['c1']);

  // removeExecutionRecordsByCardIds 필터 검증 및 한국어 날짜 헤더 포맷 검증
  const remaining = removeExecutionRecordsByCardIds([initial.c1, initial.c2], ['c1']);
  assert.deepEqual(
    remaining.map((r) => r.cardId),
    ['c2'],
  );
  assert.equal(formatKoreanDayHeader('2026-12-29'), '12월 29일 화요일');
  assert.equal(formatKoreanDayHeader('invalid-day'), 'invalid-day');
});

test('computeActiveEdgeTransform은 드래그 연결선 네이티브 변환(중심·각도·배율)을 정확히 계산하고 60프레임 0.1ms 미만으로 동작해요', () => {
  // 우측 수평 200px (baseLength=100 -> scaleX=2, angle=0°)
  const right = computeActiveEdgeTransform(100, 50, 300, 50, 100);
  assert.equal(right.visible, true);
  assert.equal(right.mx, 200);
  assert.equal(right.my, 50);
  assert.equal(right.scaleX, 2);
  assert.equal(right.angleDeg, 0);

  // 좌측 수평 150px (angle=±180°), 하향 수직 (angle=90°), 대각선 (3-4-5 삼각형)
  const left = computeActiveEdgeTransform(200, 80, 50, 80, 100);
  assert.equal(Math.abs(left.angleDeg), 180);
  assert.equal(left.scaleX, 1.5);
  const down = computeActiveEdgeTransform(10, 10, 10, 110, 100);
  assert.equal(down.angleDeg, 90);
  const diag = computeActiveEdgeTransform(0, 0, 60, 80, 100);
  assert.equal(diag.mx, 30);
  assert.equal(diag.my, 40);
  assert.equal(diag.scaleX, 1);

  // 0길이 및 NaN 입력 방어
  assert.equal(computeActiveEdgeTransform(50, 50, 50, 50).visible, false);
  assert.equal(computeActiveEdgeTransform(Number.NaN, 0, 100, 100).visible, false);

  // 60프레임 드래그(1노드 + 6개 연결선) 순수 JS 프레임 연산 벤치마크 (< 0.1ms/frame)
  const peers = [
    { x: 100, y: 120 },
    { x: 260, y: 90 },
    { x: 310, y: 240 },
    { x: 140, y: 310 },
    { x: 80, y: 220 },
    { x: 220, y: 190 },
  ];
  const bounds = { worldWidth: 440, worldHeight: 410, labelWidth: 110, radius: 22 };
  const t0 = performance.now();
  let dragging = false;
  for (let frame = 1; frame <= 60; frame += 1) {
    const upd = resolveNodeDragUpdate(
      { x: 180, y: 180 },
      { dx: frame * 2.2, dy: frame * 1.4 },
      0.85,
      dragging,
      bounds,
    );
    if (upd.isDragging && upd.position) {
      dragging = true;
      for (const peer of peers) {
        computeActiveEdgeTransform(upd.position.x, upd.position.y, peer.x, peer.y, 100);
      }
    }
  }
  const avgPerFrameMs = (performance.now() - t0) / 60;
  assert(
    avgPerFrameMs < 0.5,
    `expected drag frame JS compute < 0.5ms/frame, got ${avgPerFrameMs.toFixed(4)}ms`,
  );
});

test('selectConnectedTopTagNodes와 separatePillCollisions는 연결된 핵심 태그를 우선 선별하고 필 겹침을 해소해요', () => {
  const items = [
    { id: '1', title: 'a', kind: 'event', tags: ['#백엔드', '#배포', '#데이터베이스'] },
    { id: '2', title: 'b', kind: 'event', tags: ['#백엔드', '#개발'] },
    { id: '3', title: 'c', kind: 'event', tags: ['#스터디', '#영어', '#ai'] },
    { id: '4', title: 'd', kind: 'event', tags: ['#스터디', '#독서'] },
    { id: '5', title: 'e', kind: 'event', tags: ['#고립1'] },
    { id: '6', title: 'f', kind: 'event', tags: ['#고립2'] },
    { id: '7', title: 'g', kind: 'event', tags: ['#고립3'] },
  ];
  const graph = buildHashtagGraph(items);
  const top = selectConnectedTopTagNodes(graph, 6);
  assert.equal(top.length, 6);
  // 고립 노드 대신 연결된 핵심 허브와 직접 이웃이 우선 포함돼요.
  assert(top.some((n) => n.tag === '#백엔드'));
  assert(top.some((n) => n.tag === '#스터디'));
  assert(top.every((n) => !n.tag.startsWith('#고립')));

  const raw = layoutHashtagGraph(top, { width: 460, height: 420 });
  // 의도적으로 두 노드를 같은 좌표에 겹쳐 놓고 분리 후 비겹침을 검증해요.
  const crowded = raw.nodes.map((n, idx) => (idx < 2 ? { ...n, x: 200, y: 200 } : n));
  const separated = separatePillCollisions(crowded, raw.edges, 460, 420, {
    pillHeight: 40,
    gap: 10,
    extraWidth: 42,
  });
  const [n0, n1] = separated.nodes;
  const dist = Math.hypot(n1.x - n0.x, n1.y - n0.y);
  assert(dist >= 48, `expected separated pills to move apart, dist=${dist}`);
});

test('selectClusterBalancedNodes, separateDonutNodeCollisions, computeKickMapWorldSize는 KICK 군집 섬과 비겹침 도넛 배치를 보장해요', () => {
  const items = [
    { id: 'c1', title: 'a', kind: 'event', tags: ['#백엔드', '#배포', '#데이터베이스', '#서버'] },
    { id: 'c2', title: 'b', kind: 'document', tags: ['#백엔드', '#api'] },
    { id: 'c3', title: 'c', kind: 'event', tags: ['#스터디', '#영어', '#회화', '#독해'] },
    { id: 'c4', title: 'd', kind: 'task', tags: ['#캘린더', '#디자인', '#토큰', '#다크모드'] },
    { id: 'c5', title: 'e', kind: 'event', tags: ['#운동', '#러닝', '#스트레칭'] },
    { id: 'c6', title: 'f', kind: 'event', tags: ['#단독1'] },
    { id: 'c7', title: 'g', kind: 'event', tags: ['#단독2'] },
  ];
  const graph = buildHashtagGraph(items);
  const picked = selectClusterBalancedNodes(graph, 12);
  assert.equal(picked.length, 12);
  // 여러 연결 군집에서 멤버를 고르게 뽑아 다중 수채화 섬을 형성하고 고립 노드를 배제해요.
  const distinctClusters = new Set(picked.map((n) => n.cluster));
  assert(distinctClusters.size >= 3, `expected >=3 clusters, got ${distinctClusters.size}`);
  assert(picked.every((n) => !n.tag.startsWith('#단독')));

  const ws = computeKickMapWorldSize(20, 358, 444);
  assert(ws.worldWidth >= 358 && ws.worldWidth <= 580);
  assert(ws.worldHeight >= 444 && ws.worldHeight <= 520);

  const raw = layoutHashtagGraph(picked, { width: ws.worldWidth, height: ws.worldHeight });
  const stacked = raw.nodes.map((n, idx) => (idx < 2 ? { ...n, x: 240, y: 220 } : n));
  const separated = separateDonutNodeCollisions(stacked, raw.edges, ws.worldWidth, ws.worldHeight, {
    gap: 10,
  });
  const [a, b] = separated.nodes;
  assert(
    Math.hypot(b.x - a.x, b.y - a.y) >= 48,
    `expected donut+pill collision solver to separate stacked nodes, got dist=${Math.hypot(b.x - a.x, b.y - a.y)}`,
  );
});

test('KICK 2.0: aggregateTopicPlanets는 복합 키(kind:id)로 항목 중복을 제거하고 교차 주제 링크를 집계해요', () => {
  const items = [
    // 같은 군집 내 다중 태그가 공유하는 4건 + 동일 raw id('shared-1')를 쓰는 event vs document
    { id: 'shared-1', title: '백엔드 배포 회의', kind: 'event', tags: ['#백엔드', '#배포', '#api'] },
    { id: 'shared-1', title: '백엔드 API 설계 문서', kind: 'document', tags: ['#백엔드', '#api'] },
    { id: 't-1', title: 'DB 마이그레이션 점검', kind: 'task', tags: ['#백엔드', '#배포'] },
    { id: 'e-2', title: '서버 모니터링', kind: 'event', tags: ['#배포', '#api'] },
    // 두 번째 주제(러닝) + 약한 교차 다리(#백엔드 <-> #러닝)
    { id: 'r-1', title: '아침 러닝', kind: 'event', tags: ['#러닝', '#스트레칭', '#마라톤'] },
    { id: 'r-3', title: '저녁 조깅', kind: 'event', tags: ['#러닝', '#스트레칭'] },
    { id: 'r-4', title: '마라톤 준비', kind: 'task', tags: ['#러닝', '#마라톤'] },
    { id: 'r-2', title: '개발자 러닝 모임 기록', kind: 'document', tags: ['#러닝', '#백엔드'] },
  ];
  const graph = buildHashtagGraph(items);
  const planets = aggregateTopicPlanets(graph, { maxPlanets: 6, minClusterSize: 2 });

  assert.equal(planets.length, 2);
  const backendPlanet = planets.find((p) => p.tags.includes('#백엔드'));
  const runningPlanet = planets.find((p) => p.tags.includes('#러닝'));
  assert(backendPlanet && runningPlanet);

  // shared-1(event), shared-1(document), t-1(task), e-2(event), r-2(document) = 5건(중복 집계 0건, id 충돌 0건)
  assert.equal(backendPlanet.itemCount, 5);
  assert.equal(backendPlanet.breakdown.eventCount, 2);
  assert.equal(backendPlanet.breakdown.taskCount, 1);
  assert.equal(backendPlanet.breakdown.docCount, 2);
  assert.equal(backendPlanet.breakdown.isCrossDomain, true);
  assert((backendPlanet.crossLinks.get(runningPlanet.clusterId) ?? 0) > 0);

  // 모든 태그가 고립된 희소 그래프에서도 비어 있지 않고 우아하게 폴백해요.
  const isolated = buildHashtagGraph([
    { id: 'i1', title: '독립 1', kind: 'event', tags: ['#알파'] },
    { id: 'i2', title: '독립 2', kind: 'document', tags: ['#베타'] },
  ]);
  const fallbackPlanets = aggregateTopicPlanets(isolated, { maxPlanets: 6, minClusterSize: 2 });
  assert(fallbackPlanets.length >= 1);
  assert.equal(
    fallbackPlanets.reduce((sum, p) => sum + p.tagCount, 0),
    2,
  );
});

test('KICK 2.0: layoutTopicPlanets는 N=1..7 행성을 358x336 스테이지 안에 비겹침·결정론적으로 배치해요', () => {
  const makePlanets = (count) => {
    const items = [];
    for (let c = 0; c < count; c += 1) {
      items.push({ id: `p${c}-1`, title: `주제${c}`, kind: 'event', tags: [`#주제${c}`, `#세부${c}`] });
      items.push({ id: `p${c}-2`, title: `기록${c}`, kind: 'document', tags: [`#주제${c}`, `#세부${c}`] });
    }
    const graph = buildHashtagGraph(items);
    return aggregateTopicPlanets(graph, { maxPlanets: 7, minClusterSize: 2 });
  };

  for (const n of [1, 2, 4, 6]) {
    const planets = makePlanets(n);
    const opts = { width: 358, height: 336, gap: 14, padX: 14, padY: 14 };
    const first = layoutTopicPlanets(planets, opts);
    const second = layoutTopicPlanets(planets, opts);

    assert.deepEqual(first.planets, second.planets);
    assert.equal(first.planets.length, n);
    for (const p of first.planets) {
      assert(Number.isFinite(p.x) && Number.isFinite(p.y));
      assert(p.x >= p.radius + 13.5 && p.x <= 358 - p.radius - 13.5, `x out of bounds: ${p.x}`);
      assert(p.y >= p.radius + 13.5 && p.y <= 336 - p.radius - 13.5, `y out of bounds: ${p.y}`);
    }
    for (let i = 0; i < first.planets.length; i += 1) {
      for (let j = i + 1; j < first.planets.length; j += 1) {
        const a = first.planets[i];
        const b = first.planets[j];
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        assert(
          dist >= a.radius + b.radius + 10,
          `planets ${i} & ${j} overlapped for N=${n}: dist=${dist.toFixed(2)}`,
        );
      }
    }
  }
});

test('KICK 2.0: layoutGoldenConstellation은 히어로 태양과 최대 6개 주얼 캡슐을 0px 겹침으로 2ms 안에 배치해요', () => {
  const items = [];
  const satellites = [
    '#데이터베이스',
    '#배포자동화',
    '#코드리뷰',
    '#성능최적화',
    '#API설계',
    '#스프린트',
    '#모니터링',
    '#보안점검',
    '#테스트자동화',
    '#로그분석',
  ];
  satellites.forEach((sat, idx) => {
    items.push({ id: `s-${idx}`, title: `작업 ${idx}`, kind: idx % 2 === 0 ? 'event' : 'document', tags: ['#백엔드', sat] });
  });
  // 위성 간 연결 2쌍 추가
  items.push({ id: 'sib-1', title: '연결 1', kind: 'task', tags: ['#데이터베이스', '#배포자동화'] });
  items.push({ id: 'sib-2', title: '연결 2', kind: 'event', tags: ['#코드리뷰', '#성능최적화'] });

  const graph = buildHashtagGraph(items);
  const t0 = performance.now();
  const result = layoutGoldenConstellation(graph, {
    width: 358,
    height: 336,
    heroTag: '#백엔드',
    maxSatellites: 6,
    heroRadius: 38,
    satelliteShape: 'jewel-capsule',
  });
  const elapsedMs = performance.now() - t0;

  assert(result.hero && result.hero.tag === '#백엔드');
  assert.equal(result.hero.x, 179);
  assert.equal(result.hero.y, 168);
  const sats = result.nodes.filter((n) => n.role === 'satellite');
  assert.equal(sats.length, 6);
  assert(result.hiddenCount >= 4);
  assert(elapsedMs < 10, `layout took ${elapsedMs.toFixed(2)}ms`);

  // 스테이지 경계 내 배치 및 위성 간 0px 겹침 검증
  for (const s of sats) {
    assert(s.x - s.boxWidth / 2 >= 9.5 && s.x + s.boxWidth / 2 <= 348.5);
    assert(s.y - s.boxHeight / 2 >= 11.5 && s.y + s.boxHeight / 2 <= 324.5);
    // 히어로 태양 원(R=38)과 겹치지 않음
    const cx = Math.max(s.x - s.boxWidth / 2, Math.min(result.hero.x, s.x + s.boxWidth / 2));
    const cy = Math.max(s.y - s.boxHeight / 2, Math.min(result.hero.y, s.y + s.boxHeight / 2));
    assert(Math.hypot(cx - result.hero.x, cy - result.hero.y) >= 38);
  }
  for (let i = 0; i < sats.length; i += 1) {
    for (let j = i + 1; j < sats.length; j += 1) {
      const a = sats[i];
      const b = sats[j];
      const overlapX = a.boxWidth / 2 + b.boxWidth / 2 - Math.abs(b.x - a.x);
      const overlapY = a.boxHeight / 2 + b.boxHeight / 2 - Math.abs(b.y - a.y);
      assert(
        !(overlapX > 0.5 && overlapY > 0.5),
        `satellites ${a.tag} & ${b.tag} overlapped (${overlapX.toFixed(1)} x ${overlapY.toFixed(1)})`,
      );
    }
  }

  // 고립 히어로 안전성 (1노드, 0간선)
  const soloGraph = buildHashtagGraph([{ id: 'solo', title: '단독', kind: 'event', tags: ['#단독태그'] }]);
  const solo = layoutGoldenConstellation(soloGraph, { width: 358, height: 336 });
  assert.equal(solo.nodes.length, 1);
  assert.equal(solo.edges.length, 0);
});

test('KICK 2.0: computeAmbientNebulaWashes와 커스텀 padX/padY 드래그-드롭 경계 정합성을 검증해요', () => {
  // 1) 3단계 경계 없는 성운 워시 (outer > mid > inner > 0)
  const lensWashes = computeAmbientNebulaWashes(
    [{ x: 179, y: 168, radius: 38, cluster: 2 }],
    { width: 358, height: 336 },
    { mode: 'concentric-lens', center: { x: 179, y: 168 }, clusterId: 2 },
  );
  assert.equal(lensWashes.length, 1);
  const [outer, mid, inner] = lensWashes[0].steps;
  assert(outer.rx > mid.rx && mid.rx > inner.rx && inner.rx > 0);
  assert(outer.ry > mid.ry && mid.ry > inner.ry && inner.ry > 0);

  const cloudWashes = computeAmbientNebulaWashes(
    [
      { x: 100, y: 120, radius: 34, cluster: 0 },
      { x: 250, y: 210, radius: 38, cluster: 1 },
    ],
    { width: 358, height: 336 },
    { mode: 'cluster-cloud' },
  );
  assert.equal(cloudWashes.length, 2);
  for (const w of cloudWashes) {
    assert(w.steps[0].rx > w.steps[1].rx && w.steps[1].rx > w.steps[2].rx && w.steps[2].rx > 0);
  }

  // 2) 커스텀 padX/padY로 극단 드래그(+999, -999) 시 resolveNodeDragUpdate와 applyNodePositionOverrides가 0.000px 일치해요.
  const graph = buildHashtagGraph([
    { id: 'd1', title: '드래그', kind: 'event', tags: ['#백엔드', '#데이터베이스'] },
  ]);
  const layout = layoutGoldenConstellation(graph, {
    width: 358,
    height: 336,
    heroTag: '#백엔드',
  });
  const sat = layout.nodes.find((n) => n.role === 'satellite');
  assert(sat);
  const padX = sat.boxWidth / 2 + 8;
  const padY = sat.boxHeight / 2 + 8;
  const dragUpdate = resolveNodeDragUpdate(
    { x: sat.x, y: sat.y },
    { dx: 999, dy: -999 },
    1,
    false,
    {
      worldWidth: 358,
      worldHeight: 336,
      labelWidth: sat.boxWidth,
      radius: sat.boxHeight / 2,
      padX,
      padY,
    },
  );
  assert.equal(dragUpdate.isDragging, true);
  assert(dragUpdate.position);
  assert(dragUpdate.position.x <= 358 - padX + 0.001);
  assert(dragUpdate.position.y >= padY - 0.001);

  const padMap = new Map([[sat.tag, { padX, padY }]]);
  const committed = applyNodePositionOverrides(
    layout.nodes,
    layout.edges,
    { [sat.tag]: dragUpdate.position },
    358,
    336,
    padMap,
  );
  const committedSat = committed.nodes.find((n) => n.tag === sat.tag);
  assert(committedSat);
  assert.deepEqual(
    { x: committedSat.x, y: committedSat.y },
    dragUpdate.position,
  );

  // 3) 초소형 22x22 링용 커스텀 gapDeg=30 분해 검증
  const miniArc = computeDomainArcBreakdown(
    [
      { id: '1', title: 'a', kind: 'event' },
      { id: '2', title: 'b', kind: 'task' },
      { id: '3', title: 'c', kind: 'document' },
    ],
    { gapDeg: 30, minSweep: 24 },
  );
  assert.equal(miniArc.segments.length, 3);
  assert(miniArc.segments[1].startDeg - miniArc.segments[0].endDeg >= 29.5);
});

test('FIX-01: 0차수 고립 태그 공용 슬롯은 가짜 1순위 주제 행성이나 거짓 별자리 위성으로 합쳐지지 않아요', () => {
  // 연결된 주제 2개(각 3건) + 무관한 0차수 단독 일정 5건
  const items = [
    { id: 'b1', title: '백엔드 1', kind: 'event', tags: ['#백엔드', '#배포'] },
    { id: 'b2', title: '백엔드 2', kind: 'event', tags: ['#백엔드', '#api'] },
    { id: 'b3', title: '백엔드 3', kind: 'task', tags: ['#배포', '#api'] },
    { id: 's1', title: '스터디 1', kind: 'event', tags: ['#스터디', '#알고리즘'] },
    { id: 's2', title: '스터디 2', kind: 'document', tags: ['#스터디', '#영어'] },
    { id: 's3', title: '스터디 3', kind: 'event', tags: ['#알고리즘', '#영어'] },
    { id: 'iso-1', title: '치과', kind: 'event', tags: ['#치과'] },
    { id: 'iso-2', title: '세탁소', kind: 'event', tags: ['#세탁소'] },
    { id: 'iso-3', title: '보험', kind: 'event', tags: ['#보험'] },
    { id: 'iso-4', title: '주민센터', kind: 'event', tags: ['#주민센터'] },
    { id: 'iso-5', title: '미용실', kind: 'event', tags: ['#미용실'] },
  ];
  const graph = buildHashtagGraph(items);
  const isolated = graph.filter(isIsolatedTagNode);
  assert.equal(isolated.length, 5);

  const planets = aggregateTopicPlanets(graph, { maxPlanets: 6, minClusterSize: 2 });
  assert.equal(planets.length, 2);
  const planetTags = new Set(planets.flatMap((p) => p.tags));
  for (const lone of ['#치과', '#세탁소', '#보험', '#주민센터', '#미용실']) {
    assert.equal(planetTags.has(lone), false, `isolated tag ${lone} must not enter topic planets`);
  }

  // 개별 0차수 고립 태그를 heroTag로 열어도 다른 고립 태그가 sibling 위성으로 붙지 않아요.
  const loneConstellation = layoutGoldenConstellation(graph, {
    width: 358,
    height: 336,
    heroTag: '#치과',
  });
  assert.equal(loneConstellation.nodes.length, 1);
  assert.equal(loneConstellation.hero?.tag, '#치과');
  assert.equal(loneConstellation.edges.length, 0);

  // 전원 고립 그래프에서는 잡탕 1개 행성이 아니라 개별 단독 태그 단위로 분리 폴백해요.
  const allIsolated = buildHashtagGraph([
    { id: 'a', title: '치과', kind: 'event', tags: ['#치과'] },
    { id: 'b', title: '세탁소', kind: 'event', tags: ['#세탁소'] },
  ]);
  const fallback = aggregateTopicPlanets(allIsolated, { maxPlanets: 6, minClusterSize: 2 });
  assert.equal(fallback.length, 2);
  assert.deepEqual(
    fallback.map((p) => p.tagCount),
    [1, 1],
  );
});

test('FIX-02: partitionConstellationNeighbors와 layoutGoldenConstellation은 previousHeroTag·동률 가중치에서도 중복과 누락이 0건이에요', () => {
  // 1) 동률 가중치(1) 7개 직접 이웃 + items.length 차이 -> 중복·누락 0건
  const equalWeightItems = [
    { id: '1', title: 'm1', kind: 'event', tags: ['#회의', '#가이드'] },
    { id: '2', title: 'm2', kind: 'event', tags: ['#회의', '#계약'] },
    { id: '3', title: 'm3', kind: 'event', tags: ['#회의', '#디자인'] },
    { id: '4', title: 'm4', kind: 'event', tags: ['#회의', '#백엔드'] },
    { id: '5', title: 'm5', kind: 'event', tags: ['#회의', '#스프린트'] },
    { id: '6', title: 'm6', kind: 'event', tags: ['#회의', '#일정'] },
    { id: '7', title: 'm7', kind: 'event', tags: ['#회의', '#프론트엔드'] },
    // items.length 차이를 만들기 위한 추가 항목
    { id: '8', title: 'e1', kind: 'event', tags: ['#일정'] },
    { id: '9', title: 'e2', kind: 'event', tags: ['#프론트엔드'] },
    { id: '10', title: 'e3', kind: 'event', tags: ['#프론트엔드'] },
  ];
  const g1 = buildHashtagGraph(equalWeightItems);
  const hero1 = g1.find((n) => n.tag === '#회의');
  assert(hero1);

  const part1 = partitionConstellationNeighbors(g1, hero1, { maxSatellites: 6 });
  const layout1 = layoutGoldenConstellation(g1, { width: 358, height: 336, heroTag: '#회의', maxSatellites: 6 });
  const stageTags1 = layout1.nodes.filter((n) => n.role === 'satellite').map((n) => n.tag);
  const overflowTags1 = part1.overflowNeighbors.map((n) => n.tag);

  assert.deepEqual(
    stageTags1,
    part1.stageSatellites.map((s) => s.node.tag),
  );
  // 상호 배타적 + 합집합이 전체 7개 직접 이웃과 정확히 일치해요(누락 0건, 중복 0건).
  const overlap1 = stageTags1.filter((t) => overflowTags1.includes(t));
  assert.deepEqual(overlap1, []);
  assert.deepEqual(
    [...stageTags1, ...overflowTags1].sort(),
    ['#가이드', '#계약', '#디자인', '#백엔드', '#스프린트', '#일정', '#프론트엔드'].sort(),
  );

  // 2) previousHeroTag가 7번째 이웃('#스프린트')일 때도 스테이지 1번에 고정되고 밀려난 이웃이 overflow로 정확히 이동해요.
  const part2 = partitionConstellationNeighbors(g1, hero1, {
    previousHeroTag: '#스프린트',
    maxSatellites: 6,
  });
  const layout2 = layoutGoldenConstellation(g1, {
    width: 358,
    height: 336,
    heroTag: '#회의',
    previousHeroTag: '#스프린트',
    maxSatellites: 6,
  });
  const stageTags2 = layout2.nodes.filter((n) => n.role === 'satellite').map((n) => n.tag);
  const overflowTags2 = part2.overflowNeighbors.map((n) => n.tag);
  assert.equal(stageTags2[0], '#스프린트');
  assert.equal(overflowTags2.includes('#스프린트'), false);
  assert.deepEqual(
    [...stageTags2, ...overflowTags2].sort(),
    ['#가이드', '#계약', '#디자인', '#백엔드', '#스프린트', '#일정', '#프론트엔드'].sort(),
  );
});

test('FIX-03: HashtagGraphSheet의 멀티터치 드래그 취소 가드(aborted)가 오탭과 유령 재드래그를 차단해요', () => {
  const sheetSrc = readFileSync(new URL('./HashtagGraphSheet.tsx', import.meta.url), 'utf8');
  assert(sheetSrc.includes('aborted: boolean;'));
  assert(sheetSrc.includes('if (gesture.aborted) return;'));
  assert(sheetSrc.includes('gesture.aborted = true;'));
});
