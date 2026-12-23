import { AiError } from '@noteapp/ai-client';

import { canUseTeamAi, teamAi } from '@/lib/team-ai';

import {
  buildClusterNamingPayload,
  type ClusterNamingPayloadItem,
  type DocumentClusterGroup,
  sanitizeClusterLabel,
} from './documentClustering';

// Tier-2 선택적 ClusterLLM 한글 클러스터 네이밍이에요.
// 본문 원문은 서버로 보내지 않고 군집당 상위 5개 c-TF-IDF 키워드와 대표 제목 1개(<=100토큰)만 전송해요.
// 결과는 제안으로만 반환하며, 사용자가 화면에서 확인 버튼을 눌러야 군집 이름에 반영돼요.

const SCHEMA = {
  type: 'object',
  properties: {
    names: {
      type: 'array',
      description: '각 군집의 짧은 한국어 주제 이름 목록',
      items: {
        type: 'object',
        properties: {
          clusterId: { type: 'string', description: '받은 clusterId 그대로' },
          name: {
            type: 'string',
            description: '짧은 한국어 주제 이름, 2~16자, 이모지나 가운뎃점이나 줄표 금지',
          },
        },
        required: ['clusterId', 'name'],
        additionalProperties: false,
      },
    },
  },
  required: ['names'],
  additionalProperties: false,
};

const SYSTEM = [
  '너는 개인 노트 앱의 문서 묶음에 짧은 한국어 주제 이름을 지어줘.',
  '받은 clusterId마다 핵심 키워드와 대표 제목을 보고 가장 자연스러운 한국어 명사구 이름 1개를 정해.',
  '규칙:',
  '- 이름은 2자 이상 16자 이내로 간결하게 써.',
  '- 없는 사실을 지어내지 말고 주어진 키워드와 대표 제목 범위에서만 이름을 만들어.',
  '- 가운뎃점, 줄표, 화살표, 이모지, 해시태그 기호는 쓰지 마. 필요하면 쉼표나 공백만 써.',
].join('\n');

export { sanitizeClusterLabel };
export const canNameDocumentClustersWithAi = canUseTeamAi;

function formatPrompt(items: readonly ClusterNamingPayloadItem[]): string {
  const lines = items.map(
    (item) =>
      `- clusterId=${item.clusterId} 문서수=${item.docCount} 키워드=[${item.keywords.join(', ')}] 대표제목="${item.medoidTitle}"`,
  );
  return ['다음 문서 군집에 자연스러운 한국어 주제 이름을 지어 주세요:', ...lines].join('\n');
}

/**
 * 군집별 상위 5개 c-TF-IDF 키워드와 대표 제목 1개만으로 한국어 군집 이름 제안을 받아와요.
 */
export async function suggestDocumentClusterNamesWithAi(
  clusters: readonly DocumentClusterGroup[],
): Promise<Record<string, string>> {
  const payload = buildClusterNamingPayload(clusters);
  if (payload.length === 0) return {};

  const allowedIds = new Set(payload.map((item) => item.clusterId));
  const answer = await teamAi.complete({
    system: SYSTEM,
    prompt: formatPrompt(payload),
    json: SCHEMA,
    maxTokens: 1200,
  });

  let parsed: { names?: { clusterId?: string; name?: string }[] };
  try {
    parsed = JSON.parse(answer) as typeof parsed;
  } catch {
    throw new AiError('AI 군집 이름 제안을 읽지 못했어요. 다시 시도해 주세요.');
  }

  const out: Record<string, string> = {};
  for (const entry of parsed.names ?? []) {
    if (!entry.clusterId || !allowedIds.has(entry.clusterId) || typeof entry.name !== 'string') {
      continue;
    }
    const clean = sanitizeClusterLabel(entry.name);
    if (clean.length >= 2) {
      out[entry.clusterId] = clean;
    }
  }
  return out;
}
