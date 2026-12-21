import type { Card, ExecutionRecord } from '@noteapp/shared';
import { Button, Icon, Input, SegmentTabs, Switch, Text } from '@noteapp/ui';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FlaskConicalIcon,
  RotateCcwIcon,
  SparklesIcon,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { extractAutoHashtags } from './autoTags';
import { computeChronotypeProfile, TIME_BUCKET_LABEL } from './executionIntelligence';
import {
  resetHdcTestConfig,
  setHdcAlgorithmMode,
  setHdcFeatureEnabled,
  setHdcMasterEnabled,
  setHdcTestConfig,
  useHdcTestConfig,
} from './hdcConfigStore';
import {
  decodeSuperposedTagSetBsc4096,
  DEFAULT_HDC_TEST_CONFIG,
  encodeSuperposedTagSetBsc4096,
  type HdcAlgorithmMode,
  type HdcFeatureKey,
  type HdcSimilarityTelemetry,
  type HdcTestConfig,
  isHdcFeatureActive,
  type OnlineHdcPrototypeModel,
} from './hdcEngine';

const MODE_LABELS: readonly { key: HdcAlgorithmMode; label: string }[] = [
  { key: 'hybrid', label: '뉴로심볼릭 하이브리드' },
  { key: 'pure-hdc', label: '순수 네이티브 HDC' },
];

const FEATURE_ROWS: readonly {
  key: HdcFeatureKey;
  title: string;
  description: string;
}[] = [
  {
    key: 'wordSplit',
    title: '단어 분리 및 오타 정규화',
    description: '고정 자모 원자 메모리와 순열 바인딩(8192비트 BSC)으로 오타와 표기를 정규화해요',
  },
  {
    key: 'hashtagExtract',
    title: '해시태그 추출 및 온라인 학습',
    description: 'Role-Filler 바인딩과 ConfCentr 신뢰도, 시간 감쇠 OnlineHD로 핵심 태그를 보강해요',
  },
  {
    key: 'similarityGraph',
    title: '연결망 유사도 및 군집',
    description: 'DotHash, IDF RRI(4096비트), LSH 이진 투영과 HD-RAG 가중 융합으로 군집을 계산해요',
  },
  {
    key: 'goldenHour',
    title: '골든 시간 추천 알고리즘',
    description: 'FHRR 복소 위상 조건부 역바인딩(요일 x 태그)으로 평일과 주말 골든아워를 분리 전이해요',
  },
];

const DEFAULT_SAMPLE_SENTENCE = '리엑트 켈린더 포스트그레 쿼리 튜닝 정리';

// 수행 기록이 아직 없는 계정에서도 골든 시간 추천 차이를 즉시 체감할 수 있는 기준 샘플이에요.
const DEMO_NOW_MS = Date.parse('2026-12-20T12:00:00+09:00');
const DEMO_SOURCE = { kind: 'note' as const, noteId: 'hdc-demo', span: [0, 0] as [number, number] };
const DEMO_TASKS: readonly Card[] = [
  {
    id: 'hdc-demo-1',
    type: 'task',
    title: '백엔드 API 성능 점검',
    status: 'confirmed',
    startAt: '2026-12-17T15:00:00+09:00',
    endAt: '2026-12-17T16:30:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-17T09:00:00+09:00',
  },
  {
    id: 'hdc-demo-2',
    type: 'task',
    title: '리액트 컴포넌트 구조 개선',
    status: 'confirmed',
    startAt: '2026-12-18T15:00:00+09:00',
    endAt: '2026-12-18T16:00:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-18T09:00:00+09:00',
  },
  {
    id: 'hdc-demo-3',
    type: 'task',
    title: '데이터베이스 백엔드 마이그레이션',
    status: 'confirmed',
    startAt: '2026-12-19T14:30:00+09:00',
    endAt: '2026-12-19T16:00:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-19T09:00:00+09:00',
  },
  {
    id: 'hdc-demo-4',
    type: 'task',
    title: '주말 오전 리액트 사이드 개발',
    status: 'confirmed',
    startAt: '2026-12-19T10:00:00+09:00',
    endAt: '2026-12-19T11:30:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-19T08:00:00+09:00',
  },
  {
    id: 'hdc-demo-5',
    type: 'task',
    title: '주말 오전 백엔드 정리',
    status: 'confirmed',
    startAt: '2026-12-20T10:00:00+09:00',
    endAt: '2026-12-20T11:00:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-20T08:00:00+09:00',
  },
  {
    id: 'hdc-demo-6',
    type: 'task',
    title: '평일 이른 아침 리액트 작업',
    status: 'confirmed',
    startAt: '2026-12-18T08:00:00+09:00',
    endAt: '2026-12-18T09:00:00+09:00',
    source: DEMO_SOURCE,
    createdAt: '2026-12-18T07:00:00+09:00',
  },
];

const DEMO_RECORDS: readonly ExecutionRecord[] = [
  {
    id: 'hdc-rec-1',
    cardId: 'hdc-demo-1',
    result: 'done',
    recordedAt: '2026-12-17T16:30:00+09:00',
    actualMinutes: 85,
  },
  {
    id: 'hdc-rec-2',
    cardId: 'hdc-demo-2',
    result: 'done',
    recordedAt: '2026-12-18T16:00:00+09:00',
    actualMinutes: 55,
  },
  {
    id: 'hdc-rec-3',
    cardId: 'hdc-demo-3',
    result: 'done',
    recordedAt: '2026-12-19T16:00:00+09:00',
    actualMinutes: 90,
  },
  {
    id: 'hdc-rec-4',
    cardId: 'hdc-demo-4',
    result: 'done',
    recordedAt: '2026-12-19T11:30:00+09:00',
    actualMinutes: 85,
  },
  {
    id: 'hdc-rec-5',
    cardId: 'hdc-demo-5',
    result: 'done',
    recordedAt: '2026-12-20T11:00:00+09:00',
    actualMinutes: 60,
  },
  {
    id: 'hdc-rec-6',
    cardId: 'hdc-demo-6',
    result: 'not_done',
    recordedAt: '2026-12-18T09:10:00+09:00',
  },
];

const DEMO_ITEM_TAGS = new Map<string, readonly string[]>([
  ['hdc-demo-1', ['#백엔드', '#개발', '#api']],
  ['hdc-demo-2', ['#리액트', '#개발', '#프론트엔드']],
  ['hdc-demo-3', ['#데이터베이스', '#백엔드', '#개발']],
  ['hdc-demo-4', ['#리액트', '#개발', '#프론트엔드']],
  ['hdc-demo-5', ['#백엔드', '#개발']],
  ['hdc-demo-6', ['#리액트', '#개발']],
]);

const BASELINE_OFF_CONFIG: HdcTestConfig = {
  ...DEFAULT_HDC_TEST_CONFIG,
  enabled: false,
};

export interface HdcTestModePanelProps {
  semanticLinkCount: number;
  clusterCount: number;
  telemetry: HdcSimilarityTelemetry | null;
  prototypeModel: OnlineHdcPrototypeModel | null;
  tagSimilarity: (a: string, b: string) => number;
  corpusFreq: ReadonlyMap<string, number>;
  executionRecords: readonly ExecutionRecord[];
  tasks: readonly Card[];
  itemTagsById: ReadonlyMap<string, readonly string[]>;
}

/**
 * 해시태그 연결망 화면 안에서 HDC 알고리즘(하이브리드 / 순수 HDC)을 항목별로 켜고 끄며
 * 단어 분리, 해시태그 추출, 연결망 유사도, 골든 시간 추천 결과를 실시간 비교하는 테스트 패널이에요.
 */
export function HdcTestModePanel({
  semanticLinkCount,
  clusterCount,
  telemetry,
  prototypeModel,
  tagSimilarity,
  corpusFreq,
  executionRecords,
  tasks,
  itemTagsById,
}: HdcTestModePanelProps) {
  const config = useHdcTestConfig();
  const [expanded, setExpanded] = useState(false);
  const [sampleText, setSampleText] = useState(DEFAULT_SAMPLE_SENTENCE);
  const [openedAt] = useState(() => Date.now());

  const activeFeatureCount = FEATURE_ROWS.filter((row) =>
    isHdcFeatureActive(config, row.key),
  ).length;
  const activeModeLabel =
    MODE_LABELS.find((item) => item.key === config.mode)?.label ?? MODE_LABELS[0].label;

  const summaryStatusText = !config.enabled
    ? '꺼짐 (기존 알고리즘)'
    : `${config.mode === 'pure-hdc' ? '순수 HDC' : '하이브리드 HDC'} (${activeFeatureCount}/4 활성)`;

  // 실시간 A/B 추출 비교: 기존 규칙 방식 vs 현재 선택된 HDC 항목 조합
  const preview = useMemo(() => {
    if (!expanded) return null;
    const text = sampleText.trim() || DEFAULT_SAMPLE_SENTENCE;

    const baselineTags = extractAutoHashtags(text, {
      level: 3,
      maxTags: 4,
      corpusFreq,
      hdcConfig: BASELINE_OFF_CONFIG,
    });
    const currentTags = extractAutoHashtags(text, {
      level: 3,
      maxTags: 4,
      corpusFreq,
      hdcConfig: config,
      hdcPrototypeModel: prototypeModel ?? undefined,
    });

    const hasRealHistory = executionRecords.filter((r) => r.result !== 'unknown').length >= 2;
    const activeRecords = hasRealHistory ? executionRecords : DEMO_RECORDS;
    const activeTasks = hasRealHistory ? tasks : DEMO_TASKS;
    const activeTagMap = hasRealHistory ? itemTagsById : DEMO_ITEM_TAGS;
    const nowRef = hasRealHistory ? openedAt : DEMO_NOW_MS;

    const baseGolden = computeChronotypeProfile(activeRecords, activeTasks, {
      targetTags: baselineTags,
      itemTagsById: activeTagMap,
      now: nowRef,
      hdcConfig: BASELINE_OFF_CONFIG,
    });
    const currentGolden = computeChronotypeProfile(activeRecords, activeTasks, {
      targetTags: currentTags,
      itemTagsById: activeTagMap,
      tagSimilarity: isHdcFeatureActive(config, 'goldenHour') ? tagSimilarity : undefined,
      now: nowRef,
      hdcConfig: config,
    });

    // 512바이트(4096비트) 단일 중첩 초벡터 압축·복원 검증
    const bundleHv = encodeSuperposedTagSetBsc4096(currentTags);
    const codebook = [...new Set([...currentTags, ...baselineTags, ...corpusFreq.keys()])];
    const decoded = decodeSuperposedTagSetBsc4096(bundleHv, codebook, {
      topK: Math.max(1, currentTags.length),
      minResonance: 0.08,
    });
    const recoveredCount = currentTags.filter((tag) => decoded.some((d) => d.tag === tag)).length;

    return {
      baselineTags,
      currentTags,
      hasRealHistory,
      baseGolden,
      currentGolden,
      bundleRecovered: recoveredCount,
      bundleTotal: currentTags.length,
    };
  }, [
    config,
    corpusFreq,
    executionRecords,
    expanded,
    itemTagsById,
    openedAt,
    prototypeModel,
    sampleText,
    tagSimilarity,
    tasks,
  ]);

  const formatHourHalf = (hour: number): string => {
    const totalMinutes = Math.round(hour * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return mm > 0
      ? `${String(hh).padStart(2, '0')}시 ${String(mm).padStart(2, '0')}분`
      : `${String(hh).padStart(2, '0')}시`;
  };

  const formatGoldenSummary = (
    profile: ReturnType<typeof computeChronotypeProfile>,
    useHdcHour: boolean,
  ): string => {
    if (useHdcHour && profile.hdcTransfer?.active && profile.hdcTransfer.bestHour !== undefined) {
      const transferLabel =
        profile.hdcTransfer.matchedTransferTags.length > 0
          ? ` (전이: ${profile.hdcTransfer.matchedTransferTags.slice(0, 2).join(', ')})`
          : '';
      if (
        profile.hdcTransfer.bestWeekdayHour !== undefined &&
        profile.hdcTransfer.bestWeekendHour !== undefined
      ) {
        return `평일 ${formatHourHalf(profile.hdcTransfer.bestWeekdayHour)}, 주말 ${formatHourHalf(profile.hdcTransfer.bestWeekendHour)}${transferLabel}`;
      }
      return `${formatHourHalf(profile.hdcTransfer.bestHour)} 추천${transferLabel}`;
    }
    if (profile.bestBucket) {
      return `${TIME_BUCKET_LABEL[profile.bestBucket.bucket]} (${profile.bestBucket.ratePercent}%)`;
    }
    return '추천 데이터 부족';
  };

  return (
    <View
      className={`rounded-xl border ${
        config.enabled ? 'border-ai/40 bg-ai-soft/30' : 'border-border bg-card'
      }`}
    >
      {/* 상단 접힘/펼침 헤더 및 마스터 상태 배지 */}
      <View className="flex-row items-center justify-between gap-2 px-3.5 py-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel="HDC 테스트 모드 패널 열기 또는 닫기"
          onPress={() => setExpanded((prev) => !prev)}
          className="flex-1 flex-row items-center gap-2 py-0.5"
        >
          <View
            className={`h-7 w-7 items-center justify-center rounded-full ${
              config.enabled ? 'bg-ai-soft' : 'bg-muted'
            }`}
          >
            <Icon
              as={FlaskConicalIcon}
              size={14}
              className={config.enabled ? 'text-ai' : 'text-muted-foreground'}
            />
          </View>
          <View className="flex-1 gap-0.5">
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Text className="text-xs font-bold text-foreground">HDC 테스트 모드</Text>
              <View
                className={`rounded-full px-2 py-0.5 ${
                  config.enabled ? 'bg-primary-soft' : 'bg-muted'
                }`}
              >
                <Text
                  className={`text-[10px] font-bold ${
                    config.enabled ? 'text-primary-soft-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {summaryStatusText}
                </Text>
              </View>
            </View>
            <Text className="text-[11px] text-muted-foreground" numberOfLines={1}>
              단어 분리, 해시태그 추출, 유사도 연결망, 골든 시간 추천 항목별 ON/OFF
            </Text>
          </View>
          <Icon
            as={expanded ? ChevronUpIcon : ChevronDownIcon}
            size={16}
            className="text-muted-foreground"
          />
        </Pressable>

        <View className="pl-1">
          <Switch
            checked={config.enabled}
            onCheckedChange={(checked) => {
              setHdcMasterEnabled(checked);
              if (checked) setExpanded(true);
            }}
            accessibilityLabel="HDC 테스트 모드 마스터 스위치"
          />
        </View>
      </View>

      {expanded ? (
        <View className="gap-3 border-t border-border/80 px-3.5 pb-3.5 pt-3">
          {/* 알고리즘 방식 선택: 하이브리드 vs 순수 HDC */}
          <View className="gap-1.5">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-bold text-foreground">알고리즘 방식</Text>
              <Text className="text-[11px] text-muted-foreground">
                {config.enabled ? '실시간 그래프와 추천에 반영 중' : '마스터 스위치를 켜면 적용돼요'}
              </Text>
            </View>
            <SegmentTabs
              items={MODE_LABELS.map((item) => item.label)}
              active={activeModeLabel}
              onChange={(label) => {
                const found = MODE_LABELS.find((item) => item.label === label);
                if (found) setHdcAlgorithmMode(found.key);
              }}
            />
            <Text className="text-[11px] leading-4 text-muted-foreground">
              {config.mode === 'hybrid'
                ? '뉴로심볼릭 하이브리드: 고정 자모 원자 VSA, DotHash, IDF RRI, ConfCentr OnlineHD, LSH HD-RAG, 조건부 FHRR를 결합해요.'
                : '순수 네이티브 HDC: 유의어 사전과 신경망 없이 자모 원자 VSA, DotHash, IDF RRI, ConfCentr, 조건부 FHRR만 비교해요.'}
            </Text>
          </View>

          {/* 4개 항목별 독립 토글 스위치 */}
          <View className="gap-2 rounded-lg border border-border bg-background/85 p-3">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-bold text-foreground">항목별 HDC 적용 스위치</Text>
              <View className="flex-row items-center gap-1.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="모든 HDC 항목 켜기"
                  onPress={() =>
                    setHdcTestConfig({
                      enabled: true,
                      wordSplit: true,
                      hashtagExtract: true,
                      similarityGraph: true,
                      goldenHour: true,
                    })
                  }
                  className="rounded-full bg-muted px-2 py-0.5 active:opacity-80"
                >
                  <Text className="text-[10px] font-semibold text-foreground">전체 켜기</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="모든 HDC 항목 끄기"
                  onPress={() =>
                    setHdcTestConfig({
                      wordSplit: false,
                      hashtagExtract: false,
                      similarityGraph: false,
                      goldenHour: false,
                    })
                  }
                  className="rounded-full bg-muted px-2 py-0.5 active:opacity-80"
                >
                  <Text className="text-[10px] font-semibold text-muted-foreground">
                    전체 끄기
                  </Text>
                </Pressable>
              </View>
            </View>

            {FEATURE_ROWS.map((row, idx) => {
              const checked = config[row.key];
              const active = isHdcFeatureActive(config, row.key);
              return (
                <View key={row.key}>
                  {idx > 0 ? <View className="my-1.5 h-px bg-border/60" /> : null}
                  <View className="flex-row items-center justify-between gap-3 py-0.5">
                    <View className="flex-1 gap-0.5">
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text className="text-xs font-semibold text-foreground">{row.title}</Text>
                        <View
                          className={`rounded-full px-1.5 py-0.5 ${
                            active ? 'bg-primary-soft' : 'bg-muted'
                          }`}
                        >
                          <Text
                            className={`text-[10px] font-bold ${
                              active ? 'text-primary-soft-foreground' : 'text-muted-foreground'
                            }`}
                          >
                            {active ? 'ON' : 'OFF'}
                          </Text>
                        </View>
                      </View>
                      <Text className="text-[11px] leading-4 text-muted-foreground">
                        {row.description}
                      </Text>
                    </View>
                    <Switch
                      checked={checked}
                      disabled={!config.enabled}
                      onCheckedChange={(val) => setHdcFeatureEnabled(row.key, val)}
                      accessibilityLabel={`${row.title} HDC 적용 스위치`}
                    />
                  </View>
                </View>
              );
            })}
          </View>

          {/* 실시간 엔진 상태 및 리소스 요약 */}
          <View className="flex-row flex-wrap gap-1.5">
            {[
              [
                '유사도 엔진',
                isHdcFeatureActive(config, 'similarityGraph')
                  ? config.mode === 'pure-hdc'
                    ? '순수 HDC'
                    : '뉴로심볼릭'
                  : '기존 규칙',
              ],
              ['의미 연결', `${semanticLinkCount}개`],
              ['군집', `${clusterCount}개`],
              ['원자 메모리', telemetry ? `${telemetry.atomicItemCount}개` : '0개'],
              ['벡터 메모리', telemetry ? `${telemetry.estimatedMemoryKb}KB` : '0KB'],
              ['연산', telemetry ? `${telemetry.buildMs}ms` : '0ms'],
              ['프로토타입', telemetry ? `${telemetry.prototypeCount}개` : '0개'],
              ['LSH 투영', telemetry ? `${telemetry.lshVectorCount}개` : '0개'],
            ].map(([label, value]) => (
              <View
                key={label}
                className="flex-row items-center gap-1 rounded-full border border-border/70 bg-background px-2.5 py-1"
              >
                <Text className="text-[10px] text-muted-foreground">{label}</Text>
                <Text className="text-[10px] font-bold text-foreground">{value}</Text>
              </View>
            ))}
          </View>

          {/* 실시간 A/B 문장 테스트 & 골든아워 전이 비교 */}
          {preview ? (
            <View className="gap-2 rounded-lg border border-border bg-background/85 p-3">
              <View className="flex-row items-center gap-1.5">
                <Icon as={SparklesIcon} size={13} className="text-ai" />
                <Text className="text-xs font-bold text-foreground">
                  실시간 A/B 비교 미리보기
                </Text>
              </View>
              <Input
                accessibilityLabel="HDC 테스트 비교 문장 입력"
                value={sampleText}
                onChangeText={setSampleText}
                placeholder="오타나 새 일정 제목을 입력해 비교해 보세요"
                autoCapitalize="none"
                autoCorrect={false}
                className="h-9 text-xs"
              />
              <View className="gap-1.5">
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Text className="w-16 text-[11px] font-semibold text-muted-foreground">
                    기존 추출
                  </Text>
                  {preview.baselineTags.length > 0 ? (
                    preview.baselineTags.map((tag) => (
                      <View key={`base:${tag}`} className="rounded-full bg-muted px-2 py-0.5">
                        <Text className="text-[11px] text-muted-foreground">{tag}</Text>
                      </View>
                    ))
                  ) : (
                    <Text className="text-[11px] text-muted-foreground">추출 없음</Text>
                  )}
                </View>

                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Text className="w-16 text-[11px] font-semibold text-ai">현재 설정</Text>
                  {preview.currentTags.length > 0 ? (
                    preview.currentTags.map((tag) => {
                      const isNew = !preview.baselineTags.includes(tag);
                      return (
                        <View
                          key={`cur:${tag}`}
                          className={`rounded-full px-2 py-0.5 ${
                            isNew ? 'bg-primary-soft' : 'bg-muted'
                          }`}
                        >
                          <Text
                            className={`text-[11px] font-semibold ${
                              isNew ? 'text-primary-soft-foreground' : 'text-foreground'
                            }`}
                          >
                            {tag}
                          </Text>
                        </View>
                      );
                    })
                  ) : (
                    <Text className="text-[11px] text-muted-foreground">추출 없음</Text>
                  )}
                </View>
              </View>

              <View className="gap-1 border-t border-border/60 pt-2">
                <Text className="text-[11px] font-semibold text-foreground">
                  골든 시간 추천 비교 ({preview.hasRealHistory ? '내 수행 기록 기준' : '샘플 수행 기록 기준'})
                </Text>
                <Text className="text-[11px] text-muted-foreground">
                  기존 추천: {formatGoldenSummary(preview.baseGolden, false)}
                </Text>
                <Text className="text-[11px] font-semibold text-ai">
                  현재 설정:{' '}
                  {formatGoldenSummary(
                    preview.currentGolden,
                    isHdcFeatureActive(config, 'goldenHour'),
                  )}
                </Text>
                {preview.bundleTotal > 0 ? (
                  <Text className="text-[10px] text-muted-foreground">
                    512B 4096비트 다중 태그 중첩 번들 복원: {preview.bundleRecovered}/{preview.bundleTotal}개
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}

          <View className="flex-row items-center justify-end">
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                resetHdcTestConfig();
                setSampleText(DEFAULT_SAMPLE_SENTENCE);
              }}
            >
              <Icon as={RotateCcwIcon} size={13} className="text-muted-foreground" />
              <Text>기본값 복원</Text>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
