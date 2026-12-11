// 강의록 쪽 이미지 렌더러: 고르기·단계·예산. 명세: docs/specs/render-pages.md
// 그리기는 주입한 RasterizePage가 한다(브라우저·Node 공용). route는 이 파일을 가져오지 않는다.
// 1-b에서 shared/renderPages.ts로 옮긴다.
import { countChars } from "../../shared/extractPages";
import type { LecturePage } from "../../shared/types";
import { MAX_IMAGE_BYTES, MAX_IMAGES } from "./limits";
import type { LecturePageImage } from "./types";

/** 이 글자 수(공백 제외) 미만인 쪽을 고른다 (R-RP-01) */
export const IMAGE_MAX_CHARS = 80;
/** 렌더러 예산, base64 문자열 길이 합 (R-RP-12) */
export const IMAGE_BUDGET_BASE64 = 3_000_000;

export type RenderStep = { longEdge: number; quality: number };
/** ① 1024px q0.7 ② 1024px q0.55 ③ 768px q0.55 (R-RP-11) */
export const RENDER_STEPS: readonly RenderStep[] = [
  { longEdge: 1024, quality: 0.7 },
  { longEdge: 1024, quality: 0.55 },
  { longEdge: 768, quality: 0.55 },
];

export type RasterizedPage = { bytes: Uint8Array; width: number; height: number };
/** 쪽 하나를 긴 변 longEdge px, JPEG quality(0~1)로 그린다. 주입 */
export type RasterizePage = (page: number, step: RenderStep) => Promise<RasterizedPage>;

export type DroppedImage = { page: number; reason: "oversize" | "budget" };
export type RenderResult = {
  /** page 오름차순 */
  images: LecturePageImage[];
  /** 고른 쪽(오름차순) */
  selected: number[];
  /** 고른 뒤 뺀 쪽, 뺀 순서 */
  dropped: DroppedImage[];
  /** 최종 단계 */
  step: RenderStep;
  /** images의 data 길이 합 */
  base64Total: number;
  /** R-RP-30 */
  estimatedTokens: number;
};

export class RenderError extends Error {
  readonly code = "RENDER_INVALID_OUTPUT" as const;
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
}

/** R-RP-01~03: 80자 미만, 40쪽이 넘으면 글자 수가 적은 쪽(같으면 작은 page)을 남긴다. 결과는 오름차순 */
export function selectImagePages(pages: readonly LecturePage[]): number[] {
  const candidates = pages
    .map((p) => ({ page: p.page, chars: countChars(p.text) }))
    .filter((c) => c.chars < IMAGE_MAX_CHARS)
    .sort((a, b) => a.chars - b.chars || a.page - b.page);
  const kept = [...new Set(candidates.map((c) => c.page))].slice(0, MAX_IMAGES);
  return kept.sort((a, b) => a - b);
}

/** R-RP-30 */
export function estimateImageTokens(width: number, height: number): number {
  return Math.ceil(width / 28) * Math.ceil(height / 28);
}

/** 표준 base64 (Node·브라우저 공용) */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

type Rendered = { page: number; data: string; bytes: number; width: number; height: number };

const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;

/** R-RP-16: 그리기 함수 결과 검사. 메시지에 강의록 텍스트를 넣지 않는다 */
function checkOutput(out: RasterizedPage, step: RenderStep): void {
  const { bytes, width, height } = out;
  if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new RenderError("렌더링 결과가 JPEG가 아닙니다.");
  }
  if (!isPositiveInt(width) || !isPositiveInt(height)) {
    throw new RenderError("렌더링 결과의 크기가 올바르지 않습니다.");
  }
  if (Math.max(width, height) !== step.longEdge) {
    throw new RenderError("렌더링 결과의 긴 변이 단계 값과 다릅니다.");
  }
}

/** R-RP-15: 한 번에 하나씩, page 오름차순 */
async function renderAll(pages: readonly number[], rasterize: RasterizePage, step: RenderStep): Promise<Rendered[]> {
  const out: Rendered[] = [];
  for (const page of pages) {
    const r = await rasterize(page, step);
    checkOutput(r, step);
    out.push({ page, data: toBase64(r.bytes), bytes: r.bytes.length, width: r.width, height: r.height });
  }
  return out;
}

const totalOf = (rs: readonly Rendered[]) => rs.reduce((n, r) => n + r.data.length, 0);

/** R-RP-10~19 */
export async function renderPageImages(
  pages: readonly LecturePage[],
  rasterize: RasterizePage,
  options: { budgetBase64?: number } = {},
): Promise<RenderResult> {
  const budget = options.budgetBase64 ?? IMAGE_BUDGET_BASE64;
  const selected = selectImagePages(pages);
  if (selected.length === 0) {
    return { images: [], selected: [], dropped: [], step: RENDER_STEPS[0], base64Total: 0, estimatedTokens: 0 }; // R-RP-10
  }

  // R-RP-11·12: 예산 이하가 되는 첫 단계에서 멈춘다. ③에서도 넘으면 ③ 결과를 쓴다
  let step = RENDER_STEPS[0];
  let rendered: Rendered[] = [];
  for (const s of RENDER_STEPS) {
    step = s;
    rendered = await renderAll(selected, rasterize, s);
    if (totalOf(rendered) <= budget) break;
  }

  const dropped: DroppedImage[] = [];
  // R-RP-13: 한 장 한도
  rendered = rendered.filter((r) => {
    if (r.bytes <= MAX_IMAGE_BYTES) return true;
    dropped.push({ page: r.page, reason: "oversize" });
    return false;
  });

  // R-RP-14: 글자 수가 많은 쪽부터(같으면 큰 page) 빼서 예산 안으로. 다시 그리지 않는다
  const chars = new Map(pages.map((p) => [p.page, countChars(p.text)] as const));
  const dropOrder = [...rendered].sort(
    (a, b) => (chars.get(b.page) ?? 0) - (chars.get(a.page) ?? 0) || b.page - a.page,
  );
  let total = totalOf(rendered);
  const removed = new Set<number>();
  for (const r of dropOrder) {
    if (total <= budget) break;
    removed.add(r.page);
    dropped.push({ page: r.page, reason: "budget" });
    total -= r.data.length;
  }
  rendered = rendered.filter((r) => !removed.has(r.page));

  return {
    images: rendered.map((r) => ({ page: r.page, mediaType: "image/jpeg", data: r.data })), // R-RP-17
    selected,
    dropped,
    step,
    base64Total: total,
    estimatedTokens: rendered.reduce((n, r) => n + estimateImageTokens(r.width, r.height), 0), // R-RP-30
  };
}
