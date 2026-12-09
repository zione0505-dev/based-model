# API 계약

타입은 `shared/types.ts`, 응답 예시는 `shared/mock-result.json`을 따른다. 바꿀 때는 3명이 합의하고 이 문서와 타입을 함께 수정한다.

## 파일 전달 방식 (팀 합의)

- **MVP(시험 전)**: 브라우저에서 정리본과 강의록을 텍스트로 추출하고, `/api/check`에는 텍스트만 보낸다. 원본 파일은 서버와 DB에 저장하지 않는다.
- **목차 단위 분할 검사**: 정리본 목차 단위로 나눠 `/api/check`를 여러 번 호출한다(동시 2~3개). 결과는 브라우저에서 합친다. 따라서 상태 조회 API(`GET /api/check/[id]`)는 MVP에서 쓰지 않는다.
- **Word 메모 출력**: 브라우저에서 원본 docx에 메모를 붙여 바로 내려받게 한다.
- **문단 ID**: `shared/`의 공통 함수 하나로 만든다. docx의 모든 `<w:p>`를 빈 문단까지 포함해 순서대로 `p001`부터 매긴다. 메모를 달 때 `targetText`로 한 번 더 확인한다.
- **시험 후(예정)**: Supabase private Storage에 원본을 올리고 서버가 경로로 읽는다. 이때도 `/api/check`의 입력은 텍스트로 유지하고, 추출 함수(`shared/`)를 서버에서 재사용한다.

### 세부 규칙
- `checkId`는 브라우저가 검사 시작 시 한 번 만들고, 모든 목차 호출과 save·rating에 같은 값을 쓴다.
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
- **하루 검사 횟수 제한**: `/api/check`에 사용자별 하루 검사 횟수 제한을 둔다. 횟수는 [미정]이다. 한 번 검사할 때 목차 수만큼 호출하므로 호출 수가 아니라 `checkId` 개수로 센다. 한도를 넘으면 `429`를 돌려준다.
- **코드 위치**: 로그인 로직은 `lib/auth/`(C), 로그인 화면은 `app/login/`(기능 C, 디자인 B)에 둔다.
- **개발용 로그인 건너뛰기**: `NODE_ENV !== "production"`이고 `NEXT_PUBLIC_USE_MOCK === "1"`일 때만 proxy가 `/check`·`/results` 로그인 검사를 건너뛴다. 배포(`next build`/`next start`)에서는 mock 값이 들어가 있어도 항상 로그인을 검사한다.

오류 응답은 공통으로 `{ "error": string }`이며 상태 코드는 4xx/5xx를 쓴다.

---

## POST /api/check — 담당 A

목차 하나를 동기 방식으로 검사한다. 요청 타입은 `CheckRequest`, 응답 타입은 `SectionCheckResult`이다.

로그인 필수 API이며, 로그인하지 않으면 `401`, 하루 검사 횟수를 넘으면 `429`를 돌려준다(위의 "로그인과 권한" 참고).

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
