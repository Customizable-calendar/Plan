import { type AiProvider, createProvider } from '@noteapp/ai-client';
import type { Document, Template } from '@noteapp/shared';

import { listSessions, putDocument, putSession } from '@/lib/documents';
import { getAiKey } from '@/lib/secrets';
import { canUseTeamAi, teamAi } from '@/lib/team-ai';

import { fakeProvider } from './fake';

export interface ResolvedDraftProvider {
  provider: AiProvider;
  sourceLabel: string;
  live: boolean;
}

// 초안을 만들 AI를 여기서만 골라요. 화면은 resolveProvider() / getProvider()만 불러요.
// 우선순위: 기기에 저장한 사용자 AI 키(Claude -> Gemini) -> 로그인한 팀 AI -> 예시 미리보기 폴백
export async function resolveProvider(): Promise<ResolvedDraftProvider> {
  try {
    const claudeKey = await getAiKey('claude');
    if (claudeKey?.trim()) {
      return {
        provider: createProvider('claude', claudeKey.trim()),
        sourceLabel: 'Claude',
        live: true,
      };
    }

    const geminiKey = await getAiKey('gemini');
    if (geminiKey?.trim()) {
      return {
        provider: createProvider('gemini', geminiKey.trim()),
        sourceLabel: 'Gemini',
        live: true,
      };
    }
  } catch {
    // 보안 저장소를 읽지 못하면 아래 팀 AI나 예시 모드로 이어가요.
  }

  if (await canUseTeamAi()) {
    return {
      provider: teamAi,
      sourceLabel: '팀 AI',
      live: true,
    };
  }

  return {
    provider: fakeProvider,
    sourceLabel: '예시 미리보기',
    live: false,
  };
}

export async function getProvider(): Promise<AiProvider> {
  const { provider } = await resolveProvider();
  return provider;
}

/** 생성한 초안을 실제 문서(Document)로 저장하고 같은 양식의 세션에도 연결해요. */
export async function saveDraftDocument(
  template: Template,
  body: string,
  cardIds: string[],
  /** AI가 제목 칸에 쓴 제목. 없으면 "양식 이름 월/일"이에요. */
  draftTitle?: string,
): Promise<Document> {
  const now = new Date();
  const iso = now.toISOString();
  const title = draftTitle?.trim() || `${template.name} ${now.getMonth() + 1}/${now.getDate()}`;

  const saved = await putDocument({
    id: `draft-${now.getTime()}`,
    templateId: template.id,
    title,
    body: body.trim(),
    cardIds,
    createdAt: iso,
    updatedAt: iso,
  });

  const existing = (await listSessions()).find((s) => s.templateId === template.id);
  await putSession(
    existing
      ? { ...existing, lastDocumentId: saved.id, updatedAt: iso }
      : {
          id: `session-${template.id}`,
          templateId: template.id,
          title: template.name,
          lastDocumentId: saved.id,
          createdAt: iso,
          updatedAt: iso,
        },
  );

  return saved;
}
