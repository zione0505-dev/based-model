// 문단 번호 매기기 (docx).
//
// TODO(A 강지원): shared/의 공통 문단 ID 함수가 생기면 이 파일의 listDocxParagraphs를
// 그 함수로 바꾼다. 다른 파일은 이 함수만 부르므로 여기만 고치면 된다.
//
// 규칙 (docs/api-contract.md): word/document.xml의 모든 <w:p>를 빈 문단, 표 안 문단까지
// 포함해 문서 위에서부터 순서대로 p001, p002, … 로 센다.

import type { Document, Element, Node } from "@xmldom/xmldom";

export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export interface DocxParagraph {
  /** p001 형식 */
  id: string;
  /** 0부터 시작하는 순서 */
  index: number;
  element: Element;
  /** 화면에 보이는 글자 (w:t, 탭은 \t, 줄바꿈은 \n) */
  text: string;
}

/** 0부터 시작하는 순서를 p001 형식으로 바꾼다. 999를 넘으면 p1000처럼 자릿수가 늘어난다. */
export function paragraphId(index: number): string {
  return "p" + String(index + 1).padStart(3, "0");
}

/** 문단 ID 공통 함수. 문서 순서(전위 순회)대로 모든 w:p를 센다. */
export function listDocxParagraphs(doc: Document): DocxParagraph[] {
  const nodes = doc.getElementsByTagNameNS(W_NS, "p");
  const result: DocxParagraph[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const element = nodes.item(i) as Element;
    result.push({ id: paragraphId(i), index: i, element, text: paragraphText(element) });
  }
  return result;
}

/** 문단 하나의 글자. 문단 안에 들어 있는 다른 문단(글상자 등)의 글자는 넣지 않는다. */
export function paragraphText(paragraph: Element): string {
  let out = "";
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.namespaceURI === W_NS) {
        if (el.localName === "p") continue; // 안쪽 문단은 따로 센다
        if (el.localName === "t") {
          out += el.textContent ?? "";
          continue;
        }
        if (el.localName === "tab") {
          out += "\t";
          continue;
        }
        if (el.localName === "br" || el.localName === "cr") {
          out += "\n";
          continue;
        }
        if (el.localName === "delText") continue; // 변경 추적으로 지운 글자
      }
      walk(el);
    }
  };
  walk(paragraph);
  return out;
}
