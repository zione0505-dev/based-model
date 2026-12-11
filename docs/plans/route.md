# 메모: `/api/check` route 구현 때 지킬 것

- 상태: 메모 (route 미착수)
- 작성: 2026-12-10, 팀 합의 사항
- 담당: A 강지원 (`app/api/check`)
- 관련: `docs/specs/check-claude.md`(8절 "route의 HTTP 매핑"), `docs/api-contract.md`(POST /api/check)

## 1. 로그인 확인 (C의 PR #4)

route 핸들러 맨 앞에 아래 두 줄을 넣어, 로그인하지 않은 요청은 401로 막는다.

```ts
const auth = await requireUser();
if (!auth.ok) return auth.response;
```

- `requireUser`는 C의 PR #4(`lib/auth`)에서 온다. **PR #4가 main에 merge된 뒤에** 쓴다.
- 입력 검사나 Claude 호출보다 먼저 둔다.

## 2. 오류 → HTTP 상태 코드

| 오류 | 상태 코드 | 비고 |
|---|---|---|
| 로그인 안 함 | 401 | `auth.response`를 그대로 반환 |
| `CheckInputError` (`CHECK_INPUT_INVALID`) | 400 | 제안 |
| `ClaudeRefusalError` (`CLAUDE_REFUSED`) | 422 | 제안 (재시도 없음, `docs/specs/claude-client.md`와 같음) |
| `ClaudeOutputParseError` (`CLAUDE_OUTPUT_INVALID`, 파싱 실패) | 502 | 확정 |
| `ClaudeTruncatedError` (`CLAUDE_TRUNCATED`) | 502 | 제안 |
| `ClaudeTimeoutError` (`CLAUDE_TIMEOUT`) | 504 | 제안 |
| `ClaudeConfigError` (`CLAUDE_CONFIG_INVALID`) | 500 | 제안 |

- **오류 body**: `{ "error": string, "code": string }`. `code`는 위 오류 클래스의 `code` 값이다(제안). 화면 처리는 `docs/api-contract.md` "검사 흐름" 4절.

- **Vercel `maxDuration`**: 목차 하나는 최대 240초(`SECTION_DEADLINE_MS`) + 여유다. `maxDuration` 300초를 제안한다(Vercel 요금제 상한은 C가 확인). (`docs/specs/check-claude.md` R-C1-27)

## 3. checkId 발급과 확인 (팀 합의, 2026-12-10)

### 발급: `POST /api/check/start` (C 담당)
- 요청 `{ sectionCount }`를 받아 서버가 `checkId`를 발급한다.
- 하루 5회까지 허용한다. 하루는 한국 시간 자정 기준이다. 넘으면 `429`로 거절한다(C 확정 대기). `/api/check`는 `429`를 쓰지 않는다.
- 목차가 30개를 넘으면 거절한다.
- 팀원은 `UNLIMITED_EMAILS` 환경변수로 횟수 제한에서 제외한다.

### 확인: `/api/check` (A)
- `requireUser` 바로 다음에, C가 만들어 줄 확인 함수로 다음을 검사한다.
  - 이 `checkId`가 로그인한 사용자의 것인지
  - 목차 수가 등록된 `sectionCount` 이내인지
- 함수가 오기 전까지는 그 자리에 TODO로 둔다.

```ts
const auth = await requireUser();
if (!auth.ok) return auth.response;
// TODO(C): checkId 확인 함수 — 내 checkId인지 + 목차 수 이내인지
```

### C에게 요청한 추가 확인
- 등록된 `sectionCount`와 `outline` 길이가 같은지
- `section.id`가 `outline` 안에 있는지
- 같은 `checkId`로 다시 시도하면 횟수를 차감하지 않는지 (확인 중)
