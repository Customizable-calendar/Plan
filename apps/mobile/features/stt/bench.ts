import { realTimeFactor, scoreTranscript, type TranscriptScore } from '@noteapp/extractor';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { decodeToWav } from '@/modules/stt-native';

import { BYTES_PER_SECOND } from './chunker';
import { transcribeRecordingJob, type TranscribeJob } from './engine';
import type { SttModel } from './models';
import { type Recording, WAV_HEADER_BYTES } from './recordings';

// 받아쓰기 점수판(개발 메뉴). 정답 글이 있는 녹음을 모델·설정별로 받아써서 글자 오류율과 속도를 재요. (담당: B)
// 녹음은 남긴 녹음(recordings)과 섞이지 않게 Documents/stt/bench에 따로 둬요.
// <id>.wav는 16kHz 모노 WAV, <id>.json은 제목과 정답 글이에요.

export interface BenchCase {
  id: string;
  title: string;
  /** 정답 글. 비어 있으면 점수를 못 내서 건너뛰어요. */
  reference: string;
  recording: Recording;
}

interface CaseMeta {
  title: string;
  reference: string;
}

export interface BenchRow extends TranscriptScore {
  caseId: string;
  caseTitle: string;
  modelId: SttModel['id'];
  modelLabel: string;
  denoise: boolean;
  audioMs: number;
  elapsedMs: number;
  /** 받아쓰는 데 든 시간 / 녹음 길이 */
  rtf: number;
  /** 모델을 처음 연 실행이라 여는 시간이 elapsedMs에 들어 있어요. */
  coldStart: boolean;
  text: string;
}

function dir(): Directory {
  const d = new Directory(Paths.document, 'stt', 'bench');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

function readMeta(id: string): CaseMeta {
  const file = new File(dir(), `${id}.json`);
  try {
    const parsed = JSON.parse(file.textSync()) as Partial<CaseMeta>;
    return { title: parsed.title ?? id, reference: parsed.reference ?? '' };
  } catch {
    return { title: id, reference: '' };
  }
}

function writeMeta(id: string, meta: CaseMeta) {
  const file = new File(dir(), `${id}.json`);
  if (!file.exists) file.create();
  file.write(JSON.stringify(meta));
}

/** 점수판 녹음 목록, 먼저 넣은 것부터 */
export function listBenchCases(): BenchCase[] {
  const out: BenchCase[] = [];
  for (const entry of dir().list()) {
    if (!(entry instanceof File) || !entry.name.endsWith('.wav')) continue;
    const id = entry.name.slice(0, -'.wav'.length);
    const dataBytes = Math.max(0, entry.size - WAV_HEADER_BYTES);
    if (dataBytes < BYTES_PER_SECOND / 2) continue;
    const meta = readMeta(id);
    out.push({
      id,
      ...meta,
      recording: {
        id,
        file: entry,
        startedAt: new Date(Number(id) || 0),
        seconds: Math.round(dataBytes / BYTES_PER_SECOND),
      },
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** 음성·동영상 파일을 골라 점수판 녹음으로 넣어요. 고르지 않으면 false */
export async function addBenchCase(): Promise<boolean> {
  const picked = await File.pickFileAsync({ mimeTypes: ['audio/*', 'video/*'] });
  if (picked.canceled) return false;
  const id = String(Date.now());
  const out = new File(dir(), `${id}.wav`);
  try {
    await decodeToWav(picked.result.uri, out.uri);
  } catch (e) {
    if (out.exists) out.delete();
    throw new Error(e instanceof Error && e.message ? e.message : '이 파일은 가져오지 못했어요.');
  }
  const title = picked.result.name.replace(/\.[^.]+$/, '') || id;
  writeMeta(id, { title, reference: '' });
  return true;
}

export function saveBenchCase(id: string, meta: CaseMeta): void {
  writeMeta(id, meta);
}

export function removeBenchCase(id: string): void {
  for (const name of [`${id}.wav`, `${id}.json`]) {
    const file = new File(dir(), name);
    if (file.exists) file.delete();
  }
}

export interface BenchRun {
  promise: Promise<BenchRow[]>;
  cancel(): Promise<void>;
}

/**
 * 녹음 × 모델마다 차례로 받아써서 점수를 매겨요. 정답 글이 없는 녹음은 건너뛰어요.
 * 녹음 받아쓰기(transcribeRecordingJob)를 그대로 써서 앱에서 정밀 보정할 때와 같은 설정이에요.
 */
export function runBench(
  cases: BenchCase[],
  models: SttModel[],
  options: { denoise: boolean },
  onStep: (step: { done: number; total: number; label: string; ratio: number }) => void,
): BenchRun {
  let cancelled = false;
  let job: TranscribeJob | null = null;
  const scored = cases.filter((c) => c.reference.trim() !== '');
  const total = scored.length * models.length;

  const promise = (async () => {
    const rows: BenchRow[] = [];
    for (const model of models) {
      for (const [i, c] of scored.entries()) {
        if (cancelled) return rows;
        const label = `${model.label} · ${c.title}`;
        onStep({ done: rows.length, total, label, ratio: 0 });
        const started = Date.now();
        job = transcribeRecordingJob(
          model,
          c.recording,
          (ratio) => onStep({ done: rows.length, total, label, ratio }),
          { denoise: options.denoise },
        );
        const result = await job.promise;
        job = null;
        if (!result || cancelled) return rows;
        const elapsedMs = Date.now() - started;
        const audioMs = c.recording.seconds * 1000;
        rows.push({
          ...scoreTranscript(c.reference, result.text),
          caseId: c.id,
          caseTitle: c.title,
          modelId: model.id,
          modelLabel: model.label,
          denoise: options.denoise,
          audioMs,
          elapsedMs,
          rtf: realTimeFactor(elapsedMs, audioMs),
          coldStart: i === 0,
          text: result.text,
        });
      }
    }
    onStep({ done: rows.length, total, label: '', ratio: 1 });
    return rows;
  })();

  return {
    promise,
    async cancel() {
      cancelled = true;
      await job?.cancel();
    },
  };
}

export interface ModelSummary {
  modelId: SttModel['id'];
  modelLabel: string;
  /** 녹음 전체 글자 수로 가중 평균한 오류율 */
  cer: number;
  /** 모델 여는 시간을 뺀 실행만의 평균 속도. 녹음이 하나뿐이면 그 실행 */
  rtf: number;
  runs: number;
}

/** 모델별로 묶어요. 오류율은 글자 수로 가중 평균해서 긴 녹음이 더 많이 반영돼요. */
export function summarize(rows: BenchRow[]): ModelSummary[] {
  const byModel = new Map<string, BenchRow[]>();
  for (const row of rows) byModel.set(row.modelId, [...(byModel.get(row.modelId) ?? []), row]);
  return [...byModel.values()].map((list) => {
    const chars = list.reduce((s, r) => s + r.refChars, 0);
    const errors = list.reduce((s, r) => s + r.cer * r.refChars, 0);
    const warm = list.filter((r) => !r.coldStart);
    const timed = warm.length > 0 ? warm : list;
    const elapsed = timed.reduce((s, r) => s + r.elapsedMs, 0);
    const audio = timed.reduce((s, r) => s + r.audioMs, 0);
    return {
      modelId: list[0]!.modelId,
      modelLabel: list[0]!.modelLabel,
      cer: chars > 0 ? errors / chars : 0,
      rtf: realTimeFactor(elapsed, audio),
      runs: list.length,
    };
  });
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** PR이나 이슈에 붙이는 표(마크다운) */
export function benchMarkdown(rows: BenchRow[]): string {
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const lines = [
    `받아쓰기 점수판 · ${when} · ${Platform.OS} ${String(Platform.Version)} · 잡음 제거 ${rows[0]?.denoise ? '켬' : '끔'}`,
    '',
    '| 모델 | 글자 오류율 | 속도(RTF) | 녹음 수 |',
    '|---|---|---|---|',
    ...summarize(rows).map(
      (s) => `| ${s.modelLabel} | ${pct(s.cer)} | ${s.rtf.toFixed(2)} | ${s.runs} |`,
    ),
    '',
    '| 모델 | 녹음 | 길이 | 오류율 | 바뀜/빠짐/더함 | 걸린 시간 |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.modelLabel} | ${r.caseTitle} | ${Math.round(r.audioMs / 1000)}초 | ${pct(r.cer)} | ` +
        `${r.substitutions}/${r.deletions}/${r.insertions} | ${(r.elapsedMs / 1000).toFixed(1)}초${r.coldStart ? ' (모델 열기 포함)' : ''} |`,
    ),
  ];
  return lines.join('\n');
}
