import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';

import {
  type Dictation,
  type DictationOptions,
  MAX_SECONDS,
  releaseStt,
  resumeLeftover,
  type SttResult,
  startDictation,
  type TranscribeJob,
  transcribePcm,
  transcribeRecording,
  transcribeRecordingJob,
} from './engine';
import { onKeepAliveAction } from '@/modules/stt-native';

import { CloudSttError } from './cloud';
import { SttError } from './errors';
import type { SttModel } from './models';
import type { Recording } from './recordings';

export type DictationState =
  | { phase: 'idle' }
  /** partial: 받아쓴 글, preview: 아직 조각이 안 된 말을 미리 받아쓴 글, backlog: 못 받아쓴 조각 수, level: 소리 크기 0~1 */
  | {
      phase: 'recording';
      seconds: number;
      partial: string;
      preview: string;
      backlog: number;
      level: number;
      paused: boolean;
    }
  | { phase: 'transcribing'; ratio: number; refining?: boolean }
  /** id: 한 번의 받아쓰기 세션 번호(뒤에서 정밀 보정이 끝나도 같은 노트를 갱신해요), refining: 뒤에서 정밀 보정 진행률 */
  | { phase: 'done'; id: number; result: SttResult; refining?: { ratio: number } }
  | { phase: 'error'; message: string };

const messageOf = (e: unknown) =>
  e instanceof SttError ? e.message : '받아쓰기 중에 문제가 생겼어요. 다시 해 주세요.';

const KEEP_AWAKE_TAG = 'stt';

/**
 * 녹음 버튼 하나로 쓰는 받아쓰기 훅이에요. 편집기(A) 녹음 버튼도 이걸 쓰면 돼요.
 * start() → 말하기(state.preview에 바로, 조각마다 state.partial에 글이 늘어나요) → finish() → state.result.text
 * 2단계 정밀 보정이 켜져 있으면 빠른 결과를 먼저 보여 주고(done) 뒤에서 정밀 모델로 보정한 뒤 글만 교체해요.
 * resume(): 앱이 꺼져서 다 못 받아쓴 녹음을 이어서 받아써요(leftoverSeconds()로 있는지 봐요).
 * onDone: 받아쓰기가 끝나면 결과로 한 번 불러요. (최대 길이에서 알아서 끝나도요)
 * options.words: 사용자가 자주 쓰는 말. 녹음을 시작할 때의 값을 써요.
 */
export function useDictation(
  model: SttModel,
  onDone?: (result: SttResult) => void,
  options: DictationOptions = {},
) {
  const [state, setState] = useState<DictationState>({ phase: 'idle' });
  const current = useRef<Dictation | null>(null);
  const refineJob = useRef<{ id: number; job: TranscribeJob } | null>(null);
  const resultSeq = useRef(0);
  const done = useRef(onDone);
  const latest = useRef(options);
  useEffect(() => {
    done.current = onDone;
    latest.current = options;
  });

  const cancelRefine = useCallback(async () => {
    const active = refineJob.current;
    refineJob.current = null;
    if (active) await active.job.cancel().catch(() => {});
    setState((prev) =>
      prev.phase === 'done' && prev.refining ? { ...prev, refining: undefined } : prev,
    );
  }, []);

  /** 완료된 결과 화면을 유지한 채 뒤에서 정밀 보정 작업을 돌리고, 끝나면 결과만 교체해요. */
  const runBackgroundRefine = useCallback((id: number, job: TranscribeJob) => {
    refineJob.current = { id, job };
    void job.promise
      .then((refined) => {
        if (refineJob.current?.id !== id) return;
        refineJob.current = null;
        if (!refined) {
          setState((prev) =>
            prev.phase === 'done' && prev.id === id ? { ...prev, refining: undefined } : prev,
          );
          return;
        }
        setState((prev) =>
          prev.phase === 'done' && prev.id === id ? { phase: 'done', id, result: refined } : prev,
        );
        done.current?.(refined);
      })
      .catch((e: unknown) => {
        // 정밀 보정이 실패해도 이미 보여 준 빠른 결과를 그대로 유지해요.
        // 클라우드는 왜 안 됐는지(한도, 인터넷 등) 알려 줘요.
        if (refineJob.current?.id === id && e instanceof CloudSttError) {
          Alert.alert(
            '클라우드 받아쓰기를 못 했어요',
            `${e.message}\n폰에서 받아쓴 결과는 그대로 있어요.`,
          );
        }
        if (refineJob.current?.id !== id) return;
        refineJob.current = null;
        setState((prev) =>
          prev.phase === 'done' && prev.id === id ? { ...prev, refining: undefined } : prev,
        );
      });
  }, []);

  const start = useCallback(async () => {
    await cancelRefine();
    try {
      current.current = await startDictation(model, latest.current);
      setState({
        phase: 'recording',
        seconds: 0,
        partial: '',
        preview: '',
        backlog: 0,
        level: 0,
        paused: false,
      });
    } catch (e) {
      setState({ phase: 'error', message: messageOf(e) });
    }
  }, [cancelRefine, model]);

  const transcribe = useCallback(
    async (work: (onProgress: (ratio: number) => void) => Promise<SttResult>, refining = false) => {
      await cancelRefine();
      setState({ phase: 'transcribing', ratio: 0, refining });
      try {
        const result = await work((ratio) => setState({ phase: 'transcribing', ratio, refining }));
        const id = ++resultSeq.current;
        setState({ phase: 'done', id, result });
        done.current?.(result);
      } catch (e) {
        setState({ phase: 'error', message: messageOf(e) });
      }
    },
    [cancelRefine],
  );

  const finish = useCallback(async () => {
    const dictation = current.current;
    if (!dictation) return;
    current.current = null;
    await cancelRefine();
    setState({ phase: 'transcribing', ratio: 0 });
    try {
      const fast = await dictation.finish((ratio) => setState({ phase: 'transcribing', ratio }));
      const id = ++resultSeq.current;
      const willRefine = dictation.canRefine();
      setState({
        phase: 'done',
        id,
        result: fast,
        ...(willRefine ? { refining: { ratio: 0 } } : {}),
      });
      done.current?.(fast);
      if (willRefine) {
        const job = dictation.refine((ratio) =>
          setState((prev) =>
            prev.phase === 'done' && prev.id === id ? { ...prev, refining: { ratio } } : prev,
          ),
        );
        if (job) runBackgroundRefine(id, job);
        else {
          dictation.discardRefine();
          setState((prev) =>
            prev.phase === 'done' && prev.id === id ? { ...prev, refining: undefined } : prev,
          );
        }
      }
    } catch (e) {
      dictation.discardRefine();
      setState({ phase: 'error', message: messageOf(e) });
    }
  }, [cancelRefine, runBackgroundRefine]);

  const resume = useCallback(
    () => transcribe((onProgress) => resumeLeftover(model, onProgress, latest.current)),
    [model, transcribe],
  );

  /** 남겨 둔 녹음 원본을 지금 모델(또는 지정한 정밀 모델)로 다시 받아써요. */
  const again = useCallback(
    (recording: Recording, targetModel?: SttModel) => {
      const useModel = targetModel ?? model;
      return transcribe(
        (onProgress) => transcribeRecording(useModel, recording, onProgress, latest.current),
        Boolean(targetModel),
      );
    },
    [model, transcribe],
  );

  /** 데스크톱에서 가져온 음성 파일 소리(16kHz 모노 PCM)를 지금 모델로 받아써요. */
  const transcribeFile = useCallback(
    (pcm: Uint8Array) =>
      transcribe((onProgress) => transcribePcm(model, pcm, onProgress, latest.current), false),
    [model, transcribe],
  );

  /**
   * 이미 보고 있는 받아쓰기 결과 화면을 그대로 둔 채 뒤에서 정밀 모델로 다시 받아써요.
   * baseResult를 넘기면 지난 기록을 연 상태에서도 곧바로 결과 화면 + 상단 보정 배너로 전환해요.
   */
  const refine = useCallback(
    async (recording: Recording, targetModel: SttModel, baseResult?: SttResult) => {
      await cancelRefine();
      let id = resultSeq.current;
      if (baseResult) {
        id = ++resultSeq.current;
        setState({ phase: 'done', id, result: baseResult, refining: { ratio: 0 } });
      } else {
        setState((prev) => {
          if (prev.phase !== 'done') return prev;
          id = prev.id;
          return { ...prev, refining: { ratio: 0 } };
        });
      }
      let cancelled = false;
      let inner: TranscribeJob | null = null;
      const wrapped: TranscribeJob = {
        promise: (async () => {
          // SenseVoice(240MB)가 열려 있으면 먼저 내려 메모리를 확보해요.
          await releaseStt();
          if (cancelled) return null;
          inner = transcribeRecordingJob(
            targetModel,
            recording,
            (ratio) =>
              setState((prev) =>
                prev.phase === 'done' && prev.id === id ? { ...prev, refining: { ratio } } : prev,
              ),
            latest.current,
          );
          return inner.promise;
        })(),
        async cancel() {
          cancelled = true;
          await inner?.cancel().catch(() => {});
        },
      };
      runBackgroundRefine(id, wrapped);
    },
    [cancelRefine, runBackgroundRefine],
  );

  /** 잠시 멈추거나 이어서 녹음해요. */
  const togglePause = useCallback(() => {
    const d = current.current;
    if (!d) return;
    if (d.paused()) d.resume();
    else d.pause();
  }, []);

  const cancel = useCallback(async () => {
    await cancelRefine();
    await current.current?.cancel();
    current.current = null;
    setState({ phase: 'idle' });
  }, [cancelRefine]);

  const reset = useCallback(() => {
    void cancelRefine();
    setState({ phase: 'idle' });
  }, [cancelRefine]);

  // 녹음하는 동안 시간과 받아쓴 글을 올리고, 최대 길이가 되면 알아서 끝내요.
  const recording = state.phase === 'recording';
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const d = current.current;
      if (!d) return;
      const seconds = d.seconds();
      if (seconds >= MAX_SECONDS) void finish();
      else
        setState({
          phase: 'recording',
          seconds,
          partial: d.partial(),
          preview: d.preview(),
          backlog: d.backlog(),
          level: d.level(),
          paused: d.paused(),
        });
    }, 250);
    return () => clearInterval(timer);
  }, [recording, finish]);

  // 녹음 알림의 버튼(잠시 멈춤/이어서, 끝내기, 취소). 앱을 나가 있어도 알림에서 바로 다뤄요.
  useEffect(() => {
    if (!recording) return;
    const sub = onKeepAliveAction((action) => {
      const d = current.current;
      if (!d) return;
      if (action === 'pause') d.pause();
      else if (action === 'resume') d.resume();
      else if (action === 'finish') void finish();
      else if (action === 'cancel') void cancel();
    });
    return () => sub.remove();
  }, [recording, finish, cancel]);

  // 녹음하고 받아쓰거나 뒤에서 정밀 보정하는 동안 화면이 꺼지지 않게 해요.
  const busy =
    recording ||
    state.phase === 'transcribing' ||
    (state.phase === 'done' && Boolean(state.refining));
  useEffect(() => {
    if (!busy) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
  }, [busy]);

  // 화면을 나가면 녹음과 진행 중인 정밀 보정을 정리해요.
  useEffect(
    () => () => {
      void current.current?.cancel();
      void refineJob.current?.job.cancel();
    },
    [],
  );

  return {
    state,
    start,
    finish,
    resume,
    again,
    transcribeFile,
    refine,
    cancelRefine,
    togglePause,
    cancel,
    reset,
  };
}
