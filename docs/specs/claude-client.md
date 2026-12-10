# 명세: Anthropic API 클라이언트 (`lib/checker/anthropicClient.ts`)

- 상태: 초안 (2026-12-10)
- 담당: A 강지원
- 관련: `docs/specs/check-claude.md`(`ClaudeClient` 인터페이스, `CheckLog`), `docs/specs/check-route.md`(HTTP 매핑), `docs/plans/route.md`
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

`docs/specs/check-claude.md`의 `ClaudeClient` 인터페이스를 공식 SDK(`@anthropic-ai/sdk`)로 구현한다. `checkSection`이 만든 `ClaudeRequest`(① 지시문, ② 캐시 구간, ③ 목차)를 Messages API 요청으로 바꿔 보내고, 응답 텍스트·토큰 사용량·실제 응답 모델을 돌려준다.

판단 품질과 모델 비교는 이 명세의 대상이 아니다. 단위 테스트는 **설정 읽기, 요청 조립, 응답 해석, 오류 전달**만 확인하고 실제 API를 부르지 않는다. 실제 호출은 스모크 스크립트(7절)로 사람이 직접 확인한다.

## 2. 범위

**포함**
- 키·모델 환경변수 읽기와 SDK 클라이언트 생성 옵션(타임아웃, 재시도)
- 요청 조립(프롬프트 캐싱, 구조화 출력, effort, 거절 fallback)
- 응답 해석(`stop_reason`, 텍스트, usage, 모델)
- 다시 보내도 성공하지 않는 SDK 오류(크레딧 부족, 인증·권한 실패)를 `ClaudeUnavailableError`로 구분하기(5.5절)
- 서버 전용 입구(`lib/checker/server.ts`)
- 스모크 스크립트 `scripts/smoke-check.ts`

**범위 밖**
- `app/api/check` route(인증, HTTP 상태 코드, `maxDuration`)
- 브라우저가 목차를 보내는 순서·동시성(캐시 적중에 영향, 9절)
- 판단 품질 평가와 최종 기본 모델 결정(9절)

## 3. 의존성

| 패키지 | 버전 | 구분 | 용도 |
|---|---|---|---|
| `@anthropic-ai/sdk` | `^1.18.0` | dependencies | Messages API 호출 |
| `server-only` | 최신 | dependencies | 서버 전용 입구가 브라우저 번들에 들어가면 빌드 실패 |
| `tsx` | `^4.23.15` | devDependencies | 스모크 스크립트 실행 |

## 4. 공개 인터페이스

```ts
// lib/checker/claudeClient.ts (check-claude.md §3 변경분)
export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}
export interface ClaudeResponse {
  text: string;
  /** 실제 클라이언트는 항상 채운다. 테스트용 가짜 클라이언트는 생략할 수 있다 */
  usage?: ClaudeUsage;
  /** 실제로 응답한 모델 ID. fallback이 일어나면 요청한 모델과 다르다 */
  model?: string;
}
export interface ClaudeCallOptions {
  timeoutMs: number;   // 시도 1번당 타임아웃. checkSection이 남은 예산 이하로 준다
  signal: AbortSignal; // 목차 예산이 끝나면 abort
}
export interface ClaudeClient {
  complete(req: ClaudeRequest, options?: ClaudeCallOptions): Promise<ClaudeResponse>;
}

// lib/checker/limits.ts — 시간·재시도 값은 이 파일에만 둔다 (check-claude.md R-C1-27)
export const REQUEST_TIMEOUT_MS = 60_000;
export const MAX_RETRIES = 1;
export const SECTION_DEADLINE_MS = 240_000;
export const PARSE_MAX_ATTEMPTS = 2;
export const PARSE_RETRY_MIN_REMAINING_MS = 30_000;

// lib/checker/prompt.ts (추가)
/** 모델 응답 JSON 스키마. 구조화 출력(output_config.format)에 쓴다 */
export const OUTPUT_SCHEMA: Record<string, unknown>;

// lib/checker/anthropicClient.ts
export const SUPPORTED_MODELS: readonly ["claude-sonnet-5-5", "claude-opus-5-5"];
export const DEFAULT_MODEL: "claude-sonnet-5-5";
export const MAX_TOKENS: 16000;
export const EFFORT: "medium";
export const FALLBACK_BETA: "server-side-fallback-2026-07-01";
export const STRUCTURED_OUTPUT_DEFAULT: boolean; // true (6절)

type Env = Record<string, string | undefined>;

export interface ClientConfig {
  model: string;
  structuredOutput: boolean;
}

/** 키와 모델을 읽어 검사한다. 순수 함수 */
export function readConfig(env: Env): { apiKey: string; model: string };

/** SDK 생성자 옵션. 순수 함수 */
export function buildSdkOptions(apiKey: string): {
  apiKey: string;
  authToken: null;
  timeout: number;
  maxRetries: number;
};

/** ClaudeRequest → Messages API 요청 본문. 순수 함수 */
export function buildMessageParams(req: ClaudeRequest, config: ClientConfig): object;

/** SDK 응답 → ClaudeResponse. stop_reason에 따라 throw */
export function parseMessage(message: SdkMessage): ClaudeResponse;

export function createAnthropicClaudeClient(options?: {
  env?: Env;                       // 기본 process.env
  sdk?: { beta: { messages: { create(params: object, opts: { timeout: number; signal?: AbortSignal }): Promise<SdkMessage> } } }; // 테스트용 주입
  structuredOutput?: boolean;      // 기본 STRUCTURED_OUTPUT_DEFAULT
}): ClaudeClient;

/** SDK가 던진 오류가 다시 보내도 성공하지 않는 경우면 ClaudeUnavailableError, 아니면 null. 순수 함수 (5.5절) */
export function classifyUnavailable(err: unknown): ClaudeUnavailableError | null;
/** e가 SDK의 APIError(연결 오류 등 하위 클래스 포함)인지 (R-CL-39) */
export function isClaudeApiError(e: unknown): boolean;

// lib/checker/errors.ts (추가)
export class ClaudeConfigError extends Error { readonly code: "CLAUDE_CONFIG_INVALID" }
export class ClaudeRefusalError extends Error { readonly code: "CLAUDE_REFUSED"; readonly category: string | null }
export class ClaudeTruncatedError extends Error { readonly code: "CLAUDE_TRUNCATED" }
export type ClaudeUnavailableReason = "billing" | "auth";
/** 크레딧 부족, API 키 인증·권한 실패. 다시 보내도 성공하지 않는다 (5.5절) */
export class ClaudeUnavailableError extends Error {
  readonly code: "CLAUDE_UNAVAILABLE";
  readonly reason: ClaudeUnavailableReason;
  readonly status: number; // 원래 SDK 오류의 HTTP 상태 (400·401·402·403)
  constructor(reason: ClaudeUnavailableReason, status: number);
}
// ClaudeTimeoutError(CLAUDE_TIMEOUT)는 checkSection이 낸다 (check-claude.md R-C1-29)

// lib/checker/server.ts — route는 이 파일로만 가져온다
import "server-only";
export { checkSection } from "./checkSection";
export { createAnthropicClaudeClient, isClaudeApiError } from "./anthropicClient";
```

`SdkMessage`는 SDK가 내보내는 beta 메시지 타입을 쓴다. 직접 같은 모양의 타입을 새로 정의하지 않는다.

## 5. 요구사항

### 5.1 설정

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-01 | Ubiquitous | 시스템은 API 키를 `env.ANTHROPIC_API_KEY`에서만 읽어야 한다. 키 파일(`.env.local` 등)을 코드에서 직접 열지 않는다. |
| R-CL-02 | If-Then | `ANTHROPIC_API_KEY`가 없거나 공백뿐이면 `createAnthropicClaudeClient`는 SDK 클라이언트를 만들지 않고 `ClaudeConfigError`를 throw해야 한다. |
| R-CL-03 | Ubiquitous | 시스템은 SDK에 `apiKey`를 명시하고 `authToken: null`을 넘겨, 환경의 다른 인증 수단(`ANTHROPIC_AUTH_TOKEN`, `ant` 로그인 프로필)을 쓰지 않아야 한다. |
| R-CL-04 | Ubiquitous | 모델은 `env.ANTHROPIC_MODEL`의 앞뒤 공백을 지운 값이다. 없거나 빈 문자열이면 `DEFAULT_MODEL`(`claude-sonnet-5-5`)을 쓴다. |
| R-CL-05 | If-Then | 모델이 `SUPPORTED_MODELS`(`claude-sonnet-5-5`, `claude-opus-5-5`)에 없으면 `createAnthropicClaudeClient`는 `ClaudeConfigError`를 throw해야 한다. 오류 메시지에는 허용 목록만 넣는다. |
| R-CL-06 | Ubiquitous | SDK 클라이언트는 `createAnthropicClaudeClient` 호출 1번에 1번만 만들고, `timeout: REQUEST_TIMEOUT_MS`(60000ms, 시도 1번당), `maxRetries: MAX_RETRIES`(1)로 만들어야 한다. 값은 `lib/checker/limits.ts`에서 가져오고 이 모듈에 숫자를 따로 쓰지 않는다. |
| R-CL-07 | Ubiquitous | 네트워크·서버 오류 재시도(408, 409, 429, 5xx, 529, 연결 오류)는 SDK에 맡긴다. 시스템은 자체 재시도 루프를 두지 않는다. 이 재시도는 `checkSection`의 파싱 재시도(R-C1-23)와 별개다. |
| R-CL-08 | Ubiquitous | route는 `lib/checker/server.ts`로만 엔진을 가져와야 한다. 이 파일은 첫 줄에 `import "server-only"`를 둔다. `anthropicClient.ts`에는 `server-only`를 넣지 않는다(테스트·스모크 스크립트에서 불러오기 위해). |
| R-CL-09 | Ubiquitous | 키는 `NEXT_PUBLIC_` 접두사가 붙은 환경변수로 두지 않는다. `.env.example`에는 값이 빈 `ANTHROPIC_API_KEY=`, `ANTHROPIC_MODEL=` 항목만 둔다. |

### 5.2 요청 조립 (`buildMessageParams`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-10 | Ubiquitous | 요청은 `model: config.model`, `max_tokens: 16000`이어야 한다. 스트리밍하지 않는다. |
| R-CL-11 | Ubiquitous | `system`은 `req.system` 문자열을 그대로 쓴다. |
| R-CL-12 | Ubiquitous | `messages`는 `user` 메시지 하나다. 내용은 `req.cachedContext`의 블록을 순서대로 바꾼 것(R-CL-23) 뒤에 `req.userContent` text 블록 하나를 붙인 배열이다. `cachedContext`의 **마지막 블록에만** `cache_control: { type: "ephemeral" }`을 단다. 텍스트와 이미지 데이터는 바꾸지 않는다. |
| R-CL-13 | Ubiquitous | 요청 전체에서 `cache_control`은 R-CL-12의 한 곳에만 있어야 한다. 최상위 `cache_control`은 두지 않는다. 캐시되는 구간은 ①(system)과 ② 전체(이미지 포함)다. |
| R-CL-14 | Ubiquitous | `output_config.effort`는 `"medium"`이다. `thinking`, `temperature`, `top_p`, `top_k`는 넣지 않는다(두 모델 모두 adaptive 사고가 기본으로 켜진다). |
| R-CL-15 | Where | 구조화 출력이 켜져 있으면 `output_config.format`은 `{ type: "json_schema", schema: OUTPUT_SCHEMA }`이다. 꺼져 있으면 `format` 키를 넣지 않는다(`effort`는 유지). |
| R-CL-16 | Ubiquitous | 요청에는 `betas: ["server-side-fallback-2026-07-01"]`와 `fallbacks: "default"`가 있어야 한다. 구조화 출력을 끄더라도 fallback은 유지한다. |
| R-CL-17 | Ubiquitous | `buildMessageParams`는 순수 함수다. 같은 입력이면 깊은 비교로 같은 값을 반환하고, 시각·난수·호출 횟수에 의존하지 않는다(캐시 접두사가 바뀌지 않게). |
| R-CL-18 | When | `complete(req, options)`가 불리면 시스템은 `sdk.beta.messages.create`를 정확히 1번 호출해야 한다. |
| R-CL-19 | When | `create`의 두 번째 인자(요청별 옵션)는 `{ timeout: options.timeoutMs, signal: options.signal }`이어야 한다. `options`가 없으면 `{ timeout: REQUEST_TIMEOUT_MS }`이다. 요청 본문(첫 인자)은 `options`와 상관없이 R-CL-17대로 같다(캐시 접두사 유지). |
| R-CL-23 | Ubiquitous | `ContextBlock`은 다음처럼 바꾼다. text → `{ type: "text", text }`. image → `{ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }`(`data`는 같은 문자열, 다시 인코딩하지 않음). 블록 순서는 바꾸지 않고, 블록을 합치거나 나누지 않는다. |
| R-CL-24 | Where | `cachedContext`가 text 블록 하나이면(이미지 없음) 요청 본문은 이번 변경 전과 같아야 한다. 즉 `content`는 `[{ type: "text", text: <cachedContext[0].text>, cache_control: { type: "ephemeral" } }, { type: "text", text: req.userContent }]`이다(캐시 접두사와 기존 평가 결과 유지). |
| R-CL-25 | If-Then | `cachedContext`가 빈 배열이거나 마지막 블록이 text가 아니면 `buildMessageParams`는 SDK를 부르기 전에 `Error`를 throw한다(엔진 버그. R-C1-18 ④로 생기지 않는다). 메시지에 블록 내용을 넣지 않는다. |

### 5.3 출력 스키마 (`OUTPUT_SCHEMA`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-20 | Ubiquitous | `OUTPUT_SCHEMA`는 `{ issues: Issue[] }` 객체다. `Issue`는 `concept`(string), `category`(enum `essential`/`supplement`/`optional`), `reason`(string), `sourcePage`(integer), `sourceQuote`(string), `suggestedText`(string 또는 null), `targetParagraphId`(string)의 7개 필드를 모두 `required`로 둔다. 모든 객체는 `additionalProperties: false`다. |
| R-CL-21 | Ubiquitous | `OUTPUT_SCHEMA`는 `lib/checker/prompt.ts`에 `SYSTEM_PROMPT`와 함께 둔다. 스키마가 바뀌면 `PROMPT_VERSION`도 바꾼다(R-C1-17). 이번 도입으로 `PROMPT_VERSION`을 올린다. |
| R-CL-22 | Ubiquitous | 구조화 출력을 써도 `checkSection`의 파싱(R-C1-21~24)과 항목 검증(R-C1-30~39)은 그대로 둔다. 스키마는 1차 보장이고 코드 검증이 최종 판단이다. |

### 5.4 응답 해석 (`parseMessage`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-30 | If-Then | `stop_reason`이 `"refusal"`이면(fallback 모델까지 모두 거절) 시스템은 `ClaudeRefusalError`를 throw해야 한다. `category`는 `stop_details?.category ?? null`이다. |
| R-CL-31 | If-Then | `stop_reason`이 `"max_tokens"` 또는 `"model_context_window_exceeded"`이면 시스템은 `ClaudeTruncatedError`를 throw해야 한다. 잘린 응답은 같은 요청으로 다시 보내도 또 잘릴 가능성이 높으므로 파싱 재시도로 넘기지 않는다(R-C1-25에 따라 `checkSection`도 재시도하지 않는다). |
| R-CL-32 | Ubiquitous | 그 밖의 경우 `text`는 `content` 중 `type: "text"` 블록의 `text`를 순서대로 구분자 없이 이은 문자열이다. `thinking`, `fallback` 등 다른 블록은 무시한다. text 블록이 없으면 `""`이다(`checkSection`이 파싱 실패로 처리한다). |
| R-CL-33 | Ubiquitous | `usage`는 응답 `usage`의 `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`를 각각 `inputTokens`, `outputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens`로 옮긴다. 값이 없거나 `null`이면 0이다. |
| R-CL-34 | Ubiquitous | `model`은 응답의 `model` 값이다. fallback이 일어나면 실제로 응답한 모델이 들어간다. |
| R-CL-35 | If-Then | SDK가 throw하면(재시도 후 최종 실패 포함) 시스템은 `classifyUnavailable(err)`로 먼저 분류해야 한다. 결과가 `ClaudeUnavailableError`이면 그것을 throw하고, `null`이면 원래 오류 객체를 감싸거나 바꾸지 않고 그대로 전달한다. |
| R-CL-36 | Ubiquitous | 이 모듈이 만드는 오류 메시지에는 API 키, 강의록·정리본 텍스트, 이미지 데이터, 모델 응답 원문을 넣지 않아야 한다. |

### 5.5 다시 보내도 성공하지 않는 오류 (`classifyUnavailable`)

크레딧이 부족하거나 키가 틀리면 같은 요청을 몇 번 보내도 실패한다. SDK는 이 오류들(400·401·402·403)을 스스로 재시도하지 않지만(R-CL-07), 위쪽(평가 스크립트, 브라우저)이 일반 오류로 보고 재시도하면 실패만 쌓인다. 그래서 SDK를 아는 이 모듈에서 따로 구분한다. route는 이 오류를 503 `service_unavailable`로 바꾼다(`check-route.md` R-RT-33).

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-37 | If-Then | `err`가 SDK의 `APIError`이고 다음 중 하나이면 `classifyUnavailable`은 `ClaudeUnavailableError`를 돌려주어야 한다. ① `status`가 401 또는 403 → `reason: "auth"` ② `status`가 402 → `reason: "billing"` ③ `type`(응답 `error.type`)이 `"billing_error"` → `reason: "billing"` ④ `status`가 400이고 `apiMessage`(없으면 `message`)에 `credit balance is too low`가 대소문자 구분 없이 들어 있음 → `reason: "billing"`. 위에서부터 먼저 맞는 것을 쓴다. `status` 필드는 원래 오류의 `status`다. 그 밖(다른 400, 404, 408, 409, 413, 429, 5xx, 529, 연결 오류, 사용자 abort, `APIError`가 아닌 값)은 `null`이다. |
| R-CL-38 | Ubiquitous | `ClaudeUnavailableError`의 메시지는 `reason`과 `status`만으로 만든 고정 문장이어야 한다. SDK 오류의 메시지, 요청 ID, 응답 body를 넣지 않는다(R-CL-36). `name`은 `"ClaudeUnavailableError"`, `code`는 `"CLAUDE_UNAVAILABLE"`이다. |
| R-CL-39 | Ubiquitous | `isClaudeApiError(e)`는 `e instanceof APIError`(SDK의 `APIError`와 `APIConnectionError` 등 하위 클래스)일 때만 참이다. `lib/checker/server.ts`는 `isClaudeApiError`를 내보낸다. route는 SDK를 직접 import하지 않고 이 함수로 그 밖의 SDK 오류를 구분한다(`check-route.md` R-RT-34). |

- ④는 SDK 주석("메시지 문구로 판단하지 말 것")과 어긋난다. 그래도 2026-12-10 평가에서 실제로 받은 크레딧 부족 응답이 `400 invalid_request_error`와 이 문구였으므로 보조 조건으로 둔다.

## 6. 구조화 출력을 끄는 조건

- 기본은 켬(`STRUCTURED_OUTPUT_DEFAULT = true`)이다.
- 스모크 스크립트를 실행했을 때, 구조화 출력(`output_config.format`)과 fallback beta(`fallbacks`)를 함께 보낸 요청이 **400 `invalid_request_error`**로 거절되면 다음을 한다.
  1. `STRUCTURED_OUTPUT_DEFAULT`를 `false`로 바꾼다. fallback은 유지한다(R-CL-16).
  2. 스모크 스크립트를 다시 실행해 정상 응답을 확인한다.
  3. 이 명세 10절 변경 이력에 날짜, 400 오류 메시지 요지, 바꾼 값을 남긴다.
- 다른 이유의 400(모델 ID 오류, 스키마 오류 등)은 이 조건에 해당하지 않는다. 원인을 고친다.
- 끈 뒤에도 파싱 재시도(R-C1-23)가 JSON 형식 오류를 처리한다.

## 7. 스모크 스크립트 (`scripts/smoke-check.ts`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-CL-40 | Ubiquitous | `npm run smoke:check`로 실행한다. 스크립트는 `tsx --env-file=.env.local scripts/smoke-check.ts`다. 키는 Node가 환경변수로 읽고 스크립트는 `.env.local`을 열지 않는다. |
| R-CL-41 | Ubiquitous | `npm test`(vitest)에는 포함하지 않는다. `tests/` 밖에 두고 이름에 `.test.`를 쓰지 않는다. |
| R-CL-42 | Ubiquitous | 입력은 `[예시]` 문장으로 만든 가짜 강의록 2쪽, 정리본 목차 1개(문단 2~3개), outline 1줄이다. 실제 강의록을 쓰지 않는다. ①+② 합이 512토큰(두 모델의 캐시 최소 길이)을 넘어야 한다. |
| R-CL-43 | When | 실행하면 같은 입력으로 `createAnthropicClaudeClient()`와 `checkSection`을 **2번 연속** 실행하고, 실행마다 `result` JSON, 걸린 시간(ms), `log.model`, `log.attempts`, usage 4개 값, 캐시 적중 여부(`cacheReadInputTokens > 0`)를 출력한다. |
| R-CL-44 | When | 2번 모두 끝나면 "2번째 실행의 캐시 읽기 > 0"인지 판정해 한 줄로 출력하고, 사용한 모델과 구조화 출력 켬/끔 여부를 함께 출력한다. |
| R-CL-45 | If-Then | 오류가 나면 오류 클래스 이름, `code` 또는 HTTP `status`, 메시지를 출력하고 종료 코드 1로 끝낸다. 400이면 6절 조건을 확인하라는 안내를 덧붙인다. |
| R-CL-46 | Ubiquitous | 스크립트는 API 키 값과 요청 본문 전체를 출력하지 않는다. |

## 8. 테스트 대응표 (`tests/claude-client.test.ts`)

모든 테스트는 주입한 가짜 SDK(`{ beta: { messages: { create } } }`)를 쓴다. 가짜 SDK는 받은 요청을 기록하고 미리 정한 응답을 돌려주거나 throw한다. 실제 API와 네트워크를 쓰지 않는다.

| 요구사항 | 테스트 |
|---|---|
| R-CL-01, 02 | 키 없음 / 빈 문자열 / 공백뿐 → `ClaudeConfigError`, 가짜 SDK 호출 0회 |
| R-CL-03, 06 | `buildSdkOptions("k")` → `{ apiKey: "k", authToken: null, timeout: 60000, maxRetries: 1 }` (`limits.ts` 값과 같음) |
| R-CL-04 | `ANTHROPIC_MODEL` 없음 / `""` / `"  "` → `claude-sonnet-5-5`. `" claude-opus-5-5 "` → `claude-opus-5-5` |
| R-CL-05 | `claude-opus-4-8`, 오타 → `ClaudeConfigError`, 메시지에 키 값 없음 |
| R-CL-10~12 | 요청의 `model`, `max_tokens`, `system`, 블록 순서·내용·`cache_control` 일치. 기존 테스트는 `cachedContext: [{ type: "text", text }]`로 입력만 바꾼다 |
| R-CL-12, 23 | `[text, image, text, image, text]` → `content`가 같은 순서의 5개 + `userContent`, image는 `source.type: "base64"`, `media_type: "image/jpeg"`, `data`가 입력과 같은 문자열. `cache_control`은 5번째(마지막 캐시) 블록에만 있고 image 블록과 `userContent` 블록에는 없음 |
| R-CL-24 | 이미지 없는 입력 → `content`가 변경 전 모양의 리터럴과 깊은 비교로 같음 |
| R-CL-25 | `cachedContext: []` / 마지막이 image → throw, 가짜 SDK 호출 0회 |
| R-CL-13 | 요청 JSON 전체에서 `cache_control`이 정확히 1개 (이미지 없음·있음 모두) |
| R-CL-14 | `output_config.effort = "medium"`, `thinking`·`temperature`·`top_p`·`top_k` 키 없음 |
| R-CL-15 | 켬 → `format`이 `{ type: "json_schema", schema: OUTPUT_SCHEMA }`. 끔 → `format` 키 없음, `effort` 있음 |
| R-CL-16 | 켬·끔 모두 `betas`와 `fallbacks: "default"` 있음 |
| R-CL-17 | 같은 입력으로 두 번 조립 → 깊은 비교로 같음 (이미지 있는 입력 포함) |
| R-CL-18 | `complete` 1번 → `create` 1번, 받은 본문 = `buildMessageParams(req, config)` |
| R-CL-19 | `complete(req, { timeoutMs: 40000, signal })` → 두 번째 인자 `{ timeout: 40000, signal }`(같은 signal 객체). 옵션 없음 → `{ timeout: 60000 }`. 두 경우 본문은 같음 |
| R-CL-20 | `OUTPUT_SCHEMA`의 필드 7개가 모두 required, `additionalProperties: false`, category enum 3개, `sourcePage`는 integer |
| R-CL-21 | `PROMPT_VERSION`이 이전 값 `check-claude/2026-12-10.2`가 아님 |
| R-CL-30 | `stop_reason: "refusal"`, `stop_details.category: "bio"` → `ClaudeRefusalError`, `category: "bio"`. `stop_details` 없음 → `category: null` |
| R-CL-31 | `stop_reason: "max_tokens"` / `"model_context_window_exceeded"` → `ClaudeTruncatedError` |
| R-CL-32 | thinking + text + text 블록 → 두 text를 이은 값. text 없음 → `""` |
| R-CL-33 | usage 4개 매핑. cache 필드 `null`·없음 → 0 |
| R-CL-34 | 응답 `model`이 요청 모델과 다름(fallback) → 응답 값 그대로 |
| R-CL-35 | 가짜 SDK가 일반 `Error`, SDK 429·500·400(다른 메시지) 오류를 throw → 같은 오류 객체(`toBe`) 전달, `create` 1번. SDK 401을 throw → `ClaudeUnavailableError`, `create` 1번 |
| R-CL-36 | 위 오류들의 메시지에 키·`cachedContext`(텍스트·이미지 `data` 표식)·`userContent`·응답 텍스트 조각이 없음 |
| R-CL-37 | `APIError.generate(status, body, undefined, new Headers())`로 만든 SDK 오류로 확인: 401 → `auth`, 403 → `auth`, 402 → `billing`, 400 + `error.type: "billing_error"` → `billing`, 400 + `invalid_request_error` + "Your credit balance is too low…" → `billing`(대문자로 바꾼 문구도 같음). 각각 `status`를 보존. 400 다른 메시지·404·408·429·500·529·`APIConnectionError`·`APIUserAbortError`·`new Error()`·문자열·`null` → `null` |
| R-CL-38 | `ClaudeUnavailableError`의 `message`에 SDK 오류 메시지 표식(`SDK-MSG-…`)이 없음. `code === "CLAUDE_UNAVAILABLE"`, `name === "ClaudeUnavailableError"` |
| R-CL-39 | SDK `APIError`·`RateLimitError`·`APIConnectionError` → 참. `new Error()`, `ClaudeRefusalError`, `null` → 거짓. `server.ts`가 `isClaudeApiError`를 내보냄(파일 내용 검사) |
| R-CL-08 | `lib/checker/server.ts`의 첫 문장이 `import "server-only"` (파일 내용 검사) |

R-CL-07(SDK 재시도 동작)은 SDK의 책임이라 단위 테스트하지 않고, R-CL-06의 옵션 값으로만 확인한다. 7절은 스모크 스크립트로 사람이 확인한다.

## 9. 범위 밖 / 미결

- **최종 기본 모델**: 지금은 `claude-sonnet-5-5`(입력 $2, 출력 $10, 캐시 읽기 $0.10, 100만 토큰당)이고, `ANTHROPIC_MODEL=claude-opus-5-5`(입력 $4, 출력 $20, 캐시 읽기 $0.20)로 바꿀 수 있다. 최종 기본값은 **테스트 세트(check-claude.md 1절)로 두 모델을 비교해**(누락 지적 정확도, `quote_not_found` 비율, 시간, 비용) 정한다.
- **effort**: 두 모델 모두 `medium`으로 고정했다(시간 목표 기준). Sonnet 5.5의 API 기본값은 `high`다. 테스트 세트 비교 때 `medium`과 `high`를 함께 본다.
- **캐시 적중과 전송 순서(B)**: 캐시는 첫 응답이 시작된 뒤에야 읽을 수 있다. 목차를 모두 동시에 보내면 전부 캐시를 새로 쓴다. 첫 목차 하나를 먼저 보내 응답을 받은 뒤 나머지를 병렬로 보내기를 B에게 제안한다. 캐시 TTL은 기본 5분이고, 읽을 때마다 갱신된다.
- **fallback과 캐시**: fallback 모델로 처리된 호출은 캐시를 쓰지 못한다(캐시는 모델마다 따로). 빈도는 `log.model`로 본다.
- **최악의 경우 시간**: 목차 하나는 `SECTION_DEADLINE_MS`(240초)를 넘지 않는다(check-claude.md R-C1-27~29). 시도 1번은 최대 60초, SDK 재시도 1회, 파싱 재시도 1회가 이 예산 안에서 돈다. route의 `maxDuration`은 300초를 제안한다(`docs/plans/route.md`).
- **`PARSE_RETRY_MIN_REMAINING_MS`(30초)**: 정상 호출 시간을 모르는 상태에서 정한 값이다. 스모크 스크립트와 테스트 세트의 실제 호출 시간을 보고 조정한다.
- **`tsx --env-file`**: tsx가 Node의 `--env-file` 옵션을 그대로 넘기는지 구현할 때 확인한다. 안 되면 `node --env-file=.env.local --import tsx scripts/smoke-check.ts`로 바꾸고 R-CL-40을 고친다.
- **route의 HTTP 매핑**: `docs/specs/check-route.md` 6절로 옮겼다. `ClaudeConfigError`·`ClaudeUnavailableError` → 503 `service_unavailable`, 그 밖의 SDK 오류(재시도 후 남은 `RateLimitError` 포함) → 502 `claude_upstream_error`.
- **이미지와 캐시 최소 길이·요청 크기**: 이미지 토큰도 캐시 구간에 들어간다. 요청 크기 한도는 route(`check-route.md` R-RT-24~27)와 렌더러 예산(`render-pages.md`)이 맡고, 이 모듈은 크기를 검사하지 않는다.
- **평가 스크립트**: `ClaudeUnavailableError`가 나면 전체를 멈추게 하는 수정은 route 잠금 커밋 뒤 별도로 한다.

## 10. 변경 이력

| 날짜 | 변경 | 승인 |
|---|---|---|
| 2026-12-10 | 초안. 기본 모델 `claude-sonnet-5-5`, 구조화 출력 켬(6절 조건으로 끔), fallback `"default"` 켬. | A 강지원 |
| 2026-12-10 | 시간 값 변경: 시도 1번 타임아웃 90초 → 60초, SDK `maxRetries` 2 → 1. 값을 `lib/checker/limits.ts`로 옮김. `complete`가 `{ timeoutMs, signal }`을 받아 SDK 요청별 옵션으로 넘김(R-CL-19). 목차 예산 240초는 `checkSection`이 관리(check-claude.md R-C1-27~29). | A 강지원 |
| 2026-12-10 | R-CL-31에 `stop_reason: "model_context_window_exceeded"`(SDK 1.18.0 타입에 있는 값)를 추가해 `ClaudeTruncatedError`로 묶음. 컨텍스트 창을 넘겨 응답이 잘린 경우도 같은 요청 재시도로 나아지지 않기 때문. 테스트 1개 추가. | A 강지원 |
| 2026-12-10 | 5.5절 추가. 크레딧 부족(400 "credit balance is too low", 402, `billing_error`)과 인증·권한 실패(401, 403)를 `ClaudeUnavailableError`(`CLAUDE_UNAVAILABLE`, `reason`, `status`)로 바꿔 던짐(R-CL-37, 38). R-CL-35를 "분류한 뒤 해당 없으면 그대로 전달"로 수정. route가 SDK를 모르고도 SDK 오류를 구분하도록 `isClaudeApiError`를 `server.ts`로 내보냄(R-CL-39). 2026-12-10 평가에서 크레딧 부족 때 재시도가 반복되고 실패 단원만 남은 일 때문. 9절 route 매핑은 `check-route.md`로 옮김. | A 강지원 |
| 2026-12-10 | 비전 입력 1-a. `ClaudeRequest.cachedContext`가 블록 배열(`ContextBlock[]`, text·image)이 됨. R-CL-12·13·36 수정, R-CL-23(image 블록 모양), R-CL-24(이미지 없으면 변경 전과 같은 요청), R-CL-25(빈 배열·마지막이 image면 throw) 추가. `cache_control`은 캐시 구간의 마지막 블록 하나. | A 강지원 |
