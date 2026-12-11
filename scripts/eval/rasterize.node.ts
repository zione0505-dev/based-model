// Node용 쪽 그리기 함수 (평가 스크립트 전용). 명세: docs/specs/render-pages.md 5.4 (R-RP-40~44)
// pdfjs legacy + @napi-rs/canvas. @napi-rs/canvas는 devDependency라 lib/·app/에서 가져오지 않는다(배포 번들 제외).
// 원본 PDF와 이미지는 메모리에서만 쓰고 파일로 저장하지 않는다 (R-RP-44).

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { RasterizedPage, RasterizePage, RenderStep } from "../../lib/checker/renderPages";

// R-RP-40: shared/pdf/loadPdf.node.ts와 같은 방식으로 경로를 구한다 (그 파일은 고치지 않는다)
const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const CMAP_URL = join(PDFJS_DIR, "cmaps") + "/";
const STANDARD_FONT_URL = join(PDFJS_DIR, "standard_fonts") + "/";

/** PDF 바이트로 문서를 열고 RasterizePage를 돌려준다. 다 쓰면 close()로 문서를 닫는다 */
export async function createNodeRasterizer(
  pdfBytes: Uint8Array,
): Promise<{ rasterize: RasterizePage; close(): Promise<void> }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: pdfBytes.slice(), // pdf.js가 버퍼를 넘겨받아 비울 수 있으므로 복사본을 준다
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  const doc = await task.promise;

  const rasterize: RasterizePage = async (pageNumber: number, step: RenderStep): Promise<RasterizedPage> => {
    const page = await doc.getPage(pageNumber);
    try {
      // R-RP-41: 긴 변이 정확히 longEdge, 짧은 변은 반올림
      const base = page.getViewport({ scale: 1 });
      const scale = step.longEdge / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });
      const landscape = base.width >= base.height;
      const width = landscape ? step.longEdge : Math.round(base.width * scale);
      const height = landscape ? Math.round(base.height * scale) : step.longEdge;

      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d");
      // R-RP-42: JPEG에는 투명이 없으므로 흰색으로 먼저 채운다
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise;

      // R-RP-43
      const bytes = new Uint8Array(await canvas.encode("jpeg", Math.round(step.quality * 100)));
      return { bytes, width, height };
    } finally {
      page.cleanup();
    }
  };

  return {
    rasterize,
    close: async () => {
      await task.destroy(); // 문서와 (가짜) 워커를 함께 닫는다
    },
  };
}
