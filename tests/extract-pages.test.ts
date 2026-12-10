// 명세: docs/specs/extract-pages.md
// 순수 함수는 가짜 텍스트 조각으로, 로더 주입은 가짜 로더로, Node 로더는 코드로 만든 작은 PDF로 확인한다.
// 실제 강의록·정리본은 쓰지 않는다. 암호 PDF는 가짜 로더로만 확인한다.
//
// 구현 전(Red)에도 테스트마다 따로 실패하도록 대상 모듈은 테스트 안에서 동적 import한다.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitDocxOutline, splitTextOutline } from "../shared/paragraphs";
import { splitSections } from "../shared/sections";
import { makeFixtureDocx } from "./helpers/docx-fixture";
import { fileOf, makePdf, type PdfPageSpec } from "./helpers/pdf-fixture";

type Core = typeof import("../shared/extractPages");
type NodeEntry = typeof import("../shared/extractPages.node");
type TextPiece = import("../shared/extractPages").TextPiece;
type TextLine = import("../shared/extractPages").TextLine;
type PdfDocumentLike = import("../shared/extractPages").PdfDocumentLike;

const core = (): Promise<Core> => import("../shared/extractPages");
const nodeEntry = (): Promise<NodeEntry> => import("../shared/extractPages.node");
const polyfill = () => import("../shared/pdf/safari-stream-polyfill");

const ROOT = resolve(__dirname, "..");
const src = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/** 가짜 조각. 너비 기본값은 글자당 6pt, 높이 12 */
function piece(str: string, x: number, y: number, o: Partial<TextPiece> = {}): TextPiece {
  return { str, hasEOL: false, x, y, width: [...str].length * 6, height: 12, ...o };
}
const eol = (o: Partial<TextPiece> = {}): TextPiece => ({ str: "", hasEOL: true, x: 0, y: 0, width: 0, height: 0, ...o });
const line = (text: string, y: number, height = 12): TextLine => ({ text, y, height });

/** 30자 이상 / 미만 문장 */
const LONG = "가나다라마바사아자차카타파하가나다라마바사아자차카타파하가나"; // 30자
const SHORT = "가나다라마바사아자차카타파하가나다라마바사아자차카타파하가"; // 29자

/** PDF 머리 */
const PDF_HEAD = "%PDF-1.4\n";

type FakeOpts = { openError?: unknown; pageError?: number; destroyError?: boolean };

/** 가짜 로더: 쪽마다 조각 배열. 호출 기록을 남긴다. */
function fakeLoader(pages: TextPiece[][], o: FakeOpts = {}) {
  const calls = { open: 0, destroy: 0, pages: [] as number[] };
  const loader = async (): Promise<PdfDocumentLike> => {
    calls.open++;
    if (o.openError !== undefined) throw o.openError;
    return {
      numPages: pages.length,
      async getPageItems(n: number) {
        calls.pages.push(n);
        if (o.pageError === n) throw new Error("page broken");
        return pages[n - 1];
      },
      async destroy() {
        calls.destroy++;
        if (o.destroyError) throw new Error("destroy failed");
      },
    };
  };
  return { loader, calls };
}

/** 한 쪽 = 한 줄 문장 */
const onePiecePage = (text: string): TextPiece[] => (text ? [piece(text, 72, 800)] : []);

const named = (name: string, message = name): Error => {
  const e = new Error(message);
  e.name = name;
  return e;
};

async function expectCode(p: Promise<unknown>, code: string): Promise<unknown> {
  const { ExtractError } = await core();
  const err = await p.then(
    () => {
      throw new Error(`${code} 오류를 기대했지만 성공했습니다.`);
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ExtractError);
  expect(err).toBeInstanceOf(Error);
  expect((err as { code: string }).code).toBe(code);
  return err;
}

// ---------------------------------------------------------------------------
// 4.1 공통
// ---------------------------------------------------------------------------

describe("4.1 공통", () => {
  it("R-E-01: 코어 모듈이 함수와 클래스를 export한다", async () => {
    const m = await core();
    for (const k of [
      "detectNoteFormat",
      "countChars",
      "piecesToLines",
      "linesToPageText",
      "notePagesToText",
      "decodeTxt",
      "isScanned",
      "extractLecturePagesWith",
      "extractNoteParagraphsWith",
      "ExtractError",
    ] as const) {
      expect(typeof m[k], k).toBe("function");
    }
  });

  it("R-E-01: Node 진입점이 추출 함수와 코어 export를 내보낸다", async () => {
    const n = await nodeEntry();
    const m = await core();
    expect(typeof n.extractLecturePages).toBe("function");
    expect(typeof n.extractNoteParagraphs).toBe("function");
    expect(n.ExtractError).toBe(m.ExtractError);
    expect(n.piecesToLines).toBe(m.piecesToLines);
  });

  it("R-E-01: 브라우저 진입점과 로더 파일이 있다", () => {
    for (const f of [
      "shared/extractPages.browser.ts",
      "shared/pdf/loadPdf.browser.ts",
      "shared/pdf/pdf.worker.entry.ts",
      "shared/pdf/loadPdf.node.ts",
      "shared/pdf/safari-stream-polyfill.ts",
    ]) {
      expect(existsSync(join(ROOT, f)), f).toBe(true);
    }
    const b = src("shared/extractPages.browser.ts");
    expect(b).toMatch(/export\s+\*\s+from\s+["']\.\/extractPages["']/);
    expect(b).toMatch(/export\s+(async\s+)?function\s+extractLecturePages\b|extractLecturePages\s*[=:]/);
    expect(b).toMatch(/export\s+(async\s+)?function\s+extractNoteParagraphs\b|extractNoteParagraphs\s*[=:]/);
  });

  it("R-E-02: 코어 모듈은 pdfjs-dist, node: 모듈, 브라우저 전역을 쓰지 않는다", () => {
    const s = src("shared/extractPages.ts");
    expect(s).not.toMatch(/pdfjs-dist/);
    expect(s).not.toMatch(/from\s+["']node:|import\(\s*["']node:|require\(/);
    expect(s).not.toMatch(/\bwindow\.|\bdocument\.|new\s+Worker\b|\bself\./);
  });

  it("R-E-02·48: 정리본 PDF 제목 줄 판정은 sections.ts의 isHeadingLine을 쓴다", () => {
    expect(src("shared/extractPages.ts")).toMatch(/import\s*\{[^}]*\bisHeadingLine\b[^}]*\}\s*from\s*["']\.\/sections["']/);
  });

  it("R-E-03: 브라우저 진입점과 브라우저 로더는 node: 모듈을 쓰지 않는다", () => {
    for (const f of ["shared/extractPages.browser.ts", "shared/pdf/loadPdf.browser.ts", "shared/pdf/pdf.worker.entry.ts"]) {
      expect(src(f), f).not.toMatch(/["']node:|from\s+["'](fs|path|url|module)["']/);
    }
  });

  it("R-E-04: 같은 입력이면 같은 결과 (Node 로더)", async () => {
    const { extractLecturePages } = await nodeEntry();
    const pdf = makePdf([[{ y: 800, text: "Cardiac output equals heart rate times SV" }]]);
    const a = await extractLecturePages(fileOf("a.pdf", pdf));
    const b = await extractLecturePages(fileOf("a.pdf", pdf));
    expect(b).toEqual(a);
  });

  it("R-E-05: 상수 값", async () => {
    const m = await core();
    expect(m.MIN_PAGE_CHARS).toBe(30);
    expect(m.SCANNED_RATIO).toBe(0.8);
    expect(m.GAP_RATIO).toBe(1.5);
    expect(m.LINE_Y_TOLERANCE).toBe(0.5);
    expect(m.SPACE_GAP_RATIO).toBe(0.25);
  });
});

// ---------------------------------------------------------------------------
// 4.2 형식 판정
// ---------------------------------------------------------------------------

describe("4.2 형식 판정", () => {
  it("R-E-10: 강의록 확장자가 pdf가 아니면 UNSUPPORTED_FORMAT, 로더를 부르지 않는다", async () => {
    const { extractLecturePagesWith } = await core();
    for (const name of ["a.docx", "a.txt", "a.pptx", "강의록"]) {
      const { loader, calls } = fakeLoader([onePiecePage(LONG)]);
      await expectCode(extractLecturePagesWith(loader, fileOf(name, PDF_HEAD)), "UNSUPPORTED_FORMAT");
      expect(calls.open).toBe(0);
    }
  });

  it("R-E-10: 대문자 확장자 .PDF도 받는다", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader } = fakeLoader([onePiecePage(LONG)]);
    const r = await extractLecturePagesWith(loader, fileOf("강의록.PDF", PDF_HEAD));
    expect(r.pages).toHaveLength(1);
  });

  it("R-E-11: detectNoteFormat — 대소문자 무시, 마지막 . 기준", async () => {
    const { detectNoteFormat } = await core();
    expect(detectNoteFormat("정리.docx")).toBe("docx");
    expect(detectNoteFormat("정리.DOCX")).toBe("docx");
    expect(detectNoteFormat("정리.v2.Pdf")).toBe("pdf");
    expect(detectNoteFormat("memo.txt")).toBe("txt");
  });

  it("R-E-11: 지원하지 않거나 확장자가 없으면 UNSUPPORTED_FORMAT", async () => {
    const { detectNoteFormat } = await core();
    for (const name of ["정리.doc", "정리.hwp", "정리.pptx", "README", "끝이점.", ".docx.bak"]) {
      await expectCode(Promise.resolve().then(() => detectNoteFormat(name)), "UNSUPPORTED_FORMAT");
    }
  });

  it("R-E-11: 정리본 함수도 지원하지 않는 형식이면 UNSUPPORTED_FORMAT", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader, calls } = fakeLoader([]);
    await expectCode(extractNoteParagraphsWith(loader, fileOf("정리.hwp", "x")), "UNSUPPORTED_FORMAT");
    expect(calls.open).toBe(0);
  });

  it("R-E-12: %PDF-가 앞 1024바이트 안에 없으면 CORRUPT_FILE, 로더를 부르지 않는다", async () => {
    const { extractLecturePagesWith, extractNoteParagraphsWith } = await core();
    const cases = ["", "hello world", " ".repeat(1020) + "%PDF-1.4"];
    for (const body of cases) {
      const a = fakeLoader([onePiecePage(LONG)]);
      await expectCode(extractLecturePagesWith(a.loader, fileOf("a.pdf", body)), "CORRUPT_FILE");
      expect(a.calls.open).toBe(0);
      const b = fakeLoader([onePiecePage(LONG)]);
      await expectCode(extractNoteParagraphsWith(b.loader, fileOf("a.pdf", body)), "CORRUPT_FILE");
      expect(b.calls.open).toBe(0);
    }
  });

  it("R-E-12: %PDF-가 앞 1024바이트 안(쓰레기 바이트 뒤)에 있으면 연다", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader, calls } = fakeLoader([onePiecePage(LONG)]);
    await extractLecturePagesWith(loader, fileOf("a.pdf", " ".repeat(1000) + "%PDF-1.4"));
    expect(calls.open).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 4.3 조각 → 줄
// ---------------------------------------------------------------------------

describe("4.3 piecesToLines", () => {
  it("R-E-20: 좌표로 다시 정렬하지 않고 받은 순서를 지킨다", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([piece("A", 72, 800), piece("B", 72, 700), piece("C", 300, 790)]);
    expect(lines.map((l) => l.text)).toEqual(["A", "B", "C"]);
  });

  it("R-E-21: hasEOL 뒤에는 y가 같아도 새 줄", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([piece("A", 72, 800, { hasEOL: true }), piece("B", 78, 800)]);
    expect(lines.map((l) => l.text)).toEqual(["A", "B"]);
  });

  it("R-E-21: 빈 조각의 hasEOL도 줄을 끝내고, 빈 조각 자체는 줄을 만들지 않는다", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([piece("A", 72, 800), eol({ y: 780 }), piece("B", 72, 780), eol(), eol()]);
    expect(lines).toEqual([line("A", 800), line("B", 780)]);
  });

  it("R-E-21: y 차이가 0.5×h 이하면 같은 줄(위첨자), 넘으면 새 줄", async () => {
    const { piecesToLines } = await core();
    // h = 12 → 허용 6
    const same = piecesToLines([piece("x", 72, 800), piece("2", 78, 806, { height: 8 })]);
    expect(same.map((l) => l.text)).toEqual(["x2"]);
    const split = piecesToLines([piece("x", 72, 800), piece("2", 78, 806.5, { height: 8 })]);
    expect(split.map((l) => l.text)).toEqual(["x", "2"]);
  });

  it("R-E-21: 높이가 모두 0이면 h=1로 본다", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([piece("a", 72, 800, { height: 0 }), piece("b", 78, 800.4, { height: 0 }), piece("c", 84, 801, { height: 0 })]);
    expect(lines.map((l) => l.text)).toEqual(["ab", "c"]);
  });

  it("R-E-22: 줄 y는 첫 조각의 y, height는 최댓값", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([piece("a", 72, 800, { height: 10 }), piece("b", 78, 803, { height: 14 })]);
    expect(lines).toEqual([line("ab", 800, 14)]);
  });

  it("R-E-23: x 간격이 0.25×h보다 크면 스페이스 하나, 같거나 작으면 그대로", async () => {
    const { piecesToLines } = await core();
    // "Hello" 너비 30 → 끝 x = 102. h=12 → 기준 3
    const at = (x: number) => piecesToLines([piece("Hello", 72, 800), piece("world", x, 800)])[0].text;
    expect(at(102)).toBe("Helloworld");
    expect(at(105)).toBe("Helloworld");
    expect(at(105.5)).toBe("Hello world");
    expect(at(140)).toBe("Hello world");
  });

  it("R-E-23: 앞이 공백으로 끝나거나 뒤가 공백으로 시작하면 스페이스를 더 넣지 않는다", async () => {
    const { piecesToLines } = await core();
    expect(piecesToLines([piece("심박 ", 72, 800), piece("출량", 200, 800)])[0].text).toBe("심박 출량");
    expect(piecesToLines([piece("심박", 72, 800), piece(" 출량", 200, 800)])[0].text).toBe("심박 출량");
    // pdf.js가 주는 높이 0 공백 조각
    expect(
      piecesToLines([piece("심박출량은", 72, 800), piece(" ", 132, 800, { height: 0 }), piece("심박수와", 144, 800)])[0].text,
    ).toBe("심박출량은 심박수와");
  });

  it("R-E-24: 조각 안 \\r, \\n은 스페이스로", async () => {
    const { piecesToLines } = await core();
    expect(piecesToLines([piece("a\r\nb\nc", 72, 800)])[0].text).toBe("a  b c");
  });

  it("R-E-25: 줄 앞뒤 공백 제거, 공백뿐인 줄은 뺀다", async () => {
    const { piecesToLines } = await core();
    const lines = piecesToLines([
      piece("  앞뒤  ", 72, 800, { hasEOL: true }),
      piece("   ", 72, 780, { hasEOL: true }),
      piece("　", 72, 760, { hasEOL: true }),
      piece("끝", 72, 740),
    ]);
    expect(lines).toEqual([line("앞뒤", 800), line("끝", 740)]);
  });

  it("R-E-26: linesToPageText는 \\n으로 잇고, 줄이 없으면 빈 문자열", async () => {
    const { linesToPageText } = await core();
    expect(linesToPageText([line("a", 800), line("b", 700)])).toBe("a\nb");
    expect(linesToPageText([])).toBe("");
  });

  it("R-E-31 연계: 실제 pdf.js 모양의 한글 조각 → 한 줄", async () => {
    const { piecesToLines, linesToPageText } = await core();
    const ps = [
      piece("심박출량은", 72, 800, { width: 60 }),
      piece(" ", 132, 800, { width: 12, height: 0 }),
      piece("곱이다", 144, 800, { width: 36 }),
      eol({ x: 72, y: 780 }),
      piece("mixed", 72, 780, { width: 32 }),
    ];
    expect(linesToPageText(piecesToLines(ps))).toBe("심박출량은 곱이다\nmixed");
  });
});

describe("3절 글자 수와 스캔본 판정", () => {
  it("countChars: 공백 제외 코드 포인트 수", async () => {
    const { countChars } = await core();
    expect(countChars("가 나\n다\t")).toBe(3);
    expect(countChars("😀a")).toBe(2);
    expect(countChars(" 　﻿")).toBe(0);
    expect(countChars(LONG)).toBe(30);
    expect(countChars(SHORT)).toBe(29);
  });

  it("R-E-33: isScanned — 80% 이상이면 참", async () => {
    const { isScanned } = await core();
    expect(isScanned(4, 5)).toBe(true);
    expect(isScanned(3, 5)).toBe(false);
    expect(isScanned(8, 10)).toBe(true);
    expect(isScanned(7, 10)).toBe(false);
    expect(isScanned(1, 1)).toBe(true);
    expect(isScanned(0, 1)).toBe(false);
  });

  it("R-E-34: isScanned(_, 0)은 거짓", async () => {
    const { isScanned } = await core();
    expect(isScanned(0, 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4.4 강의록 PDF (가짜 로더)
// ---------------------------------------------------------------------------

describe("4.4 강의록 PDF", () => {
  it("R-E-30·31·32: 모든 쪽을 1부터, 30자 미만 쪽은 unreadablePages에 (쪽은 빼지 않음)", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader } = fakeLoader([
      [piece(LONG, 72, 800, { hasEOL: true }), piece("둘째 줄", 72, 780)],
      onePiecePage(SHORT),
      onePiecePage(""),
      onePiecePage(LONG),
      onePiecePage(LONG),
    ]);
    const r = await extractLecturePagesWith(loader, fileOf("강의록.pdf", PDF_HEAD));
    expect(r.pages).toEqual([
      { page: 1, text: `${LONG}\n둘째 줄` },
      { page: 2, text: SHORT },
      { page: 3, text: "" },
      { page: 4, text: LONG },
      { page: 5, text: LONG },
    ]);
    expect(r.unreadablePages).toEqual([2, 3]);
  });

  it("R-E-30: 결과 객체에 pages, unreadablePages 외 필드가 없다 (R-E-36 hasFigure 없음)", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader } = fakeLoader([onePiecePage(LONG)]);
    const r = await extractLecturePagesWith(loader, fileOf("a.pdf", PDF_HEAD));
    expect(Object.keys(r).sort()).toEqual(["pages", "unreadablePages"]);
    expect(Object.keys(r.pages[0]).sort()).toEqual(["page", "text"]);
  });

  it("R-E-33: 읽을 수 없는 쪽이 80% 이상이면 SCANNED_PDF", async () => {
    const { extractLecturePagesWith } = await core();
    const scanned = fakeLoader([onePiecePage(LONG), onePiecePage(""), onePiecePage(""), onePiecePage(SHORT), onePiecePage("")]);
    await expectCode(extractLecturePagesWith(scanned.loader, fileOf("a.pdf", PDF_HEAD)), "SCANNED_PDF");
    const ok = fakeLoader([onePiecePage(LONG), onePiecePage(LONG), onePiecePage(""), onePiecePage(""), onePiecePage("")]);
    const r = await extractLecturePagesWith(ok.loader, fileOf("a.pdf", PDF_HEAD));
    expect(r.unreadablePages).toEqual([3, 4, 5]);
  });

  it("R-E-34: 0쪽이면 CORRUPT_FILE", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader } = fakeLoader([]);
    await expectCode(extractLecturePagesWith(loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
  });

  it("R-E-35: onProgress를 1..N 순서로 한 번씩", async () => {
    const { extractLecturePagesWith } = await core();
    const { loader } = fakeLoader([onePiecePage(LONG), onePiecePage(LONG), onePiecePage(LONG)]);
    const seen: [number, number][] = [];
    await extractLecturePagesWith(loader, fileOf("a.pdf", PDF_HEAD), { onProgress: (d, t) => seen.push([d, t]) });
    expect(seen).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });
});

// ---------------------------------------------------------------------------
// 4.5 정리본 PDF
// ---------------------------------------------------------------------------

describe("4.5 notePagesToText", () => {
  it("R-E-41: 쪽 사이는 빈 줄, 줄 없는 쪽은 건너뛴다", async () => {
    const { notePagesToText } = await core();
    expect(notePagesToText([[line("a", 800)], [], [line("b", 800)]])).toBe("a\n\nb");
    expect(notePagesToText([])).toBe("");
  });

  it("R-E-42·43: 평소 간격(하위 중앙값)의 1.5배보다 크면 빈 줄", async () => {
    const { notePagesToText } = await core();
    // 간격 14, 14, 40 → 평소 14 → 기준 21
    expect(notePagesToText([[line("a", 800), line("b", 786), line("c", 772), line("d", 732)]])).toBe("a\nb\nc\n\nd");
  });

  it("R-E-43: 정확히 1.5배는 나누지 않는다", async () => {
    const { notePagesToText } = await core();
    // 간격 14, 14, 21
    expect(notePagesToText([[line("a", 800), line("b", 786), line("c", 772), line("d", 751)]])).toBe("a\nb\nc\nd");
  });

  it("R-E-42: 간격이 2개면 하위 중앙값(작은 값)을 쓴다", async () => {
    const { notePagesToText } = await core();
    // 간격 14, 40 → 하위 중앙값 14
    expect(notePagesToText([[line("a", 800), line("b", 786), line("c", 746)]])).toBe("a\nb\n\nc");
  });

  it("R-E-42: 양수 간격이 2개 미만인 쪽은 간격으로 나누지 않는다", async () => {
    const { notePagesToText } = await core();
    expect(notePagesToText([[line("a", 800), line("b", 500)]])).toBe("a\nb");
  });

  it("R-E-44: 줄이 위로 올라가면(다음 단) 빈 줄", async () => {
    const { notePagesToText } = await core();
    // 왼쪽 단 800, 786 → 오른쪽 단 800, 786
    expect(notePagesToText([[line("L1", 800), line("L2", 786), line("R1", 800), line("R2", 786)]])).toBe("L1\nL2\n\nR1\nR2");
  });

  it("R-E-44·45: 위로 0.5×h 이하로 올라가면 같은 문단", async () => {
    const { notePagesToText } = await core();
    expect(notePagesToText([[line("a", 800), line("b", 805)]])).toBe("a\nb");
  });

  // R-E-48 (2026-12-10 추가). 정리본 형식만 흉내 낸 더미 글자. 평소 줄 간격 14
  it("R-E-48: 평소 간격으로 붙은 쪽 중간 제목 줄은 앞뒤 빈 줄로 혼자 한 문단", async () => {
    const { notePagesToText } = await core();
    const page = [line("가가", 800), line("나나", 786), line("II. 가나", 772), line("다다", 758), line("라라", 744)];
    expect(notePagesToText([page])).toBe("가가\n나나\n\nII. 가나\n\n다다\n라라");
  });

  it("R-E-48: 쪽 첫 줄·마지막 줄이 제목 줄이면 빈 줄이 겹치지 않는다", async () => {
    const { notePagesToText } = await core();
    const p1 = [line("I. 가", 800), line("가가", 786), line("나나", 772), line("II. 나", 758)];
    const p2 = [line("1. 다", 800), line("다다", 786)];
    expect(notePagesToText([p1, p2])).toBe("I. 가\n\n가가\n나나\n\nII. 나\n\n1. 다\n\n다다");
  });

  it("R-E-48: 큰 간격(R-E-43)과 겹쳐도 빈 줄은 하나", async () => {
    const { notePagesToText } = await core();
    // 간격 14, 14, 40, 14 → 평소 14
    const page = [line("가가", 800), line("나나", 786), line("다다", 772), line("II. 가", 732), line("라라", 718)];
    expect(notePagesToText([page])).toBe("가가\n나나\n다다\n\nII. 가\n\n라라");
  });

  it("R-E-48: 제목 줄 두 개가 연달아 있으면 각각 한 문단", async () => {
    const { notePagesToText } = await core();
    const page = [line("I. 가", 800), line("1. 나", 786), line("가가", 772), line("나나", 758)];
    expect(notePagesToText([page])).toBe("I. 가\n\n1. 나\n\n가가\n나나");
  });

  it("R-E-48: 1) 소제목 줄과 가. 줄도 끊는다", async () => {
    const { notePagesToText } = await core();
    const page = [line("가가", 800), line("1) 용어 설명", 786), line("나나", 772), line("가. 가나", 758), line("다다", 744)];
    expect(notePagesToText([page])).toBe("가가\n\n1) 용어 설명\n\n나나\n\n가. 가나\n\n다다");
  });

  it("R-E-48: 후보가 아닌 줄(소수, 41자, 마침표 끝, ①·-·>)은 끊지 않는다", async () => {
    const { notePagesToText } = await core();
    const texts = ["가가", "1.5배 증가", "2. " + "가".repeat(38), "1. 끝난다.", "① 가", "- 가", "> 가", "나나"];
    const page = texts.map((t, i) => line(t, 800 - 14 * i));
    expect(notePagesToText([page])).toBe(texts.join("\n"));
  });

  it("R-E-48: 평소 간격이 없는 쪽(간격 1개)에서도 적용", async () => {
    const { notePagesToText } = await core();
    expect(notePagesToText([[line("가가", 800), line("II. 가", 500)]])).toBe("가가\n\nII. 가");
  });

  it("R-E-40·48: extractNoteParagraphsWith 결과에서 쪽 중간 제목 줄이 혼자 한 문단", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([
      [
        piece(LONG, 72, 800, { hasEOL: true }),
        piece("II. 가나", 72, 786, { hasEOL: true }),
        piece(LONG, 72, 772, { hasEOL: true }),
        piece("다다", 72, 758),
      ],
    ]);
    const ps = await extractNoteParagraphsWith(loader, fileOf("정리.pdf", PDF_HEAD));
    expect(ps.map((p) => p.text)).toEqual([LONG, "II. 가나", `${LONG}\n다다`]);
    expect(ps.map((p) => p.id)).toEqual(["p001", "p002", "p003"]);
  });

  it("R-E-48 연동: 같은 정리본의 Word식 문단과 PDF식 줄이 같은 outline을 낸다", async () => {
    const { notePagesToText } = await core();
    // 대제목 I~III, 중제목 1. (대제목마다 1부터), 소제목 1) + 설명, 그 아래 ①·-·>. 본문은 더미 글자
    const body = "가".repeat(30);
    const doc = [
      "I. 가가",
      "1. 나나",
      "1) 다다 " + "라".repeat(45),
      "① 마마",
      "- 바바",
      "2. 사사",
      body,
      "II. 아아",
      "1. 자자",
      "> 차차",
      body,
      "2. 카카",
      body,
      "III. 타타",
      "1. 파파",
      body,
      "2. 하하",
      body,
    ];
    // Word: 줄마다 한 문단
    const word = splitSections(splitTextOutline(doc.join("\n\n")));
    // PDF: 같은 줄을 평소 간격 14로 붙여 두 쪽에 나눠 담음 (쪽 경계는 II 중간)
    const toPage = (ts: string[]) => ts.map((t, i) => line(t, 800 - 14 * i));
    const pdf = splitSections(splitTextOutline(notePagesToText([toPage(doc.slice(0, 9)), toPage(doc.slice(9))])));
    expect(word.outline.map((o) => o.title)).toEqual(["I. 가가", "II. 아아", "III. 타타"]);
    expect(pdf.outline).toEqual(word.outline);
  });

  it("R-E-40·41: 문단이 쪽을 넘지 않는다", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([
      [piece(LONG, 72, 800, { hasEOL: true }), piece("쪽 끝 문장", 72, 786)],
      [piece("다음 쪽 이어지는 문장", 72, 800, { hasEOL: true }), piece(LONG, 72, 786)],
    ]);
    const ps = await extractNoteParagraphsWith(loader, fileOf("정리.pdf", PDF_HEAD));
    expect(ps.map((p) => p.text)).toEqual([`${LONG}\n쪽 끝 문장`, `다음 쪽 이어지는 문장\n${LONG}`]);
    expect(ps.map((p) => p.id)).toEqual(["p001", "p002"]);
    expect(ps.every((p) => p.outlineLevel === null && p.isEmpty === false)).toBe(true);
  });

  it("R-E-40: 결과는 splitTextOutline(notePagesToText(줄))과 같다", async () => {
    const { extractNoteParagraphsWith, notePagesToText, piecesToLines } = await core();
    const pages = [
      [piece(LONG, 72, 800, { hasEOL: true }), piece("b", 72, 786, { hasEOL: true }), piece("c", 72, 772, { hasEOL: true }), piece("d", 72, 700)],
      [piece(LONG, 72, 800)],
    ];
    const { loader } = fakeLoader(pages);
    const ps = await extractNoteParagraphsWith(loader, fileOf("정리.pdf", PDF_HEAD));
    expect(ps).toEqual(splitTextOutline(notePagesToText(pages.map((p) => piecesToLines(p)))));
    expect(ps.map((p) => p.text)).toEqual([`${LONG}\nb\nc`, "d", LONG]);
  });

  it("R-E-46: 정리본 PDF도 80% 이상이면 SCANNED_PDF, 0쪽이면 CORRUPT_FILE", async () => {
    const { extractNoteParagraphsWith } = await core();
    const s = fakeLoader([onePiecePage(""), onePiecePage(SHORT), onePiecePage(""), onePiecePage(""), onePiecePage(LONG)]);
    await expectCode(extractNoteParagraphsWith(s.loader, fileOf("정리.pdf", PDF_HEAD)), "SCANNED_PDF");
    const z = fakeLoader([]);
    await expectCode(extractNoteParagraphsWith(z.loader, fileOf("정리.pdf", PDF_HEAD)), "CORRUPT_FILE");
  });

  it("R-E-46: 스캔본이 아니면 짧은 쪽 텍스트도 쓴다", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([onePiecePage(LONG), onePiecePage("짧음"), onePiecePage(LONG)]);
    const ps = await extractNoteParagraphsWith(loader, fileOf("정리.pdf", PDF_HEAD));
    expect(ps.map((p) => p.text)).toEqual([LONG, "짧음", LONG]);
  });

  it("R-E-47: onProgress", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([onePiecePage(LONG), onePiecePage(LONG)]);
    const seen: [number, number][] = [];
    await extractNoteParagraphsWith(loader, fileOf("정리.pdf", PDF_HEAD), { onProgress: (d, t) => seen.push([d, t]) });
    expect(seen).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});

// ---------------------------------------------------------------------------
// 4.6 txt
// ---------------------------------------------------------------------------

describe("4.6 txt", () => {
  const utf8 = (s: string) => new TextEncoder().encode(s);
  const withBom = (b: Uint8Array) => new Uint8Array([0xef, 0xbb, 0xbf, ...b]);
  // EUC-KR: 가 B0A1, 나 B3AA, 다 B4D9, 공백 20, 줄바꿈 0A
  const EUCKR_GANADA = new Uint8Array([0xb0, 0xa1, 0xb3, 0xaa, 0x20, 0xb4, 0xd9]);

  it("R-E-51: BOM을 지운다", async () => {
    const { decodeTxt } = await core();
    const out = decodeTxt(withBom(utf8("심박출량")));
    expect(out).toBe("심박출량");
    expect(out.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("R-E-52: UTF-8 한글", async () => {
    const { decodeTxt } = await core();
    expect(decodeTxt(utf8("가나 다\r\n라"))).toBe("가나 다\r\n라");
  });

  it("R-E-53: UTF-8로 깨지면 EUC-KR로 다시 읽는다", async () => {
    const { decodeTxt } = await core();
    expect(decodeTxt(EUCKR_GANADA)).toBe("가나 다");
  });

  it("R-E-50: txt → splitTextOutline 결과", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader, calls } = fakeLoader([]);
    const text = "첫 문단 첫 줄\n첫 문단 둘째 줄\r\n\r\n둘째 문단";
    const ps = await extractNoteParagraphsWith(loader, fileOf("메모.txt", withBom(utf8(text))));
    expect(ps).toEqual(splitTextOutline(text));
    expect(ps.map((p) => p.id)).toEqual(["p001", "p002"]);
    expect(calls.open).toBe(0);
  });

  it("R-E-50·53: EUC-KR txt 정리본", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([]);
    const bytes = new Uint8Array([...EUCKR_GANADA, 0x0a, 0x0a, ...EUCKR_GANADA]);
    const ps = await extractNoteParagraphsWith(loader, fileOf("메모.TXT", bytes));
    expect(ps.map((p) => p.text)).toEqual(["가나 다", "가나 다"]);
  });

  it("R-E-54: 빈 txt, 공백뿐인 txt, BOM만 있는 txt는 빈 배열", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([]);
    for (const b of [new Uint8Array(), utf8(" \n\n\t "), withBom(new Uint8Array())]) {
      expect(await extractNoteParagraphsWith(loader, fileOf("빈.txt", b))).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// 4.7 docx
// ---------------------------------------------------------------------------

describe("4.7 docx", () => {
  it("R-E-60: splitDocxOutline 결과를 그대로", async () => {
    const { extractNoteParagraphsWith } = await core();
    const bytes = await makeFixtureDocx();
    const { loader, calls } = fakeLoader([]);
    const ps = await extractNoteParagraphsWith(loader, fileOf("정리.docx", bytes));
    expect(ps).toEqual(await splitDocxOutline(bytes.slice().buffer as ArrayBuffer));
    expect(ps.length).toBeGreaterThan(0);
    expect(calls.open).toBe(0);
  });

  it("R-E-61: zip이 아닌 .docx는 CORRUPT_FILE, 원래 오류는 cause에", async () => {
    const { extractNoteParagraphsWith } = await core();
    const { loader } = fakeLoader([]);
    const err = await expectCode(extractNoteParagraphsWith(loader, fileOf("정리.docx", PDF_HEAD + "not a zip")), "CORRUPT_FILE");
    expect((err as Error & { cause?: unknown }).cause).toBeInstanceOf(Error);
  });
});

// ---------------------------------------------------------------------------
// 4.8 오류와 정리 (가짜 로더)
// ---------------------------------------------------------------------------

describe("4.8 오류와 정리", () => {
  it("R-E-70: ExtractError는 Error이고 code와 message를 가진다", async () => {
    const { ExtractError } = await core();
    const cause = new Error("원인");
    const e = new ExtractError("CORRUPT_FILE", "설명", { cause });
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("CORRUPT_FILE");
    expect(e.message).toBe("설명");
    expect((e as Error & { cause?: unknown }).cause).toBe(cause);
  });

  it("R-E-71: PasswordException → ENCRYPTED_PDF (강의록·정리본)", async () => {
    const { extractLecturePagesWith, extractNoteParagraphsWith } = await core();
    const a = fakeLoader([], { openError: named("PasswordException", "No password given") });
    await expectCode(extractLecturePagesWith(a.loader, fileOf("a.pdf", PDF_HEAD)), "ENCRYPTED_PDF");
    const b = fakeLoader([], { openError: named("PasswordException") });
    await expectCode(extractNoteParagraphsWith(b.loader, fileOf("a.pdf", PDF_HEAD)), "ENCRYPTED_PDF");
  });

  it("R-E-72: 그 밖의 열기 오류 → CORRUPT_FILE, cause 유지", async () => {
    const { extractLecturePagesWith } = await core();
    for (const openError of [named("InvalidPDFException"), named("FormatError"), new TypeError("x"), "문자열 오류"]) {
      const { loader } = fakeLoader([], { openError });
      const err = await expectCode(extractLecturePagesWith(loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
      expect((err as Error & { cause?: unknown }).cause).toBe(openError);
    }
  });

  it("R-E-72·73: getPageItems 실패 → CORRUPT_FILE, destroy 한 번", async () => {
    const { extractLecturePagesWith, extractNoteParagraphsWith } = await core();
    const a = fakeLoader([onePiecePage(LONG), onePiecePage(LONG)], { pageError: 2 });
    await expectCode(extractLecturePagesWith(a.loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
    expect(a.calls.destroy).toBe(1);
    const b = fakeLoader([onePiecePage(LONG)], { pageError: 1 });
    await expectCode(extractNoteParagraphsWith(b.loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
    expect(b.calls.destroy).toBe(1);
  });

  it("R-E-73: 성공·스캔본에서도 destroy 정확히 한 번, 열기 실패면 0번", async () => {
    const { extractLecturePagesWith, extractNoteParagraphsWith } = await core();
    const ok = fakeLoader([onePiecePage(LONG)]);
    await extractLecturePagesWith(ok.loader, fileOf("a.pdf", PDF_HEAD));
    expect(ok.calls.destroy).toBe(1);
    const note = fakeLoader([onePiecePage(LONG)]);
    await extractNoteParagraphsWith(note.loader, fileOf("a.pdf", PDF_HEAD));
    expect(note.calls.destroy).toBe(1);
    const sc = fakeLoader([onePiecePage("")]);
    await expectCode(extractLecturePagesWith(sc.loader, fileOf("a.pdf", PDF_HEAD)), "SCANNED_PDF");
    expect(sc.calls.destroy).toBe(1);
    const zero = fakeLoader([]);
    await expectCode(extractLecturePagesWith(zero.loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
    expect(zero.calls.destroy).toBe(1);
    const fail = fakeLoader([], { openError: named("InvalidPDFException") });
    await expectCode(extractLecturePagesWith(fail.loader, fileOf("a.pdf", PDF_HEAD)), "CORRUPT_FILE");
    expect(fail.calls.destroy).toBe(0);
  });

  it("R-E-73: destroy 실패는 결과나 원래 오류를 바꾸지 않는다", async () => {
    const { extractLecturePagesWith } = await core();
    const ok = fakeLoader([onePiecePage(LONG)], { destroyError: true });
    const r = await extractLecturePagesWith(ok.loader, fileOf("a.pdf", PDF_HEAD));
    expect(r.pages).toHaveLength(1);
    const sc = fakeLoader([onePiecePage("")], { destroyError: true });
    await expectCode(extractLecturePagesWith(sc.loader, fileOf("a.pdf", PDF_HEAD)), "SCANNED_PDF");
  });
});

// ---------------------------------------------------------------------------
// 4.9 Safari 폴리필
// ---------------------------------------------------------------------------

/** getReader만 있는 가짜 스트림. 호출 기록을 남긴다. */
function makeFakeStreamClass() {
  const log: string[] = [];
  class FakeStream {
    constructor(
      private chunks: unknown[],
      private failAt = -1,
    ) {}
    getReader() {
      let i = 0;
      return {
        read: async () => {
          if (i === this.failAt) throw new Error("read failed");
          return i < this.chunks.length ? { done: false, value: this.chunks[i++] } : { done: true, value: undefined };
        },
        releaseLock: () => log.push("release"),
        cancel: async (reason?: unknown) => {
          log.push(`cancel:${String(reason)}`);
        },
      };
    }
  }
  return { FakeStream, log };
}

describe("4.9 Safari 폴리필", () => {
  it("R-E-80: 머리 주석", () => {
    const head = src("shared/pdf/safari-stream-polyfill.ts").split("\n").slice(0, 10).join("\n");
    expect(head).toContain("C(이유경)의 검증된 방식을 참고해 새로 작성, C 리뷰 필요");
  });

  it("R-E-81: import해도 Node의 ReadableStream은 바뀌지 않는다", async () => {
    const before = (ReadableStream.prototype as unknown as Record<symbol, unknown>)[Symbol.asyncIterator];
    const m = await polyfill();
    expect(typeof m.installStreamAsyncIterator).toBe("function");
    expect((ReadableStream.prototype as unknown as Record<symbol, unknown>)[Symbol.asyncIterator]).toBe(before);
  });

  it("R-E-82: 이미 있으면 false, 바꾸지 않는다", async () => {
    const { installStreamAsyncIterator } = await polyfill();
    const existing = function () {};
    const proto = { [Symbol.asyncIterator]: existing };
    expect(installStreamAsyncIterator(proto)).toBe(false);
    expect(proto[Symbol.asyncIterator]).toBe(existing);
    expect("values" in proto).toBe(false);
  });

  it("R-E-83: 없으면 true, for await로 끝까지 읽고 releaseLock", async () => {
    const { installStreamAsyncIterator } = await polyfill();
    const { FakeStream, log } = makeFakeStreamClass();
    expect(installStreamAsyncIterator(FakeStream.prototype)).toBe(true);
    const proto = FakeStream.prototype as unknown as Record<string | symbol, unknown>;
    expect(proto[Symbol.asyncIterator]).toBe(proto.values);
    const got: unknown[] = [];
    for await (const c of new FakeStream(["a", "b"]) as unknown as AsyncIterable<unknown>) got.push(c);
    expect(got).toEqual(["a", "b"]);
    expect(log).toEqual(["release"]);
    // 두 번째 설치는 false
    expect(installStreamAsyncIterator(FakeStream.prototype)).toBe(false);
  });

  it("R-E-83 (b): read 실패면 releaseLock 후 다시 던진다", async () => {
    const { installStreamAsyncIterator } = await polyfill();
    const { FakeStream, log } = makeFakeStreamClass();
    installStreamAsyncIterator(FakeStream.prototype);
    const run = async () => {
      for await (const _ of new FakeStream(["a", "b"], 1) as unknown as AsyncIterable<unknown>) void _;
    };
    await expect(run()).rejects.toThrow("read failed");
    expect(log).toEqual(["release"]);
  });

  it("R-E-83 (c): 중간에 break하면 cancel 후 releaseLock", async () => {
    const { installStreamAsyncIterator } = await polyfill();
    const { FakeStream, log } = makeFakeStreamClass();
    installStreamAsyncIterator(FakeStream.prototype);
    for await (const _ of new FakeStream(["a", "b", "c"]) as unknown as AsyncIterable<unknown>) {
      void _;
      break;
    }
    expect(log).toEqual(["cancel:undefined", "release"]);
  });

  it("R-E-83 (c)(d): preventCancel이면 cancel하지 않고, return은 { done: true, value }", async () => {
    const { installStreamAsyncIterator } = await polyfill();
    const { FakeStream, log } = makeFakeStreamClass();
    installStreamAsyncIterator(FakeStream.prototype);
    type It = AsyncIterator<unknown> & AsyncIterable<unknown> & { return(v?: unknown): Promise<IteratorResult<unknown>> };
    const values = (s: object, o?: object) => (s as { values(o?: object): It }).values(o);

    const it1 = values(new FakeStream(["a"]), { preventCancel: true });
    expect(it1[Symbol.asyncIterator]()).toBe(it1);
    expect(await it1.next()).toEqual({ done: false, value: "a" });
    expect(await it1.return("v")).toEqual({ done: true, value: "v" });
    expect(log).toEqual(["release"]);

    log.length = 0;
    const it2 = values(new FakeStream(["a"]));
    expect(await it2.return("r")).toEqual({ done: true, value: "r" });
    expect(log).toEqual(["cancel:r", "release"]);
  });

  it("R-E-84: 브라우저 로더와 워커 진입 파일은 폴리필을 가장 먼저 import한다", () => {
    for (const f of ["shared/pdf/loadPdf.browser.ts", "shared/pdf/pdf.worker.entry.ts"]) {
      const s = src(f);
      const firstImport = /^\s*import\s+(?:[^"']*from\s+)?["']([^"']+)["']/m.exec(s);
      expect(firstImport?.[1], f).toMatch(/safari-stream-polyfill/);
      const polyAt = s.indexOf(firstImport![0]);
      const pdfjsAt = s.indexOf("pdfjs-dist");
      expect(pdfjsAt, f).toBeGreaterThan(polyAt);
    }
    expect(src("shared/pdf/pdf.worker.entry.ts")).toMatch(/pdfjs-dist\/build\/pdf\.worker\.mjs/);
  });
});

// ---------------------------------------------------------------------------
// 4.10 pdfjs 로더 (Node 통합, 코드로 만든 PDF)
// ---------------------------------------------------------------------------

describe("4.10 pdfjs 로더", () => {
  afterEach(() => vi.restoreAllMocks());

  it("R-E-90·92: Node 로더로 영문 강의록 — 쪽 번호, 줄, 읽을 수 없는 쪽", async () => {
    const { extractLecturePages } = await nodeEntry();
    const pdf = makePdf([
      [
        { y: 800, text: "Cardiac output equals heart rate" },
        { y: 786, text: "times stroke volume (SV)." },
      ],
      [{ y: 800, text: "Hi" }],
      [{ y: 800, text: "Mean arterial pressure is CO times TPR" }],
      [{ y: 800, text: "Preload is end-diastolic volume of the ventricle" }],
    ]);
    const r = await extractLecturePages(fileOf("lecture.pdf", pdf));
    expect(r.pages).toEqual([
      { page: 1, text: "Cardiac output equals heart rate\ntimes stroke volume (SV)." },
      { page: 2, text: "Hi" },
      { page: 3, text: "Mean arterial pressure is CO times TPR" },
      { page: 4, text: "Preload is end-diastolic volume of the ventricle" },
    ]);
    expect(r.unreadablePages).toEqual([2]);
  });

  it("R-E-90: Node 로더가 cmaps를 읽어 한글을 꺼낸다 (UniKS-UCS2-H)", async () => {
    const { extractLecturePages } = await nodeEntry();
    const pdf = makePdf([
      [
        { y: 800, text: "심박출량은 심박수와 1회 박출량의 곱이다", korean: true },
        { y: 780, text: "평균 동맥압은 심박출량과 총말초저항의 곱이다", korean: true },
      ],
    ]);
    const r = await extractLecturePages(fileOf("강의록.pdf", pdf));
    expect(r.pages[0].text).toBe("심박출량은 심박수와 1회 박출량의 곱이다\n평균 동맥압은 심박출량과 총말초저항의 곱이다");
    expect(r.unreadablePages).toEqual([]);
  });

  it("R-E-90·40: Node 로더로 정리본 PDF — 큰 간격과 쪽 경계에서 문단", async () => {
    const { extractNoteParagraphs } = await nodeEntry();
    const pdf = makePdf([
      [
        { y: 800, text: "1. Cardiac physiology overview" },
        { y: 786, text: "Cardiac output equals HR times SV" },
        { y: 772, text: "and depends on preload and afterload" },
        { y: 720, text: "Starling law links stretch and force" },
      ],
      [{ y: 800, text: "2. Blood pressure regulation basics" }],
    ]);
    const ps = await extractNoteParagraphs(fileOf("note.pdf", pdf));
    // R-E-48: 첫 줄 "1. Cardiac physiology overview"는 제목 줄이라 혼자 한 문단
    expect(ps.map((p) => p.text)).toEqual([
      "1. Cardiac physiology overview",
      "Cardiac output equals HR times SV\nand depends on preload and afterload",
      "Starling law links stretch and force",
      "2. Blood pressure regulation basics",
    ]);
    expect(ps.map((p) => p.id)).toEqual(["p001", "p002", "p003", "p004"]);
  });

  it("R-E-33 (통합): 거의 빈 PDF → SCANNED_PDF", async () => {
    const { extractLecturePages } = await nodeEntry();
    const pages: PdfPageSpec[] = [[{ y: 800, text: "p1" }], [], [{ y: 800, text: "p3" }], [], [{ y: 800, text: "Long enough text on the last page here" }]];
    await expectCode(extractLecturePages(fileOf("scan.pdf", makePdf(pages))), "SCANNED_PDF");
  });

  it("R-E-12·72 (통합): PDF가 아닌 파일, 잘린 PDF → CORRUPT_FILE", async () => {
    const { extractLecturePages } = await nodeEntry();
    await expectCode(extractLecturePages(fileOf("fake.pdf", "PK\x03\x04 not a pdf")), "CORRUPT_FILE");
    const full = makePdf([[{ y: 800, text: "Cardiac output equals heart rate times SV" }]]);
    await expectCode(extractLecturePages(fileOf("cut.pdf", full.slice(0, 60))), "CORRUPT_FILE");
  });

  it("R-E-90: 소스가 legacy 빌드와 cMapPacked를 쓴다", () => {
    const s = src("shared/pdf/loadPdf.node.ts");
    expect(s).toMatch(/pdfjs-dist\/legacy\/build\/pdf\.mjs/);
    expect(s).toMatch(/cMapPacked:\s*true/);
    expect(s).toMatch(/cmaps/);
  });

  it("R-E-91: 브라우저 로더는 일반 빌드, /cmaps/, workerPort, public 워커 없음", () => {
    const s = src("shared/pdf/loadPdf.browser.ts");
    expect(s).toMatch(/["']pdfjs-dist["']/);
    expect(s).not.toMatch(/pdfjs-dist\/legacy/);
    expect(s).toMatch(/cMapUrl:\s*["']\/cmaps\/["']/);
    expect(s).toMatch(/cMapPacked:\s*true/);
    expect(s).toMatch(/workerPort/);
    expect(s).toMatch(/new\s+Worker\(\s*new\s+URL\(\s*["']\.\/pdf\.worker\.entry\.ts["']\s*,\s*import\.meta\.url\s*\)/);
    expect(s).not.toMatch(/workerSrc/);
  });

  it("R-E-93: Node 로더는 pdfjs 경고를 출력하지 않는다", async () => {
    const { extractLecturePages } = await nodeEntry();
    const out: string[] = [];
    const rec = (...a: unknown[]) => void out.push(a.map(String).join(" "));
    vi.spyOn(console, "log").mockImplementation(rec);
    vi.spyOn(console, "warn").mockImplementation(rec);
    // 잘린 PDF는 pdf.js가 "Indexing all PDF objects" 같은 경고를 내는 경우
    const full = makePdf([[{ y: 800, text: "Cardiac output equals heart rate times SV" }]]);
    await extractLecturePages(fileOf("a.pdf", full.slice(0, full.length - 30))).catch(() => undefined);
    await extractLecturePages(fileOf("b.pdf", makePdf([[{ y: 800, text: "심박출량은 심박수와 1회 박출량의 곱이다 그리고 평균 동맥압은 심박출량과 총말초저항의 곱", korean: true }]])));
    expect(out.filter((l) => /Warning|warn/i.test(l))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 4.11 cmaps 복사와 공동 파일
// ---------------------------------------------------------------------------

describe("4.11 cmaps 복사와 공동 파일", () => {
  const SCRIPT = join(ROOT, "scripts/copy-pdfjs-assets.mjs");
  const cmapsSrc = (): string => join(dirname(createRequire(join(ROOT, "package.json")).resolve("pdfjs-dist/package.json")), "cmaps");

  it("R-E-95: 대상 폴더를 지우고 cmaps를 모두 복사한다 (다시 실행해도 같음)", () => {
    const out = mkdtempSync(join(tmpdir(), "cmaps-"));
    try {
      writeFileSync(join(out, "stale.bcmap"), "old");
      execFileSync(process.execPath, [SCRIPT, out], { cwd: ROOT, stdio: "pipe" });
      const expected = readdirSync(cmapsSrc()).sort();
      expect(readdirSync(out).sort()).toEqual(expected);
      expect(expected).toContain("KSC-H.bcmap");
      expect(expected).toContain("UniKS-UCS2-H.bcmap");
      expect(readFileSync(join(out, "KSC-H.bcmap"))).toEqual(readFileSync(join(cmapsSrc(), "KSC-H.bcmap")));
      execFileSync(process.execPath, [SCRIPT, out], { cwd: ROOT, stdio: "pipe" });
      expect(readdirSync(out).sort()).toEqual(expected);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("R-E-96: pdfjs-dist를 찾을 수 없으면 0이 아닌 종료 코드", () => {
    const dir = mkdtempSync(join(tmpdir(), "copy-script-"));
    try {
      expect(existsSync(SCRIPT)).toBe(true);
      const lone = join(dir, "copy-pdfjs-assets.mjs");
      copyFileSync(SCRIPT, lone);
      const r = spawnSync(process.execPath, [lone, join(dir, "out")], { cwd: dir, encoding: "utf8" });
      expect(r.status).not.toBe(0);
      expect(r.status).not.toBeNull();
      expect((r.stderr + r.stdout).trim().length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("R-E-97: package.json — pdfjs-dist 정확한 버전, predev/prebuild, engines 없음", () => {
    const pkg = JSON.parse(src("package.json"));
    expect(pkg.dependencies["pdfjs-dist"]).toBe("6.5.438");
    expect(pkg.scripts.predev).toBe("node scripts/copy-pdfjs-assets.mjs");
    expect(pkg.scripts.prebuild).toBe("node scripts/copy-pdfjs-assets.mjs");
    expect(pkg.engines).toBeUndefined();
  });

  it("R-E-97: .gitignore에 public/cmaps/", () => {
    expect(src(".gitignore").split("\n").map((l) => l.trim())).toContain("public/cmaps/");
  });
});
