# 명세: 정리본 문단 분할 (`shared/paragraphs.ts`)

- 상태: 승인됨 (2026-12-10)
- 관련: 검사 엔진(A)의 `Issue.targetParagraphId`, Word 메모 출력(C)의 메모 위치
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

A와 C가 같은 정리본 파일에서 **항상 같은 문단 ID**를 얻도록, 문단 분할과 번호 매기기를 이 모듈 하나로 통일한다.

## 2. 공개 인터페이스

```ts
export type Paragraph = { id: string; text: string; isEmpty: boolean };
export function splitDocxParagraphs(buf: ArrayBuffer): Promise<Paragraph[]>;
export function splitTextParagraphs(text: string): Paragraph[]; // txt 내용 또는 PDF에서 뽑은 텍스트
```

## 3. 용어

- **문서 순서**: XML 트리를 깊이 우선 전위 순회(pre-order)한 순서. 바깥 문단이 그 안에 중첩된 문단(글상자 등)보다 먼저 온다.
- **공백**: JavaScript 정규식 `\s`에 해당하는 문자. 스페이스, 탭, 줄바꿈, NBSP(U+00A0), 전각 공백(U+3000), BOM(U+FEFF) 등이 포함된다.
- **런 직속 요소**: 부모가 `w:r`인 요소.

## 4. 요구사항

### 4.1 공통

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-01 | Ubiquitous | 모듈은 `Paragraph` 타입과 `splitDocxParagraphs`, `splitTextParagraphs` 함수를 `shared/paragraphs.ts`에서 export해야 한다. |
| R-P-02 | Ubiquitous | 시스템은 n번째 문단(1부터 셈)에 `"p" + n을 최소 3자리로 0 채운 값`을 ID로 부여해야 한다. 예: p001, p002 … p999, p1000, p1001. 하이픈은 쓰지 않는다. |
| R-P-03 | Ubiquitous | 시스템은 같은 입력에 대해 항상 완전히 같은 결과(배열 길이, 순서, 각 `id`·`text`·`isEmpty`)를 반환해야 한다. 결과는 시각·난수·호출 횟수에 의존하지 않는다. |
| R-P-04 | Ubiquitous | 시스템은 ID를 문단의 위치로만 정해야 한다. 텍스트가 같은 문단이 여러 번 나와도 위치마다 다른 ID를 받는다. |
| R-P-05 | Ubiquitous | 모듈은 브라우저와 Node 양쪽에서 동작해야 한다. 한쪽에만 있는 API(`fs`, `path`, `Buffer`, 전역 `DOMParser` 등)를 사용하지 않는다. zip 해제는 `fflate`, XML 파싱은 `@xmldom/xmldom`을 쓴다. |

### 4.2 docx

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-10 | When | docx를 받으면 시스템은 `word/document.xml`만 읽어야 한다. 머리글·바닥글·각주·미주·메모 파트의 문단은 결과에 포함하지 않는다. |
| R-P-11 | When | document.xml을 읽으면 시스템은 `w:body` 안의 모든 `w:p`에 문서 순서대로 번호를 매겨야 한다. 표 셀 안 문단, 중첩 표 안 문단, 콘텐츠 컨트롤(`w:sdt`) 안 문단도 포함한다. |
| R-P-12 | Ubiquitous | 시스템은 텍스트가 비어 있거나 공백뿐인 문단에도 번호를 부여해야 한다. 이 문단은 건너뛰지 않는다. |
| R-P-13 | Ubiquitous | 시스템은 `w14:paraId` 등 파일 안의 문단 식별 속성을 ID로 쓰지 않아야 한다. |
| R-P-14 | Ubiquitous | 시스템은 문단의 `text`를 그 문단에 속한 `w:t` 텍스트를 문서 순서대로 이어붙여 만들어야 한다. 다른 `w:p` 안에 중첩된 `w:p`(예: 글상자)의 텍스트는 바깥 문단의 `text`에 넣지 않고 중첩된 문단의 `text`에만 넣는다. `text`는 trim하지 않는다. |
| R-P-15 | Ubiquitous | 시스템은 런 직속 `w:tab`을 `\t`로, 런 직속 `w:br`·`w:cr`을 `\n`으로 바꿔 `text`에 넣어야 한다. 문단 속성의 탭 정지 정의(`w:pPr/w:tabs/w:tab`)는 텍스트로 바꾸지 않는다. |
| R-P-16 | Ubiquitous | 시스템은 `w:delText`(변경 추적으로 삭제된 글자)를 `text`에서 빼야 하고, `w:ins` 안의 `w:t`는 `text`에 넣어야 한다. 그 밖의 요소(`w:instrText`, `w:delInstrText`, `w:sym` 등)는 텍스트로 쓰지 않는다. |
| R-P-17 | Ubiquitous | 시스템은 `text`가 빈 문자열이거나 공백뿐이면 `isEmpty`를 `true`, 아니면 `false`로 정해야 한다. |
| R-P-18 | Where | `mc:AlternateContent`가 있으면 시스템은 `mc:Choice` 하위만 처리해야 한다. `mc:Fallback` 하위의 `w:p`는 번호를 매기지 않고, 그 안의 텍스트도 어느 문단의 `text`에도 넣지 않는다. |
| R-P-19 | Where | 글상자(`w:txbxContent`) 안에 `w:p`가 있으면 시스템은 그 문단에도 R-P-11에 따라 번호를 매겨야 한다. **확정 (2026-12-10, C와 합의)**: 글상자 안 문단도 번호를 매긴다. |
| R-P-23 | Where | 이동 추적이 있으면 시스템은 `w:moveFrom` 안의 글자를 `text`에서 빼고 `w:moveTo` 안의 글자는 넣어야 한다. 변경 내용을 모두 적용한 상태의 텍스트와 같아진다. `w:p` 번호 매기기는 R-P-11·R-P-12를 그대로 따른다. 이동으로 글자가 모두 빠진 문단도 번호를 받고 `isEmpty`가 `true`가 된다. (R-P-20~22는 오류 요구사항이라 번호를 건너뛰어 R-P-23을 부여함) |

### 4.3 docx 오류

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-20 | If-Then | 입력이 zip으로 해제되지 않으면 시스템은 메시지에 `zip`이 들어간 `Error`를 throw해야 한다. 예: "docx 파일을 열 수 없습니다: zip 형식이 아닙니다". |
| R-P-21 | If-Then | zip 안에 `word/document.xml`이 없으면 시스템은 메시지에 `word/document.xml`이 들어간 `Error`를 throw해야 한다. |
| R-P-22 | If-Then | document.xml을 XML로 파싱할 수 없거나 `w:body`가 없으면 시스템은 메시지에 `document.xml`이 들어간 `Error`를 throw해야 한다. |

### 4.4 txt / PDF 텍스트

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-30 | When | 텍스트를 받으면 시스템은 먼저 `\r\n`과 `\r`을 `\n`으로 바꿔야 한다. |
| R-P-31 | Ubiquitous | 시스템은 공백만 있는 줄(빈 줄 포함)이 1개 이상 이어지는 곳에서 문단을 나눠야 한다. |
| R-P-32 | Ubiquitous | 시스템은 문단 안의 줄바꿈(`\n`)을 유지하고 문단 전체의 앞뒤 공백만 trim해야 한다. 문단 안 각 줄의 공백은 건드리지 않는다. |
| R-P-33 | Ubiquitous | 시스템은 빈 문단을 만들지 않아야 한다. 앞뒤 빈 줄은 문단이 되지 않고, 모든 결과의 `isEmpty`는 `false`이다. 입력이 비었거나 공백뿐이면 빈 배열을 반환한다. |
| R-P-34 | Ubiquitous | 시스템은 txt 문단에도 R-P-02 형식의 ID를 1번부터 부여해야 한다. |

## 5. 범위 밖 / 미결 항목

- **글상자 문단(R-P-19) (확정, 2026-12-10)**: C와 합의해 "번호를 매긴다"로 정했다. 이 정책이 바뀌면 그 뒤에 오는 문단의 ID가 모두 바뀌므로, 바꾸려면 다시 합의해야 한다.
- 메인 문서 파트 이름이 `word/document.xml`이 아닌 docx(`_rels/.rels`로 다른 경로를 가리키는 경우)는 지원하지 않는다. 이 경우 R-P-21 오류가 난다.
- `.doc`(구 바이너리 형식)는 지원하지 않는다. zip이 아니므로 R-P-20 오류가 난다.
- `ArrayBuffer`만 받는다. Node에서 `Buffer`를 넘길 때는 호출하는 쪽에서 `ArrayBuffer`로 바꿔야 한다.
- PDF에서 텍스트를 뽑는 일은 이 모듈의 범위가 아니다. 뽑은 텍스트를 `splitTextParagraphs`에 넘긴다.

## 6. ID 형식과 계약 문서

현재 `shared/mock-result.json`은 `p-014` 형식을 쓴다. 이 명세는 `p014` 형식(R-P-02)을 따르며, 계약·mock 수정안은 구현이 끝난 뒤 따로 제안한다. 이 명세 작업에서는 두 파일을 수정하지 않는다.

## 7. 변경 이력

| 날짜 | 변경 | 승인 |
|---|---|---|
| 2026-12-10 | R-P-19(글상자 문단)를 [미정]에서 확정으로 바꿈. C와 합의해 글상자 안 문단도 R-P-11에 따라 번호를 매긴다. 요구사항 문장 자체는 그대로이고 [미정] 표시만 없앰. | A 강지원 |
