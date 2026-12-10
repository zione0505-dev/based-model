// pdf.js 문서 객체를 PdfDocumentLike로 감싼다. 브라우저·Node 로더 공용. (R-E-92)
// pdf.js 타입은 가져오지 않고 쓰는 부분만 구조 타입으로 적는다. 그래서 이 파일은 pdf.js를 import하지 않는다.

import type { PdfDocumentLike, TextPiece } from "../extractPages";

type PdfjsTextItem = { str: string; hasEOL: boolean; transform: number[]; width: number; height: number };
type PdfjsPage = {
  getTextContent(): Promise<{ items: readonly object[] }>;
  cleanup(): unknown;
};
export type PdfjsDocument = {
  numPages: number;
  getPage(n: number): Promise<PdfjsPage>;
  destroy(): Promise<void>;
};

/** str이 있는 항목만 TextPiece로 (표시 구역 항목은 버린다) */
export function toPieces(items: readonly object[]): TextPiece[] {
  const out: TextPiece[] = [];
  for (const it of items) {
    if (!("str" in it)) continue;
    const t = it as PdfjsTextItem;
    out.push({
      str: t.str,
      hasEOL: t.hasEOL === true,
      x: t.transform[4],
      y: t.transform[5],
      width: t.width,
      height: t.height,
    });
  }
  return out;
}

export function wrapDocument(doc: PdfjsDocument): PdfDocumentLike {
  return {
    numPages: doc.numPages,
    async getPageItems(n: number): Promise<TextPiece[]> {
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        return toPieces(content.items);
      } finally {
        page.cleanup();
      }
    },
    destroy: () => doc.destroy(),
  };
}
