# 명세: 목차 검사 API (`app/api/check/route.ts`)

- 상태: 초안 (2026-12-10)
- 담당: A 강지원
- 관련: `docs/plans/route.md`, `docs/api-contract.md`(POST /api/check, "검사 흐름" 4절), `docs/specs/check-claude.md`(`checkSection`), `docs/specs/claude-client.md`(`ClaudeUnavailableError`, R-CL-37~39)
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

브라우저가 보낸 목차 하나(`CheckRequest`)를 받아 로그인과 `checkId`를 확인하고, 검사 엔진(`checkSection`)을 불러 `SectionCheckResult`를 돌려준다. 실패하면 오류를 `{ error, code }`와 HTTP 상태 코드로 바꾼다. 화면은 이 상태 코드와 `code`로 재시도 여부와 안내 문구를 고른다.

## 2. 범위

**포함**
- 처리 순서: `requireUser` → JSON 읽기 → `verifyCheck` → 이미지 입력 스위치 → 형식 검사 → `checkSection` → 응답
- 이미지 입력 스위치: 환경 변수 `CHECK_VISION_ENABLED`(R-RT-11·12)
- 요청 형식 검사 `parseCheckRequest` (`lib/checker/request.ts`)
- 오류 → HTTP 상태·`code` 매핑, 오류 body
- `maxDuration`
- 서버 로그(입력 텍스트 없이)

**범위 밖**
- 로그인(`requireUser`)과 `checkId` 확인·호출 수 기록(`verifyCheck`)의 동작. C 담당이다(`lib/auth`, `lib/db`). 이 명세는 두 함수의 반환값을 그대로 쓰는 것만 정한다.
- 검사 엔진 내부(시간 예산, 파싱 재시도, 항목 검증): `check-claude.md`
- 크레딧·인증 오류를 SDK 오류에서 가려내는 일: `claude-client.md` R-CL-37~39
- 화면의 재시도·안내 문구(B): 8절에 요청 사항만 적는다.
- 평가 스크립트가 `ClaudeUnavailableError`에서 전체를 멈추게 하는 수정: route 잠금 커밋 뒤 별도 작업

## 3. 의존성

| 가져오는 것 | 위치 | 담당 | 비고 |
|---|---|---|---|
| `requireUser(): Promise<RequireUserResult>` | `lib/auth/require-user.ts` | C | 실패 시 `{ ok: false, response }` (401 `unauthorized`, 500 `auth_not_configured`) |
| `verifyCheck(checkId: unknown, sectionId: unknown, { auth?, outlineLength? }): Promise<VerifyCheckResult>` | `lib/db/checks.ts` | C | C의 #8. **main에 merge된 뒤 구현한다.** 실패 시 `{ ok: false, response }` (400·404·409·429·500). 통과하면 그 단원의 호출 수가 1 오른다(단원당 최대 3번). |
| `checkSection`, `createAnthropicClaudeClient`, `isClaudeApiError` | `lib/checker/server.ts` | A | route는 엔진을 이 파일로만 가져온다(R-CL-08) |
| 이미지 한도 `MAX_IMAGES`, `MAX_IMAGE_BYTES`, `MAX_IMAGES_BASE64_TOTAL` | `lib/checker/limits.ts` | A | `render-pages.md` §4. `parseCheckRequest`가 쓴다 |
| 오류 클래스 | `lib/checker/errors.ts` | A | `CheckInputError`, `CheckPayloadTooLargeError`(추가), `ClaudeRefusalError`, `ClaudeOutputParseError`, `ClaudeTruncatedError`, `ClaudeTimeoutError`, `ClaudeConfigError`, `ClaudeUnavailableError` |

새 패키지는 없다. `shared/types.ts`, `package.json`은 바꾸지 않는다.

## 4. 공개 인터페이스

```ts
// app/api/check/route.ts
export const maxDuration = 300;
export async function POST(request: Request): Promise<Response>;

// lib/checker/request.ts — 순수 함수. Next에 의존하지 않는다
/** 계약 형식이 아니면 CheckInputError, 이미지 크기 한도를 넘으면 CheckPayloadTooLargeError를 throw한다. 메시지에 입력 텍스트를 넣지 않는다 */
export function parseCheckRequest(body: unknown): CheckSectionInput; // 반환 타입: images가 있을 수 있으므로 엔진 입력 타입(lib/checker/types.ts)

// lib/checker/errors.ts (추가) — CheckInputError를 상속하지 않는다
export class CheckPayloadTooLargeError extends Error { readonly code: "CHECK_PAYLOAD_TOO_LARGE" }

// lib/checker/server.ts — 추가 export (claude-client.md R-CL-39)
export { isClaudeApiError } from "./anthropicClient";

// route가 돌려주는 code (소문자 snake_case). requireUser·verifyCheck의 code는 C가 정하며 그대로 전달한다
// route 파일 안에서만 쓰는 타입(내보내지 않음, Next route 파일 규칙)
type CheckRouteErrorCode =
  | "invalid_request"
  | "images_not_allowed"
  | "payload_too_large"
  | "claude_refused"
  | "claude_output_invalid"
  | "claude_truncated"
  | "claude_timeout"
  | "service_unavailable"
  | "claude_upstream_error"
  | "internal_error";
```

오류 body는 `{ "error": string, "code": string }`이다(C의 `ApiErrorBody`와 같은 모양).

## 5. 요구사항

### 5.1 처리 순서

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RT-01 | When | 요청이 오면 시스템은 가장 먼저 `requireUser()`를 정확히 1번 불러야 한다. 요청 body를 읽기 전에 부른다. |
| R-RT-02 | If-Then | `requireUser()`가 `ok: false`이면 시스템은 그 `response`를 바꾸지 않고 돌려주어야 한다. body를 읽지 않고, `verifyCheck`·`checkSection`·`createAnthropicClaudeClient`를 부르지 않는다. |
| R-RT-03 | If-Then | body를 JSON으로 읽지 못하거나, 읽은 값이 객체가 아니면(`null`, 배열, 숫자, 문자열 등) 시스템은 `verifyCheck`를 부르지 않고 400 `invalid_request`를 돌려주어야 한다. |
| R-RT-04 | When | body가 객체이면 시스템은 `verifyCheck(body.checkId, body.section?.id, { auth, outlineLength })`를 **정확히 1번** 불러야 한다. `auth`는 R-RT-01의 결과(`ok: true`인 값)이고, `outlineLength`는 `body.outline`이 배열이면 그 길이, 아니면 `undefined`이다. `section`이 객체가 아니면 `sectionId`는 `undefined`이다. 형식 검사(R-RT-06)보다 먼저 부른다. |
| R-RT-05 | If-Then | `verifyCheck`가 `ok: false`이면 시스템은 그 `response`를 바꾸지 않고 돌려주어야 한다(429 `section_retry_limit` 포함). 형식 검사, `createAnthropicClaudeClient`, `checkSection`을 부르지 않는다. |
| R-RT-06 | When | `verifyCheck`가 통과하면 시스템은 `parseCheckRequest(body)`로 형식을 확인해야 한다. `CheckInputError`가 나면 400 `invalid_request`를 돌려주고 `checkSection`을 부르지 않는다. 이 경우 호출 수는 이미 1 올라가 있다(R-RT-04가 먼저이므로). |
| R-RT-07 | When | 형식 검사가 통과하면 시스템은 `createAnthropicClaudeClient()`로 client를 만들고, `checkSection(parsed, client)`를 정확히 1번 불러야 한다. `parsed`는 `parseCheckRequest`의 반환값이다(원래 body가 아니다). |
| R-RT-08 | When | `checkSection`이 반환하면 시스템은 200과 `result`(`SectionCheckResult`)를 JSON으로 돌려주어야 한다. `log`(`CheckLog`)는 응답에 넣지 않는다. |
| R-RT-09 | Ubiquitous | route 모듈은 `export const maxDuration = 300`을 두어야 한다. 목차 하나의 예산 240초(`SECTION_DEADLINE_MS`)에 로그인·DB 확인 여유를 더한 값이다. |
| R-RT-10 | Ubiquitous | 시스템은 route 안에서 재시도하지 않는다. `checkSection`, `verifyCheck`, `requireUser`는 요청 1번에 각각 최대 1번만 부른다. 재시도는 브라우저가 상태 코드와 `code`를 보고 결정한다. |
| R-RT-11 | If-Then | `verifyCheck`가 통과한 뒤, 이미지 입력이 꺼져 있고(R-RT-12) `body.lecture`가 객체이며 `body.lecture.images`가 길이 1 이상의 배열이면, 시스템은 `parseCheckRequest`·`createAnthropicClaudeClient`·`checkSection`을 부르지 않고 400 `images_not_allowed`(6절 4행)를 돌려주어야 한다. 이미지 형식·크기는 보지 않는다(크기를 넘어도 413이 아니라 이 400). 호출 수는 이미 1 올라가 있다(R-RT-06과 같음). `images` 키가 없거나 `[]`이면 이 행에 해당하지 않고 지금과 같다(R-RT-06~08). `images`가 배열이 아니면 이 행에 해당하지 않고 R-RT-24대로 400 `invalid_request`다. 오류 body는 6절의 고정 문장이고, 응답과 로그에 이미지 `data`를 넣지 않는다(R-RT-27·42). |
| R-RT-12 | Ubiquitous | 이미지 입력은 환경 변수 `CHECK_VISION_ENABLED`가 정확히 문자열 `"true"`일 때만 켜진다. 없거나 그 밖의 값(`""`, `"TRUE"`, `"1"`, `"false"` 등)이면 꺼짐이다. route가 요청마다 `process.env`에서 읽는다. 켜짐이면 `images`는 R-RT-24~27·36대로 처리한다. `parseCheckRequest`와 검사 엔진(`lib/checker`)은 이 변수를 읽지 않는다. 그래서 `checkSection`을 직접 부르는 평가 스크립트(`eval --vision`)는 스위치와 관계없이 이미지를 보낸다. |

### 5.2 형식 검사 (`parseCheckRequest`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RT-20 | If-Then | 다음 중 하나라도 어기면 `parseCheckRequest`는 `CheckInputError`를 throw해야 한다. ① `checkId`는 빈 문자열이 아닌 문자열 ② `section`은 `{ id: string, title: string }`, `id`는 빈 문자열이 아님 ③ `outline`은 길이 1 이상의 배열이고 각 항목이 `{ id: string, title: string }` ④ `outline`의 `id`는 서로 다름 ⑤ `section.id`가 `outline`의 `id` 중 하나 ⑥ `note`는 `{ fileName: string, format: "docx" \| "pdf" \| "txt", paragraphs }`이고 `paragraphs`는 `{ id: string, text: string }`의 배열 ⑦ `lecture`는 `{ fileName: string, pages }`이고 `pages`는 `{ page: 1 이상의 정수, text: string }`의 배열 |
| R-RT-21 | Ubiquitous | 반환값은 계약의 필드만 담은 새 객체여야 한다. 계약에 없는 필드(최상위, `section`, `outline` 항목, `note`, `paragraphs` 항목, `lecture`, `pages` 항목의 여분 키, 예: `isEmpty`, `outlineLevel`)는 버린다. 문자열은 다듬지 않고(trim, 공백 정리 없이) 그대로 옮긴다(프롬프트 캐싱, 계약 "검사 흐름" 4절). 배열 순서를 바꾸지 않는다. (`lecture.images`는 아직 계약에 없지만 1-a 내부 확장으로 R-RT-26대로 옮긴다.) |
| R-RT-22 | Ubiquitous | 빈 `note.paragraphs`, 빈 `lecture.pages`, 쪽 번호 중복, 문단 ID 중복은 `parseCheckRequest`에서 막지 않는다. 각각 엔진이 처리한다(`check-claude.md` R-C1-01~04: 빈 문단은 건너뛰고, 나머지는 `CheckInputError`). |
| R-RT-23 | Ubiquitous | `CheckInputError`의 메시지에는 어긴 필드 이름만 넣고, 강의록·정리본 텍스트와 파일 이름은 넣지 않는다. |
| R-RT-24 | If-Then | `lecture.images` 키가 있으면 다음 중 하나라도 어길 때 `parseCheckRequest`는 `CheckInputError`를 throw해야 한다(400). ① 배열 ② 길이 `MAX_IMAGES`(40) 이하 ③ 각 항목이 객체 ④ `page`가 정수이고 `lecture.pages`의 `page` 값 중 하나 ⑤ `images` 안에서 `page`가 겹치지 않음 ⑥ `mediaType === "image/jpeg"` ⑦ `data`가 빈 문자열이 아닌 표준 base64(`/^[A-Za-z0-9+/]+={0,2}$/`, 길이가 4의 배수, 접두사·공백·줄바꿈 없음) ⑧ `data`를 디코딩한 첫 두 바이트가 `FF D8` |
| R-RT-25 | If-Then | R-RT-20·24를 모두 통과한 뒤, 이미지 한 장의 디코딩 크기(`data.length / 4 × 3 −` 끝 `=` 개수)가 `MAX_IMAGE_BYTES`(300,000)를 넘거나, 모든 `data` 길이의 합이 `MAX_IMAGES_BASE64_TOTAL`(3,500,000)을 넘으면 `parseCheckRequest`는 `CheckPayloadTooLargeError`를 throw해야 한다(413). 형식 검사가 크기 검사보다 먼저이므로 형식도 틀리고 크기도 넘는 요청은 400이다. |
| R-RT-26 | Ubiquitous | `lecture.images` 키가 없으면 반환값에도 `images` 키가 없다(지금과 같은 반환값). 있으면 새 배열에 항목마다 `{ page, mediaType, data }`만 담고(여분 키 버림), 순서와 `data` 문자열을 바꾸지 않는다. `images: []`는 통과하고 `[]`로 옮긴다. |
| R-RT-27 | Ubiquitous | 이미지 관련 오류 메시지(R-RT-24·25)에는 필드 이름(예: `lecture.images[3].data`)만 넣고 `data` 내용·크기 값은 넣지 않는다. route 로그(R-RT-42)에도 이미지 `data`를 넣지 않는다. |

### 5.3 오류 매핑

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RT-30 | If-Then | `createAnthropicClaudeClient` 또는 `checkSection`이 throw하면 시스템은 6절 표대로 상태 코드와 `code`를 정해 `{ error, code }`를 돌려주어야 한다. 위에서부터 먼저 맞는 행을 쓴다. |
| R-RT-31 | Ubiquitous | route가 만드는 `code`는 모두 소문자 snake_case다(4절 `CheckRouteErrorCode`). 엔진 오류 클래스의 대문자 `code`(`CLAUDE_TIMEOUT` 등)를 응답에 그대로 쓰지 않는다. |
| R-RT-32 | Ubiquitous | route가 만드는 `error`는 6절 표의 고정 문장이어야 한다. 잡은 오류의 `message`, SDK 응답 내용, 강의록·정리본 텍스트를 넣지 않는다. |
| R-RT-33 | If-Then | `ClaudeConfigError`(키·모델 설정 오류) 또는 `ClaudeUnavailableError`(크레딧 부족, API 키 인증·권한 실패)이면 시스템은 503 `service_unavailable`을 돌려주어야 한다. 둘 다 다시 보내도 성공하지 않는 오류이므로, 화면이 그 단원과 남은 단원을 보내지 않도록 이 `code`로 구분한다(8절). 두 원인은 응답에서 구분하지 않고 로그의 클래스 이름으로 구분한다(R-RT-41). |
| R-RT-34 | If-Then | `isClaudeApiError(e)`가 참인 그 밖의 SDK 오류(SDK 재시도 뒤에도 남은 429·5xx·529, 연결 오류 등)이면 시스템은 502 `claude_upstream_error`를 돌려주어야 한다. |
| R-RT-35 | If-Then | 표의 어느 행에도 맞지 않으면(코드 버그 등) 시스템은 500 `internal_error`를 돌려주어야 한다. |
| R-RT-36 | If-Then | `parseCheckRequest`가 `CheckPayloadTooLargeError`를 throw하면 시스템은 413 `payload_too_large`를 돌려주고 `createAnthropicClaudeClient`·`checkSection`을 부르지 않아야 한다. 호출 수는 이미 1 올라가 있다(R-RT-06과 같음). |

### 5.4 로그

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RT-40 | When | `checkSection`이 성공하면 시스템은 `checkId`, `sectionId`, `log`(`CheckLog`)를 `console.info`로 한 번 남겨야 한다. |
| R-RT-41 | When | route가 오류 응답을 만들면(6절 표) 시스템은 `checkId`, `sectionId`(있으면), 상태 코드, route `code`, 오류 클래스 이름(`e.name`)을 `console.error`로 한 번 남겨야 한다. 503 `service_unavailable`의 원인은 클래스 이름(`ClaudeConfigError` / `ClaudeUnavailableError`)으로 구분한다. `ClaudeUnavailableError`이면 `reason`과 `status`도 남긴다. |
| R-RT-42 | Ubiquitous | 로그에는 강의록·정리본 텍스트, 파일 이름, API 키, 모델 응답 원문, 잡은 오류의 `message`를 넣지 않는다. `requireUser`·`verifyCheck`가 실패해 그 `response`를 그대로 돌려줄 때는 route가 따로 로그를 남기지 않는다. |

## 6. 오류 → HTTP 매핑 표

위에서부터 먼저 맞는 행을 쓴다. "재시도"는 화면 처리 제안이다(8절, 계약 반영은 B·팀 합의).

| # | 원인 | 상태 | `code` | `error` (고정 문장) | 화면 재시도 |
|---|---|---|---|---|---|
| 1 | `requireUser` 실패 | 받은 그대로 | C의 `code` (`unauthorized`, `auth_not_configured`) | C의 문장 | 401: 안 함, 로그인으로 |
| 2 | JSON을 읽지 못함 / 객체가 아님 | 400 | `invalid_request` | `요청 형식이 올바르지 않습니다.` | 안 함 |
| 3 | `verifyCheck` 실패 | 받은 그대로 | C의 `code` (계약 C 표) | C의 문장 | C 표대로 |
| 4 | 이미지 입력 꺼짐 + `lecture.images` 1개 이상 (R-RT-11) | 400 | `images_not_allowed` | `이미지 입력은 사용할 수 없습니다.` | 안 함 (화면이 이미지 없이 보내야 함) |
| 5 | `CheckInputError` (route 형식 검사 또는 엔진) | 400 | `invalid_request` | `요청 형식이 올바르지 않습니다.` | 안 함 |
| 6 | `CheckPayloadTooLargeError` (이미지 크기, R-RT-25) | 413 | `payload_too_large` | `요청 크기가 너무 큽니다.` | 안 함 (1-b: 화면이 예산을 줄여 다시 보낼지 정함) |
| 7 | `ClaudeRefusalError` | 422 | `claude_refused` | `이 단원은 검사할 수 없습니다.` | 안 함 |
| 8 | `ClaudeOutputParseError` | 502 | `claude_output_invalid` | `검사 결과를 읽지 못했습니다.` | 그 단원만 1번 |
| 9 | `ClaudeTruncatedError` | 502 | `claude_truncated` | `검사 결과가 너무 길어 잘렸습니다.` | 그 단원만 1번 |
| 10 | `ClaudeTimeoutError` | 504 | `claude_timeout` | `검사 시간이 초과되었습니다.` | 그 단원만 1번 |
| 11 | `ClaudeConfigError` | 503 | `service_unavailable` | `검사 서비스를 지금 사용할 수 없습니다.` | **안 함. 남은 단원도 보내지 않음** |
| 12 | `ClaudeUnavailableError` | 503 | `service_unavailable` | `검사 서비스를 지금 사용할 수 없습니다.` | **안 함. 남은 단원도 보내지 않음** |
| 13 | `isClaudeApiError(e)`가 참인 그 밖의 SDK 오류 | 502 | `claude_upstream_error` | `검사 서버와 통신하지 못했습니다.` | 그 단원만 1번 |
| 14 | 그 밖 | 500 | `internal_error` | `서버 오류가 발생했습니다.` | 그 단원만 1번 |

- 11·12번은 응답이 같다. 둘 다 다시 보내도 나아지지 않는 오류이고, 배포 설정 실수(11)와 크레딧·키 문제(12)는 로그의 클래스 이름으로 구분한다(R-RT-41).
- 6번 413은 우리 route가 만든 JSON body(`{ error, code }`)다. body가 4.5MB를 넘으면 route에 닿기 전에 Vercel이 JSON이 아닌 413을 돌려준다. 화면은 1-b에서 두 경우를 모두 413 상태로 처리한다.

## 7. 테스트 대응표

### 7.1 `tests/check-route.test.ts`

`vi.mock`으로 `../lib/auth/require-user`, `../lib/db/checks`, `../lib/checker/server`를 가짜로 바꾼다. 실제 Supabase·Anthropic API·네트워크를 쓰지 않는다. 강의록·정리본은 `[예시]` 문장을 쓴다. 오류 클래스는 실제 `lib/checker/errors.ts`의 것을 쓴다. `isClaudeApiError`는 가짜가 테스트용 `FakeSdkError` 인스턴스에만 참을 돌려준다.

| 요구사항 | 테스트 |
|---|---|
| R-RT-01, 02 | `requireUser`가 401 응답 → 같은 status·body, `request.json` 전에 끝남(깨진 JSON을 보내도 401), `verifyCheck`·`checkSection`·`createAnthropicClaudeClient` 0회. 500 `auth_not_configured`도 그대로 |
| R-RT-03 | 깨진 JSON, `null`, `[]`, `"x"`, `3` → 400 `invalid_request`, `verifyCheck` 0회 |
| R-RT-04 | 정상 요청 → `verifyCheck` 1회, 인자 `(checkId, "s01", { auth: <requireUser 결과>, outlineLength: 2 })`. `requireUser` 1회. `outline`이 배열이 아님 → `outlineLength: undefined`. `section` 없음 → `sectionId: undefined` |
| R-RT-04 (순서) | 호출 순서 `requireUser` → `verifyCheck` → `createAnthropicClaudeClient` → `checkSection` |
| R-RT-05 | `verifyCheck`가 404 `check_not_found` / 429 `section_retry_limit` → 같은 status·body, `checkSection`·`createAnthropicClaudeClient` 0회 |
| R-RT-06 | `verifyCheck` 통과 + 형식 오류(`note.format: "hwp"`) → 400 `invalid_request`, `verifyCheck` 1회, `checkSection` 0회 |
| R-RT-07 | `checkSection` 1회, 첫 인자 = 여분 필드를 뺀 요청(`isEmpty` 없음), 둘째 인자 = `createAnthropicClaudeClient`가 돌려준 객체 |
| R-RT-08 | 200, body = 가짜 `checkSection`의 `result`(`toEqual`), body에 `log` 키 없음 |
| R-RT-09 | route 모듈의 `maxDuration === 300` |
| R-RT-10 | 모든 오류 경우에 `checkSection` 최대 1회, `verifyCheck` 최대 1회 |
| R-RT-30~35 | 6절 5·7~14행: 가짜 `checkSection`(11행은 `createAnthropicClaudeClient`)이 해당 오류를 throw → 표의 status·`code`·`error` |
| R-RT-11 | 꺼짐(변수 없음)에서 정상 이미지 1장 → 400 `images_not_allowed`(body는 6절 4행 그대로), `verifyCheck` 1회, `createAnthropicClaudeClient`·`checkSection` 0회. 300,001바이트 이미지 → 413이 아니라 400 `images_not_allowed`. `images: []`·`images` 없음 → 200, `checkSection` 1회. `images`가 객체 → 400 `invalid_request`. `console.error` 1회, 인자에 `images_not_allowed`, 응답·로그에 `data` 표식 없음 |
| R-RT-12 | 변수 값 `"false"`·`"TRUE"`·`"1"`·`""` → 400 `images_not_allowed`. `"true"` → 200, `checkSection` 첫 인자에 같은 `images`. 아래 R-RT-26·36·27 이미지 테스트는 `"true"`로 둔다 |
| R-RT-36 | (켜짐) 300,001바이트 이미지 → 413 `payload_too_large`, `verifyCheck` 1회, `createAnthropicClaudeClient`·`checkSection` 0회. 이미지 없는 정상 요청 → `checkSection` 첫 인자에 `images` 키 없음(회귀) |
| R-RT-31 | 위 응답의 `code`가 모두 `/^[a-z_]+$/` |
| R-RT-32 | 오류 `message`에 넣은 표식 문자열(`SECRET-MSG`)이 응답 body에 없음 |
| R-RT-33 | `ClaudeUnavailableError("billing", 400)`, `("auth", 401)` → 503 `service_unavailable`. `createAnthropicClaudeClient`가 `ClaudeConfigError`를 throw → 503 `service_unavailable`, `checkSection` 0회 |
| R-RT-35 | `new Error("x")`, `throw "문자열"` → 500 `internal_error` |
| R-RT-40 | 성공 → `console.info` 1회, 인자에 `checkId`·`sectionId`·`log` 포함 |
| R-RT-41 | `ClaudeUnavailableError` 503 → `console.error` 1회, 인자에 `503`, `service_unavailable`, `ClaudeUnavailableError`, `billing` 포함. `ClaudeConfigError` 503 → 인자에 `ClaudeConfigError` 포함 |
| R-RT-42 | 성공·오류 경우 모두 `console.info`/`console.error` 인자를 직렬화한 문자열에 강의록·정리본 표식(`LECTURE-TEXT`, `NOTE-TEXT`), 파일 이름 표식, `SECRET-MSG`가 없음. `requireUser`·`verifyCheck` 실패 시 `console.error` 0회 |

### 7.2 `tests/check-route-request.test.ts` (`parseCheckRequest`, 순수 함수)

| 요구사항 | 테스트 |
|---|---|
| R-RT-20 | 정상 요청 통과. ①~⑦ 각각 어긴 요청(필드 없음, 타입 틀림, 빈 `outline`, `outline` id 중복, `section.id`가 `outline`에 없음, `format: "hwp"`, `page: 0`·`1.5`·`"1"`) → `CheckInputError` |
| R-RT-21 | 여분 키(최상위 `extra`, 문단 `isEmpty`·`outlineLevel`, 쪽 `extra`) 제거. 앞뒤 공백이 있는 문자열이 그대로. 배열 순서 그대로. 반환값이 입력과 다른 객체 |
| R-RT-22 | `paragraphs: []`, `pages: []`, 쪽 번호 중복, 문단 ID 중복 → throw하지 않음 |
| R-RT-23 | 오류 메시지에 입력 텍스트·파일 이름 표식이 없음 |
| R-RT-24 | 정상 이미지(`/9j/` 로 시작하는 base64, 즉 `FF D8 FF`) 통과. 각각 어긴 요청 → `CheckInputError`: `images`가 객체 / 41개 / 항목이 문자열 / `page` `1.5`·`"1"`·`pages`에 없는 번호 / `page` 중복 / `mediaType: "image/png"` / `data` `""`·`"data:image/jpeg;base64,…"`·줄바꿈 포함·길이 4의 배수 아님·`-`·`_` 포함 / PNG 바이트(`iVBOR…`) |
| R-RT-25 | 디코딩 300,000바이트 → 통과, 300,001바이트 → `CheckPayloadTooLargeError`. 합계 3,500,000 → 통과, 3,500,004 → `CheckPayloadTooLargeError`. 형식도 틀리고 크기도 넘음 → `CheckInputError`. `CheckPayloadTooLargeError`는 `CheckInputError`의 인스턴스가 아님 |
| R-RT-26 | `images` 없음 → 반환값에 `images` 키 없음(`"images" in` 거짓). 있음 → 여분 키 제거, 순서·`data` 그대로(`toBe`), 새 배열. `[]` → `[]` |
| R-RT-27 | 위 오류 메시지에 `data` 표식 문자열이 없음 |
| R-RT-12 | `CHECK_VISION_ENABLED`가 `"false"`여도 `parseCheckRequest`는 정상 이미지를 통과시킨다(스위치를 읽지 않음) |

## 8. 화면(B, 김민서)에 요청할 사항

2026-12-10에 `app/`, `components/`, `lib/`를 grep으로 확인했다. **화면은 `/api/check` 응답의 `code` 문자열로 분기하지 않는다.** 상태 코드로만 판단한다(`lib/client/api.ts:557`의 401, `kindFromStatus` `lib/client/api.ts:572-576`). 그래서 code를 소문자로 통일해도 **깨지는 곳은 없다.** 코드에 있는 `"unauthorized"`(`app/check/page.tsx:239, 293`, `components/CheckProgress.tsx:31`, `lib/client/api.ts:162, 529, 559`)는 응답 `code`가 아니라 화면이 정한 `CheckErrorKind` 값이고, 401 상태로 정해진다.

다만 이 명세의 동작을 화면이 살리려면 아래 수정이 필요하다. A는 화면 파일을 고치지 않고 요청만 한다.

| 위치 | 지금 | 요청 |
|---|---|---|
| `lib/client/api.ts:560-567` (`postJson`) | 오류 body의 `code`를 읽지 않고, `error`를 `CheckError.message`로 쓴다 | `code`도 읽어 `CheckError`에 담는다. `error`는 개발자용이라 화면 문구로 쓰지 않는다(계약 4절) |
| `lib/client/api.ts:572-576` (`kindFromStatus`), `:180` (`isRetryable`) | 503 → `server` → 자동 재시도 대상 | 503 `service_unavailable` → 재시도하지 않는 새 종류(예: `unavailable`). **그 단원과 남은 단원을 보내지 않고** 검사를 멈춘다. 계속 보내면 단원마다 호출 수(단원당 3번)를 쓰고 같은 실패가 반복된다 |
| `components/CheckProgress.tsx:27-34` (`ERROR_MSG`) | `unavailable`에 해당하는 문구 없음 | 예: "지금 검사 서비스를 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요." |
| `kindFromStatus`의 429 | `rateLimit` → "지금 검사 요청이 많아요. 1분쯤 뒤에…" | `/api/check`의 429는 `section_retry_limit`(이 단원을 이미 3번 검사함)이다. 기다려도 풀리지 않으므로 다른 문구, "다시 검사" 버튼 숨김(C 계약 표) |
| 422 `claude_refused` | `other` → "다시 검사해 주세요." | "이 단원은 검사할 수 없었어요.", 재시도 버튼 숨김(계약 4절) |
| 404 `check_not_found`, 409 `check_expired`, 400 `invalid_check_id` | `other` → 그 단원만 실패 | 검사를 처음부터 다시 시작(C 계약 표) |

## 9. 범위 밖 / 미결

- **429 모순(C에게 요청)**: main 계약과 C 브랜치 계약의 POST /api/check 절은 "이 API는 `429`를 쓰지 않는다"고 하지만, `verifyCheck`는 429 `section_retry_limit`을 돌려준다. route는 그대로 전달한다(R-RT-05). 계약 문장 정리는 C에게 요청한다.
- **형식 오류도 호출 수를 쓴다**: `verifyCheck`가 형식 검사보다 먼저이므로(팀 합의 순서), 형식이 틀린 요청도 그 단원 호출 수 1을 쓴다. 화면 코드 버그에서만 생기므로 받아들인다.
- **요청 크기**: 텍스트에는 route 상한을 두지 않는다(Vercel 4.5MB). 이미지는 R-RT-24·25로 한 장 300,000바이트(디코딩), 합계 base64 3,500,000자, 최대 40장으로 묶는다. 렌더러 예산(3,000,000)보다 0.5MB 크게 잡아 브라우저 렌더링의 바이트 차이를 흡수하고, 텍스트(약 0.1MB)를 더해도 4.5MB 아래에 남게 했다.
- **크기 초과를 413으로 둔 이유(확정, 2026-12-10)**: 400(`invalid_request`)은 "화면 코드 버그"라 다시 보내도 소용없다는 뜻이다. 크기 초과는 형식은 맞고 양만 많은 경우라, 화면이 예산을 줄여(품질·해상도·쪽 수) 다시 보낼 수 있다. HTTP 의미(413 Content Too Large)와도 맞고, Vercel이 4.5MB 초과에 413을 돌려주므로 화면은 "413 = 줄여서 다시"로 한 갈래로 처리할 수 있다. 개수 초과(41장 이상)는 렌더러가 만들 수 없는 값이라 형식 오류(400)로 둔다.
- **이미지 입력 스위치 안내(공동 파일)**: `.env.example`은 공동 파일이라 이 작업에서 고치지 않는다. PR 설명에 `CHECK_VISION_ENABLED`(정확히 `true`일 때만 켜짐, 기본 꺼짐)를 안내하고 추가는 팀 합의로 한다.
- **1-a에서 화면은 이미지를 보내지 않는다**: R-RT-24~27·36은 이미지가 있을 때만 동작하므로 지금 동작은 바뀌지 않는다. `api-contract.md`에 `images`·413을 적는 일은 1-b(팀 합의)다.
- **route PR에서 api-contract.md 정리**: 검사 흐름 절 통합, code 표 소문자 통일·503 추가, 재시도 규칙 통일, 낡은 미정 표시 삭제, 코드 예시 ?. 처리. 429·공통 body 문장은 C 확인 후.
- **다른 문서 반영(제안, 합의 필요)**: `docs/plans/route.md` 2절과 `docs/specs/check-claude.md` 8절의 "route의 HTTP 매핑"은 이 명세를 가리키도록 바꾼다.
- **예시 `checkId` 형식**: `verifyCheck`는 UUID만 받는데, `shared/mock-result.json`(`c-mock-0001`)과 `docs/api-contract.md` 요청 예시(`c-20261209-ab12`)는 UUID가 아니다. route 테스트는 `verifyCheck`를 가짜로 바꾸므로 영향이 없고, 테스트의 `checkId`는 UUID를 쓴다. 예시 값 정리는 C·공동 합의 사항으로 남긴다.

## 10. 변경 이력

| 날짜 | 변경 | 승인 |
|---|---|---|
| 2026-12-10 | 초안. 순서 `requireUser → JSON → verifyCheck → 형식 검사 → checkSection`, route `code` 소문자 통일, 크레딧·인증 오류는 503 `service_unavailable`(분류는 `anthropicClient`의 `ClaudeUnavailableError`). | A 강지원 |
| 2026-12-10 | 미결 결정: `ClaudeConfigError`도 다시 보내도 성공하지 않으므로 500 `claude_config_invalid` 대신 503 `service_unavailable`로 매핑(R-RT-33, 6절 9행). 원인은 로그의 클래스 이름으로 구분(R-RT-41). 요청 크기 상한은 route에서 두지 않고 비전 입력 작업 때 다시 정함(9절). | A 강지원 |
| 2026-12-10 | 4절: `CheckRouteErrorCode`를 route 파일 안에서만 쓰는 타입으로 바꿈(내보내지 않음). Next route 파일은 HTTP 메서드와 설정값 외의 export를 두지 않는 규칙에 맞춤. | A 강지원 |
| 2026-12-10 | 비전 입력 1-a. `lecture.images` 형식 검사(R-RT-24, 400)와 크기 검사(R-RT-25, 413 `payload_too_large`), 반환값 규칙(R-RT-26), 오류 메시지·로그에 `data` 없음(R-RT-27), 413 매핑(R-RT-36, 6절 5행 추가로 뒤 행 번호 하나씩 밀림). `parseCheckRequest` 반환 타입을 `CheckSectionInput`으로. 9절 요청 크기 갱신. | A 강지원 |
| 2026-12-10 | PR #13 리뷰 반영. 이미지 입력을 서버에서 기본으로 막음: `CHECK_VISION_ENABLED`가 정확히 `"true"`일 때만 `lecture.images`를 받고, 꺼짐이면 1장 이상에 400 `images_not_allowed`(R-RT-11·12, 4절 code 추가, 6절 4행 추가로 뒤 행 번호 하나씩 밀림). 엔진·평가 스크립트는 스위치를 읽지 않음. | A 강지원 |
