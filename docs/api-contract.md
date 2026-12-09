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
- 강의록을 호출마다 전체 페이지로 보낼지, 관련 페이지만 보낼지: [미정]
- 정리본이 PDF/TXT일 때의 문단 ID 규칙과 Word 출력 방식: [미정]
- 일부 목차 호출이 실패했을 때의 재시도·표시 방식: [미정]

오류 응답은 공통으로 `{ "error": string }`이며 상태 코드는 4xx/5xx를 쓴다.

---

## POST /api/check — 담당 A

목차 하나를 동기 방식으로 검사한다. 요청 타입은 `CheckRequest`, 응답 타입은 `SectionCheckResult`이다.

요청
```json
{
  "checkId": "c-20261209-ab12",
  "section": { "id": "s01", "title": "심장 생리" },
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

브라우저는 목차별 응답을 합쳐 `CheckResult`(`shared/mock-result.json` 형태)를 만든다. issues는 이어 붙이고 summary는 더한다.

## GET /api/check/[id] — MVP 미사용

목차 단위 동기 호출로 바꿔서 MVP에서는 상태 조회가 필요 없다. 시험 후 비동기 처리가 필요해지면 다시 정의한다.

## POST /api/save — 담당 C

검사 결과와 사용자가 선택한 이슈를 저장한다. 원본 파일과 추출한 전문은 저장하지 않는다. 이슈 안의 인용(`sourceQuote`, `targetText`)을 저장할지는 [미정]이다.

요청
```json
{ "checkId": string, "acceptedIssueIds": string[] }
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
