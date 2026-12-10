import "./safari-stream-polyfill";
import type { PdfLoader } from "../extractPages";
import { wrapDocument, type PdfjsDocument } from "./pdfjsDocument";

// 브라우저용 PDF 로더. 명세: docs/specs/extract-pages.md R-E-84·91·92
// - 폴리필 import가 반드시 가장 먼저 온다(아이폰 Safari). 순서를 바꾸지 말 것.
// - 한글: cMapUrl은 public/cmaps (scripts/copy-pdfjs-assets.mjs가 predev/prebuild 때 복사)
// - 워커는 번들러가 묶는 진입 파일을 workerPort로 쓴다. 워커 안에서도 폴리필이 먼저 돈다.
// - 클라이언트 컴포넌트에서만 불러야 한다(서버 렌더링 중에는 Worker가 없다).

type PdfjsLib = typeof import("pdfjs-dist");
let libPromise: Promise<PdfjsLib> | null = null;

function lib(): Promise<PdfjsLib> {
  libPromise ??= import("pdfjs-dist").then((pdfjs) => {
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("./pdf.worker.entry.ts", import.meta.url), {
        type: "module",
      });
    }
    return pdfjs;
  });
  return libPromise;
}

export const loadPdfBrowser: PdfLoader = async (bytes) => {
  const pdfjs = await lib();
  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: "/cmaps/",
    cMapPacked: true,
  });
  try {
    return wrapDocument((await task.promise) as unknown as PdfjsDocument);
  } catch (e) {
    await task.destroy().catch(() => undefined);
    throw e;
  }
};
