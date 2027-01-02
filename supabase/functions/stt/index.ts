// 클라우드 받아쓰기(B): 폰이 녹음 조각(16kHz 모노 WAV, base64)을 보내면 팀 Gemini 키로 받아써요.
// - 폰 받아쓰기로 먼저 결과를 보여 준 뒤, 켜 둔 사람만 이걸로 더 정확하게 다시 받아써요(2단계).
// - 로그인한 팀원(my_team_role())만 써요. 조각 하나가 팀 AI 하루 한도(ai 함수와 같은 AI_DAILY_LIMIT) 1번이에요.
// - 소리와 받아쓴 글은 저장하지 않아요. Gemini로 보내고 답만 돌려줘요.
// - 키는 Supabase secret GEMINI_API_KEY예요(docs/deploy.md). 모델은 STT_MODEL로 바꿀 수 있어요.
// 앱 쪽은 apps/mobile/features/stt/cloud.ts예요.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const MODEL = Deno.env.get('STT_MODEL') ?? 'gemini-3.6-flash';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? '100');
/** 조각 하나 최대 길이(base64 글자 수). Gemini 인라인 한도(20MB)보다 작게, 약 5분 반. */
const MAX_AUDIO_CHARS = 14_000_000;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}
const fail = (status: number, error: string) => reply(status, { error });

interface Body {
  /** WAV 파일 base64 */
  audio?: string;
  /** 조각 길이(ms). 시각을 이 안으로 맞춰요. */
  durationMs?: number;
  /** 내 단어(고유명사·전문용어) */
  words?: string[];
  /** 앞 조각 끝부분 글. 이어지는 말을 자연스럽게 받아써요. */
  previous?: string;
}

interface Segment {
  start: number;
  end: number;
  text: string;
}

const SCHEMA = {
  type: 'object',
  properties: {
    segments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number', description: '이 말이 시작한 시각(초, 소리 처음부터)' },
          end: { type: 'number', description: '이 말이 끝난 시각(초)' },
          text: { type: 'string' },
        },
        required: ['start', 'end', 'text'],
      },
    },
  },
  required: ['segments'],
};

function promptOf(body: Body): string {
  const lines = [
    '이 녹음을 들리는 그대로 받아써 주세요.',
    '- 한국어는 한글로, 섞어 말한 영어 낱말(React, GitHub, API 등)은 영어 철자로 적어요.',
    '- 말을 고치거나 요약하지 말고, 맞춤법과 띄어쓰기, 문장 부호만 자연스럽게 붙여요.',
    '- 한두 문장씩 나눠서 segments에 넣고, 시작과 끝 시각은 소리 처음부터 초로 적어요.',
    '- 말소리가 없거나 알아들을 수 없으면 지어내지 말고 segments를 비워요.',
  ];
  const words = (body.words ?? []).filter((w) => typeof w === 'string' && w.trim()).slice(0, 80);
  if (words.length > 0) lines.push(`- 자주 나오는 낱말(이 철자로 적어요): ${words.join(', ')}`);
  if (body.previous?.trim())
    lines.push(`- 바로 앞에서 한 말(이어지는 말이에요, 다시 적지 마세요): ${body.previous.trim()}`);
  return lines.join('\n');
}

/** 시각을 조각 안으로 맞추고 순서대로 세워요. 시각이 이상하면 글 길이로 나눠요. */
function tidy(
  raw: Segment[],
  durationMs: number,
): { startMs: number; endMs: number; text: string }[] {
  const items = raw
    .filter((s) => s && typeof s.text === 'string' && s.text.trim())
    .map((s) => ({
      start: Number(s.start) * 1000,
      end: Number(s.end) * 1000,
      text: s.text.trim(),
    }));
  if (items.length === 0) return [];
  const sane = items.every(
    (s, i) =>
      Number.isFinite(s.start) &&
      Number.isFinite(s.end) &&
      s.start >= 0 &&
      s.end >= s.start &&
      s.start <= durationMs + 2000 &&
      (i === 0 || s.start >= items[i - 1]!.start),
  );
  if (!sane) {
    const total = items.reduce((n, s) => n + s.text.length, 0);
    let at = 0;
    return items.map((s) => {
      const startMs = Math.round((at / total) * durationMs);
      at += s.text.length;
      return { startMs, endMs: Math.round((at / total) * durationMs), text: s.text };
    });
  }
  return items.map((s) => ({
    startMs: Math.round(Math.min(s.start, durationMs)),
    endMs: Math.round(Math.min(Math.max(s.end, s.start), durationMs)),
    text: s.text,
  }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail(405, 'POST로 불러 주세요.');

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) return fail(503, '서버에 클라우드 받아쓰기 키가 아직 없어요.');

  const url = Deno.env.get('SUPABASE_URL')!;
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await asUser.auth.getUser();
  if (!auth.user) return fail(401, '로그인해야 클라우드 받아쓰기를 쓸 수 있어요.');
  const { data: role } = await asUser.rpc('my_team_role');
  if (!role) return fail(403, '팀원만 클라우드 받아쓰기를 쓸 수 있어요.');

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return fail(400, '요청을 읽지 못했어요.');
  }
  if (!body.audio || typeof body.audio !== 'string') return fail(400, '소리가 없어요.');
  if (body.audio.length > MAX_AUDIO_CHARS) return fail(413, '조각이 너무 길어요.');
  const durationMs = Math.max(0, Number(body.durationMs) || 0);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: allowed, error: quotaError } = await admin.rpc('ai_take_request', {
    p_user: auth.user.id,
    p_limit: DAILY_LIMIT,
  });
  if (quotaError) return fail(500, '사용량을 확인하지 못했어요.');
  if (!allowed) return fail(429, `오늘 팀 AI를 ${DAILY_LIMIT}번 다 썼어요. 내일 다시 써 주세요.`);

  let res: Response;
  try {
    res = await fetch(`${GEMINI_URL}/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'audio/wav', data: body.audio } },
              { text: promptOf(body) },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseJsonSchema: SCHEMA,
        },
      }),
    });
  } catch {
    return fail(502, '클라우드 받아쓰기 서버에 연결하지 못했어요.');
  }
  const data = (await res.json().catch(() => ({}))) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 429) return fail(429, '요청이 많아요. 잠시 뒤에 다시 해 주세요.');
    if (res.status === 400 && /api key/i.test(data.error?.message ?? ''))
      return fail(503, '서버의 클라우드 받아쓰기 키가 맞지 않아요.');
    return fail(502, `클라우드 받아쓰기 오류 (${res.status})`);
  }
  await admin.rpc('ai_add_tokens', {
    p_user: auth.user.id,
    p_input: data.usageMetadata?.promptTokenCount ?? 0,
    p_output: data.usageMetadata?.candidatesTokenCount ?? 0,
  });
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  let parsed: { segments?: Segment[] };
  try {
    parsed = JSON.parse(text || '{}') as { segments?: Segment[] };
  } catch {
    return fail(502, '클라우드 받아쓰기 답을 읽지 못했어요.');
  }
  return reply(200, { segments: tidy(parsed.segments ?? [], durationMs) });
});
