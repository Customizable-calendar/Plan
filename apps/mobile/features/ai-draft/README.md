# AI 초안

- **담당**: B
- **하는 일**: 확인한 카드만 골라 템플릿 양식으로 문서 초안을 만들어요. 원문 대신 카드를 보내서 정확하고 토큰도 적게 써요. AI는 사용자 키로 기기에서 직접 호출해요.
- **화면**: `/draft` (모달)
- **데이터**: 저장은 편집기(A)의 `docs_` 테이블로
- **다른 기능에 주는 것**: 초안 텍스트를 편집기(A)에 넘겨요.
- **받는 것**: 카드, 템플릿, `@noteapp/ai-client`, `@/lib/secrets`의 AI 키

## 규칙

- 이 폴더 밖에서는 `index.ts`로 내보낸 것만 써요. 내부 파일 구조는 담당자가 자유롭게 바꿔요.
- 다른 기능과 주고받는 타입은 `packages/shared`에 있어요. 바꿀 때는 `contract` 라벨 PR로 올려요.

## M1 할 일

- [x] 예시 카드로 "보낼 카드 고르기" 화면 만들기 (양식 고르기, 확인한 카드 빼기·넣기)
- [x] 가짜 응답으로 초안 미리보기 화면 만들기 (`fake.ts`, 보낸 내용·글자 수 보기)

## 구조

- `prompt.ts` `buildRequest(template, cards)`: 카드를 한 줄씩 적은 요청. 원문은 보내지 않아요.
- `data.ts` `getProvider()`: M1은 `fakeProvider`, M3에 설정의 AI 회사·키로 `createProvider`.
- `fake.ts`: 진짜와 같은 요청을 받아 섹션 안내(hint)에 맞게 카드를 나눠 담아요.

## M2·M3

- [x] 편집기(A)로 Document 넘기기
- [x] `createProvider` Claude·Gemini 어댑터 및 팀 AI 연결 (미설정 시 예시 모드 폴백)

## 나중에

다시 쓰기, 길이·톤 조절
