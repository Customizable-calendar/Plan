import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildCorpusFrequency, extractAutoHashtags } from './autoTags.ts';
import { createHybridTagSimilarity } from './embeddingMath.ts';
import { estimateRealisticDuration } from './executionIntelligence.ts';
import { detectActivityArchetype } from './model.ts';
import {
  allocateStepMinutesExact,
  canonicalizeStepTitle,
  classifyActionIntent,
  computeActionIntentSimilarity,
  computeStepJamoDiceSimilarity,
  computeSubplanRecencyWeight,
  decodePackedInt8Vectors,
  diffSubplanFeedback,
  encodePackedInt8Vectors,
  extractTargetEntity,
  hashSubplanText,
  instantiateStepTemplate,
  materializeFixtureActiveSubplans,
  materializeFixtureEpisodes,
  pruneSubplanEpisodes,
  recommendSubplan,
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

test('STARTER_TEMPLATES: 18개 콜드스타트 템플릿이 금지 기호 없이 합계 1.0 비율을 만족한다', () => {
  assert.equal(STARTER_TEMPLATES.length, 18);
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

test('45일 반감기 감쇠 및 실행 결과 가중: 최근 완료 에피소드가 오래된 미완료 에피소드를 압도한다', () => {
  const wRecent = computeSubplanRecencyWeight(
    new Date(NOW_MS - 2 * 86_400_000).toISOString(),
    NOW_MS,
  );
  const wHalf = computeSubplanRecencyWeight(
    new Date(NOW_MS - 45 * 86_400_000).toISOString(),
    NOW_MS,
  );
  const wOld = computeSubplanRecencyWeight(
    new Date(NOW_MS - 365 * 86_400_000).toISOString(),
    NOW_MS,
  );

  assert.ok(wRecent > 0.95);
  assert.ok(Math.abs(wHalf - 0.5) < 0.01);
  assert.equal(wOld, 0.03);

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
  assert.equal(cleanRoom.templateId, 'general_organize');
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
