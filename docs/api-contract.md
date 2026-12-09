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
- **PDF/TXT 정리본**: 빈 줄을 기준으로 문단을 나눠 `p001`부터 매긴다. docx와 **같은 함수**에서 처리한다. Word로 출력할 때는 정리본 문단으로 새 docx를 만들고 거기에 메모를 단다.
- **일부 목차 실패 시**: 브라우저가 자동 재시도를 **1번까지만** 한다. 성공한 목차 결과는 먼저 보여주고, 그래도 실패한 목차에만 "다시 검사" 버튼을 띄운다.
- **추출·문단 ID 함수 담당**: `shared/`의 텍스트 추출·문단 ID 함수는 **A 강지원**이 만든다. C 이유경은 Word 출력에서 같은 함수를 쓴다.

## 로그인과 권한 — 담당 C

- **로그인**: Supabase Auth 이메일 6자리 코드(OTP) 로그인을 쓴다. 2026-12-10 오후까지 동작하지 않으면 닉네임 + 초대 코드 방식으로 바꾸고, 이 절을 다시 고친다.
- **본인만 열람**: Supabase Auth + RLS로 막는다. 저장 표마다 `user_id`를 두고, `user_id = auth.uid()`인 행만 읽고 쓰게 한다.
- `user_id`는 서버가 로그인 세션에서 정한다. 요청 본문으로 받지 않는다.
- **로그인 필수 API**: `/api/check`, save, rating, feedback은 로그인한 사용자만 부를 수 있다. 로그인하지 않으면 `401`을 돌려준다. `/api/check`까지 막는 이유는 Claude API 비용이 나가는 곳이기 때문이다.
- **하루 검사 횟수 제한**: `/api/check`가 아니라 `POST /api/check/start`에서 센다. 사용자별 하루 5회이며, 한 번 검사할 때 목차 수만큼 호출하므로 호출 수가 아니라 발급한 `checkId` 개수로 센다. 하루 횟수를 넘으면 `/api/check/start`가 `429`로 거절한다(C 확정 대기).
- **코드 위치**: 로그인 로직은 `lib/auth/`(C), 로그인 화면은 `app/login/`(기능 C, 디자인 B)에 둔다.

오류 응답은 공통으로 `{ "error": string }`이며 상태 코드는 4xx/5xx를 쓴다. `/api/check`는 여기에 `code`를 더해 `{ "error": string, "code": string }`으로 돌려준다(제안, 아래 "검사 흐름" 4절).

---

## POST /api/check — 담당 A

목차 하나를 동기 방식으로 검사한다. 요청 타입은 `CheckRequest`, 응답 타입은 `SectionCheckResult`이다.

로그인 필수 API이며, 로그인하지 않으면 `401`을 돌려준다. 하루 검사 횟수는 `/api/check/start`에서 막으므로 이 API는 `429`를 쓰지 않는다(위의 "로그인과 권한" 참고).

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
- 같은 검사의 첫 호출은 단독으로 보내고, 응답을 받은 뒤 나머지를 최대 2개씩 동시에 보낸다(캐시를 먼저 만들기 위해).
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

## 검사 흐름 (화면 B가 따라 할 순서)

화면(`app/check`)은 아래 순서를 그대로 따른다. `checkId`는 `POST /api/check/start`가 발급한다.

```
파일 선택
 → extractLecturePages(강의록) / extractNoteParagraphs(정리본)   ← 브라우저
 → splitSections(정리본 문단)                                     ← 브라우저
 → POST /api/check/start { sectionCount }  → checkId               ← C
 → 단원마다 POST /api/check                                       ← A
 → 결과 합치기                                                    ← 브라우저
 → save (POST /api/save) / Word 출력(lib/export, 브라우저)          ← C
```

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

세부 규격은 C가 정의한다. 지금 합의된 것만 적는다(`docs/plans/route.md` 3절).

- 요청 `{ "sectionCount": number }`(= `sections.length`). 응답에서 `checkId`를 받는다. 응답 형태와 나머지 오류 코드는 [미정, C].
- 로그인 필수. 사용자별 **하루 5회**(한국 시간 자정 기준). 횟수는 단원 호출 수가 아니라 이 발급 횟수로 센다. 하루 횟수를 넘으면 `429`로 거절한다(C 확정 대기).
- `sectionCount`가 **30을 넘으면 거절**한다.
- 같은 검사를 다시 시도할 때 횟수를 차감하지 않는지는 확인 중이다.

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

body는 `{ "error": string, "code": string }`이다(`code` 추가는 제안). 화면은 **상태 코드**로 판단하고, 같은 상태 안에서 원인을 나눌 때 `code`를 본다. `error`는 개발자용이라 화면에 그대로 쓰지 않는다. 확정 여부는 `docs/plans/route.md` 2절과 같다.

| 상태 | 원인 (`code`) | 확정 여부 | 화면 처리 |
|---|---|---|---|
| 401 | 로그인 안 함 | 확정 | 로그인 화면으로 보낸다. 재시도하지 않는다. |
| 400 | `CheckInputError` (`CHECK_INPUT_INVALID`) | 제안 | 요청을 만든 쪽 문제다. 재시도하지 않고 그 단원을 실패로 표시한다. |
| 422 | `ClaudeRefusalError` (`CLAUDE_REFUSED`) | 제안 | 재시도하지 않는다. 그 단원에 "이 단원은 검사할 수 없었어요."를 보여 준다. |
| 502 | `ClaudeOutputParseError` (`CLAUDE_OUTPUT_INVALID`) | 확정 | 그 단원만 재시도한다. |
| 502 | `ClaudeTruncatedError` (`CLAUDE_TRUNCATED`) | 제안 | 그 단원만 재시도한다. |
| 504 | `ClaudeTimeoutError` (`CLAUDE_TIMEOUT`, 240초 초과) | 제안 | 그 단원만 재시도한다. |
| 그 밖의 5xx | 서버·설정 오류 등 (예: `CLAUDE_CONFIG_INVALID` → 500) | 제안 | 그 단원만 재시도한다. |

- **재시도**: 5xx·504일 때 **그 단원만**, 자동으로 **1번까지** 다시 보낸다(같은 `checkId`, 같은 body). 그래도 실패하면 그 단원에만 "다시 검사" 버튼을 띄운다. 다른 단원은 계속 진행한다.

### 5. 결과 합치기 → 저장·출력

- 단원별 `SectionCheckResult`를 합쳐 `CheckResult`를 만든다. `issues`는 이어 붙인 뒤 `sourcePage` + `concept`가 같은 이슈를 하나만 남기고, `summary`는 그 결과로 다시 센다(위 `POST /api/check` 응답 설명과 같음).
- 저장은 `POST /api/save`, Word 출력은 브라우저의 `lib/export`로 한다(둘 다 C 담당). 규칙은 아래 각 절을 따른다.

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
