# noteApp Desktop (Electron)

`apps/mobile`의 Expo 웹 빌드(`dist`)를 그대로 감싸 Windows 데스크탑 앱으로 실행·패키징하는 패키지예요.

## 동작 방식

- **고정 출처(`app://noteapp`)**: `file://` 대신 Electron 커스텀 프로토콜로 웹 빌드를 서빙해요. 덕분에 `localStorage`, Supabase 로그인 세션, Expo Router 화면 이동(`/sessions`, `/editor/...`)이 웹과 똑같이 동작해요.
- **파일 내보내기·가져오기**: 웹 버전의 `.md`, `.txt`, `.srt` 내려받기와 파일 선택이 Windows 기본 저장·열기 창으로 바로 이어져요.
- **오프라인 PC 받아쓰기**: Electron 메인 프로세스에서 Vulkan GPU 가속 `whisper.cpp`(**Whisper Large v3 Turbo Q8 874MB**, **Whisper Large v3 1.08GB**, **Whisper Turbo 한국어 547MB**)와 `sherpa-onnx-node`(**SenseVoice 240MB**)를 오프라인으로 돌려요. PC 마이크와 **PC 시스템 사운드**(유튜브·줌·팀즈 등)까지 그대로 받아쓸 수 있어요.

## 실행 방법

### 1. 개발 모드 (Expo 웹 서버에 바로 붙기)

```bash
# 터미널 1: Expo 웹 개발 서버 실행
pnpm --filter mobile web

# 터미널 2: Electron 창 열기 (기본 http://localhost:8081)
pnpm desktop:dev
```

다른 포트를 쓰면 `NOTEAPP_DEV_URL=http://localhost:8082 pnpm desktop:dev`처럼 지정할 수 있어요.

### 2. 웹 빌드 후 데스크탑으로 바로 띄우기

```bash
pnpm --filter desktop build:web
pnpm desktop:start
```

### 3. Windows 설치 파일(.exe) 만들기

```bash
pnpm desktop:build:win
```

빌드가 끝나면 `apps/desktop/release/`에 NSIS 설치 파일과 포터블 실행 파일이 만들어져요.
빠르게 실행 폴더만 확인하려면 `pnpm --filter desktop dist:win:dir`을 써요.
