# 받아쓰기

- **담당**: B
- **하는 일**: 말한 내용을 기기 안에서 한국어 글로 바꿔요. [whisper.rn](https://github.com/mybigday/whisper.rn)(whisper.cpp, MIT)을 써서 서버, API 키, 요금이 없어요. 소리는 기기 밖으로 안 나가요.
- **화면**: `/stt` (모델 받기, 말하기, 받아쓴 글로 카드 찾기)
- **데이터**: 받아쓰기 기록 `stt_notes`(받아쓴 글, 줄 시각, 화자, 북마크·메모, `notes.ts`)와 내 지시문 `stt_transforms`. 둘 다 기기에 먼저 저장하고 로그인하면 계정에도 올려요(`stt` 기능). 소리(녹음 원본)는 기기에만 있어요. 모델 파일은 기기 `Documents/stt/`, 받아쓰는 중인 녹음은 `Documents/stt/session/`에 있어요.
- **다른 기능에 주는 것**: `useDictation`, `startDictation`, `prewarmStt`, `isSttAvailable`, `leftoverSeconds`, `discardLeftover`, `MODELS`, `isDownloaded`
- **받는 것**: 카드(cards)의 `findCardsFromTranscript` (받아쓰기가 끝나면 회의록에서 일정, 약속, 할 일을 찾아 확인 기다리는 카드로 넣어요)

## 화면 (디자인 시스템 녹음 화면)

디자인 시스템(note-app-design-system `0ea29f8`)의 녹음 시트와 녹음 노트를 따라요(클로바노트 참고, 디자인 시스템 `docs/benchmark`).

- **고르기**: "말하기 시작", 마이크 확인, 음성 파일 가져오기, 녹음 원본 남기기, 남긴 녹음, 모델 목록. 상자 없이 구분선으로 나눠요(`AudioTools.tsx`).
- **녹음 시트**: `RecordPanel`(시각, 파형, 받아쓰는 글, 북마크, 잠시 멈춤, 메모)을 `BottomSheet`에 넣어요. 시트를 누르면 `RecordMiniBar`로 줄고, 막대를 누르면 다시 열려요. 위쪽에는 받아쓴 글이 계속 보여요.
  - 잠시 멈춤: 멈춘 동안 들어온 소리는 버리고 녹음 시간에도 안 세요(`Dictation.pause`).
  - 북마크, 메모: 녹음 시각과 같이 남겨서 녹음 노트에 보여 줘요(이 화면에만 있고 저장은 안 해요).
- **지난 받아쓰기**: 받아쓰기가 끝나면 기록을 자동으로 남겨요(`stt_notes`). 화자를 나누거나 북마크가 바뀌면 같은 기록을 고쳐 써요. 첫 화면 "지난 받아쓰기"에서 다시 열면 녹음 노트로 보여요. 다른 기기에서 열면 글은 보이지만 녹음 원본이 없어서 재생은 안 돼요.
- **녹음 노트**(`NoteView.tsx`): `CountTabs` 3개
  - 받아쓴 글: 문장 줄마다 `TranscriptBlock`(시각, 화자, 북마크, 메모). 녹음 원본이 있으면 단어를 누르면 그 자리부터 재생하고, 재생 중인 단어가 표시돼요(줄 안 단어 시각은 글자 비율로 짐작해요). 아래에 글로 공유, .txt, .srt 내보내기, 화자 나누기.
  - 요약(`TranscriptAi.tsx`의 `SummaryTab`): `SummaryHeader`, `SummarySection`(요약, 다음 할 일, 양식으로 정리), `NextActionRow`로 카드 후보를 바로 확인, `AiNotice`.
  - 메모: 녹음 중 북마크와 메모를 시각 순서로. 누르면 그 자리부터 재생해요.
  - 녹음 원본이 있으면 아래에 `PlayerBar`(재생, 5초 앞뒤, 속도)가 있어요(`expo-audio`).
- `@noteapp/ui` 녹음 컴포넌트에 누를 수 있게 props만 더했어요(모양은 그대로): `RecordPanel`의 `onCancel`, `onFinish`, `RecordMiniBar`의 `onFinish`, `PlayerBar`의 `onBack`, `onForward`, `onSpeed`, `onLocate`.
- 버튼은 `@noteapp/ui`의 `Button`을 써요(`SmallButton`은 그 얇은 포장이에요). 화면 글자에 가운뎃점 같은 기호는 안 써요(AGENTS.md).

## 꼭 알아 둘 것

- **Expo Go에서는 안 돼요.** `whisper.rn`과 녹음(`@fugood/react-native-audio-pcm-stream`)이 네이티브 모듈이에요. EAS 개발 빌드가 있어야 해요(#5). Expo Go에서는 `isSttAvailable()`이 `false`이고 화면에 안내만 나와요. 앱이 죽지는 않아요.
- **모델은 처음 쓸 때 받아요.** 앱에 넣으면 너무 커서요. 16MB씩 나눠 받아서(HTTP Range) 인터넷이 끊기거나 앱이 꺼지거나 멈춰도 다음에 "이어 받기"로 받은 데부터 받아요(`models.ts`).

  | 모델                                            | 크기   | 쓰임                                                   |
  | ----------------------------------------------- | ------ | ------------------------------------------------------ |
  | `sensevoice` (SenseVoice int8, sherpa-onnx)     | 240MB  | 기본 추천. CPU에서도 실시간에 가까운 속도              |
  | `turbo-ko` (whisper-large-v3-turbo 한국어 q5_0) | 547MB  | 한국어 특화, 속도와 정확도 균형                        |
  | `buzzasr-ko` (BuzzASR 한국어 whisper q5_0, MIT) | 1.03GB | 한국어 대화와 저음질 특화, 2단계 정밀 보정 최우선 추천 |
  | `base` (whisper ggml-base-q5_1)                 | 60MB   | 짧은 말, 오래된 폰, 무거운 모델 회색 글                |

- **긴 녹음**: 최대 3시간. 말이 쉬는 곳에서 20~30초 조각으로 잘라(`chunker.ts`) 녹음하는 동안 뒤에서 차례로 받아써요. 그래서 말하는 동안 글이 조각마다 늘어나고, 메모리는 조각 하나(약 1MB)만큼만 써요. 말이 없는 조각은 받아쓰지 않아요(없는 말을 지어내지 않게).
- **앱이 꺼져도 이어서**: 조각과 받아쓴 글을 기기 `Documents/stt/session/`에 적어 둬요(`session.ts`). 다음에 화면을 열면 "이어서 받아쓰기"가 나와요. 끝내거나 버리면 지워요. 기기 밖으로는 안 나가요.
- **말소리 감지(VAD)**: whisper.rn 안의 Silero VAD(`ggml-silero-v6.2.0.bin`, 약 0.9MB, MIT)를 처음 받아쓸 때 알아서 받아요(`vad.ts`). 조각마다 사람 말이 있는 곳만 남기고(앞뒤는 잘라 내고 1초 넘게 조용한 곳은 소리를 지워요, `speech.ts`) 말이 없으면 건너뛰어요. 30초가 되도록 쉬는 곳을 못 찾으면 VAD로 제일 길게 쉰 곳에서 잘라요. VAD를 못 받으면 소리 크기만 봐요.
- **신경망 잡음 제거(GTCRN)**: `@siteed/sherpa-onnx.rn`의 `Denoising` 서비스와 GTCRN(`gtcrn_simple.onnx`, 523KB, MIT)을 써서 2단계 정밀 보정, 파일 받아쓰기, 화자 구분 전에 카페 소음과 배경 잡음을 기기 안에서 먼저 줄여요(`denoiser.ts`). 10분이 넘는 긴 녹음(최대 3시간)은 10분 조각으로 나눠 처리한 뒤 합쳐 메모리를 아끼고 임시 조각은 즉시 지워요. 처음 쓸 때 자동 다운로드되며 오프라인이거나 실패하면 원본 소리로 그대로 진행해요. "설정과 모델"에서 켜고 끌 수 있어요.
- **못 알아들은 말을 버리지 않기**: 문장으로 못 알아들어도 들은 걸 버리지 않아요(`engine.ts`).
  - 말소리 감지(VAD)가 말을 못 찾아도 소리 크기로 조용하지 않은 조각이면 통째로 받아써요. 조용한 조각만 건너뛰어요.
  - 받아쓴 게 비면 예시 문장 없이 한 번 더 받아써요. 그래도 비면 녹음하는 동안 보여 준 회색 글을 남겨요.
  - 그것도 없는데 VAD가 말소리를 찾았던 조각이면 "(잘 안 들린 말)" 자리를 시각과 같이 남겨요. 원본이 있으면 녹음 노트에서 눌러 다시 들어요.
  - 짧은 말("네", "좋아요")은 앞 문장과 같아도 남겨요. 6글자 넘는 문장만 조각 경계에서 겹치면 하나로 줄여요.
- **정확도**: 실시간 받아쓰기는 Android에서 지연 없이 greedy로 돌리고, 2단계 정밀 보정과 파일 받아쓰기(`highAccuracy`)에서는 Android에서도 beam search(`OFFLINE_BEAM_SIZE = 3`, iOS `4`)를 켜요. 앞 조각 끝 문장을 다음 조각의 예시로 넘겨서 말이 이어지게 해요. 같은 말 되풀이("감사합니다. 감사합니다…")와 방송 자막 말은 빼요(`text.ts`).
- **미리 받아쓰기**: 조각이 되기 전 말도 1.5초마다 미리 받아써서 회색 글(`state.preview`)로 보여 줘요. 받아쓸 조각이 없을 때만 돌아서 폰이 더 따뜻해지고 배터리를 더 써요. 조각을 받아쓰면 검은 글(`state.partial`)로 바뀌어요.
  - 두 번 연속 똑같이 나온 앞 문장은 고정하고, 다음부터는 그 뒤 소리만 받아써요(`settledCount`, SimulStreaming의 LocalAgreement 방식). 글이 덜 바뀌고 폰이 덜 일해요. 소리 끝에서 1.5초 안에 끝난 문장은 말이 더 이어질 수 있어서 고정하지 않아요.
- **캘린더 일정과 내 단어 문맥**: 녹음 전후 ±90분(또는 진행 중) 캘린더 일정 제목(`pickNearbyEventTitles`)과 내 단어(`MyWords`), 태그, 인물 이름을 Whisper 예시(`wordsLine`)와 AI 문맥 교정에 자동으로 넣어요. 홈 일정의 "이 일정 녹음하기"에서 들어오면 해당 일정 제목을 기본 노트 제목과 문맥으로 바로 연결해요.
- **문맥 정밀 교정(시각 유지, 텍스트만 전송)**: 녹음 노트의 "정밀 교정"을 누르거나 "설정과 모델"에서 "끝나면 자동 문맥 교정"을 켜 두면 캘린더 일정, 내 단어, 녹음 중 메모, 화자 이름을 참고해 각 구간의 오인식과 띄어쓰기만 고쳐요(`polishSegments`, `ai.ts`). 시작/끝 시각과 화자 번호는 100% 유지되고, 원문 보기와 교정본 보기를 언제든 전환할 수 있어요. 소리는 기기 밖으로 안 나가요.
- **노트 제목 편집, 노트 내 검색, 문장 고치기 & 내 단어 학습**: 녹음 노트 상단 제목을 눌러 제목을 바꿀 수 있고, 검색 아이콘으로 긴 회의록 안 키워드를 찾아 일치하는 줄만 추려 볼 수 있어요(`NoteView.tsx`). 문장을 길게 눌러 "문장 고치기"로 오인식을 수정하거나 "이 문장 화자 바꾸기"로 개별 줄의 화자를 고칠 수 있어요. 직접 고치거나 AI 문맥 교정으로 바뀐 고유명사와 약어는 `extractCorrectedWords`로 자동 추출해 상단에 제안하고, 원탭으로 내 단어(`MyWords`)에 넣어요.
- **편집기 빠른 받아쓰기**: `EditorDictationBar`를 편집기(`EditorScreen.tsx`) 서식 막대에 연결해, 문서 작성 중 마이크 버튼으로 말한 내용을 커서 위치(또는 미리보기 줄 아래)에 바로 넣을 수 있어요.
- **시각 붙은 줄과 내보내기**: 받아쓴 덩어리를 문장 단위 줄로 나눠요(`@noteapp/extractor`의 `timedLines`). 문장이 끝나거나, 1.5초 넘게 쉬거나, 7초가 넘으면 줄을 나눠요(SpokenLog 참고). 덩어리 안 문장 시각은 글자 수로 나눠 짐작한 값이에요. 받아쓴 뒤 "시각 붙여 공유"(`[0:05] 문장`)와 "자막(SRT) 공유"로 내보내요.
- **모델 미리 띄우기**: 받아쓰기 화면에서 모델을 고르면 모델과 말소리 감지를 미리 열어 둬요(`prewarmStt`). 녹음 버튼을 누르면 모델을 여는 몇 초를 안 기다려요. 아무도 안 쓴 채로 3분이 지나면 닫아서 메모리를 돌려줘요. 다른 화면에 붙일 때도 녹음 버튼이 보일 때 `prewarmStt(model)`을 불러 주면 좋아요.
- **속도 설정**: iOS는 GPU(Metal)에 flash attention을 켜요. 그 설정으로 못 열면 기본 설정으로 다시 열어요. Android는 whisper.rn이 CPU로만 돌려서(코어가 4개보다 많으면 스레드 4개) 그대로 둬요.
- **화면이 꺼져도 녹음 (Android)**: 녹음하는 동안 "받아쓰는 중" 알림을 띄워요(포그라운드 서비스, 마이크 종류, `modules/stt-native`). 화면이 꺼지거나 앱을 나가도 녹음과 받아쓰기를 이어 가요. 녹음을 끝내도 남은 부분을 다 받아쓸 때까지 알림이 남아요. Android 13부터는 처음에 알림 권한을 물어봐요(안 줘도 녹음은 돼요). 화면을 켜 두는 것(`expo-keep-awake`)도 그대로예요. iOS 앱은 아직 안 만들어서 iOS 백그라운드 녹음은 안 해요.
- **음성 파일 가져오기 (Android)**: "음성 파일 가져와서 받아쓰기"로 m4a·mp3·aac·ogg·mp4 등을 골라요. OS 디코더(MediaCodec)로 16kHz 모노 WAV로 바꿔서 남긴 녹음 목록에 넣고 바로 받아써요(`importAudioFile`, `decodeToWav`). 원래 파일은 그대로예요.
- **파일로 내보내기**: "시각 붙여 공유"는 `.txt`, "자막(SRT) 공유"는 `.srt` 파일로, 남긴 녹음은 `.wav`로 공유해요(`expo-sharing`, `share.ts`). 파일 공유가 안 되는 곳에서는 글로 공유해요.
- **SenseVoice int8 (기본 추천, sherpa-onnx)** + **Whisper large-v3-turbo 한국어 파인튜닝 (`q5_0`)**:
  - 기본 모델은 `SenseVoice int8`(240MB, sherpa-onnx)로, 비자기회귀(CTC) 방식이라 Android CPU에서도 실시간에 가깝게 받아쓰고 짧은 조각(3~8초)과 빠른 회색 미리보기(0.8초)로 바로 반응해요.
  - 한국어 정확도가 우선일 때는 `JoaoZaokk/whisper-large-v3-turbo-korean-ggml` `q5_0`(547MB, 커밋 고정)을 선택할 수 있어요. 회색 미리보기는 가벼운 `whisper base`(60MB)가 맡아요.
  - 예전 whisper small, Qwen3-ASR 파일은 처음 모델 목록을 볼 때 지워서 공간을 돌려줘요(`removeRetiredModels`).
  - Silero VAD(`vad.ts`)는 내부 ggml 스케줄러 동시 접근 충돌을 막기 위해 모든 호출을 직렬화해요.
- **받아쓴 글 다듬기**: 기본 양식에 "받아쓴 글 다듬기"를 넣었어요. 받아쓴 글만 팀 AI로 보내서 잘못 알아들은 글자, 띄어쓰기, 부호만 고쳐요(LocalSTT도 LLM 후보정을 권해요).
- **화자 구분 (새 APK, Android)**: 받아쓴 뒤 "화자 나누기"를 누르거나 "끝나면 자동 화자 나누기"를 켜 두면 녹음 원본으로 누가 말했는지 나눠서 "화자 1: …" 줄로 보여 줘요(`speakers.ts`, `SpeakerSplit.tsx`). pyannote 분할 3.0(MIT) + 3D-Speaker ERes2Net(Apache-2.0) 모델(45MB)을 처음 쓸 때 받아요. 15분이 넘는 긴 녹음(최대 3시간)은 30초씩 겹치는 15분 창으로 나눠 분석한 뒤 `mergeSpeakerTurnWindows`로 화자 번호를 이어 붙여요. 잡음 제거가 켜져 있으면 GTCRN 전처리된 소리를 써요. 화자 시트에서 같은 사람을 하나로 합치거나(`mergeSpeakerIds`), 문장을 길게 눌러 개별 줄의 화자를 바꿀 수 있어요.
- sherpa-onnx는 불러오는 순간 네이티브 모듈을 찾아서, `sherpa.ts`로만 불러요(없는 빌드에서는 안 불러요). 웹은 `sherpa.web.ts`가 대신해서 웹 묶음에 안 들어가요.
- **마이크 확인**: 녹음 전에 "마이크 확인"을 누르면 녹음하지 않고 소리 크기만 막대로 보여 줘요(10초 뒤 알아서 멈춰요). 녹음하는 동안에도 막대가 보여요(`AudioTools.tsx`, `testMicrophone`).
- **녹음 원본 남기기 (선택)**: 켜 두면 녹음하는 소리를 그대로 WAV로 이 기기에 남겨요(`Documents/stt/recordings/`, `recordings.ts`). 1시간에 약 115MB라 기본은 꺼져 있어요. 남긴 녹음은 목록에서 지금 고른 모델로 "다시 받아쓰기"(`transcribeRecording`)하거나 지워요. 앱이 꺼져서 WAV 머리에 길이를 못 적은 파일은 목록을 볼 때 고쳐요.
- **AI로 정리하기 (팀 AI)**: 받아쓴 뒤 팀 AI(서버에 둔 팀 Claude 키, `lib/team-ai`, docs/decisions/0005)로 정리해요(`ai.ts`, 화면은 `TranscriptAi.tsx`). **받아쓴 글만** 보내고 소리는 안 보내요. 로그인한 팀원만 써요. 키 입력은 없어요.
  - **요약하고 카드 다시 찾기**: 규칙으로 찾은 카드 중 확인 안 한 건 AI가 찾은 카드로 바뀌어요.
  - **지시문으로 바꾸기**(Whispering의 transformation 참고): "회의록으로 정리", "할 일만 뽑기", "공유 메일 초안" 기본 지시문과 내가 만든 지시문을 받아쓴 글에 적용해요. 받아쓴 글은 그대로 두고 결과만 보여 주고 공유해요(결과는 저장 안 해요).
  - 내 지시문은 `stt_transforms` 테이블이에요(`transforms.ts`, 메모와 같은 local-first). `EXPO_PUBLIC_SUPABASE_FEATURES`에 `stt`가 있으면 계정에도 저장해요.
  - 지시문 하나를 "받아쓰기 끝나면 자동으로"로 고르면 받아쓰기가 끝날 때 바로 돌려요. 이 선택은 이 기기에만 기억해요.

## 다른 화면에 붙이기 (예: 편집기 녹음 버튼)

```tsx
import { EditorDictationBar, isSttAvailable } from '@/features/stt';

// 편집기 본문에 말로 바로 넣기:
{
  dictating && <EditorDictationBar onInsert={insertDictated} onClose={() => setDictating(false)} />;
}
```

## M1 할 일

- [x] 모델 받기, 지우기, 받는 중 멈추기
- [x] 녹음하고 기기 안에서 받아쓰기, 받아쓴 글로 카드 찾기
- [ ] EAS 개발 빌드에서 iOS, Android 실제 확인 (#5)
- [x] 긴 녹음(조각 받아쓰기), 말하는 동안 조각마다 글 보이기, 앱이 꺼지면 이어서 받아쓰기
- [x] 백그라운드 녹음 (Android 포그라운드 서비스, `modules/stt-native`)
- [x] 편집기 녹음 버튼에 붙이기 (`EditorDictationBar`)
