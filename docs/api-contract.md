# API 계약

타입은 `shared/types.ts`, 응답 예시는 `shared/mock-result.json`을 따른다. 바꿀 때는 3명이 합의하고 이 문서와 타입을 함께 수정한다.

## 파일 전달 방식 (팀 합의)

- **MVP(시험 전)**: 브라우저에서 정리본과 강의록을 텍스트로 추출하고, `/api/check`에는 텍스트만 보낸다. 원본 파일은 서버와 DB에 저장하지 않는다.
- **목차 단위 분할 검사**: 정리본 목차 단위로 나눠 `/api/check`를 여러 번 호출한다(동시 2~3개). 결과는 브라우저에서 합친다. 따라서 상태 조회 API(`GET /api/check/[id]`)는 MVP에서 쓰지 않는다.
- **Word 메모 출력**: 브라우저에서 원본 docx에 메모를 붙여 바로 내려받게 한다.
- **문단 ID**: `shared/`의 공통 함수 하나로 만든다. docx의 모든 `<w:p>`를 빈 문단까지 포함해 순서대로 `p001`부터 매긴다. 메모를 달 때 `targetText`로 한 번 더 확인한다.
- **시험 후(예정)**: Supabase private Storage에 원본을 올리고 서버가 경로로 읽는다. 이때도 `/api/check`의 입력은 텍스트로 유지하고, 추출 함수(`shared/`)를 서버에서 재사용한다.

### 세부 규칙
- `checkId`는 `POST /api/check/start`가 발급한다. 검사 시작 시 한 번 받아 모든 목차 호출과 save·rating에 같은 값을 쓴다.
- 이슈 `id`는 목차 id를 앞에 붙여 목차 간에 겹치지 않게 한다 (예: `s01-1`).
- 문단 ID는 최소 3자리로 0을 채운다 (`p001` … `p999`, 그다음은 `p1000`).
- 메모를 달 때 `targetParagraphId` 문단의 텍스트가 `targetText`와 다르면 메모를 달지 않고 사용자에게 알린다.
- **강의록 전송 범위**: 요청마다 강의록 **전체** 텍스트를 쪽 번호와 함께 보낸다. 관련 쪽만 보내면 정리본에 아예 없는 내용은 검색되지 않아 누락을 놓치기 때문이다.
  - 비용은 강의록 부분에 Claude API 프롬프트 캐싱을 적용해 줄인다. 캐시가 맞으려면 같은 검사 안의 모든 호출에서 강의록 텍스트가 완전히 같아야 한다.
  - 목차별 결과를 합칠 때 `sourcePage` + `concept`가 같은 이슈는 중복으로 보고 하나만 남긴다. `summary`는 중복을 지운 뒤 다시 센다.
- **PDF/TXT 정리본**: 빈 줄을 기준으로 문단을 나눠 `p001`부터 매긴다. docx와 **같은 함수**에서 처리한다. Word로 출력할 때는 정리본 문단으로 새 docx를 만들고 거기에 메모를 단다.
- **일부 목차 실패 시**: 브라우저가 자동 재시도를 **1번까지만** 한다. 성공한 목차 결과는 먼저 보여주고, 그래도 실패한 목차에만 "다시 검사" 버튼을 띄운다.
- **추출·문단 ID 함수 담당**: `shared/`의 텍스트 추출·문단 ID 함수는 **A 강지원**이 만든다. C 이유경은 Word 출력에서 같은 함수를 쓴다.

## 로그인과 권한 — 담당 C

- **로그인**: Supabase Auth 이메일 6자리 코드(OTP) 로그인을 쓴다. 2026-12-10 오후까지 동작하지 않으면 닉네임 + 초대 코드 방식으로 바꾸고, 이 절을 다시 고친다.
- **본인만 열람**: Supabase Auth + RLS로 막는다. 저장 표마다 `user_id`를 두고, `user_id = auth.uid()`인 행만 읽고 쓰게 한다.
- `user_id`는 서버가 로그인 세션에서 정한다. 요청 본문으로 받지 않는다.
- **로그인 필수 API**: `/api/check`, save, rating, feedback은 로그인한 사용자만 부를 수 있다. 로그인하지 않으면 `401`을 돌려준다. `/api/check`까지 막는 이유는 Claude API 비용이 나가는 곳이기 때문이다.
- **하루 검사 횟수 제한**: `/api/check`가 아니라 `POST /api/check/start`에서 센다. 사용자별 하루 5회(한국 시간 자정 기준)이며, 한 번 검사할 때 목차 수만큼 호출하므로 호출 수가 아니라 발급한 `checkId` 개수로 센다. 하루 횟수를 넘으면 `/api/check/start`가 `429`로 거절한다. DB 표 `unlimited_users`에 있는 사용자(팀원)는 제한하지 않는다.
- **코드 위치**: 로그인 로직은 `lib/auth/`(C), 로그인 화면은 `app/login/`(기능 C, 디자인 B)에 둔다.
- **개발용 로그인 건너뛰기**: `NODE_ENV !== "production"`이고 `NEXT_PUBLIC_USE_MOCK === "1"`일 때만 proxy가 `/check`·`/results` 로그인 검사를 건너뛴다. 배포(`next build`/`next start`)에서는 mock 값이 들어가 있어도 항상 로그인을 검사한다.

오류 응답은 공통으로 `{ "error": string, "code": string }`이며 상태 코드는 4xx/5xx를 쓴다. 화면은 상태 코드와 `code`로 판단하고 `error`(사람이 읽는 설명)는 그대로 쓰지 않는다. 코드 목록은 아래 "검사 흐름과 오류 코드".

---

## 검사 흐름과 오류 코드 — 정리 C

### 전체 흐름

```
① 파일 선택 → 텍스트 추출·목차 나누기                    브라우저 (shared/, A)
② POST /api/check/start { sectionCount }                C  ← 하루 횟수는 여기서만 1 차감
     → { checkId, remaining, limit }
③ 목차마다 POST /api/check { checkId, section, ... }     A  ← 서버: requireUser → verifyCheck → 검사
     첫 목차는 단독, 응답 뒤 나머지를 동시에. 실패한 목차는 같은 checkId로 다시 보낸다 (횟수 차감 없음)
④ 목차별 결과 합치기 (중복 제거, summary 다시 세기)        브라우저
⑤ Word 메모 출력 — lib/export, 서버 호출 없음             브라우저 (C)
⑥ POST /api/save { checkId, issues, acceptedIssueIds }   C
   (평가 POST /api/rating, 피드백 POST /api/feedback도 같은 checkId)
```

- `checkId`는 ②에서 받은 값만 쓴다. 브라우저가 직접 만들지 않는다 (`lib/client/api.ts`의 `newCheckId()`는 ② 호출로 바꿔야 한다 — B).
- ③에서 4xx(401 제외)가 나오면 재시도하지 않는다. `check_not_found`·`invalid_check_id`·`check_expired`면 ②부터 다시 시작한다(하루 횟수 1 차감).
- 단원 하나당 `/api/check`는 **재시도 포함 최대 3번**이다. 4번째는 `429 section_retry_limit`. 그래서 브라우저 자동 재시도(1번) + "다시 검사" 버튼(1번)까지 쓸 수 있다.
- `checkId`는 발급 후 **24시간** 동안만 쓸 수 있다. 지나면 `/api/check`가 `409 check_expired`를 돌려준다.
- 원본 파일은 어느 단계에서도 서버로 보내지 않는다. ③에는 목차 단위 텍스트만, ⑥에는 200자 이내로 자른 인용만 간다.

### 오류 코드

body는 `{ "error": string, "code": string }`이다. 429 `daily_limit`만 `remaining`, `resetAt`이 더 붙는다.

| 상태 | `code` | API | 언제 | 화면 처리 |
|---|---|---|---|---|
| 401 | `unauthorized` | 모든 로그인 필수 API | 로그인 안 함·세션 만료 | 로그인 화면으로. 재시도하지 않는다 |
| 500 | `auth_not_configured` | 모든 로그인 필수 API | 서버에 Supabase 환경변수 없음 | "잠시 뒤 다시" 안내 |
| 400 | `too_many_sections` | start | `sectionCount`가 1~30 정수가 아님 | 목차를 30개 이하로 (보통 `splitSections`가 이미 맞춘다) |
| 429 | `daily_limit` | start | 오늘(한국 시간) 이미 5회 시작함 | `resetAt` 시각(다음 한국 자정)을 보여 준다. 재시도하지 않는다 |
| 500 | `db_error` | start, check | DB 오류 | 1번까지 재시도 |
| 400 | `invalid_check_id` | check | `checkId`가 start에서 받은 형식(UUID)이 아님 | 검사를 처음부터 다시 시작 |
| 400 | `invalid_section` | check | `section.id`가 `s01` 형식이 아님 | 재시도하지 않음 (요청 만드는 코드 버그) |
| 404 | `check_not_found` | check | 없는 `checkId`이거나 남의 `checkId` (둘을 구분하지 않는다) | 검사를 처음부터 다시 시작 |
| 409 | `check_expired` | check | `checkId`를 발급한 지 24시간이 지남 | 검사를 처음부터 다시 시작 |
| 400 | `section_out_of_range` | check | 목차 번호가 start 때 등록한 `sectionCount`보다 큼 | 재시도하지 않음 |
| 400 | `outline_mismatch` | check | `outline` 길이가 등록한 `sectionCount`와 다름 | 재시도하지 않음 |
| 429 | `section_retry_limit` | check | 이 단원을 이미 3번 호출함 (재시도 포함) | 문구 "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요." 동작: 그 단원만 회색(검사 불가)으로 바꾸고 "다시 검사" 버튼을 숨긴다. 다른 단원은 계속 진행한다. 재시도하지 않는다 |

- 400·404·409·429(check)는 `verifyCheck`가 돌려준다. 형식 오류·범위 밖·만료·없는 검사는 호출 횟수를 올리지 않고, 확인을 통과한 호출만 1번으로 센다(그 뒤 검사 엔진이 실패해도 센다).
- 검사 엔진 자체의 오류(Claude 거절·시간 초과 등)와 그 `code`는 A가 정의한다 (`POST /api/check` 절).

### 429 구분

`429`는 아래 두 경우에만 나온다. 상태 코드만으로는 둘을 구분할 수 없으므로 화면은 **반드시 body의 `code`로 구분한다.** 둘 다 재시도하지 않는다.

| `code` | 나오는 API | 언제 | 범위 | 화면 처리 |
|---|---|---|---|---|
| `daily_limit` | `POST /api/check/start`에서만 | 오늘(한국 시간) 이미 5회 시작함 | 새 검사 시작 전체 | `resetAt`(다음 한국 자정)을 보여 준다. body에 `remaining`, `resetAt`이 붙는다 |
| `section_retry_limit` | `POST /api/check`에서만 | 그 단원을 재시도 포함 3번 넘게 호출함 | 그 단원 하나 (다른 단원은 계속) | 문구 "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요." 동작: 그 단원만 회색(검사 불가)으로 바꾸고 "다시 검사" 버튼을 숨긴다. 다른 단원은 계속 진행한다 |

- Anthropic API가 돌려준 `429`는 그대로 내보내지 않는다. A가 정한 변환 규칙을 따른다(`docs/specs/check-route.md` R-RT-34: SDK 재시도 뒤에도 남은 429는 `502 claude_upstream_error`).

## POST /api/check/start — 담당 C

검사를 시작하고 `checkId`를 발급한다. 로그인 필수. 요청 타입 `CheckStartRequest`, 응답 타입 `CheckStartResponse` (`shared/types.ts`).

요청
```json
{ "sectionCount": 12 }
```
응답 200
```json
{ "checkId": "6f1c…-uuid", "remaining": 3, "limit": 5 }
```
- `remaining`은 이번 발급까지 반영한 오늘 남은 횟수다. `unlimited_users`에 있는 사용자는 `remaining`과 `limit`이 `null`이다.

응답 429
```json
{ "error": "오늘 검사 횟수(5회)를 모두 썼습니다.", "code": "daily_limit", "remaining": 0, "resetAt": "2026-12-10T15:00:00.000Z" }
```
- `resetAt`은 다음 한국 시간 자정(UTC로 표기)이다.

동작
- 순서: `requireUser` → `sectionCount` 확인(1~30 정수) → 로그인 사용자 세션(publishable key)으로 Postgres 함수 `start_check(p_section_count)` 한 번 호출.
- `start_check()`가 오늘 횟수 세기와 `checks` 행 넣기를 한 트랜잭션에서 한다. 같은 사용자의 호출은 advisory lock으로 한 줄로 세우므로, 두 탭에서 동시에 눌러도 6회째가 들어가지 않는다.
- `start_check()`는 `SECURITY DEFINER`이고 `authenticated`만 실행할 수 있다. 사용자·한도(5)·무제한 여부는 인자로 받지 않고 함수 안에서 `auth.uid()`와 `unlimited_users`로 정한다. 그래서 사용자가 브라우저에서 직접 불러도 자기 횟수만 줄어든다. `checks`에 행을 직접 넣거나 지울 수는 없다(권한).
- 서버 전용 secret key(`sb_secret_…`)는 쓰지 않는다 (팀 규칙).

## DB (Supabase) — 담당 C

- 스키마: `supabase/migrations/20261210000000_checks_quota.sql`. Supabase 대시보드 → SQL Editor에서 한 번 실행한다.
  - 그다음 `20261210010000_functions_search_path.sql`을 실행한다. `start_check`·`use_check_section`을 `search_path = ''`, 스키마를 붙인 이름(`public.`·`auth.`·`pg_catalog.`)으로 다시 만든다. 이미 실행한 파일은 고치지 않고 새 파일을 추가한다.
  - `tests/db-functions.test.ts`가 두 파일을 PGlite에서 실행해 함수 동작과 search_path 고정을 확인한다 (운영 DB 접속 없음).
- 표: `checks`, `issues`, `ratings`, `feedback`, `events`, `check_section_calls`, `unlimited_users`. 모두 RLS를 켠다.
  - `checks`~`events`: `user_id = auth.uid()`인 행만 접근한다. `issues`·`ratings`·`feedback`·`events`·`check_section_calls`는 `(check_id, user_id)`로 `checks`를 참조해서 남의 검사에 행을 붙일 수 없다.
  - `checks`·`check_section_calls`: 사용자는 읽기만 한다(`checks`는 `summary`·`saved_at` 수정 가능). 쓰기는 `start_check()`·`use_check_section()`만 한다.
  - `unlimited_users`: 사용자는 읽기·쓰기 모두 못 한다. 팀원은 C가 SQL Editor에서 넣는다 (마이그레이션 파일 주석에 예시 SQL).
- 함수: `start_check(p_section_count)` — 하루 5회 세기 + `checks` 넣기. `use_check_section(p_check_id, p_section_id, p_outline_length)` — 본인·24시간·범위 확인 + 단원 호출 수 기록(최대 3). 둘 다 `SECURITY DEFINER`, `authenticated`만 실행, 함수 안에서 `auth.uid()`만 쓴다.
- `issues.source_quote`, `issues.target_text`는 200자(글자 단위, `char_length`) 제한이 걸려 있다. 서버에서 자를 때도 코드 포인트 단위(`Array.from(s).slice(0, 200).join("")`)로 자른다. JS의 `s.length`·`slice`는 이모지를 2자로 세어 DB와 어긋난다.
- 서버 환경변수는 추가로 필요 없다. 지금까지의 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`만 쓴다.

---

## POST /api/check — 담당 A

목차 하나를 동기 방식으로 검사한다. 요청 타입은 `CheckRequest`, 응답 타입은 `SectionCheckResult`이다.

로그인 필수 API이며, 로그인하지 않으면 `401`을 돌려준다. 하루 검사 횟수는 `/api/check/start`에서 막는다(위의 "로그인과 권한" 참고). 이 API의 `429`는 `section_retry_limit`(단원당 재시도 포함 3회 초과)일 때만 쓰며, 재시도하면 안 되는 오류다. 근거(`docs/specs/check-route.md`): R-RT-05(`verifyCheck`의 `429 section_retry_limit` 응답을 바꾸지 않고 그대로 전달), R-RT-34(Anthropic API의 429·5xx는 SDK 재시도 뒤 `502 claude_upstream_error`로 변환). 429는 `code`로 구분한다(위의 "429 구분").

핸들러 맨 앞(입력 검사·Claude 호출보다 먼저)에서 로그인과 `checkId`를 확인한다. `verifyCheck`는 C가 `lib/db/checks.ts`에 둔다.

```ts
const auth = await requireUser();                       // lib/auth/require-user
if (!auth.ok) return auth.response;                     // 401 unauthorized
const check = await verifyCheck(body.checkId, body.section.id, { auth, outlineLength: body.outline.length });
if (!check.ok) return check.response;                   // 400·404·409·429·500 (아래 오류 코드 표)
```

요청
```json
{
  "checkId": "c-20261209-ab12",
  "section": { "id": "s01", "title": "심장 생리" },
  "outline": [{ "id": "s01", "title": "심장 생리" }, { "id": "s02", "title": "혈압 조절" }],
  "note": {
    "fileName": "심장생리_정리.docx",
    "format": "docx",
    "paragraphs": [{ "id": "p014", "text": "심박출량은 심박수와 1회 박출량의 곱이다." }]
  },
  "lecture": {
    "fileName": "심장생리_강의록.pdf",
    "pages": [{ "page": 12, "text": "..." }]
  }
}
```
- `note.paragraphs`에는 그 목차에 속한 문단만 넣는다.
- `lecture.pages`에는 강의록 전체 쪽을 넣는다. 같은 검사의 모든 호출에서 내용이 같아야 한다(프롬프트 캐싱).
- `outline`에는 정리본의 전체 목차 `{ id, title }[]`를 문서 순서대로 넣는다. 같은 검사의 모든 호출에서 같아야 한다(프롬프트 캐싱).
  검사 엔진은 이 목록을 보고 다른 목차에 해당하는 내용은 지적하지 않는다.
- 같은 검사의 첫 호출은 단독으로 보내고, 응답을 받은 뒤 나머지를 동시에 보낸다(캐시를 먼저 만들기 위해).
- `format`은 `"docx" | "pdf" | "txt"`이다.

응답 (그 목차의 결과)
```json
{
  "checkId": "c-20261209-ab12",
  "sectionId": "s01",
  "status": "done",
  "summary": { "essential": 2, "supplement": 0, "optional": 0 },
  "issues": [ /* Issue[] — id는 "s01-1" 형식 */ ]
}
```

브라우저는 목차별 응답을 합쳐 `CheckResult`(`shared/mock-result.json` 형태)를 만든다. issues는 이어 붙인 뒤 `sourcePage` + `concept` 중복을 지우고, summary는 그 결과로 다시 센다.

## GET /api/check/[id] — MVP 미사용

목차 단위 동기 호출로 바꿔서 MVP에서는 상태 조회가 필요 없다. 시험 후 비동기 처리가 필요해지면 다시 정의한다.

## POST /api/save — 담당 C

브라우저에서 합친 검사 결과와 사용자가 선택한 이슈를 저장한다. 요청 타입은 `SaveRequest`이다.

저장 규칙
- `sourceQuote`와 `targetText`는 **200자 이내로 잘라서** 저장한다. 자르는 일은 서버가 저장 직전에 한다(클라이언트 값을 믿지 않는다).
- 강의록과 정리본 **원문 전체는 저장하지 않는다**. 원본 파일도 저장하지 않는다.
- 저장한 결과는 **본인만 볼 수 있다**. 위의 "로그인과 권한"을 따른다.

요청
```json
{ "checkId": string, "issues": Issue[], "acceptedIssueIds": string[] }
```
응답
```json
{ "ok": true }
```

## POST /api/rating — 담당 C

이슈별 정확도를 평가한다.

요청
```json
{ "checkId": string, "issueId": string, "rating": "up" | "down" }
```
응답
```json
{ "ok": true }
```

## POST /api/export — 담당 C · MVP 미사용

MVP에서는 Word 출력을 브라우저(`lib/export`)에서 하므로 이 API를 쓰지 않는다. 시험 후 Storage 방식으로 바꿀 때 서버 출력용으로 쓴다 (형식 [미정]).

브라우저 출력 원칙: 기존 정리본 문장은 수정하지 않고, `targetParagraphId` 문단에 메모(comment)만 단다. 위의 `targetText` 확인 규칙을 따른다.

- 문단 ID와 글자는 `shared/paragraphs.ts`의 `splitDocxParagraphs`로 정한다. `lib/export`는 ID를 따로 만들지 않는다.
- **글상자 문단**: 글상자(`w:txbxContent`) 안 문단도 번호를 받는다. 그 문단이 대상이면 메모는 글상자를 품은 **바깥 본문 문단**에 단다.

### 브라우저에서 부르기 (`"use client"` + 동적 import)

`lib/export`는 Node 전용 API(`fs`, `Buffer` 등) 없이 `jszip`·`fflate`·`@xmldom/xmldom`만 쓰므로 브라우저에서 돈다. jszip이 커서 첫 화면 번들에 넣지 않도록, 버튼을 누를 때 동적 import로 불러온다. 서버 컴포넌트·Route Handler에서 부르지 않는다.

```tsx
"use client";

import type { Issue } from "@/shared/types";

export function DownloadWordButton({ file, issues }: { file: File; issues: Issue[] }) {
  async function onClick() {
    // 누를 때만 lib/export(jszip 포함)를 불러온다
    const { annotateDocxWithReport } = await import("@/lib/export");
    const { blob, report } = await annotateDocxWithReport(await file.arrayBuffer(), issues);
    if (report.notFound.length > 0) {
      alert(`위치를 못 찾은 항목 ${report.notFound.length}개는 첫 문단 메모에 모았어요.`);
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name.replace(/\.docx$/i, "") + "_메모.docx";
    a.click();
    URL.revokeObjectURL(url);
  }
  return <button onClick={onClick}>Word로 받기</button>;
}
```

PDF/TXT 정리본은 `annotateDocxWithReport` 대신 `buildAnnotatedDocxWithReport(paragraphs, issues)`를 쓴다. `paragraphs`는 `splitTextParagraphs`로 만든 정리본 **전체** 문단이어야 한다 (`p001`부터 순서대로).

## POST /api/feedback — 담당 C

서비스 전반 피드백을 받는다.

요청
```json
{ "checkId": string | null, "message": string }
```
응답
```json
{ "ok": true }
```
