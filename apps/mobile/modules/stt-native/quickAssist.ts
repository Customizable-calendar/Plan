// Android 전원(측면) 버튼 길게 누르기(디지털 어시스턴트) 동작 타입과 빠른 메모 대기열 파서예요.
// React Native 런타임에 의존하지 않는 순수 TS 모듈이라 Node 테스트로 직접 검증해요.

/** 전원 버튼 길게 누르기 시 실행할 동작 */
export type AssistAction = 'overlay' | 'record' | 'memo';

/** 홈 화면·다른 앱 위 오버레이에서 저장해 둔 빠른 메모 항목 */
export interface PendingQuickMemo {
  id: string;
  text: string;
  createdAt: string;
}

export interface AssistActionOption {
  value: AssistAction;
  label: string;
  description: string;
}

export const ASSIST_ACTION_OPTIONS: readonly AssistActionOption[] = [
  {
    value: 'overlay',
    label: '오버레이 패널',
    description: '홈 화면이나 다른 앱 위에 빠른 메모와 바로 녹음 카드를 띄워요',
  },
  {
    value: 'record',
    label: '바로 녹음',
    description: '전원 버튼을 길게 누르면 바로 받아쓰기 녹음을 시작해요',
  },
  {
    value: 'memo',
    label: '막쓰기 화면',
    description: '전원 버튼을 길게 누르면 막쓰기 입력 칸을 바로 열어요',
  },
];

const VALID_ACTIONS = new Set<string>(['overlay', 'record', 'memo']);

/** 알 수 없는 값이 들어와도 안전한 기본값('overlay')으로 보정해요. */
export function normalizeAssistAction(raw: unknown): AssistAction {
  return typeof raw === 'string' && VALID_ACTIONS.has(raw) ? (raw as AssistAction) : 'overlay';
}

/** 바로 앱 화면으로 이동하는 동작일 때 열 딥링크를 돌려줘요. */
export function resolveAssistDeepLink(action: AssistAction): string {
  return action === 'record' ? 'noteapp://stt?start=1' : 'noteapp://cards?focus=memo';
}

/**
 * 네이티브 대기열 JSON 문자열을 안전하게 파싱해 유효한 빠른 메모 목록만 돌려줘요.
 * 깨진 JSON, 빈 문자열, 중복 id는 걸러내고 저장 순서를 유지해요.
 */
export function parsePendingQuickMemos(rawJson: string | null | undefined): PendingQuickMemo[] {
  if (!rawJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const seen = new Set<string>();
  const out: PendingQuickMemo[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const text = typeof rec.text === 'string' ? rec.text.trim() : '';
    const createdAt =
      typeof rec.createdAt === 'string' && rec.createdAt.trim()
        ? rec.createdAt.trim()
        : new Date().toISOString();
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text, createdAt });
  }
  return out;
}
