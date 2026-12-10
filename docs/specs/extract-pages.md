# 명세: 파일 텍스트 추출 (`shared/extractPages.ts`)

- 상태: 승인됨 (2026-12-10)
- 관련: `docs/api-contract.md`의 "파일 전달 방식", `CheckRequest.lecture.pages`·`note.paragraphs`, `docs/specs/paragraphs.md`(문단 ID), `docs/specs/sections.md`(목차 나누기)
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)
- 참고: C(이유경)가 아이폰 Safari에서 검증한 브라우저용 PDF 읽기 방식. 코드는 복사하지 않고 원리만 따른다.

## 1. 목적

계약상 브라우저가 파일을 글자로 바꿔 `/api/check`에 보낸다. 이 모듈은 다음 두 가지를 한다.

- 강의록 PDF → 쪽별 텍스트 (`lecture.pages`)
- 정리본(docx/pdf/txt) → 제목 수준이 붙은 문단 배열 (`OutlinedParagraph[]`, 이후 `splitSections`로 나눔)

B(김민서)의 화면(브라우저)과 A(강지원)의 평가 스크립트(Node)가 같은 규칙으로 같은 결과를 얻어야 한다.

## 2. 구조와 공개 인터페이스

| 파일 | 역할 | pdfjs-dist |
|---|---|---|
| `shared/extractPages.ts` | 타입·상수·`ExtractError`·순수 함수·로더 주입형 핵심 함수 | import 안 함 |
| `shared/extractPages.browser.ts` | 브라우저 로더를 묶은 진입점 (B가 import) | 간접 |
| `shared/extractPages.node.ts` | Node 로더를 묶은 진입점 (평가 스크립트, vitest) | 간접 |
| `shared/pdf/loadPdf.browser.ts` | 일반 빌드 `pdfjs-dist`. 폴리필을 먼저 import | 사용 |
| `shared/pdf/pdf.worker.entry.ts` | 워커 진입 파일. 폴리필 → `pdfjs-dist/build/pdf.worker.mjs` | 사용 |
| `shared/pdf/loadPdf.node.ts` | legacy 빌드 `pdfjs-dist/legacy/build/pdf.mjs` | 사용 |
| `shared/pdf/safari-stream-polyfill.ts` | `ReadableStream` 비동기 반복 폴리필 | 안 함 |
| `scripts/copy-pdfjs-assets.mjs` | `node_modules/pdfjs-dist/cmaps` → `public/cmaps` 복사 | — |

```ts
// shared/extractPages.ts
import type { OutlinedParagraph } from "./paragraphs";

export const MIN_PAGE_CHARS = 30;     // 이보다 적으면 읽을 수 없는 쪽
export const SCANNED_RATIO = 0.8;     // 읽을 수 없는 쪽 비율이 이 이상이면 스캔본
export const GAP_RATIO = 1.5;         // 정리본 PDF: 평소 줄 간격의 이 배수보다 크면 문단 경계
export const LINE_Y_TOLERANCE = 0.5;  // 같은 줄로 보는 y 차이 (글자 높이 배수)
export const SPACE_GAP_RATIO = 0.25;  // 같은 줄 조각 사이에 공백을 넣는 x 간격 (글자 높이 배수)

export type NoteFormat = "docx" | "pdf" | "txt";
export type ExtractErrorCode = "UNSUPPORTED_FORMAT" | "SCANNED_PDF" | "ENCRYPTED_PDF" | "CORRUPT_FILE";
export class ExtractError extends Error {
  readonly code: ExtractErrorCode;
  constructor(code: ExtractErrorCode, message: string, options?: { cause?: unknown });
}

/** 브라우저 File을 그대로 받는다. Node에서는 { name, arrayBuffer } 객체를 만든다. */
export type FileLike = { name: string; arrayBuffer(): Promise<ArrayBuffer> };
export type ExtractOptions = { onProgress?: (done: number, total: number) => void };

export type LecturePage = { page: number; text: string };
export type ExtractedLecture = { pages: LecturePage[]; unreadablePages: number[] };

/** pdfjs 텍스트 항목을 로더가 이 형태로 바꿔 넘긴다 (transform[4]=x, transform[5]=y) */
export type TextPiece = { str: string; hasEOL: boolean; x: number; y: number; width: number; height: number };
export type TextLine = { text: string; y: number; height: number };
export type PdfDocumentLike = {
  numPages: number;
  getPageItems(page: number): Promise<TextPiece[]>; // page는 1부터
  destroy(): Promise<void>;
};
export type PdfLoader = (bytes: Uint8Array) => Promise<PdfDocumentLike>;

// 순수 함수
export function detectNoteFormat(fileName: string): NoteFormat;      // 아니면 UNSUPPORTED_FORMAT
export function countChars(text: string): number;
export function piecesToLines(pieces: readonly TextPiece[]): TextLine[];
export function linesToPageText(lines: readonly TextLine[]): string;
export function notePagesToText(pages: readonly (readonly TextLine[])[]): string;
export function decodeTxt(bytes: Uint8Array): string;
export function isScanned(unreadableCount: number, numPages: number): boolean;

// 로더 주입형 핵심 함수
export function extractLecturePagesWith(loader: PdfLoader, file: FileLike, opts?: ExtractOptions): Promise<ExtractedLecture>;
export function extractNoteParagraphsWith(loader: PdfLoader, file: FileLike, opts?: ExtractOptions): Promise<OutlinedParagraph[]>;
```

```ts
// shared/extractPages.browser.ts 와 shared/extractPages.node.ts (같은 모양)
export * from "./extractPages";
export function extractLecturePages(file: FileLike, opts?: ExtractOptions): Promise<ExtractedLecture>;
export function extractNoteParagraphs(file: FileLike, opts?: ExtractOptions): Promise<OutlinedParagraph[]>;
```

사용 예 (브라우저, 클라이언트 컴포넌트 안에서):
```ts
const { extractLecturePages, extractNoteParagraphs, detectNoteFormat } = await import("@/shared/extractPages.browser");
const lecture = await extractLecturePages(lectureFile, { onProgress });
const paras = await extractNoteParagraphs(noteFile);
const { outline, sections } = splitSections(paras);
```

## 3. 용어

- **확장자**: 파일 이름에서 마지막 `.` 뒤 문자열을 소문자로 바꾼 것. `.`이 없거나 마지막 글자가 `.`이면 확장자가 없다고 본다.
- **글자 수**: 텍스트에서 공백(정규식 `\s`)을 모두 지운 뒤 센 **코드 포인트** 수.
- **읽을 수 없는 쪽**: 쪽 텍스트의 글자 수가 `MIN_PAGE_CHARS`(30) 미만인 쪽.
- **기준 높이 h**: 두 조각(또는 두 줄) 중 큰 `height`. 둘 다 0 이하이면 1.
- **빈 조각**: `str`이 빈 문자열인 조각. 줄 끝 표시(`hasEOL`)로만 쓴다.
- **하위 중앙값**: 오름차순으로 정렬한 n개 값 중 `floor((n-1)/2)`번째(0부터 셈) 값.

## 4. 요구사항

### 4.1 공통

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-01 | Ubiquitous | 모듈은 2절의 타입·상수·함수를 해당 파일에서 export해야 한다. |
| R-E-02 | Ubiquitous | `shared/extractPages.ts`는 `pdfjs-dist`, `node:` 모듈, 브라우저 전용 전역(`window`, `document`, `Worker` 등)을 import하거나 최상위에서 참조하지 않아야 한다. 문단 처리는 `shared/paragraphs.ts`를 쓰고, 정리본 PDF의 제목 줄 판정은 `shared/sections.ts`의 `isHeadingLine`을 쓴다(R-E-48). |
| R-E-03 | Ubiquitous | `shared/extractPages.browser.ts`와 `shared/pdf/loadPdf.browser.ts`는 `node:` 모듈을 import하지 않아야 한다. |
| R-E-04 | Ubiquitous | 같은 입력이면 항상 완전히 같은 결과를 반환해야 한다. 강의록 텍스트는 프롬프트 캐싱 때문에 한 글자도 달라지면 안 된다. 결과는 시각·난수·호출 횟수·환경(브라우저/Node)에 의존하지 않는다. |
| R-E-05 | Ubiquitous | 2절의 상수는 2절에 적힌 값을 가져야 한다. |

### 4.2 형식 판정

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-10 | When | 강의록 파일을 받으면, 확장자가 `pdf`가 아닌 경우 시스템은 `UNSUPPORTED_FORMAT`을 던져야 한다. |
| R-E-11 | When | 정리본 파일을 받으면 시스템은 확장자로 형식을 정해야 한다. `docx`·`pdf`·`txt`는 그 형식으로 처리하고, 그 밖의 확장자(`doc`, `hwp`, `pptx` 등)와 확장자가 없는 파일은 `UNSUPPORTED_FORMAT`을 던진다. 이 판정은 `detectNoteFormat`이 하며, 파일 내용을 읽기 전에 한다. |
| R-E-12 | If-Then | PDF로 판정한 파일의 앞 1024바이트 안에 `%PDF-`가 없으면 시스템은 pdfjs를 부르지 않고 `CORRUPT_FILE`을 던져야 한다. 빈 파일(0바이트)도 같다. |

### 4.3 텍스트 조각 → 줄 (순수 함수 `piecesToLines`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-20 | Ubiquitous | 시스템은 조각을 받은 순서(콘텐츠 스트림 순서)대로 처리해야 한다. 좌표로 다시 정렬하지 않는다. |
| R-E-21 | When | 빈 조각이 아닌 조각 P를 처리할 때, 현재 줄이 비어 있지 않고 (① 직전에 처리한 조각(빈 조각 포함)의 `hasEOL`이 `true`이거나 ② P의 y와 현재 줄 y의 차이의 절댓값이 `LINE_Y_TOLERANCE × h`보다 크면) 시스템은 현재 줄을 끝내고 P로 새 줄을 시작해야 한다. h는 P와 현재 줄의 기준 높이이다. |
| R-E-22 | Ubiquitous | 줄의 `y`는 그 줄 첫 조각의 y, `height`는 그 줄 조각들의 `height` 중 최댓값이어야 한다. |
| R-E-23 | When | 같은 줄에서 조각 P를 앞 조각 Q 뒤에 붙일 때, 지금까지 쌓인 줄 텍스트가 공백으로 끝나지 않고 P.str이 공백으로 시작하지 않으며 `P.x − (Q.x + Q.width) > SPACE_GAP_RATIO × h`이면 시스템은 그 사이에 스페이스 하나를 넣어야 한다. 아니면 그대로 이어 붙인다. |
| R-E-24 | Ubiquitous | 시스템은 조각 문자열 안의 `\r`·`\n`을 스페이스로 바꿔야 한다. |
| R-E-25 | Ubiquitous | 시스템은 각 줄 텍스트의 앞뒤 공백을 지워야 하며, 지운 뒤 빈 줄은 결과에서 빼야 한다. 빠진 줄은 4.5절의 간격 계산에도 쓰지 않는다. |
| R-E-26 | When | `linesToPageText`는 줄 텍스트를 `\n`으로 이어야 한다. 줄이 없으면 빈 문자열을 반환한다. |

### 4.4 강의록 PDF (`extractLecturePages`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-30 | When | 강의록 PDF를 받으면 시스템은 `{ pages, unreadablePages }`를 반환해야 한다. `pages`는 1쪽부터 마지막 쪽까지 **모든 쪽**을 순서대로 담고, `page`는 1부터 시작하는 실제 PDF 쪽 번호이다. |
| R-E-31 | Ubiquitous | 각 쪽의 `text`는 `linesToPageText(piecesToLines(그 쪽 조각))`이어야 한다. |
| R-E-32 | Ubiquitous | `unreadablePages`는 읽을 수 없는 쪽(글자 수 < 30)의 쪽 번호를 오름차순으로 담아야 한다. 그 쪽도 `pages`에서 빼지 않는다. |
| R-E-33 | If-Then | `isScanned(읽을 수 없는 쪽 수, 전체 쪽 수)`가 참이면, 즉 읽을 수 없는 쪽이 전체의 `SCANNED_RATIO`(80%) 이상이면 시스템은 결과 대신 `SCANNED_PDF`를 던져야 한다. |
| R-E-34 | If-Then | 쪽 수가 0이면 시스템은 `CORRUPT_FILE`을 던져야 한다. `isScanned(_, 0)`은 거짓이다. |
| R-E-35 | Where | `onProgress`가 주어지면 시스템은 각 쪽을 처리한 직후 `onProgress(처리한 쪽 수, 전체 쪽 수)`를 1, 2, …, N 순서로 한 번씩 불러야 한다. |
| R-E-36 | Ubiquitous | 강의록 텍스트에서 그림 유무는 판정하지 않는다(C 참고 코드의 `hasFigure` 제외). |

### 4.5 정리본 PDF (`extractNoteParagraphs`, 형식 pdf)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-40 | When | 정리본 PDF를 받으면 시스템은 쪽마다 `piecesToLines`로 줄을 만들고, `notePagesToText`로 합친 텍스트를 `splitTextOutline`에 넘긴 결과를 반환해야 한다. |
| R-E-41 | Ubiquitous | `notePagesToText`는 쪽 텍스트들을 빈 줄(`\n\n`)로 이어야 한다. 줄이 없는 쪽은 건너뛴다. 따라서 한 문단이 쪽 경계를 넘지 않는다. |
| R-E-42 | Ubiquitous | 한 쪽 안에서 이웃한 두 줄 A(앞)·B(뒤)의 간격은 `dy = A.y − B.y`로 정한다. 그 쪽의 **평소 간격**은 그 쪽에서 `dy > 0`인 간격들의 하위 중앙값이다. 이런 간격이 2개 미만이면 그 쪽에는 평소 간격이 없다. |
| R-E-43 | When | 평소 간격이 있고 `dy > GAP_RATIO × 평소 간격`이면 시스템은 A와 B 사이에 빈 줄을 넣어야 한다(`\n\n`으로 잇기). |
| R-E-44 | When | `dy < −LINE_Y_TOLERANCE × h`(줄이 위로 올라감, 예: 다음 단 시작)이면 시스템은 A와 B 사이에 빈 줄을 넣어야 한다. h는 두 줄의 기준 높이이다. |
| R-E-45 | Ubiquitous | R-E-43·44·48에 해당하지 않는 이웃 줄은 `\n`으로 이어야 한다(같은 문단 안 줄바꿈). |
| R-E-46 | If-Then | 정리본 PDF도 R-E-33·34를 따라야 한다(읽을 수 없는 쪽 80% 이상이면 `SCANNED_PDF`, 0쪽이면 `CORRUPT_FILE`). 스캔본이 아니면 읽을 수 없는 쪽의 텍스트도 그대로 쓴다. |
| R-E-47 | Where | `onProgress`는 R-E-35와 같이 동작해야 한다. |
| R-E-48 | When | 한 쪽 안의 줄 L이 `isHeadingLine(L.text)`(`docs/specs/sections.md` R-S-34)를 만족하면, 시스템은 L과 바로 앞 줄 사이, L과 바로 뒤 줄 사이를 빈 줄(`\n\n`)로 이어야 한다. 그래서 제목 줄은 앞뒤 간격과 상관없이 혼자 한 문단이 된다(Word에서 제목이 독립 문단인 것과 같게). L이 쪽의 첫 줄·마지막 줄이면 그쪽은 이미 쪽 경계(R-E-41)이다. 이웃한 두 줄 사이 구분자는 R-E-43·44·48 중 하나라도 해당하면 `\n\n` 하나이고, 겹쳐도 빈 줄을 더 넣지 않는다. |

> R-E-48은 2026-12-10 추가분이다. 이유: 쪽 중간의 대제목(예: `II. ○○`)이 앞 본문과 줄 간격이 넓지 않으면 본문 문단의 둘째 줄 이후에 묻혀, 문단 첫 줄만 보는 목차 나누기(R-S-23)에서 빠졌다. 알려진 위험: 줄바꿈된 본문의 다음 줄이 우연히 40자 이하의 번호 표지 줄(예: `2. 단계에서`)이면 그 줄에서 문단이 끊긴다. 글자는 바뀌지 않고 문단 경계만 늘어난다. 글자 크기·굵기는 쓰지 않는다(7절).

### 4.6 정리본 txt

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-50 | When | txt를 받으면 시스템은 `decodeTxt`로 문자열을 만든 뒤 `splitTextOutline` 결과를 반환해야 한다. |
| R-E-51 | Ubiquitous | `decodeTxt`는 바이트가 UTF-8 BOM(`EF BB BF`)으로 시작하면 그 3바이트를 지운 뒤 해석해야 한다. 결과는 U+FEFF로 시작하지 않는다(원래 BOM이 두 번 있었던 경우는 제외). |
| R-E-52 | Ubiquitous | `decodeTxt`는 먼저 `TextDecoder("utf-8", { fatal: true })`로 해석해야 한다. |
| R-E-53 | If-Then | UTF-8 해석이 실패하면 `decodeTxt`는 `TextDecoder("euc-kr")`(fatal 아님)로 다시 해석해야 한다. |
| R-E-54 | When | txt 내용이 비어 있거나 공백뿐이면 시스템은 빈 배열을 반환해야 한다. 오류가 아니다. |

### 4.7 정리본 docx

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-60 | When | docx를 받으면 시스템은 `splitDocxOutline(buf)` 결과를 그대로 반환해야 한다. 문단 ID 규칙은 `docs/specs/paragraphs.md`를 따른다. |
| R-E-61 | If-Then | `splitDocxOutline`이 오류를 던지면(zip 아님, document.xml 없음, XML 깨짐 등) 시스템은 `CORRUPT_FILE`로 바꿔 던져야 한다. 원래 오류는 `cause`에 둔다. |

### 4.8 오류와 정리

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-70 | Ubiquitous | 이 모듈이 공개 함수에서 던지는 오류는 모두 `ExtractError`여야 하고, `code`는 2절의 네 값 중 하나여야 한다. `message`는 개발자용 한국어 설명이다. 화면 문구는 B가 `code`로 정한다. |
| R-E-71 | If-Then | 로더가 `name`이 `"PasswordException"`인 오류로 실패하면(열기 암호가 걸린 PDF) 시스템은 `ENCRYPTED_PDF`를 던져야 한다. |
| R-E-72 | If-Then | 로더가 그 밖의 오류로 실패하거나 `getPageItems`가 실패하면 시스템은 `CORRUPT_FILE`을 던져야 한다. 원래 오류는 `cause`에 둔다. |
| R-E-73 | When | 로더가 문서를 연 뒤에는, 성공하든 실패하든(`SCANNED_PDF` 포함) 시스템이 `destroy()`를 정확히 한 번 불러야 한다. `destroy()` 자체의 실패는 결과나 원래 오류를 바꾸지 않는다. |

### 4.9 Safari 폴리필 (`shared/pdf/safari-stream-polyfill.ts`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-80 | Ubiquitous | 파일 머리 주석에 "C(이유경)의 검증된 방식을 참고해 새로 작성, C 리뷰 필요"를 적어야 한다. |
| R-E-81 | Ubiquitous | 모듈은 `installStreamAsyncIterator(proto): boolean`을 export해야 하고, import되면 전역 `ReadableStream`이 있을 때 그 prototype에 한 번 적용해야 한다. 전역 `ReadableStream`이 없으면 아무것도 하지 않는다. |
| R-E-82 | If-Then | `proto[Symbol.asyncIterator]`가 이미 있으면 `installStreamAsyncIterator`는 아무것도 바꾸지 않고 `false`를 반환해야 한다. |
| R-E-83 | When | 없으면 `installStreamAsyncIterator`는 `values({ preventCancel = false } = {})`와 `[Symbol.asyncIterator]`(=`values`)를 추가하고 `true`를 반환해야 한다. `values`가 돌려주는 반복자는 다음과 같다. (a) `next()`는 `getReader()`로 얻은 reader의 `read()` 결과를 돌려주고, 끝(`done`)이면 `releaseLock()`한다. (b) `read()`가 실패하면 `releaseLock()` 후 다시 던진다. (c) `return(value)`는 `preventCancel`이 거짓이면 `cancel(value)`를 부르고 `releaseLock()` 후 cancel을 기다리며, 참이면 `releaseLock()`만 한다. 둘 다 `{ done: true, value }`를 돌려준다. (d) 반복자 자신의 `[Symbol.asyncIterator]`는 자신을 돌려준다. |
| R-E-84 | Ubiquitous | `shared/pdf/loadPdf.browser.ts`와 `shared/pdf/pdf.worker.entry.ts`는 첫 번째 import로 폴리필을 불러와야 하며, `pdfjs-dist`를 참조하는 코드(정적·동적 import 모두)는 그 뒤에 와야 한다. |

### 4.10 pdfjs 로더

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-90 | Ubiquitous | Node 로더는 `pdfjs-dist/legacy/build/pdf.mjs`를 쓰고, `cMapUrl`에 `node_modules/pdfjs-dist/cmaps/`의 실제 경로(끝에 `/`)를, `cMapPacked: true`를 넘겨야 한다. 경로는 `pdfjs-dist` 패키지 위치를 모듈 해석으로 찾아 정하며 작업 폴더에 의존하지 않는다. |
| R-E-91 | Ubiquitous | 브라우저 로더는 일반 빌드 `pdfjs-dist`를 쓰고 `cMapUrl: "/cmaps/"`, `cMapPacked: true`를 넘겨야 한다. 워커는 `new Worker(new URL("./pdf.worker.entry.ts", import.meta.url), { type: "module" })`로 만들어 `GlobalWorkerOptions.workerPort`에 한 번만 설정한다. `public/`에 워커 파일을 두지 않는다. |
| R-E-92 | Ubiquitous | 두 로더는 pdfjs 텍스트 항목 중 `str`이 있는 것만 `TextPiece`로 바꿔야 한다(`x = transform[4]`, `y = transform[5]`). 쪽 처리 뒤 `page.cleanup()`을 부르고, `destroy()`는 문서의 `destroy()`를 부른다. |
| R-E-93 | Ubiquitous | Node 로더는 pdfjs 경고를 출력하지 않아야 한다(`verbosity`를 오류만으로). |

### 4.11 cmaps 복사와 공동 파일 변경

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-95 | When | `node scripts/copy-pdfjs-assets.mjs [대상 폴더]`를 실행하면, 스크립트는 대상 폴더(기본값 `public/cmaps`)를 지운 뒤 `pdfjs-dist/cmaps`의 모든 파일을 복사해야 한다. 복사 결과의 파일 목록은 원본과 같아야 한다. |
| R-E-96 | If-Then | `pdfjs-dist/cmaps`를 찾을 수 없으면 스크립트는 오류 문구를 출력하고 0이 아닌 종료 코드로 끝나야 한다. |
| R-E-97 | Ubiquitous | `package.json`에 `"pdfjs-dist": "6.5.438"`(정확한 버전)을 dependencies에 추가하고, scripts에 `"predev"`·`"prebuild"`를 추가해 위 스크립트를 실행한다. `engines`는 추가하지 않는다. 그 밖의 공동 파일은 `.gitignore`에 `public/cmaps/` 한 줄만 추가한다. |

## 5. 사람이 직접 확인 (자동 테스트 밖)

브라우저 로더·워커·폴리필의 실제 동작은 vitest(Node)로 확인할 수 없다. 아래 항목은 사람이 확인하고 결과를 이 표에 적는다.

| ID | 확인할 것 | 방법 | 담당 | 결과 |
|---|---|---|---|---|
| H-01 | 아이폰 Safari에서 한글 강의록 PDF가 읽힌다. `undefined is not a function (near '...t of e...')` 오류가 없다. | 실제 아이폰(iOS 버전 기록)에서 `npm run dev` 화면에 강의록 업로드 | B·C | |
| H-02 | 데스크톱 Chrome·Safari에서도 H-01과 같다. 쪽 수, 첫 쪽 앞 50자가 Node 결과와 같다. | 같은 파일을 평가 스크립트(Node)와 비교 | B | |
| H-03 | `/cmaps/*.bcmap` 요청이 200으로 응답한다. | 개발자 도구 네트워크 탭 | B | |
| H-04 | 워커가 번들 경로로 로드되고(404 없음) 워커 안에서도 폴리필이 먼저 실행된다. | 네트워크 탭 + H-01 성공 | B·C | |
| H-05 | 열기 암호 PDF → `ENCRYPTED_PDF`, 스캔본 PDF → `SCANNED_PDF`, 이름만 바꾼 파일 → `CORRUPT_FILE` 안내가 뜬다. | 직접 만든 파일로 업로드 | B | |
| H-06 | `npm run dev`·`npm run build` 뒤 `public/cmaps/`가 생기고 `git status`에 나타나지 않는다. | 터미널 | A | |
| H-07 | 100쪽 이상 강의록을 아이폰에서 읽어도 탭이 죽지 않고 진행률이 오른다. | 실제 아이폰 | B·C | |
| H-08 | 폴리필 코드 리뷰 (R-E-80~83) | 코드 리뷰 | C | |
| H-09 | 같은 정리본의 Word 버전과 PDF 버전이 같은 목차를 낸다(단원 수, 제목 일치). | `npx tsx scripts/compare-outline.ts [폴더]` (기본 `uploads/notes-sample/`, 커밋 안 함). 숫자·일치 여부만 출력 | A | 2026-12-10 수정 전: Word 3 / PDF 5, 제목 0/5 일치 |

## 6. 테스트 항목 (`tests/extract-pages.test.ts`)

테스트는 Node 24(`npx -p node@24`)와 현재 Node(v26) 둘 다로 돌린다. 실제 강의록·정리본은 쓰지 않는다.

- **순수 함수 (가짜 `TextPiece`)**
  - 줄 나누기: `hasEOL`, y 차이, 허용 오차 안의 y 차이(위첨자), 빈 조각의 `hasEOL`
  - 공백 넣기: x 간격 기준 경계, 이미 공백이 있는 경우
  - 줄 앞뒤 공백 제거와 빈 줄 제외, `\r\n`을 스페이스로
  - 글자 수: 29/30 경계, 코드 포인트 기준(이모지·한글), 공백 제외
  - `notePagesToText`: 쪽 경계, 큰 간격, 위로 올라감, 간격이 2개 미만인 쪽, 빈 쪽 건너뜀
  - R-E-48 (가짜 정리본 형식, 내용은 더미 글자): 평소 간격으로 붙은 쪽 중간의 `II. 가나` 줄 → 앞뒤 `\n\n`, 혼자 한 문단 / 쪽 첫 줄·마지막 줄이 제목 줄 → 빈 줄이 겹치지 않음 / 큰 간격과 제목 줄이 겹침 → `\n\n` 하나 / 제목 줄 두 개 연달아 → 각각 한 문단 / `1.5배 …`, 41자 줄, 마침표로 끝나는 `1. …` 줄 → 끊지 않음 / `1) 용어 설명`·`가. 가나` 줄도 끊음 / `①`·`-`·`>` 줄 → 끊지 않음 / 간격이 2개 미만인 쪽에서도 적용
  - R-E-48 연동: 위 줄들로 만든 텍스트를 `splitTextOutline` → `splitSections`에 넣으면, 같은 내용을 문단 배열(Word 흉내)로 넣은 결과와 `outline`이 같다
  - `isScanned`: 0.8 경계(4/5 참, 3/5 거짓), 0쪽
  - `decodeTxt`: BOM, UTF-8 한글, EUC-KR 한글(바이트를 코드로 만듦), CRLF
  - `detectNoteFormat`: 대소문자, 확장자 없음, `.doc`/`.hwp`
- **로더 주입 (가짜 로더)**
  - 오류 매핑: `PasswordException` → `ENCRYPTED_PDF`, 기타 → `CORRUPT_FILE`, `getPageItems` 실패 → `CORRUPT_FILE`
  - `destroy()`를 정확히 한 번 부르는지(성공, 실패, 스캔본)
  - `onProgress` 호출 순서
- **Node 로더 통합 (`tests/helpers/pdf-fixture.ts`에서 코드로 만든 작은 PDF)**
  - 영문 Helvetica 여러 쪽: 쪽 번호, 텍스트, 30자 미만 쪽, 정리본 문단 나누기(큰 간격, 쪽 경계)
  - 한글: 글꼴을 넣지 않은 Type0 글꼴 + `/Encoding /UniKS-UCS2-H` + Adobe-Korea1. cmaps를 읽어야만 한글이 나오므로 Node의 `cMapUrl` 연결을 확인한다. (스크래치에서 확인: cmaps 있으면 한글이 나오고 없으면 빈 문자열)
  - 스캔본처럼 거의 빈 PDF → `SCANNED_PDF`, `%PDF-`가 없는 파일 → `CORRUPT_FILE`, 잘린 PDF → `CORRUPT_FILE`
- **정리본 docx·txt**: `tests/helpers/docx-fixture.ts`로 만든 docx가 `splitDocxOutline`과 같은 결과를 내는지, zip이 아닌 `.docx` → `CORRUPT_FILE`
- **정적 검사 (소스 읽기)**: R-E-02·03의 import 제한, R-E-84의 폴리필 import 순서, R-E-80 머리 주석
- **폴리필**: 가짜 `ReadableStream` prototype으로 R-E-82·83 확인, 실제 Node `ReadableStream`에는 변화가 없는지 확인
- **복사 스크립트**: 임시 폴더를 대상으로 실행해 파일 목록이 원본과 같은지(`KSC-H.bcmap` 포함), 다시 실행해도 같은지 확인

암호 PDF는 실제로 만들지 않고 가짜 로더로만 확인한다.

## 7. 범위 밖

- OCR(스캔본 글자 인식), 그림 유무 판정(`hasFigure`)
- 권한 암호만 걸린 PDF는 pdf.js가 그대로 열므로 정상 파일로 처리한다
- UTF-16 txt, `.doc`·`.hwp`·`.pptx` 등 다른 형식
- 정리본 PDF에서 글자 크기·굵기로 제목 수준(`outlineLevel`)을 추정하는 일. 이유: 제목과 본문 크기가 같은 정리본이 흔하고, PDF만 제목 방식(R-S-20)으로 가면 번호 패턴으로 나뉘는 Word 버전과 오히려 달라진다. 굵기는 pdf.js 텍스트 정보에 실제 글꼴 이름이 없고, 한글 "가짜 굵게"는 아예 남지 않는다. 비교 진단에서만 참고한다.
- 회전·세로쓰기 글자, 머리글·바닥글·쪽 번호 제거, 스트림 순서와 읽는 순서가 다른 복잡한 배치
- 강의록을 프롬프트 문자열로 만드는 일(C 참고 코드의 `lectureToPromptText`): `lib/checker`(A)에서 한다
- 시험 후 Storage 방식에서 서버가 이 함수를 쓰는 경우: Node 진입점을 재사용할 수 있지만 이번 범위가 아니다

## 8. 변경 이력

- 2026-12-10: 초안. 결정 사항 반영 — 폴리필은 C 방식을 참고해 새로 작성(C 리뷰), `SCANNED_RATIO = 0.8`(강의록·정리본 공통), 브라우저는 일반 빌드 + 폴리필, Node는 legacy 빌드, cmaps는 `predev`/`prebuild` 복사 + `.gitignore`. 계획에서 말한 "간격이 부족할 때 글자 높이로 대신 판단"은 빼고, 간격이 2개 미만인 쪽은 쪽 경계와 위로 올라감에서만 문단을 나누도록 단순화했다(R-E-42).
- 2026-12-10: 정리본 PDF 제목 줄 분리 R-E-48 추가, R-E-02(제목 줄 판정은 `sections.ts`의 `isHeadingLine`)·R-E-45(48 반영) 문장 수정, 6절 테스트 항목, 5절 H-09(Word·PDF 목차 비교), 7절 범위 밖(글자 크기·굵기) 추가. 승인 대기.
