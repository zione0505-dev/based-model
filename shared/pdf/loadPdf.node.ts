// Node용 PDF 로더. 명세: docs/specs/extract-pages.md R-E-90·92·93
// pdf.js가 Node에 권장하는 legacy 빌드를 쓴다. 워커는 pdf.js가 같은 프로세스 안에서 대신 돌린다.
// 한글: cMapUrl은 node_modules의 pdfjs-dist/cmaps 실제 경로 (작업 폴더와 무관하게 모듈 해석으로 찾음).

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { PdfLoader } from "../extractPages";
import { wrapDocument, type PdfjsDocument } from "./pdfjsDocument";

const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const CMAP_URL = join(PDFJS_DIR, "cmaps") + "/";
const STANDARD_FONT_URL = join(PDFJS_DIR, "standard_fonts") + "/";

type PdfjsLib = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let libPromise: Promise<PdfjsLib> | null = null;
const lib = (): Promise<PdfjsLib> => (libPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs"));

export const loadPdfNode: PdfLoader = async (bytes) => {
  const pdfjs = await lib();
  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjs.VerbosityLevel.ERRORS, // R-E-93
  });
  try {
    return wrapDocument((await task.promise) as unknown as PdfjsDocument);
  } catch (e) {
    await task.destroy().catch(() => undefined);
    throw e;
  }
};
