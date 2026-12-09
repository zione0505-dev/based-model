# API 계약

타입은 `shared/types.ts`, 응답 예시는 `shared/mock-result.json`을 따른다. 바꿀 때는 3명이 합의하고 이 문서와 타입을 함께 수정한다.

## 파일 업로드 흐름

1. 브라우저가 정리본(Word/PDF/TXT)과 강의록 PDF를 **private Storage에 직접 업로드**한다. 서버 API로 파일 본문을 보내지 않는다.
2. `/api/check`에는 업로드된 **파일 경로**만 보낸다.
3. 처리 방식(동기 응답 / 비동기 작업 + 폴링): **[미정]**

오류 응답은 공통으로 `{ "error": string }`이며 상태 코드는 4xx/5xx를 쓴다.

---

## POST /api/check — 담당 A

검사를 시작한다.

요청
```json
{ "notePath": "uploads/<id>/note.docx", "lecturePath": "uploads/<id>/lecture.pdf" }
```

응답
- [미정] 동기 방식: `CheckResult` 전체를 반환한다 (`status: "done"`).
- [미정] 비동기 방식: `{ "checkId": string, "status": "pending" }`를 반환하고, 결과는 `GET /api/check/[id]`로 조회한다.

## GET /api/check/[id] — 담당 A

응답: `CheckResult`
```json
{ "checkId": "mock-0001", "status": "done", "summary": { "essential": 2, "supplement": 2, "optional": 1 }, "issues": [ /* Issue[] */ ] }
```

## POST /api/save — 담당 C

검사 결과와 사용자가 선택한 이슈를 저장한다.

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

## POST /api/export — 담당 C

메모가 달린 Word를 만든다. 기존 정리본 문장은 수정하지 않고 `targetParagraphId` 위치에 메모(comment)만 단다.

요청
```json
{ "checkId": string, "issueIds": string[] }
```
응답
```json
{ "downloadUrl": string }
```
`downloadUrl`은 private Storage의 만료형 서명 URL이다.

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
