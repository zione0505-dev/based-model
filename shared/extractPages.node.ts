// Node 진입점: 평가 스크립트와 테스트용. 명세: docs/specs/extract-pages.md
// 브라우저 화면에서는 ./extractPages.browser 를 쓴다.

import type { OutlinedParagraph } from "./paragraphs";
import {
  extractLecturePagesWith,
  extractNoteParagraphsWith,
  type ExtractedLecture,
  type ExtractOptions,
  type FileLike,
} from "./extractPages";
import { loadPdfNode } from "./pdf/loadPdf.node";

export * from "./extractPages";

export function extractLecturePages(file: FileLike, opts?: ExtractOptions): Promise<ExtractedLecture> {
  return extractLecturePagesWith(loadPdfNode, file, opts);
}

export function extractNoteParagraphs(file: FileLike, opts?: ExtractOptions): Promise<OutlinedParagraph[]> {
  return extractNoteParagraphsWith(loadPdfNode, file, opts);
}
