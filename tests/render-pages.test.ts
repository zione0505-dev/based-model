// 명세: docs/specs/render-pages.md (R-RP-01~30)
// 가짜 rasterize를 쓴다. 실제 PDF·canvas·API는 쓰지 않는다. 쪽 텍스트는 [예시] 문장이다.
import { describe, expect, it } from "vitest";
import { MAX_IMAGES } from "../lib/checker/limits";
import {
  estimateImageTokens,
  IMAGE_BUDGET_BASE64,
  IMAGE_MAX_CHARS,
  RENDER_STEPS,
  RenderError,
  renderPageImages,
  selectImagePages,
  type RasterizedPage,
  type RasterizePage,
  type RenderStep,
} from "../lib/checker/renderPages";
import type { LecturePage } from "../shared/types";

// ---------------------------------------------------------------------------
// 테스트 데이터
// ---------------------------------------------------------------------------

/** 공백을 뺀 글자 수가 n인 [예시] 쪽 텍스트 ("[예시]"는 4글자) */
function textOf(n: number): string {
  if (n === 0) return " \n ";
  if (n < 4) return "가".repeat(n);
  return "[예시]" + "가".repeat(n - 4);
}

function page(p: number, chars: number): LecturePage {
  return { page: p, text: textOf(chars) };
}

/** FF D8 FF로 시작하는 n바이트 */
function jpeg(n: number): Uint8Array {
  const b = new Uint8Array(n);
  b.fill(0x41);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  return b;
}

/** base64 길이(패딩 포함) */
const b64len = (n: number) => 4 * Math.ceil(n / 3);

type Call = { page: number; step: RenderStep };

/**
 * 가짜 rasterize. size(page, step)바이트를 돌려준다. 긴 변은 step.longEdge, 짧은 변은 9/16.
 * 호출과 동시 진행 수를 기록한다.
 */
function fakeRasterize(size: (page: number, step: RenderStep) => number) {
  const calls: Call[] = [];
  let active = 0;
  let maxActive = 0;
  const rasterize: RasterizePage = async (p, step) => {
    calls.push({ page: p, step });
    active++;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    await Promise.resolve();
    active--;
    const out: RasterizedPage = {
      bytes: jpeg(size(p, step)),
      width: step.longEdge,
      height: Math.round((step.longEdge * 9) / 16),
    };
    return out;
  };
  return { rasterize, calls, maxActive: () => maxActive };
}

const S1 = { longEdge: 1024, quality: 0.7 };
const S2 = { longEdge: 1024, quality: 0.55 };
const S3 = { longEdge: 768, quality: 0.55 };

// ---------------------------------------------------------------------------
// 상수
// ---------------------------------------------------------------------------

describe("상수 (render-pages.md §4)", () => {
  it("80자, 예산 3,000,000, 단계 3개, 최대 40장", () => {
    expect(IMAGE_MAX_CHARS).toBe(80);
    expect(IMAGE_BUDGET_BASE64).toBe(3_000_000);
    expect(RENDER_STEPS).toEqual([S1, S2, S3]);
    expect(MAX_IMAGES).toBe(40);
  });
});

// ---------------------------------------------------------------------------
// 5.1 쪽 고르기
// ---------------------------------------------------------------------------

describe("5.1 selectImagePages", () => {
  it("R-RP-01 80자 미만만 고른다 (79 고름, 80 안 고름, 0·29자 고름)", () => {
    const pages = [page(1, 79), page(2, 80), page(3, 0), page(4, 29), page(5, 200)];
    expect(selectImagePages(pages)).toEqual([1, 3, 4]);
  });

  it("R-RP-01 글자 수는 공백을 빼고 센다", () => {
    const spaced = { page: 1, text: "[예시]" + " 가\n".repeat(75) }; // 공백 제외 79자
    const dense = { page: 2, text: "[예시]" + "가".repeat(76) + "   " }; // 80자
    expect(selectImagePages([spaced, dense])).toEqual([1]);
  });

  it("R-RP-02 45쪽이 대상이면 글자 수가 적은 40쪽, 같으면 작은 page를 남긴다", () => {
    // 1~45쪽. 글자 수: 1~5쪽은 70자(가장 많음), 나머지는 page에 따라 0~39
    const pages = Array.from({ length: 45 }, (_, i) => {
      const p = i + 1;
      return page(p, p <= 5 ? 70 : (p - 6) % 40);
    });
    const out = selectImagePages(pages);
    expect(out).toHaveLength(40);
    for (const p of [1, 2, 3, 4, 5]) expect(out).not.toContain(p); // 70자 쪽 5개가 빠짐
    expect(out).toEqual(Array.from({ length: 40 }, (_, i) => i + 6));
  });

  it("R-RP-02 같은 글자 수에서는 page가 작은 쪽을 남긴다", () => {
    const pages = Array.from({ length: 42 }, (_, i) => page(i + 1, 50));
    expect(selectImagePages(pages)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it("R-RP-03 입력 순서와 상관없이 오름차순, 입력은 바뀌지 않는다", () => {
    const pages = [page(9, 10), page(2, 10), page(5, 300), page(4, 0)];
    const before = structuredClone(pages);
    expect(selectImagePages(pages)).toEqual([2, 4, 9]);
    expect(selectImagePages([...pages].reverse())).toEqual([2, 4, 9]);
    expect(pages).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// 5.2 렌더링과 예산
// ---------------------------------------------------------------------------

describe("5.2 renderPageImages", () => {
  it("R-RP-10 고른 쪽이 없으면 rasterize 0회, 빈 결과", async () => {
    const f = fakeRasterize(() => 100);
    const r = await renderPageImages([page(1, 300)], f.rasterize);
    expect(f.calls).toHaveLength(0);
    expect(r).toEqual({
      images: [],
      selected: [],
      dropped: [],
      step: S1,
      base64Total: 0,
      estimatedTokens: 0,
    });
  });

  it("R-RP-11·12 ①에서 예산 이하 → 한 단계, 호출 = 쪽 수", async () => {
    const f = fakeRasterize(() => 30_000);
    const r = await renderPageImages([page(1, 10), page(2, 10), page(3, 300)], f.rasterize);
    expect(r.step).toEqual(S1);
    expect(f.calls).toEqual([
      { page: 1, step: S1 },
      { page: 2, step: S1 },
    ]);
    expect(r.images.map((i) => i.page)).toEqual([1, 2]);
    expect(r.base64Total).toBe(2 * b64len(30_000));
  });

  it("R-RP-12 ① 초과·② 이하 → ②로 모두 다시 그림, 호출 = 쪽 수 × 2", async () => {
    // 예산 1000: ①은 쪽당 600바이트(base64 800) × 2 = 1600 초과, ②는 300바이트(400) × 2 = 800 이하
    const f = fakeRasterize((_p, s) => (s.quality === 0.7 ? 600 : 300));
    const r = await renderPageImages([page(1, 10), page(2, 10)], f.rasterize, { budgetBase64: 1000 });
    expect(r.step).toEqual(S2);
    expect(f.calls.map((c) => [c.page, c.step])).toEqual([
      [1, S1],
      [2, S1],
      [1, S2],
      [2, S2],
    ]);
    expect(r.dropped).toEqual([]);
    expect(r.base64Total).toBe(800);
  });

  it("R-RP-12 ③까지 내려가고, ③에서 예산 이하면 멈춘다", async () => {
    const f = fakeRasterize((_p, s) => (s.longEdge === 768 ? 300 : 600));
    const r = await renderPageImages([page(1, 10), page(2, 10)], f.rasterize, { budgetBase64: 1000 });
    expect(r.step).toEqual(S3);
    expect(f.calls).toHaveLength(6);
    expect(r.images.map((i) => i.page)).toEqual([1, 2]);
  });

  it("R-RP-13 ③에서 300,001바이트인 장은 oversize로 빠지고 300,000바이트는 남는다", async () => {
    const f = fakeRasterize((p) => (p === 2 ? 300_001 : 300_000));
    const r = await renderPageImages([page(1, 10), page(2, 10)], f.rasterize, { budgetBase64: 10_000_000 });
    // 예산 안이므로 ①에서 멈춤. oversize는 최종 단계 기준
    expect(r.step).toEqual(S1);
    expect(r.images.map((i) => i.page)).toEqual([1]);
    expect(r.dropped).toEqual([{ page: 2, reason: "oversize" }]);
  });

  it("R-RP-14 ③에서도 예산 초과 → 글자 수 많은 쪽부터 budget으로 빼고 다시 그리지 않는다", async () => {
    // 쪽마다 300바이트(base64 400). 예산 1000 → 2장만 남아야 함
    const f = fakeRasterize(() => 300);
    const pages = [page(1, 10), page(2, 60), page(3, 30), page(4, 60)];
    const r = await renderPageImages(pages, f.rasterize, { budgetBase64: 1000 });
    expect(r.step).toEqual(S3);
    expect(f.calls).toHaveLength(4 * 3); // 단계별 1번씩, 빼면서 다시 그리지 않음
    // 60자 두 쪽 중 page가 큰 4가 먼저, 다음 2
    expect(r.dropped).toEqual([
      { page: 4, reason: "budget" },
      { page: 2, reason: "budget" },
    ]);
    expect(r.images.map((i) => i.page)).toEqual([1, 3]);
    expect(r.base64Total).toBe(800);
    expect(r.base64Total).toBeLessThanOrEqual(1000);
  });

  it("R-RP-15 한 번에 하나씩, 단계 안에서는 page 오름차순으로 부른다", async () => {
    const f = fakeRasterize((_p, s) => (s.quality === 0.7 ? 600 : 300));
    await renderPageImages([page(7, 10), page(3, 10), page(5, 10)], f.rasterize, { budgetBase64: 1500 });
    expect(f.maxActive()).toBe(1);
    expect(f.calls.map((c) => c.page)).toEqual([3, 5, 7, 3, 5, 7]);
  });

  it.each<[string, (p: number, s: RenderStep) => RasterizedPage]>([
    ["FF D8로 시작하지 않음", (_p, s) => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), width: s.longEdge, height: 576 })],
    ["width 0", (_p, s) => ({ bytes: jpeg(10), width: 0, height: s.longEdge })],
    ["height 소수", (_p, s) => ({ bytes: jpeg(10), width: s.longEdge, height: 575.5 })],
    ["긴 변이 longEdge와 다름", () => ({ bytes: jpeg(10), width: 1000, height: 562 })],
  ])("R-RP-16 %s → RenderError", async (_name, make) => {
    const rasterize: RasterizePage = async (p, s) => make(p, s);
    const err = await renderPageImages([page(1, 10)], rasterize).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RenderError);
    expect((err as RenderError).code).toBe("RENDER_INVALID_OUTPUT");
    expect((err as Error).message).not.toContain("[예시]");
  });

  it("R-RP-16 rasterize가 throw하면 같은 오류를 전달한다", async () => {
    const boom = new Error("boom");
    const err = await renderPageImages([page(1, 10)], async () => {
      throw boom;
    }).catch((e: unknown) => e);
    expect(err).toBe(boom);
  });

  it("R-RP-17 data는 표준 base64(접두사 없음), mediaType image/jpeg, page 오름차순", async () => {
    const f = fakeRasterize((p) => 100 + p);
    const r = await renderPageImages([page(3, 10), page(1, 10)], f.rasterize);
    expect(r.images.map((i) => i.page)).toEqual([1, 3]);
    for (const im of r.images) {
      expect(im.mediaType).toBe("image/jpeg");
      expect(im.data).toBe(Buffer.from(jpeg(100 + im.page)).toString("base64"));
      expect(im.data.startsWith("data:")).toBe(false);
      expect(im.data).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    }
    expect(r.base64Total).toBe(r.images.reduce((n, i) => n + i.data.length, 0));
  });

  it("R-RP-17 결과는 최대 40장", async () => {
    const pages = Array.from({ length: 45 }, (_, i) => page(i + 1, 10));
    const r = await renderPageImages(pages, fakeRasterize(() => 100).rasterize);
    expect(r.images.length).toBeLessThanOrEqual(MAX_IMAGES);
    expect(r.selected).toHaveLength(40);
  });

  it("R-RP-18 같은 입력·같은 바이트면 결과가 깊은 비교로 같다", async () => {
    const pages = [page(1, 10), page(2, 60), page(3, 300)];
    const a = await renderPageImages(pages, fakeRasterize((p) => 200 + p).rasterize);
    const b = await renderPageImages(structuredClone(pages), fakeRasterize((p) => 200 + p).rasterize);
    expect(b).toEqual(a);
  });

  it("R-RP-19 selected = 남은 쪽 ∪ 뺀 쪽 (서로소)", async () => {
    const f = fakeRasterize((p) => (p === 2 ? 300_001 : 300));
    const pages = [page(1, 10), page(2, 10), page(3, 60), page(4, 20)];
    const r = await renderPageImages(pages, f.rasterize, { budgetBase64: 900 });
    const kept = r.images.map((i) => i.page);
    const dropped = r.dropped.map((d) => d.page);
    expect([...kept, ...dropped].sort((x, y) => x - y)).toEqual(r.selected);
    expect(kept.filter((p) => dropped.includes(p))).toEqual([]);
    expect(r.selected).toEqual([1, 2, 3, 4]);
  });
});

// ---------------------------------------------------------------------------
// 5.3 토큰 추정
// ---------------------------------------------------------------------------

describe("5.3 estimateImageTokens", () => {
  it("R-RP-30 ceil(w/28) × ceil(h/28)", () => {
    expect(estimateImageTokens(1024, 576)).toBe(777);
    expect(estimateImageTokens(576, 1024)).toBe(777);
    expect(estimateImageTokens(768, 432)).toBe(448);
  });

  it("R-RP-30 estimatedTokens는 남은 이미지의 합", async () => {
    const f = fakeRasterize((p) => (p === 2 ? 300_001 : 100));
    const r = await renderPageImages([page(1, 10), page(2, 10), page(3, 10)], f.rasterize);
    // 남은 2장, 1024×576 → 777씩
    expect(r.images).toHaveLength(2);
    expect(r.estimatedTokens).toBe(2 * 777);
  });
});
