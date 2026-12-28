import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { pcm16ToFloat32 } from './stt.js';

// 데스크톱 화자 구분: sherpa-onnx-node(pyannote 분할 + 3D-Speaker 목소리 특징)를 메인 프로세스의
// 작업 스레드(worker_threads)에서 돌려요. 분석이 몇십 초 걸려도 창이 멈추지 않아요.
// 모바일(apps/mobile/features/stt/speakers.ts)과 같은 모델과 기본값이에요. 소리는 밖으로 안 나가요.
// 15분 넘는 녹음을 창으로 나누고 화자 번호를 이어 붙이는 건 렌더러가 해요(@noteapp/extractor).

export interface DesktopSpeakerTurn {
  /** 초 */
  start: number;
  end: number;
  speaker: number;
}

export interface DesktopSpeakerInput {
  pcm: Uint8Array;
  /** 사람 수를 알면 2~8, 모르면 비워요. */
  speakers?: number;
}

/** 화자 구분 모델이 든 폴더(stt.ts DESKTOP_MODELS의 speakers) */
export const SPEAKER_DIR = 'speakers';
export const SEGMENTATION_FILE = 'model.onnx';
export const EMBEDDING_FILE = '3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx';

/**
 * 패키지 앱에서는 네이티브 애드온이 app.asar.unpacked에 있어요. 작업 스레드는 asar를 못 읽을 수 있어서
 * 풀린 폴더 경로로 불러요.
 */
export function unpackedPath(p: string): string {
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

// 작업 스레드 코드. 파일로 두면 asar 안에 들어가서 문자열로 넘겨요.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
try {
  const sherpa = require(workerData.sherpaPath);
  const diarizer = new sherpa.OfflineSpeakerDiarization(workerData.config);
  const turns = diarizer.process(workerData.samples);
  parentPort.postMessage({ ok: true, turns: Array.from(turns, (t) => ({ start: t.start, end: t.end, speaker: t.speaker })) });
} catch (e) {
  parentPort.postMessage({ ok: false, error: e && e.message ? e.message : String(e) });
}
`;

export function speakerModelPaths(baseDir: string): { segmentation: string; embedding: string } {
  const dir = path.join(baseDir, 'stt', SPEAKER_DIR);
  return {
    segmentation: path.join(dir, SEGMENTATION_FILE),
    embedding: path.join(dir, EMBEDDING_FILE),
  };
}

let queue: Promise<unknown> = Promise.resolve();

/** 소리(16kHz 모노 16비트 PCM) 하나에서 말한 사람 구간을 찾아요. 한 번에 하나씩 돌려요. */
export function findDesktopSpeakers(
  baseDir: string,
  input: DesktopSpeakerInput,
): Promise<DesktopSpeakerTurn[]> {
  const run = queue.then(async (): Promise<DesktopSpeakerTurn[]> => {
    const { segmentation, embedding } = speakerModelPaths(baseDir);
    if (!fs.existsSync(segmentation) || !fs.existsSync(embedding)) {
      throw new Error('먼저 화자 구분 모델을 받아 주세요.');
    }
    if (input.pcm.byteLength < 2) return [];
    const numClusters = input.speakers && input.speakers >= 2 ? input.speakers : -1;
    const config = {
      segmentation: { pyannote: { model: segmentation }, numThreads: threads(), debug: 0 },
      embedding: { model: embedding, numThreads: threads(), debug: 0 },
      clustering: { numClusters, threshold: 0.5 },
      minDurationOn: 0.3,
      minDurationOff: 0.5,
    };
    const samples = pcm16ToFloat32(input.pcm);
    const sherpaPath = unpackedPath(require.resolve('sherpa-onnx-node'));
    return new Promise<DesktopSpeakerTurn[]>((resolve, reject) => {
      const worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: { sherpaPath, config, samples },
      });
      let settled = false;
      worker.once(
        'message',
        (msg: { ok: boolean; turns?: DesktopSpeakerTurn[]; error?: string }) => {
          settled = true;
          if (msg.ok) resolve(msg.turns ?? []);
          else reject(new Error(msg.error ?? '화자를 나누지 못했어요.'));
          void worker.terminate();
        },
      );
      worker.once('error', (e) => {
        if (!settled) reject(e);
        settled = true;
      });
      worker.once('exit', (code) => {
        if (!settled) reject(new Error(`화자 구분이 멈췄어요 (코드 ${code}).`));
        settled = true;
      });
    });
  });
  queue = run.catch(() => {});
  return run;
}

function threads(): number {
  return Math.min(4, Math.max(1, os.cpus().length - 1));
}
