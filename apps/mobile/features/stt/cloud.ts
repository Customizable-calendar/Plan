// 클라우드 받아쓰기. (담당: B)
// 폰 받아쓰기로 결과를 먼저 보여 준 뒤, 남겨 둔 녹음을 팀 서버(Edge Function `stt`, 팀 Gemini 키)로 보내
// 더 정확하게 다시 받아써요. 켜 둔 사람만 쓰고, 이때만 소리가 기기 밖으로 나가요(docs/decisions/0006).
// 녹음을 약 4분 조각으로 잘라(조용한 곳에서) 차례로 보내요. 앞 조각 끝 글을 같이 보내 이어지게 해요.
import { type DomainGlossaryId, promptTermsForDomains } from '@noteapp/extractor';
import { FileMode } from 'expo-file-system';

import { getSupabase } from '@/lib/supabase';

import { BYTES_PER_SECOND, rmsOf, SILENT_RMS } from './chunker';
import type { SttResult, SttSegment, TranscribeJob } from './engine';
import { spellingOf } from './english';
import { SttError } from './errors';
import { createTempWavFile, type Recording, WAV_HEADER_BYTES, wavHeader } from './recordings';

/** 클라우드 받아쓰기 오류. 화면에 그대로 보여 줘요. */
export class CloudSttError extends SttError {}

/** 결과의 modelId 자리에 넣는 값 */
export const CLOUD_MODEL_ID = 'cloud' as const;
export const CLOUD_LABEL = '클라우드(Gemini)';

/** 조각 길이: 4분. 서버 한도(약 5분 반) 안이에요. */
const PIECE_BYTES = 4 * 60 * BYTES_PER_SECOND;
/** 조각 끝 15초 안에서 가장 조용한 곳을 찾아 잘라요. */
const CUT_SEARCH_BYTES = 15 * BYTES_PER_SECOND;
const CUT_WINDOW_BYTES = Math.round(0.2 * BYTES_PER_SECOND) & ~1;
/** 앞 조각 끝 글은 이만큼만 보내요. */
const PREVIOUS_CHARS = 200;

interface Answer {
  segments?: SttSegment[];
  error?: string;
}

/** pcm 끝 CUT_SEARCH_BYTES 안에서 가장 조용한 0.2초의 끝(바이트, 짝수). */
export function quietCut(pcm: Uint8Array): number {
  const from = Math.max(0, pcm.length - CUT_SEARCH_BYTES);
  let best = pcm.length;
  let bestRms = Infinity;
  for (let at = from; at + CUT_WINDOW_BYTES <= pcm.length; at += CUT_WINDOW_BYTES) {
    const rms = rmsOf(pcm.subarray(at, at + CUT_WINDOW_BYTES));
    if (rms < bestRms) {
      bestRms = rms;
      best = at + CUT_WINDOW_BYTES;
    }
  }
  return best & ~1;
}

/** 0.5초씩 봐서 말소리가 조금이라도 있으면 true */
function audible(pcm: Uint8Array): boolean {
  const step = (BYTES_PER_SECOND / 2) & ~1;
  for (let at = 0; at < pcm.length; at += step) {
    if (rmsOf(pcm.subarray(at, Math.min(pcm.length, at + step))) >= SILENT_RMS) return true;
  }
  return false;
}

async function messageOf(error: unknown): Promise<string> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try {
      const body = (await context.json()) as Answer;
      if (body.error) return body.error;
    } catch {
      // 본문이 JSON이 아니면 아래 기본 문구
    }
  }
  return '클라우드 받아쓰기를 부르지 못했어요. 인터넷과 로그인을 확인해 주세요.';
}

async function sendPiece(
  pcm: Uint8Array,
  words: string[],
  previous: string,
): Promise<SttSegment[]> {
  const file = createTempWavFile('cloud');
  try {
    const handle = file.open(FileMode.ReadWrite);
    try {
      handle.writeBytesSync(wavHeader(pcm.length));
      handle.writeBytesSync(pcm);
    } finally {
      handle.close();
    }
    const audio = await file.base64();
    const { data, error } = await getSupabase().functions.invoke<Answer>('stt', {
      body: {
        audio,
        durationMs: Math.round((pcm.length / BYTES_PER_SECOND) * 1000),
        words,
        previous,
      },
    });
    if (error) throw new CloudSttError(await messageOf(error));
    if (!data?.segments)
      throw new CloudSttError(data?.error ?? '클라우드 받아쓰기 답이 비어 있어요.');
    return data.segments;
  } finally {
    if (file.exists) file.delete();
  }
}

/** 남겨 둔 녹음을 클라우드로 처음부터 다시 받아써요. 실패하면 SttError로 끝나요. 결과에 recordingId는 없어요. */
export function cloudTranscribeJob(
  recording: Recording,
  onProgress?: (ratio: number) => void,
  options: { words?: string[]; domains?: DomainGlossaryId[] } = {},
): TranscribeJob {
  let cancelled = false;
  const words = [
    ...new Set([
      ...(options.words ?? []).map(spellingOf),
      ...promptTermsForDomains(options.domains ?? []),
    ]),
  ].slice(0, 80);

  const promise = (async (): Promise<SttResult | null> => {
    const total = Math.max(0, recording.file.size - WAV_HEADER_BYTES) & ~1;
    const segments: SttSegment[] = [];
    const handle = recording.file.open(FileMode.ReadOnly);
    try {
      let at = 0;
      onProgress?.(0);
      while (at < total) {
        if (cancelled) return null;
        handle.offset = WAV_HEADER_BYTES + at;
        const read = handle.readBytesSync(Math.min(PIECE_BYTES, total - at));
        if (read.length === 0) break;
        const last = at + read.length >= total;
        const cut = last ? read.length & ~1 : quietCut(read);
        const pcm = read.subarray(0, cut);
        if (audible(pcm)) {
          const previous = segments
            .map((s) => s.text)
            .join(' ')
            .slice(-PREVIOUS_CHARS);
          const found = await sendPiece(pcm, words, previous);
          if (cancelled) return null;
          const offsetMs = Math.round((at / BYTES_PER_SECOND) * 1000);
          for (const s of found) {
            segments.push({
              text: s.text,
              startMs: s.startMs + offsetMs,
              endMs: s.endMs + offsetMs,
            });
          }
        }
        at += Math.max(cut, 2);
        onProgress?.(Math.min(1, at / total));
      }
    } finally {
      handle.close();
    }
    if (segments.length === 0) throw new CloudSttError('클라우드에서 알아들은 말이 없어요.');
    return {
      text: segments.map((s) => s.text).join('\n'),
      segments,
      durationMs: Math.round((total / BYTES_PER_SECOND) * 1000),
      modelId: CLOUD_MODEL_ID,
    };
  })();

  return {
    promise,
    async cancel() {
      cancelled = true;
    },
  };
}
