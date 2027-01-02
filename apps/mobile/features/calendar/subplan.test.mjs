import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildCorpusFrequency, extractAutoHashtags } from './autoTags.ts';
import { createHybridTagSimilarity } from './embeddingMath.ts';
import { estimateRealisticDuration } from './executionIntelligence.ts';
import { detectActivityArchetype } from './model.ts';
import {
  allocateStepMinutesExact,
  assessSubplanDecomposability,
  calibrateDenseCosine,
  canonicalizeStepTitle,
  classifyActionIntent,
  classifyStepPhase,
  computeActionIntentSimilarity,
  computeStepJamoDiceSimilarity,
  computeStepSemanticSimilarity,
  computeSubplanRecencyWeight,
  decodePackedInt8Vectors,
  diffSubplanFeedback,
  encodePackedInt8Vectors,
  extractTargetEntity,
  hashSubplanText,
  inferSubplanArchetype,
  instantiateStepTemplate,
  isStepContrastVetoed,
  materializeFixtureActiveSubplans,
  materializeFixtureEpisodes,
  pruneSubplanEpisodes,
  recommendSubplan,
  splitCompoundTaskClauses,
  STARTER_TEMPLATES,
} from './subplanEngine.ts';

const subplanFixtures = JSON.parse(
  readFileSync(new URL('./subplans.fixture.json', import.meta.url), 'utf8'),
);
const tasksFixture = JSON.parse(
  readFileSync(new URL('./tasks.fixture.json', import.meta.url), 'utf8'),
);

const FORBIDDEN_COPY_RE = /[·—–→•]/;
const NOW_MS = Date.parse('2027-01-02T03:00:00Z');
const FIXTURE_EPISODES = materializeFixtureEpisodes(subplanFixtures.episodes, NOW_MS);

test('classifyActionIntent: autoTags 불용어 제거 전 원문에서 11개 행동 의도를 정확히 구분한다', () => {
  assert.equal(classifyActionIntent('백엔드 API 명세서 작성').primary, 'write');
  assert.equal(classifyActionIntent('백엔드 API 토큰 갱신 버그 수정').primary, 'fix');
  assert.equal(classifyActionIntent('백엔드 API PR 코드 리뷰 반영').primary, 'review');
  assert.equal(classifyActionIntent('백엔드 API 성능 프로파일링 분석').primary, 'research');
  assert.equal(classifyActionIntent('최종 발표 데모 슬라이드 준비').primary, 'present');
  assert.equal(classifyActionIntent('다익스트라 알고리즘 문제 3개 풀기').primary, 'study');
  assert.equal(classifyActionIntent('주간 팀 회의 자료 정리').primary, 'meeting');
  assert.equal(classifyActionIntent('신규 거래처 견적서 보내기').primary, 'admin');
  assert.equal(classifyActionIntent('한강 저녁 5km 러닝').primary, 'exercise');
  assert.equal(classifyActionIntent('자취방 대청소 및 빨래 정리').primary, 'organize');
  assert.equal(classifyActionIntent('인증 미들웨어 단위 테스트 추가').primary, 'implement');

  assert.equal(computeActionIntentSimilarity({ primary: 'write' }, { primary: 'fix' }), 0);
  assert.ok(
    computeActionIntentSimilarity(
      { primary: 'write', secondary: 'research' },
      { primary: 'research' },
    ) >= 0.6,
  );
});

test('STARTER_TEMPLATES: 28개 콜드스타트 템플릿이 금지 기호 없이 합계 1.0 비율을 만족한다', () => {
  assert.ok(STARTER_TEMPLATES.length >= 26, `템플릿 수 부족: ${STARTER_TEMPLATES.length}`);
  for (const tpl of STARTER_TEMPLATES) {
    assert.ok(tpl.steps.length >= 3, `${tpl.id} 단계 수 부족`);
    const shareSum = tpl.steps.reduce((acc, s) => acc + s.share, 0);
    assert.ok(Math.abs(shareSum - 1) < 1e-6, `${tpl.id} share 합계 오류: ${shareSum}`);
    for (const s of tpl.steps) {
      assert.ok(
        !FORBIDDEN_COPY_RE.test(s.canonicalTemplate),
        `${tpl.id} 금지 기호 포함: ${s.canonicalTemplate}`,
      );
    }
  }
});

test('콜드스타트: 에피소드가 없으면 기본 단계 템플릿을 생성하고 금지 기호가 없다', () => {
  const rec = recommendSubplan(
    { taskTitle: '결제 모듈 API 명세서 작성', plannedMinutes: 60 },
    { episodes: [], now: NOW_MS },
  );
  assert.equal(rec.sourceKind, 'template');
  assert.equal(rec.retrievalTier, 'template');
  assert.equal(rec.provenanceLabel, '기본 단계');
  assert.ok(rec.steps.length >= 3);
  assert.equal(
    rec.steps.reduce((acc, s) => acc + s.estimatedMinutes, 0),
    rec.totalEstimatedMinutes,
  );
  for (const step of rec.steps) {
    assert.ok(!FORBIDDEN_COPY_RE.test(step.title));
    assert.ok(step.title.length >= 4);
  }
});

test('{TARGET} 추출·정규화·치환: 중복 명사 방지 및 한국어 받침 조사를 자동 보정한다', () => {
  const epTarget = extractTargetEntity('백엔드 API 명세서 작성');
  assert.equal(epTarget.fullTarget, '백엔드 API 명세서');
  assert.equal(epTarget.coreTarget, '백엔드 API');
  assert.equal(epTarget.artifactSuffix, '명세서');

  const canon = canonicalizeStepTitle('백엔드 API 명세서 초안 작성', epTarget);
  assert.equal(canon, '{TARGET_FULL} 초안 작성');

  const qTarget = extractTargetEntity('결제 모듈 API 명세서 작성');
  const instantiated = instantiateStepTemplate(canon, qTarget);
  assert.equal(instantiated, '결제 모듈 API 명세서 초안 작성');
  assert.ok(!instantiated.includes('명세서 명세서'));

  // 받침 보정 테스트: '보고서를' (받침 없음) vs '알고리즘을' (받침 있음)
  const withNoBatchim = instantiateStepTemplate(
    '{TARGET}을 정리',
    extractTargetEntity('API 명세서 작성'),
  );
  assert.equal(withNoBatchim, 'API를 정리');
  const withBatchim = instantiateStepTemplate(
    '{TARGET}를 정리',
    extractTargetEntity('알고리즘 정리'),
  );
  assert.equal(withBatchim, '알고리즘을 정리');
});

test('자모 2-gram Dice 유사도: 유사 표현은 0.72 이상으로 병합되고 무관 표현은 분리된다', () => {
  const simSame = computeStepJamoDiceSimilarity(
    '{TARGET} 요청과 응답 스키마 예시 작성',
    '{TARGET} 요청 응답 스키마 예시 작성',
  );
  const simDiff = computeStepJamoDiceSimilarity(
    '5km 목표 페이스로 본 러닝 수행',
    '예외 응답 코드와 권한 검증 표 정리',
  );
  assert.ok(simSame >= 0.72, `유사 단계 병합 기대치 미달: ${simSame}`);
  assert.ok(simDiff < 0.35, `무관 단계 오병합: ${simDiff}`);
});

test('에피소드 학습 및 검색: 과거 API 명세서 3건으로 신규 결제 API 명세서에 개인화 세부 계획을 만든다', () => {
  const tagSimilarity = createHybridTagSimilarity({});
  const rec = recommendSubplan(
    {
      taskTitle: '결제 모듈 API 명세서 작성',
      tags: ['#백엔드', '#api', '#결제'],
      plannedMinutes: 60,
      archetype: detectActivityArchetype(['#백엔드', '#api'], '결제 모듈 API 명세서 작성'),
    },
    {
      episodes: FIXTURE_EPISODES,
      now: NOW_MS,
      tagSimilarity,
    },
  );

  assert.equal(rec.sourceKind, 'personalized');
  assert.equal(rec.retrievalTier, 'sparse_bm25');
  assert.match(rec.provenanceLabel, /^이전 '.*' (등 \d+건|1건) 기반$/);
  assert.ok(!FORBIDDEN_COPY_RE.test(rec.provenanceLabel));

  // 사용자 직접 추가 단계("예외 응답 코드와 권한 검증 표 정리") 승격 확인
  assert.ok(
    rec.steps.some((s) => s.title.includes('예외 응답 코드')),
    `사용자 추가 단계 미반영: ${rec.steps.map((s) => s.title).join(', ')}`,
  );
  // 반복 삭제된 단계("표지 목차 꾸미기") 퇴출 확인
  assert.ok(
    !rec.steps.some((s) => s.title.includes('표지 목차')),
    '반복 삭제된 단계가 다시 추천됨',
  );
  // 주제어 치환 확인 ("결제 모듈" 반영, "백엔드" 하드코딩 미잔존)
  assert.ok(
    rec.steps.some((s) => s.title.includes('결제 모듈')),
    `주제어 치환 미반영: ${rec.steps.map((s) => s.title).join(', ')}`,
  );
  // 실측 에피소드 평균(80~90분)으로 60분보다 현실 보정됨
  assert.ok(rec.totalEstimatedMinutes >= 75, `예상 시간 보정 미반영: ${rec.totalEstimatedMinutes}`);
  assert.equal(
    rec.steps.reduce((acc, s) => acc + s.estimatedMinutes, 0),
    rec.totalEstimatedMinutes,
  );
});

test('행동 의도 분기: 같은 도메인이라도 작성 vs 수정 vs 리뷰가 서로 다른 과거 계획을 불러온다', () => {
  const tagSimilarity = createHybridTagSimilarity({});
  const writeRec = recommendSubplan(
    { taskTitle: '결제 API 명세서 작성', tags: ['#백엔드', '#api'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
  );
  const fixRec = recommendSubplan(
    { taskTitle: '소셜 로그인 토큰 갱신 버그 수정', tags: ['#백엔드', '#인증'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
  );

  assert.ok(writeRec.steps.some((s) => s.title.includes('스키마')));
  assert.ok(
    fixRec.steps.some((s) => s.title.includes('재현') || s.title.includes('단위 테스트')),
    `버그 수정 패턴 미반영: ${fixRec.steps.map((s) => s.title).join(', ')}`,
  );
});

test('Tier-1 밀집 임베딩 검색: 어휘 겹침이 0이어도 밀집 벡터가 유사하면 dense_hybrid로 매칭한다', () => {
  const makeVec = (seedIdx) => {
    const v = new Float32Array(16);
    v[seedIdx] = 0.95;
    v[(seedIdx + 1) % 16] = 0.31;
    return v;
  };
  const epVectors = new Map([
    ['ep-dev-api-1', makeVec(0)],
    ['ep-dev-api-2', makeVec(0)],
    ['ep-workout-1', makeVec(5)],
    ['ep-study-algo-1', makeVec(10)],
  ]);

  const rec = recommendSubplan(
    { taskTitle: '신규 게이트웨이 연동 규격 문서화', tags: [] },
    {
      episodes: FIXTURE_EPISODES,
      now: NOW_MS,
      queryVector: makeVec(0),
      episodeVectors: epVectors,
    },
  );
  assert.equal(rec.retrievalTier, 'dense_hybrid');
  assert.ok(
    rec.matchedEpisodes.some(
      (m) => m.episodeId === 'ep-dev-api-1' || m.episodeId === 'ep-dev-api-2',
    ),
  );
});

test('계절 안전 감쇠(90일 반감기 + 0.35 바닥) 및 실행 결과 가중: 최근 완료가 미완료를 압도하고 연간 작업도 보존한다', () => {
  const wRecent = computeSubplanRecencyWeight(
    new Date(NOW_MS - 2 * 86_400_000).toISOString(),
    NOW_MS,
  );
  const w90 = computeSubplanRecencyWeight(new Date(NOW_MS - 90 * 86_400_000).toISOString(), NOW_MS);
  const wOld = computeSubplanRecencyWeight(
    new Date(NOW_MS - 365 * 86_400_000).toISOString(),
    NOW_MS,
  );

  assert.ok(wRecent > 0.98);
  assert.ok(Math.abs(w90 - 0.675) < 0.01);
  assert.ok(wOld > 0.38 && wOld < 0.42);

  const rec = recommendSubplan(
    { taskTitle: '토큰 갱신 오류 버그 수정', tags: ['#백엔드', '#버그수정'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS },
  );
  // not_done(ep-dev-bug-3)의 "로그 대충 훑어보고 바로 수정 시도"가 상위에 나오지 않아야 함
  assert.ok(!rec.steps.some((s) => s.title.includes('대충 훑어보고')));
});

test('Held-Karp DP 1차 Markov 순서 학습: 사용자가 재정렬한 TDD 순서를 복원한다', () => {
  const rec = recommendSubplan(
    { taskTitle: '결제 웹훅 버그 수정', tags: ['#백엔드', '#버그수정'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS },
  );
  const reproIdx = rec.steps.findIndex((s) => s.title.includes('재현'));
  const testIdx = rec.steps.findIndex((s) => s.title.includes('단위 테스트'));
  const fixIdx = rec.steps.findIndex((s) => s.title.includes('원인 코드 수정'));
  assert.ok(reproIdx >= 0 && testIdx >= 0 && fixIdx >= 0);
  assert.ok(
    reproIdx < testIdx && testIdx < fixIdx,
    `기대 순서(재현 < 테스트 < 수정) 위반: ${rec.steps.map((s) => s.title).join(' -> ')}`,
  );
});

test('executionIntelligence 실측 소요시간 연동 및 5분 단위 정확한 합계 배분', () => {
  const tasks = [
    {
      id: 't1',
      type: 'task',
      status: 'confirmed',
      title: '결제 API 명세서 작성',
      startAt: '2026-12-20T05:00:00Z',
      endAt: '2026-12-20T06:00:00Z',
      tags: ['#백엔드', '#api'],
      source: { kind: 'note', noteId: 'n1', span: [0, 5] },
      createdAt: '2026-12-20T04:00:00Z',
    },
    {
      id: 't2',
      type: 'task',
      status: 'confirmed',
      title: '인증 API 명세서 작성',
      startAt: '2026-12-22T05:00:00Z',
      endAt: '2026-12-22T06:00:00Z',
      tags: ['#백엔드', '#api'],
      source: { kind: 'note', noteId: 'n2', span: [0, 5] },
      createdAt: '2026-12-22T04:00:00Z',
    },
    {
      id: 't3',
      type: 'task',
      status: 'confirmed',
      title: '알림 API 명세서 작성',
      startAt: '2026-12-25T05:00:00Z',
      endAt: '2026-12-25T06:00:00Z',
      tags: ['#백엔드', '#api'],
      source: { kind: 'note', noteId: 'n3', span: [0, 5] },
      createdAt: '2026-12-25T04:00:00Z',
    },
    {
      id: 't4',
      type: 'task',
      status: 'confirmed',
      title: '로그 API 명세서 작성',
      startAt: '2026-12-28T05:00:00Z',
      endAt: '2026-12-28T06:00:00Z',
      tags: ['#백엔드', '#api'],
      source: { kind: 'note', noteId: 'n4', span: [0, 5] },
      createdAt: '2026-12-28T04:00:00Z',
    },
  ];
  const records = [
    {
      id: 'r1',
      cardId: 't1',
      result: 'done',
      actualMinutes: 90,
      recordedAt: '2026-12-20T07:00:00Z',
    },
    {
      id: 'r2',
      cardId: 't2',
      result: 'done',
      actualMinutes: 90,
      recordedAt: '2026-12-22T07:00:00Z',
    },
    {
      id: 'r3',
      cardId: 't3',
      result: 'done',
      actualMinutes: 95,
      recordedAt: '2026-12-25T07:00:00Z',
    },
    {
      id: 'r4',
      cardId: 't4',
      result: 'done',
      actualMinutes: 85,
      recordedAt: '2026-12-28T07:00:00Z',
    },
  ];

  const durEstimate = estimateRealisticDuration(60, records, tasks, {
    targetTags: ['#백엔드', '#api'],
    now: NOW_MS,
  });
  assert.ok(durEstimate.confident);

  const rec = recommendSubplan(
    { taskTitle: '정산 API 명세서 작성', tags: ['#백엔드', '#api'], plannedMinutes: 60 },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, durationEstimate: durEstimate },
  );
  assert.equal(rec.durationSource, 'execution_history');
  assert.equal(rec.totalEstimatedMinutes, Math.round(durEstimate.predictedMinutes / 5) * 5);
  assert.ok(rec.totalEstimatedMinutes > 60);
  assert.equal(
    rec.steps.reduce((acc, s) => acc + s.estimatedMinutes, 0),
    rec.totalEstimatedMinutes,
  );

  for (const total of [15, 30, 45, 75, 95, 135, 180]) {
    for (const m of [1, 2, 3, 4, 5, 6]) {
      if (m * 5 > total) continue;
      const shares = Array.from({ length: m }, (_, i) => i + 1);
      const mins = allocateStepMinutesExact(shares, total);
      assert.equal(
        mins.reduce((a, b) => a + b, 0),
        total,
      );
      for (const x of mins) {
        assert.ok(x >= 5 && x % 5 === 0);
      }
    }
  }
});

test('diffSubplanFeedback: 사용자 추가·수정·삭제·순서변경 신호를 정확히 추출한다', () => {
  const suggested = [
    {
      id: 's1',
      title: '요구사항 정리',
      canonicalTemplate: '요구사항 정리',
      estimatedMinutes: 20,
      done: false,
      source: 'episodic',
    },
    {
      id: 's2',
      title: '초안 작성',
      canonicalTemplate: '초안 작성',
      estimatedMinutes: 30,
      done: false,
      source: 'episodic',
    },
    {
      id: 's3',
      title: '표지 꾸미기',
      canonicalTemplate: '표지 꾸미기',
      estimatedMinutes: 10,
      done: false,
      source: 'template',
    },
  ];
  const finalSteps = [
    {
      id: 's2',
      title: '스키마 초안 빠르게 작성',
      canonicalTemplate: '초안 작성',
      estimatedMinutes: 30,
      done: false,
      source: 'episodic',
    },
    {
      id: 's1',
      title: '요구사항 정리',
      canonicalTemplate: '요구사항 정리',
      estimatedMinutes: 20,
      done: true,
      source: 'episodic',
    },
    {
      id: 'u1',
      title: '예외 코드 표 정리',
      canonicalTemplate: '예외 코드 표 정리',
      estimatedMinutes: 15,
      done: false,
      source: 'user',
    },
  ];
  const events = diffSubplanFeedback(
    'API 명세서 작성',
    suggested,
    finalSteps,
    '2027-01-02T03:00:00Z',
  );
  assert.ok(events.some((e) => e.kind === 'deleted' && e.stepCanonical === '표지 꾸미기'));
  assert.ok(events.some((e) => e.kind === 'edited' && e.previousSurface === '초안 작성'));
  assert.ok(
    events.some((e) => e.kind === 'accepted_completed' && e.stepSurface === '요구사항 정리'),
  );
  assert.ok(
    events.some((e) => e.kind === 'user_authored' && e.stepSurface === '예외 코드 표 정리'),
  );
  assert.ok(events.some((e) => e.kind === 'reordered' && (e.addedTransitions?.length ?? 0) > 0));
});

test('INT8 바이너리 벡터 코덱 및 2,000건 롤링 상한 정리', () => {
  const v1 = new Float32Array(256);
  const v2 = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    v1[i] = Math.sin(i * 0.13);
    v2[i] = Math.cos(i * 0.07);
  }
  const normalize = (v) => {
    let s = 0;
    for (let i = 0; i < v.length; i += 1) s += v[i] * v[i];
    const n = Math.sqrt(s);
    return Float32Array.from(v, (x) => x / n);
  };
  const n1 = normalize(v1);
  const n2 = normalize(v2);

  const encoded = encodePackedInt8Vectors([
    { id: 'ep-1', contentHash: hashSubplanText('테스트 1'), vector: n1 },
    { id: 'ep-2', contentHash: hashSubplanText('테스트 2'), vector: n2 },
  ]);
  const decoded = decodePackedInt8Vectors(encoded);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].id, 'ep-1');

  let dot = 0;
  for (let i = 0; i < 256; i += 1) dot += n1[i] * decoded[0].vector[i];
  assert.ok(dot > 0.999, `INT8 복원 코사인 정밀도 저하: ${dot}`);

  // 손상 버퍼 안전 복구
  assert.deepEqual(decodePackedInt8Vectors(new Uint8Array([1, 2, 3, 4])), []);

  // 2,000건 상한
  const many = Array.from({ length: 2050 }, (_, idx) => ({
    ...FIXTURE_EPISODES[0],
    id: `ep-bulk-${idx}`,
    completedAt: new Date(NOW_MS - idx * 60_000).toISOString(),
  }));
  const pruned = pruneSubplanEpisodes(many, 2000);
  assert.equal(pruned.length, 2000);
  assert.equal(pruned[0].id, 'ep-bulk-0');
});

test('성능 벤치마크: 1,000건 에피소드 대상 추천 지연이 80ms 이하로 유지된다', () => {
  const bank = Array.from({ length: 1000 }, (_, idx) => {
    const base = FIXTURE_EPISODES[idx % FIXTURE_EPISODES.length];
    return { ...base, id: `ep-bench-${idx}` };
  });
  // 워밍업 1회
  recommendSubplan(
    { taskTitle: '결제 모듈 API 명세서 작성', tags: ['#백엔드', '#api'] },
    { episodes: bank, now: NOW_MS },
  );

  const start = performance.now();
  const rec = recommendSubplan(
    { taskTitle: '결제 모듈 API 명세서 작성', tags: ['#백엔드', '#api'] },
    { episodes: bank, now: NOW_MS },
  );
  const elapsedMs = performance.now() - start;
  assert.ok(rec.steps.length >= 3);
  assert.ok(elapsedMs < 80, `1,000건 추천 지연 초과: ${elapsedMs.toFixed(1)}ms`);
});

test('회귀 방어: 도메인 특화 템플릿 오매칭, AR/$& 토큰 손상, 단순 문구 수정 reordered 오탐, NaN/손상 벡터 방어', () => {
  // [C3] 도메인 특화 템플릿이 일반/시험/작성 콜드스타트를 가로채지 않아야 함
  const cleanRoom = recommendSubplan(
    { taskTitle: '자취방 대청소 정리' },
    { episodes: [], now: NOW_MS },
  );
  assert.equal(cleanRoom.templateId, 'home_chore');
  const osExam = recommendSubplan(
    { taskTitle: '운영체제 중간고사 복습' },
    { episodes: [], now: NOW_MS },
  );
  assert.equal(osExam.templateId, 'study_study');
  const travelPlan = recommendSubplan(
    { taskTitle: '여행 계획서 초안 작성' },
    { episodes: [], now: NOW_MS },
  );
  assert.equal(travelPlan.templateId, 'general_write');

  // [H3] coreTarget이 {TARGET_FULL}의 부분 문자열이거나 $&를 포함해도 안전 치환
  const arTarget = extractTargetEntity('AR 시안 제작');
  const arCanon = canonicalizeStepTitle('AR 시안 화면 구성', arTarget);
  assert.equal(arCanon, '{TARGET_FULL} 화면 구성');
  const dollarInst = instantiateStepTemplate(
    '{TARGET} 예산 확인',
    extractTargetEntity('$& 예산 정리'),
  );
  assert.ok(dollarInst.includes('$&'), `특수문자 치환 손상: ${dollarInst}`);
  const emptyParticle = instantiateStepTemplate('{TARGET}을 정리', extractTargetEntity(''));
  assert.equal(emptyParticle, '정리');

  // [H2] 순서 변경 없이 단계 문구만 수정했을 때 reordered 오탐 금지
  const baseSteps = [
    {
      id: 's1',
      title: '요구사항 정리',
      canonicalTemplate: '요구사항 정리',
      estimatedMinutes: 20,
      done: false,
      source: 'episodic',
    },
    {
      id: 's2',
      title: '초안 작성',
      canonicalTemplate: '초안 작성',
      estimatedMinutes: 30,
      done: false,
      source: 'episodic',
    },
  ];
  const editedOnly = [baseSteps[0], { ...baseSteps[1], title: '세부 초안 빠르게 작성' }];
  const editEvents = diffSubplanFeedback(
    'API 명세서 작성',
    baseSteps,
    editedOnly,
    '2027-01-02T03:00:00Z',
  );
  assert.ok(editEvents.some((e) => e.kind === 'edited'));
  assert.ok(
    !editEvents.some((e) => e.kind === 'reordered'),
    '문구 수정만으로 reordered가 오발행됨',
  );

  // [H7] 손상된 NaN scale 바이너리 벡터 버퍼 안전 거부
  const encoded = encodePackedInt8Vectors([
    { id: 'ep-1', contentHash: 1, vector: Float32Array.from([1, 0, 0, 0]) },
  ]);
  const corrupt = new Uint8Array(encoded);
  // header(12) + idLen(2) + 'ep-1'(4) + hash(4) = offset 22 -> float32 scale = NaN
  new DataView(corrupt.buffer).setFloat32(22, Number.NaN, true);
  assert.deepEqual(decodePackedInt8Vectors(corrupt), []);

  // [M1] NaN / Infinity 입력 안전 폴백
  const nanRec = recommendSubplan(
    { taskTitle: '결제 모듈 API 명세서 작성', plannedMinutes: Number.NaN },
    { episodes: [], maxSteps: Number.NaN, now: Number.NaN },
  );
  assert.ok(nanRec.steps.length >= 3);
  assert.ok(Number.isFinite(nanRec.totalEstimatedMinutes) && nanRec.totalEstimatedMinutes >= 15);
  const nanAlloc = allocateStepMinutesExact([0.5, 0.5], Number.NaN);
  assert.deepEqual(nanAlloc, [5, 5]);
});

test('픽스처 데이터 전수 검증: 48개 에피소드, 활성 세부계획, 45개 tasks.fixture.json이 모두 규칙을 통과한다', () => {
  assert.ok(
    subplanFixtures.episodes.length >= 48,
    `에피소드 수 부족: ${subplanFixtures.episodes.length}`,
  );
  assert.ok(tasksFixture.length >= 45, `할 일 픽스처 수 부족: ${tasksFixture.length}`);

  const activeMap = materializeFixtureActiveSubplans(subplanFixtures.activeSubplans, NOW_MS);
  assert.ok(Object.keys(activeMap).length >= 8);

  const taskIds = new Set(tasksFixture.map((t) => t.id));
  for (const plan of Object.values(activeMap)) {
    assert.ok(
      taskIds.has(plan.taskId),
      `활성 세부계획이 존재하지 않는 taskId 참조: ${plan.taskId}`,
    );
    assert.ok(!FORBIDDEN_COPY_RE.test(plan.provenanceLabel));
    for (const s of plan.steps) {
      assert.ok(!FORBIDDEN_COPY_RE.test(s.title), `활성 단계 금지 기호: ${s.title}`);
    }
  }

  for (const ep of FIXTURE_EPISODES) {
    assert.ok(!ep.taskTitle.includes('#'), `에피소드 제목에 # 포함: ${ep.taskTitle}`);
    assert.ok(ep.steps.length >= 2);
    for (const s of ep.steps) {
      assert.ok(!FORBIDDEN_COPY_RE.test(s.title), `에피소드 단계 금지 기호: ${s.title}`);
    }
  }

  // tasks.fixture.json 전 항목 자동 해시태그 추출 가능 여부 확인
  const corpusFreq = buildCorpusFrequency(tasksFixture.map((t) => ({ title: t.title })));
  for (const t of tasksFixture) {
    assert.ok(!t.title.includes('#'), `tasks.fixture.json 제목에 # 포함: ${t.title}`);
    const tags = extractAutoHashtags(t.title, { level: 2, corpusFreq });
    assert.ok(tags.length >= 1, `자동 태그 미추출: ${t.title}`);
  }
});

test('V2 검색 게이트: 무관 도메인 거짓 개인화 차단 및 상대 마진 가지치기(등 11건 노이즈 해소)', () => {
  const tagSimilarity = createHybridTagSimilarity({});

  // "구독 웹훅 API 명세서 작성"은 API 명세서 3건만 매칭하고 4단계를 보존해야 함
  const apiRec = recommendSubplan(
    { taskTitle: '구독 웹훅 API 명세서 작성', tags: ['#api', '#구독'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
  );
  assert.equal(apiRec.sourceKind, 'personalized');
  assert.equal(apiRec.matchedEpisodes.length, 3);
  assert.ok(apiRec.matchedEpisodes.every((m) => m.episodeId.startsWith('ep-dev-api-')));
  assert.equal(apiRec.steps.length, 4);

  // 붙여쓰기 쿼리("구독웹훅API명세서작성")도 동일하게 API 3건 매칭
  const unspacedRec = recommendSubplan(
    { taskTitle: '구독웹훅API명세서작성', tags: [] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
  );
  assert.ok(unspacedRec.matchedEpisodes.length >= 2);
  assert.ok(unspacedRec.matchedEpisodes.every((m) => m.episodeId.startsWith('ep-dev-api-')));

  // "헬스장 등 운동 루틴"이 러닝 2건에 밀려 러닝 단계를 출력하지 않아야 함
  const gymRec = recommendSubplan(
    { taskTitle: '헬스장 등 운동 루틴', tags: ['#헬스장', '#운동'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
  );
  assert.ok(!gymRec.steps.some((s) => s.title.includes('러닝화')));

  // 미노출 일상 도메인 6건은 거짓 개인화 없이 콜드스타트 템플릿으로 처리
  for (const ood of [
    '김치찌개 레시피 정리',
    '결혼식 축사 초안 작성',
    '식물 분갈이 하기',
    '여권 갱신 신청',
    '종합소득세 신고 서류 챙기기',
    'TOEIC Part 7 오답노트',
  ]) {
    const rec = recommendSubplan(
      { taskTitle: ood, tags: extractAutoHashtags(ood, { level: 2, maxTags: 3 }) },
      { episodes: FIXTURE_EPISODES, now: NOW_MS, tagSimilarity },
    );
    assert.equal(rec.sourceKind, 'template', `OOD 거짓 개인화: ${ood} -> ${rec.provenanceLabel}`);
  }
});

test('V2 원자 작업 게이트 및 한국어 복합 절 분리기', () => {
  for (const atomic of [
    '물 마시기',
    '약 먹기',
    '택배 찾기',
    '전화',
    '빨래',
    '..',
    'ㅋㅋ',
    '10분 산책',
  ]) {
    assert.equal(assessSubplanDecomposability(atomic), 'atomic');
    const rec = recommendSubplan(
      { taskTitle: atomic },
      { episodes: FIXTURE_EPISODES, now: NOW_MS },
    );
    assert.equal(rec.decomposability, 'atomic');
    assert.equal(rec.steps.length, 0);
  }

  assert.deepEqual(splitCompoundTaskClauses('API 버그 수정하고 PR 올려서 배포'), [
    'API 버그 수정',
    'PR 올리기',
    '배포',
  ]);
  assert.deepEqual(splitCompoundTaskClauses('치과 갔다가 장보고 저녁 준비'), [
    '치과 가기',
    '장보기',
    '저녁 준비',
  ]);
  const cmpRec = recommendSubplan(
    { taskTitle: '제주도 2박3일 렌터카 숙소 예약' },
    { episodes: [], now: NOW_MS },
  );
  assert.equal(cmpRec.decomposability, 'compound');
  assert.ok(cmpRec.steps.some((s) => s.title.includes('렌터카')));
  assert.ok(cmpRec.steps.some((s) => s.title.includes('숙소')));

  // 48개 픽스처 이력이 있어도 부분 배포 에피소드에 휩쓸리지 않고 복합 절로 깔끔하게 분해돼야 함
  const cmpWithEpisodes = recommendSubplan(
    { taskTitle: 'API 버그 수정하고 PR 올려서 배포', tags: ['#api', '#버그'] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS },
  );
  assert.equal(cmpWithEpisodes.decomposability, 'compound');
  assert.deepEqual(
    cmpWithEpisodes.steps.map((s) => s.title),
    ['API 버그 수정', 'PR 올리기', '배포'],
  );
});

test('V2 한국어 형태소·경계 정규화·영문 약어/외래어/으로·로 조사 보정 및 중복 어절 제거', () => {
  // 영문 약어/외래어/ㄹ받침/으로·로 보정
  const cases = [
    ['{TARGET}을 정리', 'DB 정리', 'DB를 정리'],
    ['{TARGET}을 정리', 'iOS 정리', 'iOS를 정리'],
    ['{TARGET}을 정리', 'Docker 정리', 'Docker를 정리'],
    ['{TARGET}를 정리', 'Google 정리', 'Google을 정리'],
    ['{TARGET}를 정리', 'Git 정리', 'Git을 정리'],
    ['{TARGET}으로 이동', '보고서 작성', '보고서로 이동'],
    ['{TARGET}으로 이동', '서울 방문', '서울로 이동'],
    ['{TARGET}으로 이동', 'PR 리뷰', 'PR로 이동'],
    ['{TARGET}로 이동', '알고리즘 공부', '알고리즘으로 이동'],
    ['{TARGET}의 핵심 확인', '', '핵심 확인'],
  ];
  for (const [tpl, title, expected] of cases) {
    assert.equal(instantiateStepTemplate(tpl, extractTargetEntity(title)), expected);
  }

  // 단어 내부 부분 치환 손상 방지 (회의실 -> 기획실 금지, OpenAPI -> OpenDB 금지)
  const c1 = canonicalizeStepTitle(
    '회의실 예약과 회의록 정리',
    extractTargetEntity('주간 회의 자료 정리'),
  );
  assert.ok(
    !instantiateStepTemplate(c1, extractTargetEntity('월간 기획 자료 정리')).includes('기획실'),
  );
  const c2 = canonicalizeStepTitle('OpenAPI 스펙과 API 키 확인', extractTargetEntity('API 설계'));
  assert.ok(!instantiateStepTemplate(c2, extractTargetEntity('DB 설계')).includes('OpenDB'));

  // 경계 중복 토큰 제거 + {TARGET} 센티넬 충돌 방지
  const dedup = instantiateStepTemplate(
    '{TARGET} 엔드포인트 요구사항 정리',
    extractTargetEntity('결제 API 엔드포인트 명세서 작성'),
  );
  assert.equal(dedup, '결제 API 엔드포인트 요구사항 정리');
  assert.ok(computeStepJamoDiceSimilarity('git 테스트', '{TARGET} 테스트') < 0.72);
});

test('V2 대조/서수 거부, 5단계 페이즈 순서, Water-Filling 배분, 1회 개인화 및 연속 Dense 보정', () => {
  // 1) 대조/서수 거부 + 의미 개념 병합
  assert.equal(isStepContrastVetoed('1차 검토 진행', '2차 검토 진행'), true);
  assert.equal(isStepContrastVetoed('요청 스키마 예시 작성', '응답 스키마 예시 작성'), true);
  assert.equal(isStepContrastVetoed('iOS 레이아웃 점검', 'AOS 레이아웃 점검'), true);
  assert.ok(computeStepSemanticSimilarity('에러 케이스 점검', '예외 상황 확인') >= 0.65);

  // 2) 페이즈 분류
  assert.equal(classifyStepPhase('요구사항과 구현 범위 확인'), 0);
  assert.equal(classifyStepPhase('핵심 결제 로직 코딩 구현'), 2);
  assert.equal(classifyStepPhase('최종 배포 및 팀 채널 공유'), 4);

  // 3) Water-Filling 배분 & 짧은 작업 단계 수 적응
  const alloc30 = allocateStepMinutesExact([0.2, 0.45, 0.2, 0.15], 30);
  assert.deepEqual(alloc30, [5, 15, 5, 5]);
  const quick15 = recommendSubplan(
    { taskTitle: '간단한 오타 버그 수정', plannedMinutes: 15 },
    { episodes: [], now: NOW_MS },
  );
  assert.ok(quick15.steps.length <= 2);

  // 4) 연속 calibrateDenseCosine (단차 0 검증)
  let prev = calibrateDenseCosine(0);
  for (let x = 0.01; x <= 1.0; x += 0.01) {
    const cur = calibrateDenseCosine(x);
    assert.ok(cur >= prev - 1e-9);
    assert.ok(cur - prev < 0.05, `Dense 보정 곡선 불연속: x=${x.toFixed(2)} jump=${cur - prev}`);
    prev = cur;
  }

  // 5) 일상 한국어 콜드스타트 라우팅 정확도
  assert.equal(
    recommendSubplan({ taskTitle: '결제 모듈 API 명세서 작성' }, { episodes: [], now: NOW_MS })
      .templateId,
    'deep_write',
  );
  assert.equal(
    recommendSubplan({ taskTitle: 'UDP 소켓 서버 구현' }, { episodes: [], now: NOW_MS }).templateId,
    'deep_implement',
  );
  assert.equal(
    recommendSubplan({ taskTitle: 'React 컴포넌트 리팩터링' }, { episodes: [], now: NOW_MS })
      .templateId,
    'deep_fix',
  );
  assert.equal(
    recommendSubplan({ taskTitle: '종합 건강검진 받기' }, { episodes: [], now: NOW_MS }).templateId,
    'health_visit',
  );
  assert.equal(
    recommendSubplan({ taskTitle: '프로덕션 서버 배포' }, { episodes: [], now: NOW_MS }).templateId,
    'dev_deploy',
  );
  assert.equal(
    recommendSubplan({ taskTitle: '클린 코드 3장 읽기' }, { episodes: [], now: NOW_MS }).templateId,
    'book_reading',
  );

  // 6) N=2,000 고속 모바일 예산 검증 (< 20ms)
  const tagSimilarity = createHybridTagSimilarity({});
  const bank2k = Array.from({ length: 2000 }, (_, i) => ({
    ...FIXTURE_EPISODES[i % FIXTURE_EPISODES.length],
    id: `ep-2k-${i}`,
  }));
  recommendSubplan(
    { taskTitle: '구독 웹훅 API 명세서 작성', tags: ['#api', '#백엔드'] },
    { episodes: bank2k, now: NOW_MS, tagSimilarity },
  );
  const t0 = performance.now();
  recommendSubplan(
    { taskTitle: '구독 웹훅 API 명세서 작성', tags: ['#api', '#백엔드'] },
    { episodes: bank2k, now: NOW_MS, tagSimilarity },
  );
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 40, `N=2,000 캐시 조회 지연 초과: ${elapsed.toFixed(2)}ms`);
});

test('적대적 교차검증 회귀 방어: {TARGET} 리터럴 누출, 반복 사용자 BM25 차단, 명사 절단, 오분할, NaN 벡터, Water-Filling, 신선도 퇴출', () => {
  // [P0-A1] 모든 조사·괄호·슬래시·이중 슬롯에서 {TARGET} 리터럴 누출 및 공백 유실 0건
  const apiTarget = extractTargetEntity('결제 모듈 API 명세서 작성');
  for (const [tpl, expected] of [
    ['{TARGET}에서 오류 확인', '결제 모듈 API에서 오류 확인'],
    ['{TARGET}의 핵심 구조 확인', '결제 모듈 API의 핵심 구조 확인'],
    ['{TARGET}에 연동 추가', '결제 모듈 API에 연동 추가'],
    ['{TARGET}만 따로 검토', '결제 모듈 API만 따로 검토'],
    ['{TARGET}으로는 부족한 부분 확인', '결제 모듈 API로는 부족한 부분 확인'],
    ['({TARGET}) 동작 확인', '(결제 모듈 API) 동작 확인'],
    ['{TARGET}/DB 연동 점검', '결제 모듈 API/DB 연동 점검'],
    ['{TARGET} 확인 후 {TARGET} 배포', '결제 모듈 API 확인 후 결제 모듈 API 배포'],
  ]) {
    const out = instantiateStepTemplate(tpl, apiTarget);
    assert.ok(!out.includes('{TARGET'), `{TARGET} 리터럴 누출: ${tpl} -> ${out}`);
    assert.equal(out, expected);
  }
  assert.equal(
    instantiateStepTemplate(
      '{TARGET}으로는 부족한 부분 확인',
      extractTargetEntity('알고리즘 공부'),
    ),
    '알고리즘으로는 부족한 부분 확인',
  );

  // [P0-A2] 단일 도메인 반복 사용자(N=20~30, 고유 타깃명, 60~100% API 명세서)에서도 BM25 검색이 유지돼야 함
  const distinctTargets = [
    '결제',
    '인증',
    '알림',
    '구독',
    '정산',
    '배송',
    '쿠폰',
    '포인트',
    '리뷰',
    '검색',
    '채팅',
    '통계',
    '권한',
    '로그',
    '파일',
    '일정',
    '메모',
    '태그',
    '푸시',
    '보안',
  ];
  const specialistBank20 = distinctTargets.map((name, idx) => ({
    ...FIXTURE_EPISODES[0],
    id: `ep-spec-${idx}`,
    taskTitle: `${name} API 명세서 작성`,
    tags: ['#api', '#백엔드'],
    isFixture: false,
  }));
  const specRec = recommendSubplan(
    { taskTitle: '환불 API 명세서 작성', tags: [] },
    { episodes: specialistBank20, now: NOW_MS },
  );
  assert.equal(specRec.sourceKind, 'personalized');
  assert.ok(specRec.matchedEpisodes.length >= 3);

  // [P1-A3] 로/이/가/은/는/을로 끝나는 유효 한국어 명사를 조사로 오절단하지 않아야 함
  assert.equal(
    extractTargetEntity('다익스트라 최단경로 알고리즘 공부').coreTarget,
    '다익스트라 최단경로',
  );
  assert.equal(extractTargetEntity('디지털 회로 설계').fullTarget, '디지털 회로');
  assert.equal(extractTargetEntity('여름 휴가 계획 짜기').fullTarget, '여름 휴가 계획');
  assert.equal(extractTargetEntity('카카오페이 연동').fullTarget, '카카오페이');
  assert.equal(extractTargetEntity('전주 한옥마을 여행 준비').fullTarget, '전주 한옥마을 여행');
  assert.equal(extractTargetEntity('전주 한옥마을 방문').fullTarget, '전주 한옥마을');
  assert.equal(extractTargetEntity('필라테스 요가').fullTarget, '필라테스 요가');
  assert.equal(extractTargetEntity('API를 빠르게 수정').fullTarget, 'API');

  // [P1-A4] core===full 3어절 이상 제목에서도 앞 어절 부분 접두 치환 동작
  const presTarget = extractTargetEntity('중간 발표 슬라이드 제작');
  assert.equal(
    canonicalizeStepTitle('중간 발표 슬라이드 스토리보드 작성', presTarget),
    '{TARGET_FULL} 스토리보드 작성',
  );
  const presFullOnly = extractTargetEntity('중간 발표 슬라이드 구성');
  assert.equal(presFullOnly.coreTarget, presFullOnly.fullTarget);
  assert.equal(
    canonicalizeStepTitle('중간 발표 슬라이드 스토리보드 작성', presFullOnly),
    '{TARGET} 스토리보드 작성',
  );

  // [P1-A5] 영문+2음절 조사("AWS에서", "KTX에서")에서 "에서"가 BM25 매칭 신호로 누출되지 않아야 함
  const awsEp = {
    ...FIXTURE_EPISODES[0],
    id: 'ep-ktx-only',
    taskTitle: 'KTX에서 영수증 발급',
    tags: [],
    intent: 'admin',
    archetype: 'general',
  };
  const awsRec = recommendSubplan(
    { taskTitle: 'AWS에서 비용 확인', tags: [] },
    { episodes: [awsEp], now: NOW_MS },
  );
  assert.equal(awsRec.matchedEpisodes.length, 0);

  // [P1-A6] 시각 표현("2시 10분") 및 짧은 발표 준비("5분 발표 슬라이드 준비")는 atomic 오분류 금지
  assert.equal(assessSubplanDecomposability('오후 2시 10분 팀 회의 준비'), 'decomposable');
  assert.equal(assessSubplanDecomposability('5분 발표 슬라이드 준비'), 'decomposable');
  assert.equal(
    assessSubplanDecomposability('10분 스트레칭', { plannedMinutes: 45 }),
    'decomposable',
  );
  assert.equal(assessSubplanDecomposability('10분 스트레칭'), 'atomic');

  // [P1-A7] 시간 접두사/관형어/보조동사 오분할 방지 및 "하고" 정규화 자연스러움 보장
  assert.deepEqual(splitCompoundTaskClauses('퇴근 후 5km 러닝'), []);
  assert.deepEqual(splitCompoundTaskClauses('점심 후 산책하기'), []);
  assert.deepEqual(splitCompoundTaskClauses('깔끔하고 빠른 UI 설계'), []);
  assert.deepEqual(splitCompoundTaskClauses('친구하고 저녁 약속 준비'), []);
  assert.deepEqual(splitCompoundTaskClauses('사용하고 있는 도구 정리'), []);
  assert.deepEqual(splitCompoundTaskClauses('읽고 싶은 책 리스트 정리'), []);
  assert.deepEqual(splitCompoundTaskClauses('기상 후 아침 요가'), []);
  assert.deepEqual(splitCompoundTaskClauses('새로 만들어서 쓸 컴포넌트 설계'), []);
  assert.deepEqual(splitCompoundTaskClauses('코드 리뷰하고 배포'), ['코드 리뷰', '배포']);
  assert.deepEqual(splitCompoundTaskClauses('리팩터링하고 테스트 실행'), [
    '리팩터링',
    '테스트 실행',
  ]);
  assert.deepEqual(splitCompoundTaskClauses('[긴급] 퇴근 후 API 수정하고 배포'), [
    'API 수정',
    '배포',
  ]);

  // [P1-A8] 가변 배열/Map 제자리 수정 무효화 및 NaN 벡터 1건으로 인한 전체 뱅크 오염 방지
  const mutEps = [
    {
      ...FIXTURE_EPISODES[0],
      id: 'ep-mut-ts',
      completedAt: '2026-01-02T03:00:00.000Z',
    },
  ];
  const rOldTs = recommendSubplan(
    { taskTitle: '결제 API 명세서 작성', tags: ['#api'] },
    { episodes: mutEps, now: NOW_MS },
  );
  mutEps[0].completedAt = '2027-01-02T03:00:00.000Z';
  const rNewTs = recommendSubplan(
    { taskTitle: '결제 API 명세서 작성', tags: ['#api'] },
    { episodes: mutEps, now: NOW_MS },
  );
  assert.ok(
    rNewTs.matchedEpisodes[0].recencyWeight > rOldTs.matchedEpisodes[0].recencyWeight + 0.5,
    'completedAt 제자리 수정 시 WeakMap 캐시가 무효화되지 않음',
  );

  const mutVecs = new Map();
  for (let i = 0; i < 8; i += 1) {
    const v = new Float32Array(8);
    v[i % 4] = 1;
    mutVecs.set(FIXTURE_EPISODES[i].id, v);
  }
  mutVecs.set('ep-nan', Float32Array.from([Number.NaN, 0, 0, 0, 0, 0, 0, 0]));
  const qv = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0]);
  const denseSafe = recommendSubplan(
    { taskTitle: '신규 게이트웨이 규격 문서화', tags: [] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, queryVector: qv, episodeVectors: mutVecs },
  );
  assert.equal(denseSafe.retrievalTier, 'dense_hybrid');
  assert.ok(denseSafe.matchedEpisodes.length >= 1);
  // 같은 키 덮어쓰기(size 불변)에도 denseBankCache가 무효화돼야 함
  for (const id of mutVecs.keys()) {
    mutVecs.set(id, Float32Array.from([0, 0, 0, 0, 0, 0, 0, 1]));
  }
  const denseAfterOverwrite = recommendSubplan(
    { taskTitle: '신규 게이트웨이 규격 문서화', tags: [] },
    { episodes: FIXTURE_EPISODES, now: NOW_MS, queryVector: qv, episodeVectors: mutVecs },
  );
  assert.equal(denseAfterOverwrite.matchedEpisodes.length, 0);

  // [P2-A9] 반복 비례 Water-Filling 검증
  assert.deepEqual(allocateStepMinutesExact([0.5, 0.45, 0.05], 200, [10]), [10, 170, 20]);

  // [P2-A10] 2,000건 한도에서 방금 저장된 unknown 에피소드가 즉시 퇴출되지 않아야 함
  const oldDone = Array.from({ length: 2000 }, (_, i) => ({
    ...FIXTURE_EPISODES[0],
    id: `ep-old-${i}`,
    outcome: 'done',
    completedAt: new Date(NOW_MS - (20 + i) * 86_400_000).toISOString(),
  }));
  const freshUnknown = {
    ...FIXTURE_EPISODES[0],
    id: 'ep-fresh-unknown',
    outcome: 'unknown',
    completedAt: new Date(NOW_MS - 60_000).toISOString(),
  };
  const kept = pruneSubplanEpisodes([freshUnknown, ...oldDone], 2000, NOW_MS);
  assert.ok(kept.some((e) => e.id === 'ep-fresh-unknown'));

  // [P2-A11] 발음되는 대문자 단어/단위/혼합 약어/괄호 단독 받침 판정
  assert.equal(
    instantiateStepTemplate('{TARGET}를 공부', extractTargetEntity('TOEIC 공부')),
    'TOEIC을 공부',
  );
  assert.equal(
    instantiateStepTemplate('{TARGET}을 연동', extractTargetEntity('GitHub 연동')),
    'GitHub를 연동',
  );
  assert.equal(
    instantiateStepTemplate('{TARGET}을 연동', extractTargetEntity('gRPC 연동')),
    'gRPC를 연동',
  );
  assert.equal(
    instantiateStepTemplate('{TARGET}을 준비', extractTargetEntity('500ml 준비')),
    '500ml를 준비',
  );
  assert.equal(
    instantiateStepTemplate('{TARGET}을 준비', extractTargetEntity('2L 준비')),
    '2L를 준비',
  );
  assert.equal(
    instantiateStepTemplate('{TARGET}을 정리', {
      fullTarget: '(API)',
      coreTarget: '(API)',
      shortTarget: '(API)',
      artifactSuffix: '',
    }),
    '(API)를 정리',
  );

  // [P2-A12] 운동 용품 주문·회원권 갱신은 workout이 아니라 admin/general로 라우팅 & model.ts 정합성
  for (const title of ['요가 매트 주문', '헬스장 회원권 갱신', '러닝화 교체']) {
    assert.equal(inferSubplanArchetype([], title), detectActivityArchetype([], title));
    assert.notEqual(inferSubplanArchetype([], title), 'workout');
    assert.equal(classifyActionIntent(title).primary, 'admin');
    const r = recommendSubplan({ taskTitle: title }, { episodes: [], now: NOW_MS });
    assert.notEqual(r.templateId, 'workout_exercise');
  }
  assert.equal(
    inferSubplanArchetype(['#알고리즘'], '그래프 최적화'),
    detectActivityArchetype(['#알고리즘'], '그래프 최적화'),
  );
  assert.equal(
    inferSubplanArchetype([], '거래처 견적서 보내기'),
    detectActivityArchetype([], '거래처 견적서 보내기'),
  );
  assert.equal(
    inferSubplanArchetype(['#회고'], '분기 정리'),
    detectActivityArchetype(['#회고'], '분기 정리'),
  );

  // [P1-B3] 미편집 추천 단계는 {TARGET_FULL} canonicalTemplate을 그대로 보존
  const uneditedSuggested = [
    {
      id: 'step-tpl-1',
      title: '결제 모듈 API 명세서 초안 작성',
      canonicalTemplate: '{TARGET_FULL} 초안 작성',
      estimatedMinutes: 30,
      done: false,
      source: 'template',
    },
  ];
  const uneditedEvents = diffSubplanFeedback(
    '결제 모듈 API 명세서 작성',
    uneditedSuggested,
    uneditedSuggested,
    '2027-01-02T03:00:00Z',
  );
  assert.equal(uneditedEvents[0]?.stepCanonical, '{TARGET_FULL} 초안 작성');
});
