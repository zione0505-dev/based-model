// 테스트용 PDF를 코드로 만든다. 실제 강의록·정리본은 쓰지 않는다. 명세: docs/specs/extract-pages.md 6절
//
// - 영문 줄: 표준 글꼴 Helvetica (글꼴 파일을 넣지 않음)
// - 한글 줄: 글꼴을 넣지 않은 Type0 글꼴 + /Encoding /UniKS-UCS2-H + Adobe-Korea1.
//   pdf.js가 cmaps(UniKS-UCS2-H, Adobe-Korea1-UCS2)를 읽어야만 유니코드로 바뀌므로
//   Node 로더의 cMapUrl 연결을 확인할 수 있다. cmaps가 없으면 글자가 빈 문자열로 나온다.
// - 각 줄은 자기 BT … ET 블록을 가지며, 지정한 (x, y)에 글자 크기 size로 찍힌다.

export type PdfLine = { y: number; text: string; x?: number; size?: number; korean?: boolean };
export type PdfPageSpec = PdfLine[];

const PAGE_W = 595;
const PAGE_H = 842;

/** PDF 리터럴 문자열 이스케이프 (ASCII만) */
function literal(s: string): string {
  if (/[^\x20-\x7e]/.test(s)) throw new Error(`영문 줄에는 ASCII만 쓸 수 있습니다: ${s}`);
  return "(" + s.replace(/[\\()]/g, (c) => "\\" + c) + ")";
}

/** UCS-2 big-endian hex 문자열 (BMP만) */
function ucs2Hex(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp > 0xffff) throw new Error("BMP 밖 글자는 쓸 수 없습니다.");
    out += cp.toString(16).padStart(4, "0");
  }
  return "<" + out + ">";
}

function contentStream(lines: PdfPageSpec): string {
  return lines
    .map((l) => {
      const font = l.korean ? "/F2" : "/F1";
      const str = l.korean ? ucs2Hex(l.text) : literal(l.text);
      return `BT ${font} ${l.size ?? 12} Tf ${l.x ?? 72} ${l.y} Td ${str} Tj ET`;
    })
    .join("\n");
}

/** 여러 쪽짜리 PDF 바이트를 만든다. 빈 배열인 쪽은 글자가 없는 쪽이다. */
export function makePdf(pages: PdfPageSpec[]): Uint8Array {
  // 객체 번호: 1 Catalog, 2 Pages, 3 F1, 4 F2(Type0), 5 CIDFont, 6 FontDescriptor, 7~ 쪽(Page, Contents 쌍)
  const objs: string[] = [];
  const pageObjNum = (i: number) => 7 + i * 2;
  const kids = pages.map((_, i) => `${pageObjNum(i)} 0 R`).join(" ");

  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objs.push(
    "<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [5 0 R] >>",
  );
  objs.push(
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium " +
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /FontDescriptor 6 0 R >>",
  );
  objs.push(
    "<< /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /Flags 6 /FontBBox [0 -148 1001 880] " +
      "/ItalicAngle 0 /Ascent 880 /Descent -148 /CapHeight 880 /StemV 50 >>",
  );

  pages.forEach((lines, i) => {
    const contentNum = pageObjNum(i) + 1;
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`,
    );
    const ops = contentStream(lines);
    objs.push(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
  });

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out +=
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // 모든 문자가 ASCII이므로 문자열 길이 = 바이트 수 (xref 오프셋이 맞음)
  return new TextEncoder().encode(out);
}

/** 브라우저 File 대신 쓰는 FileLike */
export function fileOf(name: string, bytes: Uint8Array | string): { name: string; arrayBuffer(): Promise<ArrayBuffer> } {
  const u8 = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return {
    name,
    arrayBuffer: async () => u8.slice().buffer as ArrayBuffer,
  };
}
