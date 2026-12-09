// 정리본 문단 분할 공통 함수. 명세: docs/specs/paragraphs.md
// 검사 엔진(A)의 targetParagraphId와 Word 메모 출력(C)의 메모 위치가 이 모듈의 ID를 함께 쓴다.
// 브라우저와 Node 양쪽에서 돌아가야 하므로 fflate와 @xmldom/xmldom만 쓴다. (R-P-05)

import { strFromU8, unzipSync } from "fflate";
import { DOMParser, type Node as XmlNode } from "@xmldom/xmldom";

export type Paragraph = { id: string; text: string; isEmpty: boolean };

const DOCUMENT_PATH = "word/document.xml";

/** WordprocessingML 네임스페이스 (Transitional, Strict) */
const W_NS = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006";

const ELEMENT_NODE = 1;
const BLANK = /^\s*$/;

/** R-P-02: "p" + 최소 3자리 0채움 */
function paragraphId(n: number): string {
  return "p" + String(n).padStart(3, "0");
}

function isW(node: XmlNode | null, localName: string): boolean {
  return (
    node !== null &&
    node.nodeType === ELEMENT_NODE &&
    node.localName === localName &&
    node.namespaceURI !== null &&
    W_NS.has(node.namespaceURI)
  );
}

function isMc(node: XmlNode, localName: string): boolean {
  return node.nodeType === ELEMENT_NODE && node.localName === localName && node.namespaceURI === MC_NS;
}

// ---------------------------------------------------------------------------
// docx
// ---------------------------------------------------------------------------

function readDocumentXml(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  // zip 로컬 헤더(PK\x03\x04) 또는 빈 zip의 끝 레코드(PK\x05\x06)로 시작해야 한다. (R-P-20)
  const isZipSignature =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
  if (!isZipSignature) {
    throw new Error("docx 파일을 열 수 없습니다: zip 형식이 아닙니다.");
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === DOCUMENT_PATH });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`docx 파일을 열 수 없습니다: zip 압축을 풀지 못했습니다 (${reason}).`);
  }

  const doc = files[DOCUMENT_PATH];
  if (!doc) {
    // R-P-21
    throw new Error(`docx 파일에 ${DOCUMENT_PATH}이(가) 없습니다. Word 문서가 맞는지 확인하세요.`);
  }
  return strFromU8(doc);
}

function findBody(xml: string): XmlNode {
  let root: XmlNode | null;
  try {
    const parser = new DOMParser({
      onError: (level, msg) => {
        if (level !== "warning") throw new Error(msg);
      },
    });
    root = parser.parseFromString(xml, "text/xml").documentElement;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`document.xml을 XML로 읽을 수 없습니다 (${reason}).`);
  }

  if (root && isW(root, "document")) {
    for (let c = root.firstChild; c; c = c.nextSibling) {
      if (isW(c, "body")) return c;
    }
  }
  // R-P-22
  throw new Error("document.xml에 w:document/w:body가 없습니다.");
}

type Collected = { parts: string[] };

/**
 * 문서 순서(깊이 우선 전위)로 w:p를 모은다.
 * - 문단 객체는 들어가는 시점에 배열에 넣으므로 바깥 문단이 중첩 문단보다 먼저 번호를 받는다. (R-P-11, R-P-14)
 * - 텍스트는 가장 가까운 바깥 w:p에만 쌓는다. (R-P-14)
 */
function collect(node: XmlNode, current: Collected | null, inMoveFrom: boolean, out: Collected[]): void {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== ELEMENT_NODE) continue;

    // R-P-18: Fallback은 통째로 건너뛴다. (Choice는 아래 일반 재귀로 처리)
    if (isMc(child, "Fallback")) continue;

    if (isW(child, "p")) {
      const para: Collected = { parts: [] };
      out.push(para);
      collect(child, para, inMoveFrom, out);
      continue;
    }

    if (isW(child, "t")) {
      // R-P-14, R-P-16(w:ins 안 포함), R-P-23(w:moveFrom 안 제외)
      if (current && !inMoveFrom) current.parts.push(child.textContent ?? "");
      continue;
    }

    // R-P-15: 런 직속 tab/br/cr만 변환 (w:pPr/w:tabs/w:tab 제외)
    if (isW(child.parentNode, "r")) {
      if (isW(child, "tab")) {
        if (current && !inMoveFrom) current.parts.push("\t");
        continue;
      }
      if (isW(child, "br") || isW(child, "cr")) {
        if (current && !inMoveFrom) current.parts.push("\n");
        continue;
      }
    }

    // R-P-16: w:delText, w:instrText 등은 w:t가 아니므로 위에서 텍스트로 쓰이지 않는다.
    collect(child, current, inMoveFrom || isW(child, "moveFrom"), out);
  }
}

export async function splitDocxParagraphs(buf: ArrayBuffer): Promise<Paragraph[]> {
  const body = findBody(readDocumentXml(buf));
  const collected: Collected[] = [];
  collect(body, null, false, collected);
  return collected.map((c, i) => {
    const text = c.parts.join("");
    return { id: paragraphId(i + 1), text, isEmpty: BLANK.test(text) };
  });
}

// ---------------------------------------------------------------------------
// txt / PDF 텍스트
// ---------------------------------------------------------------------------

export function splitTextParagraphs(text: string): Paragraph[] {
  // R-P-30
  const lines = text.replace(/\r\n?/g, "\n").split("\n");

  // R-P-31: 공백만 있는 줄이 구분자. R-P-32: 문단 안 줄바꿈 유지
  const groups: string[][] = [];
  let currentGroup: string[] = [];
  for (const line of lines) {
    if (BLANK.test(line)) {
      if (currentGroup.length > 0) groups.push(currentGroup);
      currentGroup = [];
    } else {
      currentGroup.push(line);
    }
  }
  if (currentGroup.length > 0) groups.push(currentGroup);

  // R-P-32: 문단 전체의 앞뒤만 trim. R-P-33: 빈 문단 없음. R-P-34: p001부터
  return groups.map((group, i) => ({
    id: paragraphId(i + 1),
    text: group.join("\n").trim(),
    isEmpty: false,
  }));
}
