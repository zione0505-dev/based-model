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
| `ClaudeOutputParseError` (`CLAUDE_OUTPUT_INVALID`, 파싱 2회 실패) | 502 | 확정 |
