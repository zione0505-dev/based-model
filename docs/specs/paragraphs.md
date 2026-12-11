# 명세: 정리본 문단 분할 (`shared/paragraphs.ts`)

- 상태: 승인됨 (2026-12-10). 4.5절(제목 수준) 추가 승인 (2026-12-10)
- 관련: 검사 엔진(A)의 `Issue.targetParagraphId`, Word 메모 출력(C)의 메모 위치, 목차 나누기(`docs/specs/sections.md`)
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

A와 C가 같은 정리본 파일에서 **항상 같은 문단 ID**를 얻도록, 문단 분할과 번호 매기기를 이 모듈 하나로 통일한다.

## 2. 공개 인터페이스

```ts
export type Paragraph = { id: string; text: string; isEmpty: boolean };
export function splitDocxParagraphs(buf: ArrayBuffer): Promise<Paragraph[]>;
export function splitTextParagraphs(text: string): Paragraph[]; // txt 내용 또는 PDF에서 뽑은 텍스트

// 4.5절 추가분 (목차 나누기용). 위 세 export는 바뀌지 않는다.
export type OutlinedParagraph = Paragraph & { outlineLevel: number | null; inTable: boolean };
export function splitDocxOutline(buf: ArrayBuffer): Promise<OutlinedParagraph[]>;
export function splitTextOutline(text: string): OutlinedParagraph[];

// 4.6절 추가분 (Word 메모 출력용). 위 export는 바뀌지 않는다.
// Document·Element는 @xmldom/xmldom 타입
export type DocxParagraphElement = Paragraph & { element: Element };
export function splitDocxParagraphElements(doc: Document): DocxParagraphElement[];
```

## 3. 용어

- **문서 순서**: XML 트리를 깊이 우선 전위 순회(pre-order)한 순서. 바깥 문단이 그 안에 중첩된 문단(글상자 등)보다 먼저 온다.
- **공백**: JavaScript 정규식 `\s`에 해당하는 문자. 스페이스, 탭, 줄바꿈, NBSP(U+00A0), 전각 공백(U+3000), BOM(U+FEFF) 등이 포함된다.
- **런 직속 요소**: 부모가 `w:r`인 요소.
- **제목 수준(outline level)**: Word의 개요 수준. `w:outlineLvl/@w:val`의 0~8이 제목 1~9에 해당하고, 9는 본문 수준이다.
- **문단 스타일**: `word/styles.xml`의 `w:style` 중 `w:type="paragraph"`인 것. `w:styleId`로 찾는다.
- **기본 문단 스타일**: 문단 스타일 중 `w:default`가 `1`·`true`·`on`인 것. 여러 개면 문서 순서상 첫 번째.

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

> R-P-19 참고(lib/export 규칙): 글상자처럼 다른 `w:p` 안에 든 문단을 가리키는 메모는 그 문단을 감싼 가장 바깥 `w:p`에 단다(`outermostParagraph`). 표 셀 문단은 다른 `w:p` 안에 있지 않으므로 그 셀 문단에 그대로 단다. 어느 경우든 문단 ID와 번호는 바뀌지 않는다. (2026-12-10 추가 설명, 요구사항 문장은 그대로)

### 4.3 docx 오류

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-20 | If-Then | 입력이 zip으로 해제되지 않으면 시스템은 메시지에 `zip`이 들어간 `Error`를 throw해야 한다. 예: "docx 파일을 열 수 없습니다: zip 형식이 아닙니다". |
| R-P-21 | If-Then | zip 안에 `word/document.xml`이 없으면 시스템은 메시지에 `word/document.xml`이 들어간 `Error`를 throw해야 한다. |
| R-P-22 | If-Then | document.xml을 XML로 파싱할 수 없거나 `w:body`가 없으면 시스템은 메시지에 `document.xml`이 들어간 `Error`를 throw해야 한다. |

> R-P-10은 `splitDocxParagraphs`에 적용된다. `splitDocxOutline`은 R-P-42에 따라 `word/styles.xml`도 읽는다. (2026-12-10 추가 설명, 요구사항 문장은 그대로)

### 4.4 txt / PDF 텍스트

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-30 | When | 텍스트를 받으면 시스템은 먼저 `\r\n`과 `\r`을 `\n`으로 바꿔야 한다. |
| R-P-31 | Ubiquitous | 시스템은 공백만 있는 줄(빈 줄 포함)이 1개 이상 이어지는 곳에서 문단을 나눠야 한다. |
| R-P-32 | Ubiquitous | 시스템은 문단 안의 줄바꿈(`\n`)을 유지하고 문단 전체의 앞뒤 공백만 trim해야 한다. 문단 안 각 줄의 공백은 건드리지 않는다. |
| R-P-33 | Ubiquitous | 시스템은 빈 문단을 만들지 않아야 한다. 앞뒤 빈 줄은 문단이 되지 않고, 모든 결과의 `isEmpty`는 `false`이다. 입력이 비었거나 공백뿐이면 빈 배열을 반환한다. |
| R-P-34 | Ubiquitous | 시스템은 txt 문단에도 R-P-02 형식의 ID를 1번부터 부여해야 한다. |

### 4.5 제목 수준 (`splitDocxOutline`, `splitTextOutline`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-40 | Ubiquitous | 모듈은 `OutlinedParagraph` 타입과 `splitDocxOutline`, `splitTextOutline` 함수를 `shared/paragraphs.ts`에서 추가로 export해야 한다. 기존 `Paragraph` 타입과 `splitDocxParagraphs`, `splitTextParagraphs`의 시그니처와 결과는 바꾸지 않는다. |
| R-P-41 | Ubiquitous | 같은 입력에 대해 `splitDocxOutline`의 결과는 `splitDocxParagraphs`의 결과와 배열 길이·순서가 같고, 각 원소의 `id`·`text`·`isEmpty`가 완전히 같아야 한다. 표, 중첩 표, 콘텐츠 컨트롤, 글상자, `mc:AlternateContent`, 변경 추적(`w:ins`·`w:del`·`w:moveFrom`·`w:moveTo`)이 섞인 문서에서도 같다. R-P-02~R-P-23(오류 요구사항 R-P-20~22 포함)이 그대로 적용된다. |
| R-P-42 | When | `splitDocxOutline`은 `word/document.xml`과 `word/styles.xml`만 읽어야 한다. 그 밖의 파트(`stylesWithEffects.xml`, 머리글 등)는 읽지 않는다. |
| R-P-43 | Ubiquitous | 시스템은 각 문단의 제목 수준 값을 다음 순서로 찾아, **처음 찾은 유효한 값**으로 정해야 한다. ① 문단의 `w:pPr` 직속 `w:outlineLvl` ② `w:pPr` 직속 `w:pStyle/@w:val`이 가리키는 문단 스타일의 `w:pPr` 직속 `w:outlineLvl` ③ 그 스타일의 `w:basedOn/@w:val`을 따라 부모 문단 스타일로 올라가며 같은 방식으로 찾음 ④ `w:pStyle`이 없거나 가리키는 스타일이 없으면 기본 문단 스타일에서 ②·③과 같은 방식으로 찾음. `w:pPrChange` 안의 `w:pPr`(변경 전 서식)은 보지 않는다. |
| R-P-44 | Ubiquitous | 시스템은 찾은 값이 0~8 정수이면 `outlineLevel`을 그 값으로, 9이면 `null`로 정해야 한다. 9는 유효한 값이므로 9를 찾으면 더 올라가지 않는다(예: 제목 스타일 문단에 직접 `outlineLvl=9`를 주면 본문). 끝까지 찾지 못하면 `null`이다. |
| R-P-45 | If-Then | `w:outlineLvl`에 `w:val`이 없거나, 값이 0~9 정수가 아니면 시스템은 그 요소를 없는 것으로 보고 다음 단계로 넘어가야 한다. |
| R-P-46 | If-Then | `basedOn`을 따라가다 이미 거친 스타일을 다시 만나거나(순환) 가리키는 스타일이 없으면, 시스템은 그 단계에서 찾기를 멈춰야 한다. 순환은 오류가 아니다. |
| R-P-47 | Ubiquitous | 시스템은 스타일 **이름**(`w:name`, 예: "Heading 1", "제목 1")이나 styleId 문자열로 제목 여부를 판단하지 않아야 한다. `outlineLvl` 값만 쓴다. |
| R-P-48 | If-Then | `word/styles.xml`이 없거나, XML로 파싱할 수 없거나, 루트가 `w:styles`가 아니면 시스템은 오류를 내지 않고 R-P-43의 ①만 적용해야 한다. |
| R-P-49 | Ubiquitous | 시스템은 표·글상자 안 문단에도 같은 방식으로 `outlineLevel`을 정해야 한다. 번호 매기기(`w:numPr`)는 제목 수준에 영향을 주지 않는다. |
| R-P-50 | Ubiquitous | `splitTextOutline(text)`는 `splitTextParagraphs(text)`의 각 원소에 `outlineLevel: null`과 `inTable: false`를 더한 결과를 반환해야 한다. |
| R-P-51 | Ubiquitous | `splitDocxOutline`·`splitTextOutline`도 R-P-03(같은 입력 → 같은 결과)과 R-P-05(브라우저·Node 공용)를 따른다. |
| R-P-52 | Ubiquitous | `splitDocxOutline`은 각 문단의 `inTable`을 그 `w:p`의 조상 가운데 `w:tc`(표 셀)가 있으면 `true`, 없으면 `false`로 정해야 한다. 중첩 표 안 문단, 표 셀 안 글상자 문단, 표 셀 안 콘텐츠 컨트롤 문단, 글상자 안 표의 셀 문단은 `true`이고, 표 밖 글상자 문단과 글상자를 품은 표 밖 문단은 `false`이다. `inTable`은 `outlineLevel`(R-P-43~49)과 번호 매기기(R-P-11)에 영향을 주지 않는다. |

#### 4.5 테스트 항목

| 요구사항 | 테스트 |
|---|---|
| R-P-40 | 새 export 존재, `OutlinedParagraph` 키가 `id`·`inTable`·`isEmpty`·`outlineLevel`·`text`. 기존 R-P-01 테스트(키 3개)는 그대로 통과 |
| R-P-41 | 표+중첩 표+`w:sdt`+글상자(Choice/Fallback)+`w:ins`/`w:del`/`w:moveFrom`/`w:moveTo`+`w:tab`/`w:br`+빈 문단+제목 스타일이 섞인 문서 1개, 기존 테스트의 docx 입력 전부에 대해 두 함수의 `{id,text,isEmpty}`가 같음. 오류 입력(R-P-20~22)에서 같은 메시지 조건으로 throw |
| R-P-42 | `styles.xml`과 `stylesWithEffects.xml`이 서로 다른 값을 가지면 `styles.xml` 값을 씀 |
| R-P-43 | ① 직접 값 ② 스타일 값 ③ 2단계 basedOn 상속 ④ 기본 문단 스타일 값 / 직접 값이 스타일 값보다 우선 / `pPrChange` 안 값 무시 / 없는 styleId → 기본 스타일 |
| R-P-44 | 0, 8 → 그대로, 9 → null, 직접 9 + 스타일 0 → null |
| R-P-45 | `val` 없음, `"10"`, `"-1"`, `"1.5"`, `"a"` → 다음 단계로 |
| R-P-46 | 값 없는 A→B→A 순환 → 오류 없이 null / B에 값 1이 있는 A→B→A 순환 → 1 / 없는 basedOn → null |
| R-P-47 | 이름 "heading 1"·styleId "Heading1"인데 outlineLvl 없음 → null / 이름 "본문"·styleId "1"인데 outlineLvl 0 → 0 |
| R-P-48 | styles.xml 없음 / 깨진 XML / 루트가 다름 → 오류 없이 직접 값만 |
| R-P-49 | 표 셀·글상자 안 제목 스타일 문단 → 값 있음 / `numPr`만 있는 문단 → null |
| R-P-50 | txt 결과 = `splitTextParagraphs` + `outlineLevel: null` + `inTable: false` |
| R-P-51 | 두 번 호출 결과 같음 |
| R-P-52 | 혼합 문서(R-P-41): 표 셀·중첩 표 셀·옆 셀 → `true`, 표 밖 문단·표 밖 글상자 문단·콘텐츠 컨트롤 문단 → `false` / 표 셀 안 글상자 문단·표 셀 안 콘텐츠 컨트롤 문단 → `true`, 그 글상자를 품은 셀 문단도 `true` / 글상자 안 표의 셀 문단 → `true`, 글상자를 품은 표 밖 문단 → `false` / `mc:Fallback` 안 표는 세지 않음(R-P-18) / 표 셀 안 제목 스타일 문단은 `outlineLevel`과 `inTable: true`를 함께 가짐 |

### 4.6 문단과 XML 요소 함께 돌려주기 (`splitDocxParagraphElements`)

Word 메모 출력(C, `lib/export`)이 자기가 고쳐 저장할 document.xml DOM에서 문단 ID와 `w:p` 요소를 한 번에 얻기 위한 함수다. 메모를 달 노드는 export가 다시 저장할 바로 그 DOM의 노드여야 하므로, zip이 아니라 **이미 파싱된 `Document`**를 받는다.

| ID | 유형 | 요구사항 |
|---|---|---|
| R-P-60 | Ubiquitous | 모듈은 `DocxParagraphElement` 타입과 `splitDocxParagraphElements(doc)` 함수를 `shared/paragraphs.ts`에서 추가로 export해야 한다. `doc`은 `word/document.xml`을 `@xmldom/xmldom`으로 파싱한 `Document`이다. 함수는 동기 함수이고, 각 원소의 키는 `id`·`text`·`isEmpty`·`element`이다. 기존 export의 시그니처와 결과는 바꾸지 않는다. |
| R-P-61 | Ubiquitous | 같은 document.xml에 대해 `splitDocxParagraphElements`의 결과는 `splitDocxParagraphs`의 결과와 배열 길이·순서가 같고, 각 원소의 `id`·`text`·`isEmpty`가 완전히 같아야 한다. R-P-02~R-P-19, R-P-23이 그대로 적용된다(문단 규칙은 한 코드만 쓴다). |
| R-P-62 | Ubiquitous | 각 원소의 `element`는 받은 `doc` 안의 실제 `w:p` 노드여야 한다(`element.ownerDocument === doc`, 복사본이 아님). i번째 원소의 `element`는 `doc`의 `w:body` 안 `w:p`를 문서 순서로 늘어놓고 `mc:Fallback` 안의 것을 뺀 목록의 i번째 노드이다. |
| R-P-63 | Ubiquitous | 시스템은 `doc`을 바꾸지 않아야 한다(호출 전후 직렬화 결과가 같음). |
| R-P-64 | If-Then | `doc`의 루트가 `w:document`가 아니거나 `w:body`가 없으면 시스템은 메시지에 `document.xml`이 들어간 `Error`를 throw해야 한다(R-P-22와 같은 메시지). zip 관련 오류(R-P-20·21)는 이 함수에 해당하지 않는다. |

#### 4.6 테스트 항목

| 요구사항 | 테스트 |
|---|---|
| R-P-60 | export 존재, 반환값이 Promise가 아닌 배열, 원소 키가 `element`·`id`·`isEmpty`·`text` |
| R-P-61 | R-P-41 혼합 문서, 기존 테스트의 docx 입력 중 document.xml을 파싱할 수 있는 것 전부에서 `{id,text,isEmpty}`가 `splitDocxParagraphs`와 같음 / Strict 네임스페이스 문서에서도 같음 |
| R-P-62 | `element.ownerDocument === doc`, `localName === "p"`, 테스트에서 따로 모은 `w:p` 목록(문서 순서, `mc:Fallback` 안 제외)과 같은 노드(`toBe`) / 글상자를 품은 바깥 문단이 글상자 안 문단보다 앞 |
| R-P-63 | 호출 전후 `XMLSerializer` 결과가 같음 / 결과로 받은 `element`에 글자 없는 메모 표시(`w:commentRangeStart`, `w:r/w:commentReference`)를 넣은 뒤 다시 불러도 `{id,text,isEmpty}`가 같음 |
| R-P-64 | 루트가 다른 요소 / `w:body` 없음 → `document.xml`이 든 메시지로 throw |

## 5. 범위 밖 / 미결 항목

- **글상자 문단(R-P-19) (확정, 2026-12-10)**: C와 합의해 "번호를 매긴다"로 정했다. 이 정책이 바뀌면 그 뒤에 오는 문단의 ID가 모두 바뀌므로, 바꾸려면 다시 합의해야 한다.
- 메인 문서 파트 이름이 `word/document.xml`이 아닌 docx(`_rels/.rels`로 다른 경로를 가리키는 경우)는 지원하지 않는다. 이 경우 R-P-21 오류가 난다.
- `.doc`(구 바이너리 형식)는 지원하지 않는다. zip이 아니므로 R-P-20 오류가 난다.
- `splitDocxParagraphElements`(4.6절)는 `@xmldom/xmldom`의 `Document`를 기준으로 한다. 브라우저 내장 `DOMParser` 등 다른 DOM 구현은 보장하지 않는다.
- `inTable`(R-P-52)은 docx 구조로만 정한다. txt/PDF는 표를 알 수 없으므로 항상 `false`이고, 표를 `|` 줄로 옮긴 경우는 목차 나누기 R-S-23 (c)가 다룬다.
- docx 입력은 `ArrayBuffer`만 받는다. Node에서 `Buffer`를 넘길 때는 호출하는 쪽에서 `ArrayBuffer`로 바꿔야 한다.
- PDF에서 텍스트를 뽑는 일은 이 모듈의 범위가 아니다. 뽑은 텍스트를 `splitTextParagraphs`에 넘긴다.
- 제목 수준(4.5절): `w:docDefaults/w:pPrDefault`의 `outlineLvl`, `stylesWithEffects.xml`, 번호 매기기 수준, 글꼴 크기·굵기로 제목을 추정하는 일은 하지 않는다. 스타일 파트가 `word/styles.xml`이 아닌 경로에 있는 docx는 R-P-48처럼 ①만 적용된다.
- `Paragraph` 타입에 `outlineLevel`을 직접 추가하지 않은 이유: 기존 R-P-01 테스트가 키 3개를 고정하고 있고, `Paragraph`를 쓰는 다른 코드에 영향을 주지 않기 위해서다(A안, 2026-12-10 승인).

## 6. ID 형식과 계약 문서

현재 `shared/mock-result.json`은 `p-014` 형식을 쓴다. 이 명세는 `p014` 형식(R-P-02)을 따르며, 계약·mock 수정안은 구현이 끝난 뒤 따로 제안한다. 이 명세 작업에서는 두 파일을 수정하지 않는다.

## 7. 변경 이력

| 날짜 | 변경 | 승인 |
|---|---|---|
| 2026-12-10 | R-P-19(글상자 문단)를 [미정]에서 확정으로 바꿈. C와 합의해 글상자 안 문단도 R-P-11에 따라 번호를 매긴다. 요구사항 문장 자체는 그대로이고 [미정] 표시만 없앰. | A 강지원 |
| 2026-12-10 | 4.5절(제목 수준, R-P-40~51) 추가. `OutlinedParagraph`·`splitDocxOutline`·`splitTextOutline`을 새로 export한다. 기존 요구사항 ID·문장, `Paragraph` 타입, 기존 함수 결과는 바꾸지 않음. R-P-10 아래에 적용 범위 설명만 덧붙임. 목차 나누기(`docs/specs/sections.md`)에서 쓴다. | A 강지원 |
| 2026-12-10 | R-P-19 아래에 메모 위치 참고 한 줄 추가(`lib/export/annotate-docx.ts`의 `outermostParagraph` 규칙: 글상자 안 문단 → 가장 바깥 `w:p`, 표 셀 문단 → 그 셀 문단). 요구사항 문장·문단 번호 규칙은 그대로. | A 강지원 |
| 2026-12-10 | `OutlinedParagraph`에 `inTable` 추가(R-P-52 신설). R-P-50 문장에 `inTable: false` 추가, R-P-40 테스트 키 목록 갱신. `splitDocxParagraphs` 결과와 R-P-41은 그대로. 목차 나누기 R-S-39(표 안 번호 패턴 후보 제외)에서 쓴다. | A 강지원 |
| 2026-12-10 | 4.6절(R-P-60~64) 추가: `splitDocxParagraphElements(doc)`가 `splitDocxParagraphs`와 같은 순서·ID로 `w:p` 요소를 함께 돌려준다. C(이유경) 요청, `lib/export`의 `listParagraphElements`와 문단 수 맞추기를 대신하기 위함. 기존 export와 결과는 그대로. | A 강지원 |
