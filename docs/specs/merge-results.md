# 명세: 단원별 검사 결과 합치기 (`shared/mergeResults.ts`)

- 상태: 승인됨 (2026-12-10)
- 관련: `docs/api-contract.md`의 "검사 흐름" 4·5절과 `POST /api/check` 응답 설명, `shared/types.ts`의 `SectionCheckResult`·`CheckResult`, `docs/specs/sections.md`(outline)
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

브라우저(B `app/check`)는 단원마다 `/api/check`를 호출해 `SectionCheckResult`를 받는다. 이 모듈은 단원별 결과를 하나의 `CheckResult`로 합친다. 중복 지적을 지우고 `summary`를 다시 센다. 실패한 단원과 결과가 아직 없는 단원도 함께 알려 준다.

검사 도중(일부 단원만 도착)에도 여러 번 불러 화면을 갱신할 수 있다.

## 2. 공개 인터페이스

```ts
import type { CheckResult, SectionCheckResult } from "./types";

export type MergeResultsOutput = {
  result: CheckResult;
  /** outline에 있는데 쓸 수 있는 결과가 하나도 없는 단원 id. outline 순서 */
  missingSectionIds: string[];
  /** 고른 결과의 status가 "failed"인 단원 id. outline 순서 */
  failedSectionIds: string[];
};

export function mergeResults(
  checkId: string,
  outline: readonly { id: string; title: string }[],
  sectionResults: readonly SectionCheckResult[],
): MergeResultsOutput;

/** 재시도까지 실패한 단원을 나타내는 결과를 만든다 (4.6절) */
export function failedSectionResult(checkId: string, sectionId: string): SectionCheckResult;
```

사용 예 (브라우저):
```ts
const { result, missingSectionIds, failedSectionIds } =
  mergeResults(checkId, outline, receivedResults);
// result.status === "done"이어도 missing·failed가 남아 있을 수 있다(5.2절).
```

## 3. 용어

- **outline**: `splitSections`가 돌려준 목차 목록. 이 모듈의 순서 기준이다.
- **단원 순번**: outline에서 단원 id가 처음 나오는 위치(0부터).
- **쓸 수 있는 결과**: `checkId`가 인자 `checkId`와 같고 `sectionId`가 outline에 있는 `SectionCheckResult`.
- **고른 결과**: 단원마다 쓸 수 있는 결과 중 4절 규칙으로 고른 하나.
- **성공 단원**: 고른 결과의 `status`가 `"done"`인 단원. 나머지 고른 결과는 모두 실패로 본다.
- **개념 정규화**: `concept`를 차례로 ① `normalize("NFKC")` ② `toLowerCase()` ③ 공백(`\s`)과 문장부호(`\p{P}`)를 모두 지운 문자열. 기호(`\p{S}`, 예: `+`, `→`, `=`)는 지우지 않는다. 정규식은 `/[\s\p{P}]/gu`이다.
- **중복 키**: `sourcePage`와 개념 정규화 결과의 쌍. `sourcePage`는 숫자 그대로(`===`) 비교한다.

## 4. 요구사항

### 4.1 공통

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-01 | Ubiquitous | 모듈은 `MergeResultsOutput`, `mergeResults`, `failedSectionResult`를 `shared/mergeResults.ts`에서 export해야 한다. |
| R-M-02 | Ubiquitous | 모듈은 `./types`의 타입만 import해야 한다. 새 패키지, DOM, Node 전용 API를 쓰지 않아 브라우저와 Node에서 똑같이 동작해야 한다. |
| R-M-03 | Ubiquitous | 시스템은 같은 입력에 대해 항상 완전히 같은 결과를 반환해야 한다. 시각, 난수, 호출 횟수에 의존하지 않는다. |
| R-M-04 | Ubiquitous | 시스템은 인자(`outline`, `sectionResults`, 그 안의 객체와 배열)를 바꾸지 않아야 한다. |
| R-M-05 | Ubiquitous | 반환하는 배열과 `result.issues`의 각 이슈는 새 객체여야 한다(이슈는 얕은 복사). 반환값을 고쳐도 입력이 바뀌지 않아야 한다. |
| R-M-06 | Ubiquitous | `result.checkId`는 인자 `checkId`여야 한다. |

### 4.2 결과 고르기

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-10 | If-Then | 결과의 `checkId`가 인자 `checkId`와 다르면, 시스템은 그 결과를 버려야 한다. 버린 결과는 issues, status, 두 id 목록 어디에도 반영하지 않는다. |
| R-M-11 | If-Then | 결과의 `sectionId`가 outline에 없으면, 시스템은 그 결과를 버려야 한다(R-M-10과 같은 방식). |
| R-M-12 | If-Then | outline에 같은 id가 두 번 이상 있으면, 시스템은 처음 나온 위치만 쓰고 뒤의 것은 없는 것으로 봐야 한다. (`splitSections`는 id를 겹치게 만들지 않으므로 방어용이다.) |
| R-M-13 | When | 한 단원에 쓸 수 있는 결과가 여러 개이면(재시도), 시스템은 `status`가 `"done"`인 결과를 고르고, 그런 결과가 여럿이거나 하나도 없으면 `sectionResults` 배열에서 가장 뒤에 있는 것을 골라야 한다. |
| R-M-14 | Ubiquitous | 시스템은 단원마다 고른 결과 하나만 써야 한다. 고르지 않은 결과의 issues는 쓰지 않는다. |
| R-M-15 | If-Then | 고른 결과의 `status`가 `"failed"`이면, 시스템은 그 결과의 `issues`를 쓰지 않아야 한다(비어 있지 않아도). |

### 4.3 이슈 합치기와 중복 제거

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-20 | Ubiquitous | 시스템은 성공 단원의 `issues`를 단원 순번 순서로, 단원 안에서는 배열 순서 그대로 이어 붙여야 한다. `sectionResults`의 배열 순서는 결과 순서에 영향을 주지 않는다(R-M-13의 고르기만 예외). |
| R-M-21 | When | 이어 붙인 목록에서 중복 키가 같은 이슈가 둘 이상이면, 시스템은 가장 앞의 것만 남기고 나머지를 지워야 한다. 다른 단원 사이(앞선 단원 것이 남음)와 같은 단원 안(앞선 것이 남음) 모두 해당한다. |
| R-M-22 | If-Then | 개념 정규화 결과가 빈 문자열이면, 시스템은 그 이슈를 중복 판정에서 빼고 항상 남겨야 한다. |
| R-M-23 | Ubiquitous | `sourcePage`가 같고 `sourceQuote`가 같아도 개념 정규화 결과가 다르면 중복이 아니다. 둘 다 남긴다. (결정 A, 6절) |
| R-M-24 | Ubiquitous | 시스템은 남은 이슈의 어떤 필드도(`id`, `section`, `concept` 원문 포함) 바꾸지 않아야 한다. 정규화는 비교에만 쓴다. |
| R-M-25 | Ubiquitous | 남은 이슈의 상대 순서는 R-M-20의 순서를 유지해야 한다. |

### 4.4 summary와 status

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-30 | Ubiquitous | `result.summary`는 중복을 지운 `result.issues`에서 `category`별 개수여야 한다(`essential`, `supplement`, `optional`). 입력의 `summary` 값은 쓰지 않는다. |
| R-M-31 | If-Then | 이슈의 `category`가 세 값 중 어느 것도 아니면, 시스템은 그 이슈를 `issues`에는 남기고 `summary`에는 세지 않아야 한다. (엔진이 이미 걸러 내므로 방어용이다.) |
| R-M-32 | Ubiquitous | 성공 단원이 하나 이상이면 `result.status`는 `"done"`이어야 한다. |
| R-M-33 | Ubiquitous | 성공 단원이 하나도 없으면(outline이 비었거나, 모든 단원이 실패 또는 결과 없음) `result.status`는 `"failed"`여야 하고, `result.issues`는 `[]`, `summary`는 모두 0이어야 한다. |

### 4.5 실패·누락 단원 목록

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-40 | Ubiquitous | `failedSectionIds`는 고른 결과의 `status`가 `"failed"`인 단원 id를 단원 순번 순서로 담아야 한다. |
| R-M-41 | Ubiquitous | `missingSectionIds`는 outline에 있는데 쓸 수 있는 결과가 하나도 없는 단원 id를 단원 순번 순서로 담아야 한다. |
| R-M-42 | Ubiquitous | outline의 각 단원(R-M-12로 중복을 뺀 것)은 성공 단원, `failedSectionIds`, `missingSectionIds` 중 정확히 한 곳에 속해야 한다. |

### 4.6 실패 결과 도우미

| ID | 유형 | 요구사항 |
|---|---|---|
| R-M-50 | Ubiquitous | `failedSectionResult(checkId, sectionId)`는 `{ checkId, sectionId, status: "failed", summary: { essential: 0, supplement: 0, optional: 0 }, issues: [] }`와 같은 값을 반환해야 한다. 다른 필드는 두지 않는다. |
| R-M-51 | Ubiquitous | `failedSectionResult`는 호출할 때마다 새 객체(새 `summary`, 새 `issues` 배열)를 반환해야 한다. 한 반환값을 고쳐도 다른 반환값이 바뀌지 않아야 한다. |
| R-M-52 | Ubiquitous | `failedSectionResult`가 만든 결과를 `mergeResults`에 넣으면, 그 단원은 R-M-40에 따라 `failedSectionIds`에 들어가야 한다(R-M-10·11 조건을 만족할 때). |

## 5. 화면(B)을 위한 참고

1. 실패 결과 만들기: `/api/check`는 실패를 HTTP 오류로 알리고 `SectionCheckResult`를 돌려주지 않는다. 재시도까지 실패한 단원은 `failedSectionResult`로 결과를 만들어 `sectionResults`에 넣는다. 객체를 직접 만들지 않는다. 넣지 않으면 그 단원은 `missingSectionIds`에 남는다.
   ```ts
   import { failedSectionResult, mergeResults } from "@/shared/mergeResults";

   // 자동 재시도 1번까지 실패한 단원
   received.push(failedSectionResult(checkId, s.id));
   const merged = mergeResults(checkId, outline, received);
   // merged.failedSectionIds에 s.id가 들어간다 → 그 단원에 "다시 검사" 버튼
   ```
2. `status === "done"`이 끝을 뜻하지 않는다: 단원 하나만 성공해도 `"done"`이다(결정 B). 검사가 모두 끝났는지, "다시 검사" 버튼을 어디에 띄울지는 `missingSectionIds`와 `failedSectionIds`로 판단한다.
3. "다시 검사"에 성공하면 같은 단원의 `"done"` 결과를 `sectionResults`에 추가만 하면 된다. R-M-13에 따라 앞선 실패 결과 대신 새 결과를 쓴다.

## 6. 결정 기록

- **A. 같은 쪽·같은 인용, 다른 개념 → 중복 아님** (2026-12-10). 계약의 중복 키는 `sourcePage` + `concept`이다. 한 인용문이 서로 다른 두 개념의 근거일 수 있다(예: 전부하와 후부하를 함께 정의한 문장). 누락을 찾는 서비스에서는 중복 하나를 더 보여 주는 것보다 essential 누락을 지우는 쪽이 더 나쁘다.
- **B. `"partial"` 상태를 추가하지 않음** (2026-12-10). `CheckStatus`를 바꾸면 DB 제약까지 바뀔 수 있어 배포 전에는 계약을 바꾸지 않는다. 대신 반환에 `missingSectionIds`와 `failedSectionIds`를 둔다. `result.status`는 성공 단원이 있으면 `"done"`, 없으면 `"failed"`이다. `shared/types.ts`는 바꾸지 않는다.
- **재시도 결과 고르기**: `"done"`을 먼저 고르고, 상태가 같으면 배열에서 뒤의 것을 고른다(승인).
- **개념 정규화**: NFKC → 소문자 → 공백·문장부호 삭제. 기호(`\p{S}`)는 남긴다. `Na+ 채널`과 `Na 채널`은 다른 개념이다(승인).

## 7. 정규화 예

| `concept` | 정규화 결과 | 비고 |
|---|---|---|
| `Frank-Starling 법칙` | `frankstarling법칙` | |
| `frank starling  법칙.` | `frankstarling법칙` | 위와 중복 |
| `ＦＲＡＮＫ－Starling 법칙` | `frankstarling법칙` | 전각 문자 → NFKC |
| `Na+ 채널` | `na+채널` | `+`는 기호라 남김 |
| `Na 채널` | `na채널` | 위와 다름 |
| `"후부하"의 정의` | `후부하의정의` | |
| `—` | `` | 빈 문자열 → R-M-22 |
