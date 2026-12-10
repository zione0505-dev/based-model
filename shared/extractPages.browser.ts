// 브라우저 진입점: B(app/check) 화면용. 명세: docs/specs/extract-pages.md
// 클라이언트 컴포넌트 안에서 동적 import로 불러야 한다:
//   const { extractLecturePages, extractNoteParagraphs, detectNoteFormat } = await import("@/shared/extractPages.browser");
// 오류는 ExtractError.code(UNSUPPORTED_FORMAT / SCANNED_PDF / ENCRYPTED_PDF / CORRUPT_FILE)로 구분해 안내한다.

import type { OutlinedParagraph } from "./paragraphs";
import {
  extractLecturePagesWith,
  extractNoteParagraphsWith,
  type ExtractedLecture,
  type ExtractOptions,
  type FileLike,
} from "./extractPages";
import { loadPdfBrowser } from "./pdf/loadPdf.browser";

export * from "./extractPages";

export function extractLecturePages(file: FileLike, opts?: ExtractOptions): Promise<ExtractedLecture> {
  return extractLecturePagesWith(loadPdfBrowser, file, opts);
}

export function extractNoteParagraphs(file: FileLike, opts?: ExtractOptions): Promise<OutlinedParagraph[]> {
  return extractNoteParagraphsWith(loadPdfBrowser, file, opts);
}
