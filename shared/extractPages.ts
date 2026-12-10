// 파일 텍스트 추출 공통 코어. 명세: docs/specs/extract-pages.md
// 강의록 PDF → 쪽별 텍스트, 정리본(docx/pdf/txt) → OutlinedParagraph[].
// PDF 라이브러리는 직접 부르지 않고 PdfLoader로 주입받는다. 브라우저·Node 공용. (R-E-02)
// 진입점: 브라우저는 ./extractPages.browser, Node는 ./extractPages.node

import { splitDocxOutline, splitTextOutline, type OutlinedParagraph } from "./paragraphs";
import { isHeadingLine } from "./sections";

// ---------------------------------------------------------------------------
// 상수와 타입 (2절)
// ---------------------------------------------------------------------------

/** 이보다 적으면 읽을 수 없는 쪽 */
export const MIN_PAGE_CHARS = 30;
/** 읽을 수 없는 쪽 비율이 이 이상이면 스캔본 */
export const SCANNED_RATIO = 0.8;
/** 정리본 PDF: 평소 줄 간격의 이 배수보다 크면 문단 경계 */
export const GAP_RATIO = 1.5;
/** 같은 줄로 보는 y 차이 (글자 높이 배수) */
export const LINE_Y_TOLERANCE = 0.5;
/** 같은 줄 조각 사이에 공백을 넣는 x 간격 (글자 높이 배수) */
export const SPACE_GAP_RATIO = 0.25;

export type NoteFormat = "docx" | "pdf" | "txt";
export type ExtractErrorCode = "UNSUPPORTED_FORMAT" | "SCANNED_PDF" | "ENCRYPTED_PDF" | "CORRUPT_FILE";

/** 화면 문구는 B가 code로 정한다. message는 개발자용 설명 (R-E-70) */
export class ExtractError extends Error {
  readonly code: ExtractErrorCode;
  constructor(code: ExtractErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ExtractError";
    this.code = code;
  }
}

/** 브라우저 File을 그대로 받는다. Node에서는 { name, arrayBuffer } 객체를 만든다. */
export type FileLike = { name: string; arrayBuffer(): Promise<ArrayBuffer> };
export type ExtractOptions = { onProgress?: (done: number, total: number) => void };

export type LecturePage = { page: number; text: string };
export type ExtractedLecture = { pages: LecturePage[]; unreadablePages: number[] };

/** pdf.js 텍스트 항목을 로더가 이 형태로 바꿔 넘긴다 (transform[4]=x, transform[5]=y) */
export type TextPiece = { str: string; hasEOL: boolean; x: number; y: number; width: number; height: number };
export type TextLine = { text: string; y: number; height: number };
export type PdfDocumentLike = {
  numPages: number;
  /** page는 1부터 */
  getPageItems(page: number): Promise<TextPiece[]>;
  destroy(): Promise<void>;
};
export type PdfLoader = (bytes: Uint8Array) => Promise<PdfDocumentLike>;

// ---------------------------------------------------------------------------
// 형식 판정 (4.2절)
// ---------------------------------------------------------------------------

/** 마지막 . 뒤를 소문자로. 없거나 . 으로 끝나면 "" (3절) */
function extensionOf(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  if (i < 0 || i === fileName.length - 1) return "";
  return fileName.slice(i + 1).toLowerCase();
}

/** R-E-11 */
export function detectNoteFormat(fileName: string): NoteFormat {
  const ext = extensionOf(fileName);
  if (ext === "docx" || ext === "pdf" || ext === "txt") return ext;
  throw new ExtractError(
    "UNSUPPORTED_FORMAT",
    `지원하지 않는 정리본 형식입니다: ${ext ? "." + ext : "확장자 없음"} (docx, pdf, txt만 가능)`,
  );
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const PDF_HEADER_WINDOW = 1024;

/** R-E-12: 앞 1024바이트 안에 "%PDF-" 다섯 바이트가 모두 들어 있는지 */
function hasPdfHeader(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, PDF_HEADER_WINDOW) - PDF_MAGIC.length;
  for (let i = 0; i <= end; i++) {
    let ok = true;
    for (let j = 0; j < PDF_MAGIC.length; j++) {
      if (bytes[i + j] !== PDF_MAGIC[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 글자 수와 스캔본 판정 (3절, R-E-33·34)
// ---------------------------------------------------------------------------

/** 공백을 지운 뒤 코드 포인트 수 */
export function countChars(text: string): number {
  let n = 0;
  for (const _ of text.replace(/\s/g, "")) n++; // eslint-disable-line @typescript-eslint/no-unused-vars
  return n;
}

export function isScanned(unreadableCount: number, numPages: number): boolean {
  return numPages > 0 && unreadableCount / numPages >= SCANNED_RATIO;
}

// ---------------------------------------------------------------------------
// 조각 → 줄 (4.3절)
// ---------------------------------------------------------------------------

/** 기준 높이: 둘 중 큰 값, 둘 다 0 이하면 1 (3절) */
function baseHeight(a: number, b: number): number {
  const h = Math.max(a, b);
  return h > 0 ? h : 1;
}

type LineDraft = { text: string; y: number; height: number; last: TextPiece };

export function piecesToLines(pieces: readonly TextPiece[]): TextLine[] {
  const drafts: LineDraft[] = [];
  let cur: LineDraft | null = null;
  let prevEOL = false;

  for (const p of pieces) {
    if (p.str === "") {
      // 빈 조각은 줄 끝 표시로만 쓴다 (R-E-21)
      prevEOL = p.hasEOL;
      continue;
    }
    const str = p.str.replace(/[\r\n]/g, " "); // R-E-24

    // R-E-21: 새 줄 시작 조건
    if (cur && (prevEOL || Math.abs(p.y - cur.y) > LINE_Y_TOLERANCE * baseHeight(p.height, cur.height))) {
      drafts.push(cur);
      cur = null;
    }

    if (!cur) {
      cur = { text: str, y: p.y, height: p.height, last: p }; // R-E-22
    } else {
      // R-E-23: 앞뒤에 공백이 없고 x 간격이 넓으면 스페이스 하나
      const q = cur.last;
      const gap = p.x - (q.x + q.width);
      if (!/\s$/.test(cur.text) && !/^\s/.test(str) && gap > SPACE_GAP_RATIO * baseHeight(p.height, q.height)) {
        cur.text += " ";
      }
      cur.text += str;
      cur.height = Math.max(cur.height, p.height);
      cur.last = p;
    }
    prevEOL = p.hasEOL;
  }
  if (cur) drafts.push(cur);

  // R-E-25: 앞뒤 공백 제거, 빈 줄 제외
  const lines: TextLine[] = [];
  for (const d of drafts) {
    const text = d.text.trim();
    if (text !== "") lines.push({ text, y: d.y, height: d.height });
  }
  return lines;
}

/** R-E-26 */
export function linesToPageText(lines: readonly TextLine[]): string {
  return lines.map((l) => l.text).join("\n");
}

// ---------------------------------------------------------------------------
// 정리본 PDF 텍스트 (4.5절)
// ---------------------------------------------------------------------------

/** R-E-42: 양수 간격의 하위 중앙값. 2개 미만이면 null */
function usualGap(lines: readonly TextLine[]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i - 1].y - lines[i].y;
    if (dy > 0) gaps.push(dy);
  }
  if (gaps.length < 2) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor((gaps.length - 1) / 2)];
}

export function notePagesToText(pages: readonly (readonly TextLine[])[]): string {
  const blocks: string[] = [];
  for (const lines of pages) {
    if (lines.length === 0) continue; // R-E-41
    const base = usualGap(lines);
    const heading = lines.map((l) => isHeadingLine(l.text)); // R-E-48
    let s = lines[0].text;
    for (let i = 1; i < lines.length; i++) {
      const a = lines[i - 1];
      const b = lines[i];
      const dy = a.y - b.y;
      const wideGap = base !== null && dy > GAP_RATIO * base; // R-E-43
      const wentUp = dy < -LINE_Y_TOLERANCE * baseHeight(a.height, b.height); // R-E-44
      const aroundHeading = heading[i - 1] || heading[i]; // R-E-48: 제목 줄 앞뒤
      s += (wideGap || wentUp || aroundHeading ? "\n\n" : "\n") + b.text; // R-E-45
    }
    blocks.push(s);
  }
  return blocks.join("\n\n"); // R-E-41: 쪽 경계
}

// ---------------------------------------------------------------------------
// txt (4.6절)
// ---------------------------------------------------------------------------

export function decodeTxt(bytes: Uint8Array): string {
  // R-E-51: BOM 하나만 지운다. 디코더는 BOM을 건드리지 않게 한다.
  const body = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body); // R-E-52
  } catch {
    return new TextDecoder("euc-kr").decode(body); // R-E-53
  }
}

// ---------------------------------------------------------------------------
// PDF 읽기 공통 (4.4·4.5·4.8절)
// ---------------------------------------------------------------------------

function isPasswordError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "PasswordException";
}

async function readBytes(file: FileLike): Promise<ArrayBuffer> {
  try {
    return await file.arrayBuffer();
  } catch (e) {
    throw new ExtractError("CORRUPT_FILE", "파일을 읽을 수 없습니다.", { cause: e });
  }
}

/** 쪽마다 줄 배열. 문서를 연 뒤에는 항상 destroy를 한 번 부른다 (R-E-73) */
async function readPdfLines(loader: PdfLoader, bytes: Uint8Array, onProgress?: ExtractOptions["onProgress"]): Promise<TextLine[][]> {
  if (!hasPdfHeader(bytes)) {
    throw new ExtractError("CORRUPT_FILE", "PDF 파일이 아닙니다: 앞부분에 %PDF- 표지가 없습니다."); // R-E-12
  }

  let doc: PdfDocumentLike;
  try {
    doc = await loader(bytes);
  } catch (e) {
    if (isPasswordError(e)) {
      throw new ExtractError("ENCRYPTED_PDF", "암호가 걸린 PDF입니다.", { cause: e }); // R-E-71
    }
    throw new ExtractError("CORRUPT_FILE", "PDF를 열 수 없습니다.", { cause: e }); // R-E-72
  }

  try {
    const total = doc.numPages;
    if (total === 0) throw new ExtractError("CORRUPT_FILE", "PDF에 쪽이 없습니다."); // R-E-34
    const pages: TextLine[][] = [];
    for (let n = 1; n <= total; n++) {
      let items: TextPiece[];
      try {
        items = await doc.getPageItems(n);
      } catch (e) {
        throw new ExtractError("CORRUPT_FILE", `PDF ${n}쪽을 읽을 수 없습니다.`, { cause: e }); // R-E-72
      }
      pages.push(piecesToLines(items));
      onProgress?.(n, total); // R-E-35
    }
    return pages;
  } finally {
    try {
      await doc.destroy();
    } catch {
      // R-E-73: destroy 실패는 결과를 바꾸지 않는다
    }
  }
}

function throwIfScanned(texts: readonly string[], unreadable: number): void {
  if (isScanned(unreadable, texts.length)) {
    throw new ExtractError(
      "SCANNED_PDF",
      `글자를 읽을 수 없는 쪽이 ${texts.length}쪽 중 ${unreadable}쪽입니다. 스캔본으로 보입니다.`,
    );
  }
}

// ---------------------------------------------------------------------------
// 공개 함수
// ---------------------------------------------------------------------------

/** 강의록 PDF → 쪽별 텍스트 (4.4절) */
export async function extractLecturePagesWith(
  loader: PdfLoader,
  file: FileLike,
  opts: ExtractOptions = {},
): Promise<ExtractedLecture> {
  if (extensionOf(file.name) !== "pdf") {
    throw new ExtractError("UNSUPPORTED_FORMAT", "강의록은 PDF만 받을 수 있습니다."); // R-E-10
  }
  const bytes = new Uint8Array(await readBytes(file));
  const lines = await readPdfLines(loader, bytes, opts.onProgress);

  const pages: LecturePage[] = [];
  const unreadablePages: number[] = [];
  lines.forEach((ls, i) => {
    const text = linesToPageText(ls); // R-E-31
    pages.push({ page: i + 1, text }); // R-E-30
    if (countChars(text) < MIN_PAGE_CHARS) unreadablePages.push(i + 1); // R-E-32
  });
  throwIfScanned(
    pages.map((p) => p.text),
    unreadablePages.length,
  ); // R-E-33
  return { pages, unreadablePages };
}

/** 정리본 → 제목 수준이 붙은 문단 배열 (4.5~4.7절) */
export async function extractNoteParagraphsWith(
  loader: PdfLoader,
  file: FileLike,
  opts: ExtractOptions = {},
): Promise<OutlinedParagraph[]> {
  const format = detectNoteFormat(file.name); // R-E-11: 내용을 읽기 전에 판정
  const buf = await readBytes(file);

  if (format === "txt") {
    return splitTextOutline(decodeTxt(new Uint8Array(buf))); // R-E-50·54
  }

  if (format === "docx") {
    try {
      return await splitDocxOutline(buf); // R-E-60
    } catch (e) {
      throw new ExtractError("CORRUPT_FILE", "Word 파일을 열 수 없습니다.", { cause: e }); // R-E-61
    }
  }

  // pdf (R-E-40·46)
  const lines = await readPdfLines(loader, new Uint8Array(buf), opts.onProgress);
  const texts = lines.map(linesToPageText);
  throwIfScanned(texts, texts.filter((t) => countChars(t) < MIN_PAGE_CHARS).length);
  return splitTextOutline(notePagesToText(lines));
}
