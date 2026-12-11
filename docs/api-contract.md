# API 계약

타입은 `shared/types.ts`, 응답 예시는 `shared/mock-result.json`을 따른다. 바꿀 때는 3명이 합의하고 이 문서와 타입을 함께 수정한다.

## 파일 전달 방식 (팀 합의)

- **MVP(시험 전)**: 브라우저에서 정리본과 강의록을 텍스트로 추출하고, `/api/check`에는 텍스트만 보낸다. 원본 파일은 서버와 DB에 저장하지 않는다.
- **목차 단위 분할 검사**: 정리본 목차 단위로 나눠 `/api/check`를 여러 번 호출한다(첫 단원은 단독, 이후 최대 2개씩 동시). 결과는 브라우저에서 합친다. 따라서 상태 조회 API(`GET /api/check/[id]`)는 MVP에서 쓰지 않는다.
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
- **PDF/TXT 정리본**: 빈 줄을 기준으로 문단을 나눠 `p001`부터 매긴다. docx와 **같은 함수**에서 처리한다. PDF 정리본은 쪽 경계에서 문단을 끊고(R-E-41), 번호 패턴 제목 줄(`isHeadingLine`, R-S-34)은 앞뒤를 끊어 독립 문단으로 만든다(R-E-48). Word로 출력할 때는 정리본 문단으로 새 docx를 만들고 거기에 메모를 단다.
- **일부 목차 실패 시**: 성공한 목차 결과는 먼저 보여주고, 실패한 목차는 응답에 따라 그 목차만 다시 보내거나 멈춘다. 자세한 규칙은 아래 "재시도 규칙".
- **추출·문단 ID 함수 담당**: `shared/`의 텍스트 추출·문단 ID 함수는 **A 강지원**이 만든다. C 이유경은 Word 출력에서 같은 함수를 쓴다.

## 로그인과 권한 — 담당 C

- **로그인**: Supabase Auth 이메일 6자리 코드(OTP) 로그인을 쓴다. 2026-12-10 오후까지 동작하지 않으면 닉네임 + 초대 코드 방식으로 바꾸고, 이 절을 다시 고친다.
- **본인만 열람**: Supabase Auth + RLS로 막는다. 저장 표마다 `user_id`를 두고, `user_id = auth.uid()`인 행만 읽고 쓰게 한다.
- `user_id`는 서버가 로그인 세션에서 정한다. 요청 본문으로 받지 않는다.
- **로그인 필수 API**: `/api/check`, save, rating, feedback은 로그인한 사용자만 부를 수 있다. 로그인하지 않으면 `401`을 돌려준다. `/api/check`까지 막는 이유는 Claude API 비용이 나가는 곳이기 때문이다.
- **하루 검사 횟수 제한**: `/api/check`가 아니라 `POST /api/check/start`에서 센다. 사용자별 하루 5회(한국 시간 자정 기준)이며, 한 번 검사할 때 목차 수만큼 호출하므로 호출 수가 아니라 발급한 `checkId` 개수로 센다. 하루 횟수를 넘으면 `/api/check/start`가 `429`로 거절한다. DB 표 `unlimited_users`에 있는 사용자(팀원)는 제한하지 않는다.
- **코드 위치**: 로그인 로직은 `lib/auth/`(C), 로그인 화면은 `app/login/`(기능 C, 디자인 B)에 둔다.
- **개발용 로그인 건너뛰기**: `NODE_ENV !== "production"`이고 `NEXT_PUBLIC_USE_MOCK === "1"`일 때만 proxy가 `/check`·`/results` 로그인 검사를 건너뛴다. 배포(`next build`/`next start`)에서는 mock 값이 들어가 있어도 항상 로그인을 검사한다.

오류 응답은 공통으로 `{ "error": string, "code": string }`이며 상태 코드는 4xx/5xx를 쓴다. `code`는 모두 소문자 snake_case다(`docs/specs/check-route.md` R-RT-31). 화면은 상태 코드와 `code`로 판단하고 `error`(사람이 읽는 설명)는 그대로 쓰지 않는다. 코드 목록은 아래 "검사 흐름과 오류 코드"(로그인·start·`verifyCheck`)와 "POST /api/check → 오류 응답"(검사 엔진).

---

## 검사 흐름과 오류 코드

화면(`app/check`)은 아래 순서를 그대로 따른다. 단계별 담당: 추출·단원 나누기·단원 검사 A, start·save·Word 출력 C, 화면 B.

### 전체 흐름

```
① 파일 선택 → extractLecturePages(강의록) / extractNoteParagraphs(정리본)   브라우저 (shared/, A)
   → splitSections(정리본 문단)                                          브라우저 (shared/, A)
   ※ 추출과 splitSections가 모두 성공하고 단원이 1개 이상일 때만 ②로 간다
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
- start는 ①이 성공한 뒤에만 부른다. 추출 오류(`ExtractError`)가 나거나 `splitSections` 결과 단원이 0개이면(R-S-10) 부르지 않는다. 부르면 하루 횟수만 줄어든다.
- ③의 실패 처리는 아래 "재시도 규칙"을 따른다.
- 단원 하나당 `/api/check`는 **재시도 포함 최대 3번**이다. 4번째는 `429 section_retry_limit`. 그래서 브라우저 자동 재시도(1번) + "다시 검사" 버튼(1번)까지 쓸 수 있다.
- `checkId`는 발급 후 **24시간** 동안만 쓸 수 있다. 지나면 `/api/check`가 `409 check_expired`를 돌려준다.
- 원본 파일은 어느 단계에서도 서버로 보내지 않는다. ③에는 목차 단위 텍스트만, ⑥에는 200자 이내로 자른 인용만 간다.

### 재시도 규칙 (`POST /api/check`)

route는 재시도하지 않는다. 재시도는 브라우저가 상태 코드와 `code`를 보고 정한다(R-RT-10). 다시 보낼 때는 같은 `checkId`, 같은 body를 쓴다.

| 응답 | 브라우저 동작 |
|---|---|
| 5xx·504 (503 제외. 500 `internal_error`·`db_error`, 502 `claude_output_invalid`·`claude_truncated`·`claude_upstream_error`, 504 `claude_timeout`) | 그 단원만 자동으로 **1번** 다시 보낸다. 그래도 실패하면 그 단원에만 "다시 검사" 버튼을 띄운다. 다른 단원은 계속 진행한다 |
| 503 `service_unavailable` | 자동 재시도하지 않는다. 그 단원과 **남은 단원을 보내지 않고 멈춘다**(다시 보내도 같은 실패가 반복되고 단원 호출 수만 쓴다, R-RT-33). 화면은 "이어서 검사" 버튼을 보여 주고, 누르면 같은 `checkId`로 끝나지 않은 단원부터 다시 보낸다(`checkId` 발급 24시간 안) |
| 503 (`code` 없음) | `code`가 없는 503(배포 환경의 일시 오류 등)은 `service_unavailable`이 아니므로 5xx 규칙(그 단원 자동 1번)을 따른다. |
| 500 `auth_not_configured` | 5xx 자동 1번 규칙의 예외. 500 `auth_not_configured`는 서버 설정 문제라 재시도하지 않는다(C 확정). |
| 429 `section_retry_limit` | 그 단원만 검사 불가로 표시한다. 나머지 단원은 계속 진행한다(R-RT-05, 아래 "429 구분") |
| 422 `claude_refused` | 재시도하지 않는다. 그 단원에 "이 단원은 검사할 수 없었어요."를 보여 준다 |
| 404 `check_not_found`, 409 `check_expired`, 400 `invalid_check_id` | 이 `checkId`로는 더 보내지 않고 start(②)부터 다시 시작한다(하루 횟수 1 차감) |
| 400 `images_not_allowed` | 재시도하지 않는다. 화면은 이미지를 보내지 않으므로 나오면 요청 만드는 코드의 버그다 |
| 그 밖의 400(`invalid_request`, `invalid_section`, `section_out_of_range`, `outline_mismatch`), 413 | 재시도하지 않고 그 단원을 실패로 표시한다 |
| 401 | 로그인 화면으로 보낸다. 재시도하지 않는다 |

### 1. 텍스트 추출 — `shared/extractPages.browser`

`"use client"` 컴포넌트 안에서 **동적 import**로만 불러온다(PDF 라이브러리가 서버 번들에 들어가지 않게).

```ts
const { extractLecturePages, extractNoteParagraphs, ExtractError } =
  await import("@/shared/extractPages.browser");
```

| 함수 | 입력 | 출력 |
|---|---|---|
| `extractLecturePages(file, opts?)` | `file: FileLike`(브라우저 `File` 그대로), `opts?: { onProgress?: (done, total) => void }` | `Promise<ExtractedLecture>` = `{ pages: { page: number; text: string }[]; unreadablePages: number[] }` |
| `extractNoteParagraphs(file, opts?)` | 같음 | `Promise<OutlinedParagraph[]>` = `{ id: string; text: string; isEmpty: boolean; outlineLevel: number \| null }[]` |

- 강의록은 `.pdf`만 받는다. 정리본은 `.docx`/`.pdf`/`.txt`이다. 형식만 미리 확인하려면 `detectNoteFormat(fileName): "docx" | "pdf" | "txt"`(같은 모듈)를 쓴다. 이 값이 `/api/check`의 `note.format`이다.
- `page`는 1부터, 문단 `id`는 `p001`부터다. 화면에서 다시 매기거나 고치지 않는다.
- `unreadablePages`: 글자가 거의 없는 쪽 번호. 검사는 계속하되 "n쪽은 글자를 읽지 못했습니다" 정도로 알릴 수 있다.
- `onProgress`는 PDF 쪽을 하나 읽을 때마다 불린다(진행 표시용).

#### 추출 오류 — `ExtractError`

`err instanceof ExtractError`로 확인하고 `err.code`로 화면 문구를 고른다. `err.message`는 개발자용이라 화면에 그대로 쓰지 않는다.

| `code` | 언제 | 화면 안내 예시 |
|---|---|---|
| `UNSUPPORTED_FORMAT` | 강의록이 PDF가 아님, 정리본이 docx/pdf/txt가 아님 | "강의록은 PDF, 정리본은 Word(docx)·PDF·TXT 파일만 올릴 수 있어요." |
| `SCANNED_PDF` | 쪽의 80% 이상에서 글자를 읽지 못함(스캔본) | "글자를 읽을 수 없는 PDF예요. 스캔본이라면 글자 인식(OCR)을 거친 파일을 올려 주세요." |
| `ENCRYPTED_PDF` | 암호가 걸린 PDF | "암호가 걸린 PDF예요. 암호를 해제한 뒤 다시 올려 주세요." |
| `CORRUPT_FILE` | 파일을 읽거나 열 수 없음, 쪽이 0개 | "파일을 열 수 없어요. 파일이 손상되지 않았는지 확인해 주세요." |

### 2. 단원 나누기 — `shared/sections`

```ts
import { splitSections, MAX_SECTIONS } from "@/shared/sections"; // 순수 함수, 동적 import 불필요
const { outline, sections } = splitSections(noteParagraphs);
```

- 입력: `extractNoteParagraphs`의 결과 `OutlinedParagraph[]` 그대로.
- 출력: `SplitSectionsResult` = `{ outline: { id: string; title: string }[]; sections: Section[] }`, `Section` = `{ id: string; title: string; paragraphs: OutlinedParagraph[] }`.
- 단원 `id`는 `s01`, `s02` … 문서 순서다. `outline`은 `sections`의 `{ id, title }`과 같은 순서다.
- 단원 수는 `MAX_SECTIONS`(30)를 넘지 않게 합쳐서 돌려준다. 문단이 없으면 `{ outline: [], sections: [] }`이므로 검사를 시작하지 않고 안내한다.

### 3. 검사 시작 — `POST /api/check/start` (담당 C)

- 1·2가 모두 성공한 뒤(추출 오류 없음, `sections`가 1개 이상)에만 부른다.
- 요청 `{ "sectionCount": number }`(= `sections.length`). 받은 `checkId`를 모든 단원 호출과 save·rating·feedback에 쓴다.
- 같은 `checkId`로 단원을 다시 보내면(재시도, "다시 검사", "이어서 검사") 하루 횟수를 빼지 않는다.
- 응답 형태, 하루 5회 제한(`429 daily_limit`), `sectionCount` 1~30 검사는 아래 `POST /api/check/start` 절과 "오류 코드" 표를 따른다.

### 4. 단원 검사 — `POST /api/check`

단원 하나마다 아래 body를 보낸다(타입 `CheckRequest`).

```ts
const body: CheckRequest = {
  checkId,                                         // start에서 받은 값, 모든 단원 같음
  section: { id: s.id, title: s.title },
  outline,                                         // splitSections 결과 그대로, 매 요청 같음
  note: {
    fileName: noteFile.name,
    format: detectNoteFormat(noteFile.name),
    paragraphs: s.paragraphs.map(({ id, text }) => ({ id, text })), // 그 단원 문단만
  },
  lecture: {
    fileName: lectureFile.name,
    pages: lecture.pages,                          // 강의록 전체, 매 요청 같음
  },
};
```

- `note.paragraphs`: **그 단원의 문단만** `{ id, text }`로 보낸다(`isEmpty`, `outlineLevel`은 빼고). 빈 문단은 빼지 않아도 된다(서버가 건너뜀).
- `lecture.pages`와 `outline`: **매 요청 전체를, 글자 하나 다르지 않게** 보낸다. 프롬프트 캐싱이 이 부분이 완전히 같을 때만 맞는다. 추출 결과를 한 번 저장해 두고 그 객체를 그대로 쓰며, 다듬기(trim, 공백 정리, 쪽 필터링, 순서 변경)를 하지 않는다.

#### 호출 방식

1. **첫 단원(`s01`) 1개를 단독으로** 보낸다(캐시를 먼저 만들기 위해).
2. 첫 응답을 받은 뒤(성공이든 실패든) 나머지 단원을 **최대 2개씩 동시에** 보낸다.
3. 단원 하나는 서버에서 **최대 240초**(`SECTION_DEADLINE_MS`)까지 걸린다. 화면은 그동안 단원별 "검사 중"을 보여 주고, 브라우저 쪽에서 240초보다 짧게 끊지 않는다.
4. 성공한 단원 결과는 바로 화면에 보여 준다.

#### 오류 응답

상태 코드·`code`·화면 처리는 아래 `POST /api/check` 절의 "오류 응답" 표, 재시도는 위 "재시도 규칙"을 따른다.

### 5. 결과 합치기 → 저장·출력

- 단원별 `SectionCheckResult`를 합쳐 `CheckResult`를 만든다. `issues`는 이어 붙인 뒤 `sourcePage` + `concept`가 같은 이슈를 하나만 남기고, `summary`는 그 결과로 다시 센다(위 `POST /api/check` 응답 설명과 같음).
- 저장은 `POST /api/save`, Word 출력은 브라우저의 `lib/export`로 한다(둘 다 C 담당). 규칙은 아래 각 절을 따른다.

### 오류 코드

body는 `{ "error": string, "code": string }`이다. 429 `daily_limit`만 `remaining`, `resetAt`이 더 붙는다.

| 상태 | `code` | API | 언제 | 화면 처리 |
|---|---|---|---|---|
| 401 | `unauthorized` | 모든 로그인 필수 API | 로그인 안 함·세션 만료 | 로그인 화면으로. 재시도하지 않는다 |
| 500 | `auth_not_configured` | 모든 로그인 필수 API | 서버에 Supabase 환경변수 없음 | "잠시 뒤 다시" 안내 |
| 413 | `payload_too_large` | save, rating, feedback | 요청 본문이 4MB(4 MiB)를 넘음 | 재시도하지 않음 (요청 만드는 코드 확인) |
| 400 | `invalid_request` | save, rating, feedback | JSON이 아니거나 필드 형식이 틀림 (`error`에 어느 필드인지 적힌다) | 재시도하지 않음 (요청 만드는 코드 버그) |
| 400 | `too_many_sections` | start | `sectionCount`가 1~30 정수가 아님 | 목차를 30개 이하로 (보통 `splitSections`가 이미 맞춘다) |
| 429 | `daily_limit` | start | 오늘(한국 시간) 이미 5회 시작함 | `resetAt` 시각(다음 한국 자정)을 보여 준다. 재시도하지 않는다 |
| 500 | `db_error` | start, check, save, rating, feedback | DB 오류 | 1번까지 재시도 |
| 400 | `invalid_check_id` | check, save, rating, feedback | `checkId`가 start에서 받은 형식(UUID)이 아님 | 검사를 처음부터 다시 시작 |
| 400 | `invalid_section` | check | `section.id`가 `s01` 형식이 아님 | 재시도하지 않음 (요청 만드는 코드 버그) |
| 404 | `check_not_found` | check, save, rating, feedback | 없는 `checkId`이거나 남의 `checkId` (둘을 구분하지 않는다) | 검사를 처음부터 다시 시작 |
| 409 | `check_expired` | check | `checkId`를 발급한 지 24시간이 지남 | 검사를 처음부터 다시 시작 |
| 400 | `section_out_of_range` | check | 목차 번호가 start 때 등록한 `sectionCount`보다 큼 | 재시도하지 않음 |
| 400 | `outline_mismatch` | check | `outline` 길이가 등록한 `sectionCount`와 다름 | 재시도하지 않음 |
| 429 | `section_retry_limit` | check | 이 단원을 이미 3번 호출함 (재시도 포함) | 문구 "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요." 동작: 그 단원만 회색(검사 불가)으로 바꾸고 "다시 검사" 버튼을 숨긴다. 다른 단원은 계속 진행한다. 재시도하지 않는다 |

- 400·404·409·429(check)는 `verifyCheck`가 돌려준다. 형식 오류·범위 밖·만료·없는 검사는 호출 횟수를 올리지 않고, 확인을 통과한 호출만 1번으로 센다(그 뒤 검사 엔진이 실패해도 센다).
- 검사 엔진 자체의 오류(Claude 거절·시간 초과 등)와 그 `code`는 A가 정의한다 (`POST /api/check` 절의 "오류 응답").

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
{ "checkId": "6f1c2a9e-3b4d-4c5e-8f70-1a2b3c4d5e6f", "remaining": 3, "limit": 5 }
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

처리 순서(`docs/specs/check-route.md` R-RT-01~07): `requireUser` → body 읽기 → `verifyCheck` → 이미지 입력 확인 → 형식 검사(`parseCheckRequest`) → `checkSection`. 로그인과 `checkId` 확인은 입력 검사·Claude 호출보다 먼저 한다. `verifyCheck`는 C가 `lib/db/checks.ts`에 둔다.

```ts
const auth = await requireUser();                       // lib/auth/require-user
if (!auth.ok) return auth.response;                     // 401 등 그대로 전달 (R-RT-02)
// body가 JSON 객체가 아니면 verifyCheck 없이 400 invalid_request (R-RT-03)
const check = await verifyCheck(body.checkId, body.section?.id, {
  auth,
  outlineLength: Array.isArray(body.outline) ? body.outline.length : undefined,
});                                                     // 요청당 정확히 1번 (R-RT-04)
if (!check.ok) return check.response;                   // 400·404·409·429·500 그대로 전달 (R-RT-05)
```

- `verifyCheck`를 통과하면 그 단원 호출 수가 1 올라간다. 그 뒤의 400·413·5xx도 단원당 3번에 센다(R-RT-06·11·36).

요청
```json
{
  "checkId": "6f1c2a9e-3b4d-4c5e-8f70-1a2b3c4d5e6f",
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
- 같은 검사의 첫 호출은 단독으로 보내고, 응답을 받은 뒤 나머지를 최대 2개씩 동시에 보낸다(캐시를 먼저 만들기 위해).
- `format`은 `"docx" | "pdf" | "txt"`이다.
- `lecture.images`(선택): `{ page, mediaType: "image/jpeg", data }[]`(`data`는 base64). 서버는 환경 변수 `CHECK_VISION_ENABLED`가 정확히 `"true"`일 때만 받는다(R-RT-12).
  - 기본은 꺼짐이다. 꺼짐에서 이미지가 1장 이상 오면 형식·크기를 보지 않고 400 `images_not_allowed`를 돌려준다(R-RT-11). `images: []`이나 키가 없으면 통과한다.
  - 413 `payload_too_large`는 켜짐일 때만 해당한다(장당 300,000바이트, 합계 base64 3,500,000자 초과. R-RT-25·36). 형식이 틀리면 400 `invalid_request`다(R-RT-24).
  - route 내부 확장. `shared/types.ts`에는 아직 없음(비전 보류 중, 1-b에서 추가 예정).
  - 비전 입력은 평가에서 효과가 확인되지 않아 보류 중이다([docs/plans/vision.md 6절](plans/vision.md#6-결과와-결정-1-a-2026-12-10)). **화면은 이미지를 보내지 않는다.**

응답 (그 목차의 결과)
```json
{
  "checkId": "6f1c2a9e-3b4d-4c5e-8f70-1a2b3c4d5e6f",
  "sectionId": "s01",
  "status": "done",
  "summary": { "essential": 2, "supplement": 0, "optional": 0 },
  "issues": [ /* Issue[] — id는 "s01-1" 형식 */ ]
}
```

브라우저는 목차별 응답을 합쳐 `CheckResult`(`shared/mock-result.json` 형태)를 만든다. issues는 이어 붙인 뒤 `sourcePage` + `concept` 중복을 지우고, summary는 그 결과로 다시 센다.

### 오류 응답

body는 `{ "error": string, "code": string }`이다. `code`는 모두 소문자 snake_case이고(R-RT-31), `error`는 고정 문장이라 화면 문구로 쓰지 않는다(R-RT-32). 401과 `verifyCheck` 오류(400 `invalid_check_id` 등, 404, 409, 429, 500 `db_error`)는 C의 응답을 바꾸지 않고 그대로 돌려준다(R-RT-02·05, 위 "오류 코드" 표). 그 밖에 이 API가 만드는 오류는 아래와 같다(`docs/specs/check-route.md` 6절).

| 상태 | `code` | 언제 | 화면 처리 | 근거 |
|---|---|---|---|---|
| 400 | `invalid_request` | body가 JSON 객체가 아님, 형식 검사(`parseCheckRequest`) 실패 | 재시도하지 않고 그 단원을 실패로 표시 | R-RT-03·06 |
| 400 | `images_not_allowed` | 이미지 입력 꺼짐(기본)인데 `lecture.images`가 1장 이상 | 재시도하지 않음 | R-RT-11·12 |
| 413 | `payload_too_large` | 이미지 입력 켜짐에서 이미지 크기 한도 초과 | 재시도하지 않음 | R-RT-25·36 |
| 422 | `claude_refused` | Claude가 검사를 거절함 | 재시도하지 않음. "이 단원은 검사할 수 없었어요." | R-RT-30 |
| 502 | `claude_output_invalid` | 검사 결과를 읽지 못함 | 그 단원만 자동 1번 | R-RT-30 |
| 502 | `claude_truncated` | 검사 결과가 너무 길어 잘림 | 그 단원만 자동 1번 | R-RT-30 |
| 502 | `claude_upstream_error` | Anthropic API 오류(SDK 재시도 뒤에도 남은 429·5xx·529, 연결 오류 등) | 그 단원만 자동 1번 | R-RT-34 |
| 503 | `service_unavailable` | API 키·모델 설정 오류, 크레딧 부족·키 인증 실패 | 자동 재시도 없음. 남은 단원도 멈추고 "이어서 검사" | R-RT-33 |
| 504 | `claude_timeout` | 단원 검사가 240초(`SECTION_DEADLINE_MS`)를 넘김 | 그 단원만 자동 1번 | R-RT-30 |
| 500 | `internal_error` | 위 어느 경우에도 맞지 않음(코드 버그 등) | 그 단원만 자동 1번 | R-RT-35 |

- 재시도 동작은 위 "재시도 규칙"을 따른다.

## GET /api/check/[id] — MVP 미사용

목차 단위 동기 호출로 바꿔서 MVP에서는 상태 조회가 필요 없다. 시험 후 비동기 처리가 필요해지면 다시 정의한다.

## POST /api/save — 담당 C

브라우저에서 합친 검사 결과와 사용자가 선택한 이슈를 저장한다. 요청 타입은 `SaveRequest`이다. 코드: `app/api/save/route.ts`, `lib/db/save.ts`.

저장 규칙
- `sourceQuote`와 `targetText`는 **200자 이내로 잘라서** 저장한다. 자르는 일은 서버가 저장 직전에 한다(클라이언트 값을 믿지 않는다).
  - 글자는 코드 포인트 단위로 센다(`[...s].slice(0, 200).join("")`, DB `char_length`와 같다). 이모지가 반으로 잘리지 않는다. 다만 여러 코드 포인트로 된 이모지(가족 이모지·피부색 등)는 200번째 글자에서 모양이 나뉠 수 있다.
- 강의록과 정리본 **원문 전체는 저장하지 않는다**. 원본 파일도 저장하지 않는다. 이슈마다 정해진 칸만 저장하고, 요청에 다른 필드가 끼어 와도 버린다.
  - `reason`·`suggestedText`는 2000자, `id`·`section`·`concept`·`targetParagraphId`는 200자를 넘으면 `400 invalid_request`로 거절한다. 한 번에 이슈는 500개까지.
- 저장한 결과는 **본인만 볼 수 있다**. 위의 "로그인과 권한"을 따른다. 로그인 사용자 세션 + RLS로만 쓰고 secret key는 쓰지 않는다.
- **같은 `checkId`로 다시 저장하면** 그 검사의 issues가 이번 요청 내용으로 바뀐다(중복 없음). 이번 issues를 `(check_id, issue_id)` 기준으로 upsert한 뒤 이번 요청에 없는 이전 이슈를 지운다. 지우기를 나중에 하므로 중간에 실패해도 이전 결과가 먼저 사라지지 않는다. `issues: []`로 보내면 그 검사의 이슈를 모두 지운다.
- 이슈 `id`가 요청 안에서 두 번 나오면 `400 invalid_request`.
- `acceptedIssueIds`에 있는 이슈는 `accepted = true`로 저장한다. `issues`에 없는 id는 무시한다.
- 저장하면 `checks.summary`(이번 issues로 다시 센 값)와 `checks.saved_at`도 갱신한다.

요청
```json
{ "checkId": string, "issues": Issue[], "acceptedIssueIds": string[] }
```
요청 예시
```json
{
  "checkId": "6f1c2a9e-3b4d-4c5e-8f60-1a2b3c4d5e6f",
  "issues": [
    {
      "id": "s01-1",
      "section": "심장 생리",
      "concept": "심박출량 정의",
      "category": "essential",
      "reason": "강의록 12쪽의 정의가 정리본에 없다.",
      "sourcePage": 12,
      "sourceQuote": "심박출량은 1분 동안 심실이 내보내는 혈액의 양이다.",
      "suggestedText": "심박출량(CO): 1분 동안 심실이 내보내는 혈액량 = 심박수 × 1회 박출량",
      "targetParagraphId": "p014",
      "targetText": "심박출량은 심박수와 1회 박출량의 곱이다."
    }
  ],
  "acceptedIssueIds": ["s01-1"]
}
```
응답 200
```json
{ "ok": true }
```
오류 예시 (남의 `checkId`)
```json
{ "error": "검사를 찾을 수 없습니다.", "code": "check_not_found" }
```
- 오류: `401 unauthorized`, `413 payload_too_large`, `400 invalid_request`·`invalid_check_id`, `404 check_not_found`, `500 db_error`.

## POST /api/rating — 담당 C

이슈별 정확도를 평가한다. 코드: `app/api/rating/route.ts`.

- 이슈 하나에 평가 하나. 같은 `checkId` + `issueId`로 다시 보내면 **덮어쓴다**(`ratings`의 `(user_id, check_id, issue_id)` 기준 upsert).
- 본인 검사여야 한다(남의 `checkId`는 `404 check_not_found`). 이슈를 저장(`/api/save`)하기 전에도 평가할 수 있다.
- `issueId`는 1~200자 문자열, `rating`은 `"up"` 또는 `"down"`이다. 화면의 "맞음/틀림"은 `lib/client/api.ts`가 `up`/`down`으로 바꿔 보낸다.

요청
```json
{ "checkId": string, "issueId": string, "rating": "up" | "down" }
```
요청 예시
```json
{ "checkId": "6f1c2a9e-3b4d-4c5e-8f60-1a2b3c4d5e6f", "issueId": "s01-1", "rating": "down" }
```
응답 200
```json
{ "ok": true }
```
오류 예시 (`rating` 값이 틀림)
```json
{ "error": "rating은 \"up\" 또는 \"down\"이어야 합니다.", "code": "invalid_request" }
```
- 오류: `401 unauthorized`, `413 payload_too_large`, `400 invalid_request`·`invalid_check_id`, `404 check_not_found`, `500 db_error`.

## POST /api/export — 담당 C · MVP 미사용

MVP에서는 Word 출력을 브라우저(`lib/export`)에서 하므로 이 API를 쓰지 않는다. 시험 후 Storage 방식으로 바꿀 때 서버 출력용으로 쓴다. 형식은 그때 정한다.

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

서비스 전반 피드백을 받는다. 코드: `app/api/feedback/route.ts`.

- `checkId`는 비워도 된다(`null` 또는 생략). 넣으면 본인 검사여야 한다(남의 `checkId`는 `404 check_not_found`).
- `message`는 1~2000자(코드 포인트 단위, 공백만 있으면 거절). 보낼 때마다 새 행으로 쌓인다.

요청
```json
{ "checkId": string | null, "message": string }
```
요청 예시
```json
{ "checkId": "6f1c2a9e-3b4d-4c5e-8f60-1a2b3c4d5e6f", "message": "2단원 지적 중 하나가 정리본에 이미 있는 내용이었어요." }
```
응답 200
```json
{ "ok": true }
```
오류 예시 (빈 `message`)
```json
{ "error": "message는 1~2000자여야 합니다.", "code": "invalid_request" }
```
- 오류: `401 unauthorized`, `413 payload_too_large`, `400 invalid_request`·`invalid_check_id`, `404 check_not_found`, `500 db_error`.
