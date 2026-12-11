# 명세: 강의록 쪽 이미지 렌더러 (`lib/checker/renderPages.ts`, `scripts/eval/rasterize.node.ts`)

- 상태: 승인됨 (2026-12-10, 비전 입력 1-a)
- 담당: A 강지원
- 관련: `docs/plans/vision.md` 1~3절·5절 1-a, `docs/specs/check-claude.md`(`LecturePageImage`, R-C1-06·18), `docs/specs/check-route.md`(R-RT-24~27), `docs/specs/eval-testsets.md`(4.12절), `shared/extractPages.ts`(`countChars`, `MIN_PAGE_CHARS`)
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

글자가 적은(그림 위주) 강의록 쪽을 골라 JPEG로 렌더링하고, 요청 크기 예산 안으로 줄여 `LecturePageImage[]`를 만든다. 검사 엔진은 이 이미지를 해당 쪽 텍스트 바로 뒤에 붙여 Claude에 보낸다(`check-claude.md` R-C1-18).

1-a에서는 평가 스크립트(`npm run eval -- --vision on`)만 이 렌더러를 쓴다. 화면 연결과 `shared/renderPages.ts`로 옮기는 일은 1-b(팀 합의)다.

## 2. 범위

**포함**
- 보낼 쪽 고르기(`selectImagePages`)
- 렌더링 단계와 예산 줄이기(`renderPageImages`). 실제 그리기는 주입한 함수(`RasterizePage`)가 한다
- 이미지 토큰 추정(`estimateImageTokens`)
- Node용 그리기 함수(`scripts/eval/rasterize.node.ts`: pdfjs legacy + `@napi-rs/canvas`)

**범위 밖**
- 브라우저 그리기 함수(canvas `toBlob`)와 세션 메모리 보관: 1-b
- `shared/` 이동, `shared/types.ts`의 `LecturePageImage`: 1-b
- 그림 면적 비율로 고르기, 해상도 조정: 2단계(`vision.md` 5절)

## 3. 위치와 의존성

| 파일 | 내용 | 비고 |
|---|---|---|
| `lib/checker/renderPages.ts` | 고르기·단계·예산 (순수 로직, 그리기 함수 주입) | 브라우저·Node 공용. route는 가져오지 않는다. 1-b에서 `shared/renderPages.ts`로 옮김 |
| `lib/checker/limits.ts` | `MAX_IMAGES`, `MAX_IMAGE_BYTES`, `MAX_IMAGES_BASE64_TOTAL` (route와 공유) | 기존 파일에 "이미지 한도" 묶음 추가 |
| `scripts/eval/rasterize.node.ts` | Node 그리기 함수 | `@napi-rs/canvas`를 쓰므로 `lib/`에 두지 않는다(배포 번들에 들어가지 않게) |

| 패키지 | 버전 | 구분 | 비고 |
|---|---|---|---|
| `@napi-rs/canvas` | `1.2.1` (고정) | devDependencies | 지금 `pdfjs-dist`의 간접 의존성으로 같은 버전이 설치되어 있다. 구현 단계에서 `package.json`에 이 한 줄만 더한다. 팀에 알린다 |
| `pdfjs-dist` | 기존 `6.5.438` | dependencies | 변경 없음. legacy 빌드 사용 |

`renderPages.ts`는 `shared/extractPages.ts`의 `countChars`를 가져다 쓴다(수정 없음).

## 4. 공개 인터페이스

```ts
// lib/checker/types.ts (check-claude.md §3)
export interface LecturePageImage {
  page: number;              // lecture.pages의 page 값
  mediaType: "image/jpeg";
  data: string;              // 표준 base64. "data:" 접두사, 줄바꿈 없음
}

// lib/checker/limits.ts (추가) — 단위는 10진수(1 KB = 1000 B)
export const MAX_IMAGES = 40;                     // 요청 하나의 최대 이미지 수
export const MAX_IMAGE_BYTES = 300_000;           // 한 장, base64 디코딩 후 바이트
export const MAX_IMAGES_BASE64_TOTAL = 3_500_000; // 합계, base64 문자열 길이

// lib/checker/renderPages.ts
export const IMAGE_MAX_CHARS = 80;                // 이 글자 수 미만인 쪽을 고른다
export const IMAGE_BUDGET_BASE64 = 3_000_000;     // 렌더러 예산, base64 문자열 길이 합
export const RENDER_STEPS: readonly RenderStep[]; // [{1024, 0.7}, {1024, 0.55}, {768, 0.55}]

export type RenderStep = { longEdge: number; quality: number };
export type RasterizedPage = { bytes: Uint8Array; width: number; height: number };
/** 쪽 하나를 긴 변 longEdge px, JPEG quality(0~1)로 그린다. 주입 */
export type RasterizePage = (page: number, step: RenderStep) => Promise<RasterizedPage>;

export type DroppedImage = { page: number; reason: "oversize" | "budget" };
export type RenderResult = {
  images: LecturePageImage[];  // page 오름차순
  selected: number[];          // 고른 쪽(오름차순), R-RP-01·02
  dropped: DroppedImage[];     // 고른 뒤 뺀 쪽
  step: RenderStep;            // 최종 단계
  base64Total: number;         // images의 data 길이 합
  estimatedTokens: number;     // R-RP-30
};

export class RenderError extends Error { readonly code: "RENDER_INVALID_OUTPUT" }

export function selectImagePages(pages: readonly LecturePage[]): number[];
export function renderPageImages(
  pages: readonly LecturePage[],
  rasterize: RasterizePage,
  options?: { budgetBase64?: number },  // 기본 IMAGE_BUDGET_BASE64
): Promise<RenderResult>;
export function estimateImageTokens(width: number, height: number): number;

// scripts/eval/rasterize.node.ts
/** PDF 바이트로 문서를 열고 RasterizePage를 돌려준다. 다 쓰면 close()로 문서를 닫는다 */
export function createNodeRasterizer(pdfBytes: Uint8Array): Promise<{ rasterize: RasterizePage; close(): Promise<void> }>;
```

## 5. 요구사항

### 5.1 쪽 고르기 (`selectImagePages`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RP-01 | Ubiquitous | `countChars(text) < IMAGE_MAX_CHARS`(80)인 쪽을 고른다. 30자 미만(unreadable) 쪽도 포함한다. |
| R-RP-02 | If-Then | 고른 쪽이 `MAX_IMAGES`(40)를 넘으면 글자 수가 적은 쪽부터 40쪽을 남긴다. 글자 수가 같으면 `page`가 작은 쪽을 남긴다. |
| R-RP-03 | Ubiquitous | 반환값은 `page` 오름차순이고 중복이 없다. 입력 배열 순서와 상관없이 같다. 인자를 바꾸지 않는다. |

### 5.2 렌더링과 예산 (`renderPageImages`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RP-10 | When | 고른 쪽이 없으면 `rasterize`를 부르지 않고 `images: []`, `step: RENDER_STEPS[0]`, `base64Total: 0`, `estimatedTokens: 0`을 돌려준다. |
| R-RP-11 | Ubiquitous | 단계는 `RENDER_STEPS` 순서다: ① 긴 변 1024px, 품질 0.7 ② 1024px, 0.55 ③ 768px, 0.55. 먼저 ①로 고른 쪽을 모두 그린다. |
| R-RP-12 | If-Then | 한 단계의 base64 길이 합이 예산(기본 3,000,000)을 넘으면 고른 쪽을 모두 다음 단계로 다시 그린다. 예산 이하가 되는 첫 단계에서 멈춘다. ③에서도 넘으면 ③ 결과를 쓴다. |
| R-RP-13 | If-Then | 최종 단계에서 디코딩 크기가 `MAX_IMAGE_BYTES`(300,000)를 넘는 이미지는 뺀다(`reason: "oversize"`). |
| R-RP-14 | If-Then | R-RP-13 뒤에도 합이 예산을 넘으면 글자 수가 많은 쪽부터 하나씩 빼서(`reason: "budget"`) 예산 이하로 만든다. 글자 수가 같으면 `page`가 큰 쪽을 먼저 뺀다. 다시 그리지 않는다. |
| R-RP-15 | Ubiquitous | `rasterize`는 한 번에 하나씩(순서대로) 부르고, 한 단계 안에서 `page` 오름차순으로 부른다. 전체 호출 수는 `고른 쪽 수 × 쓴 단계 수`다. |
| R-RP-16 | If-Then | `rasterize`가 돌려준 `bytes`가 `FF D8`로 시작하지 않거나, `width`·`height`가 양의 정수가 아니거나, `max(width, height)`가 그 단계의 `longEdge`와 다르면 `RenderError`를 throw한다. `rasterize`가 throw하면 그 오류를 그대로 전달한다. 메시지에 강의록 텍스트를 넣지 않는다. |
| R-RP-17 | Ubiquitous | `images`는 `page` 오름차순이고, `data`는 `bytes`의 표준 base64(패딩 포함, 접두사·줄바꿈 없음), `mediaType`은 `"image/jpeg"`다. `images.length ≤ MAX_IMAGES`, `base64Total ≤ 예산`이다. |
| R-RP-18 | Ubiquitous | 같은 `pages`와 같은 바이트를 돌려주는 `rasterize`이면 결과는 깊은 비교로 같다. 시각·난수에 의존하지 않는다. 렌더링 결과를 바꾸거나 다시 인코딩하지 않는다(캐시 접두사 유지는 호출하는 쪽이 같은 결과를 재사용해 지킨다, R-E-101). |
| R-RP-19 | Ubiquitous | `dropped`는 뺀 순서대로이고, `selected = images의 page ∪ dropped의 page`(서로소)이다. |

### 5.3 토큰 추정

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RP-30 | Ubiquitous | `estimateImageTokens(w, h) = ceil(w/28) × ceil(h/28)`이다(예: 1024×576 → 777). `estimatedTokens`는 `images`에 남은 이미지마다 `rasterize`가 알려 준 `width`·`height`로 계산해 더한 값이다. 실제 과금 토큰은 API usage(입력·캐시 토큰)에 이미 들어 있고, 이 값은 참고용이다. |

### 5.4 Node 그리기 함수 (`scripts/eval/rasterize.node.ts`)

단위 테스트하지 않는다. `npm run eval -- --dry-run --vision on`의 출력(R-E-104)으로 사람이 확인한다.

| ID | 유형 | 요구사항 |
|---|---|---|
| R-RP-40 | Ubiquitous | pdfjs legacy 빌드(`pdfjs-dist/legacy/build/pdf.mjs`)로 문서를 연다. `cMapUrl`·`standardFontDataUrl`·`verbosity`는 `shared/pdf/loadPdf.node.ts`와 같은 값을 쓴다(그 파일은 고치지 않고 같은 방식으로 경로를 구한다). |
| R-RP-41 | Ubiquitous | 배율은 `longEdge / max(viewport.width, viewport.height)`(scale 1 기준)이다. canvas 크기는 긴 변이 정확히 `longEdge`, 짧은 변은 `Math.round`한 값이다. |
| R-RP-42 | Ubiquitous | 그리기 전에 canvas 전체를 흰색으로 채운다(JPEG에는 투명이 없어 배경이 검게 나오지 않게). |
| R-RP-43 | Ubiquitous | `@napi-rs/canvas`의 `encode("jpeg", round(quality × 100))`로 인코딩한다. |
| R-RP-44 | Ubiquitous | 원본 PDF와 렌더링한 이미지를 파일로 저장하지 않는다(메모리에서만 쓴다). |

## 6. 테스트 대응표 (`tests/render-pages.test.ts`)

가짜 `rasterize`를 쓴다. 쪽마다 정한 크기의 바이트(`FF D8`로 시작)와 `width`·`height`를 돌려주고 호출을 기록한다. 실제 PDF·canvas는 쓰지 않는다. 쪽 텍스트는 `[예시]` 문장이다.

| 요구사항 | 테스트 |
|---|---|
| R-RP-01 | 79자 쪽 고름, 80자 쪽 안 고름, 공백만 다른 쪽(공백 제외로 셈), 0자·29자 쪽 고름 |
| R-RP-02 | 45쪽이 모두 대상 → 40쪽, 글자 수 적은 순, 같은 글자 수면 작은 `page` 남김 |
| R-RP-03 | 섞은 입력 → 오름차순, 같은 결과. 입력 불변 |
| R-RP-10 | 대상 없음 → 호출 0회, 빈 결과 |
| R-RP-11, 12 | ①에서 예산 이하 → 호출 = 쪽 수, `step` ①. ①초과·②이하 → `step` ②, 호출 = 쪽 수 × 2. ③도 초과 → `step` ③ |
| R-RP-13 | ③에서 한 장이 300,001바이트 → `oversize`로 빠짐. 300,000바이트 → 남음 |
| R-RP-14 | ③에서도 예산 초과 → 글자 수 많은 쪽부터 `budget`으로 빠짐, 같은 글자 수면 큰 `page` 먼저, 결과 합 ≤ 예산, 다시 그리지 않음 |
| R-RP-15 | 동시에 진행 중인 호출이 최대 1개, 단계 안 호출 순서가 `page` 오름차순 |
| R-RP-16 | `FF D8` 아님 / `width` 0 / 긴 변이 1000 → `RenderError`. 가짜가 throw → 같은 오류(`toBe`) |
| R-RP-17 | `data`가 `Buffer.from(bytes).toString("base64")`와 같음, 접두사 없음, `mediaType` |
| R-RP-18 | 같은 입력으로 두 번 → 깊은 비교로 같음 |
| R-RP-19 | `selected`가 남은 쪽과 뺀 쪽의 합집합 |
| R-RP-30 | 1024×576 → 777, 576×1024 → 777, 768×432 → 448. `estimatedTokens` = 남은 이미지 합 |

## 7. 범위 밖 / 미결

- **브라우저와 바이트 차이**: Node(`@napi-rs/canvas`)와 브라우저 canvas는 JPEG 바이트가 다르다. 평가 결과는 근사치로 본다(`vision.md` 5절).
- **1280px arm(선택 실험)**: `RENDER_STEPS`를 바꾸지 않고, 필요하면 평가 스크립트 옵션으로 따로 제안한다.
- **KB 단위**: 이 명세는 10진수(1 KB = 1000 B, 1 MB = 1,000,000 B)로 쓴다. Vercel 한도 4.5MB보다 여유가 있으므로 2진수와의 차이는 문제가 되지 않는다.

## 8. 변경 이력

| 날짜 | 변경 | 승인 |
|---|---|---|
| 2026-12-10 | 초안(비전 입력 1-a). | A 강지원 |
