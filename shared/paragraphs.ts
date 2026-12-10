// 정리본 문단 분할 공통 함수. 명세: docs/specs/paragraphs.md
// 검사 엔진(A)의 targetParagraphId와 Word 메모 출력(C)의 메모 위치가 이 모듈의 ID를 함께 쓴다.
// 브라우저와 Node 양쪽에서 돌아가야 하므로 fflate와 @xmldom/xmldom만 쓴다. (R-P-05)

import { strFromU8, unzipSync } from "fflate";
import { DOMParser, type Document as XmlDocument, type Element as XmlElement, type Node as XmlNode } from "@xmldom/xmldom";

export type Paragraph = { id: string; text: string; isEmpty: boolean };

/** 제목 수준을 더한 문단 (4.5절). 0 = 제목 1, 본문은 null. inTable은 Word 표 셀 안 문단 (R-P-52) */
export type OutlinedParagraph = Paragraph & { outlineLevel: number | null; inTable: boolean };

const DOCUMENT_PATH = "word/document.xml";
const STYLES_PATH = "word/styles.xml";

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
  return strFromU8(unzipPart(bytes, DOCUMENT_PATH));
}

/** zip에서 document.xml 하나를 꺼낸다. 오류는 R-P-20, R-P-21 */
function unzipPart(bytes: Uint8Array, path: typeof DOCUMENT_PATH): Uint8Array {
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
    files = unzipSync(bytes, { filter: (f) => f.name === path });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`docx 파일을 열 수 없습니다: zip 압축을 풀지 못했습니다 (${reason}).`);
  }

  const doc = files[path];
  if (!doc) {
    // R-P-21
    throw new Error(`docx 파일에 ${path}이(가) 없습니다. Word 문서가 맞는지 확인하세요.`);
  }
  return doc;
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
  return bodyOf(root);
}

/** 루트 w:document의 w:body. 없으면 R-P-22 오류 */
function bodyOf(root: XmlNode | null): XmlNode {
  if (root && isW(root, "document")) {
    for (let c = root.firstChild; c; c = c.nextSibling) {
      if (isW(c, "body")) return c;
    }
  }
  // R-P-22
  throw new Error("document.xml에 w:document/w:body가 없습니다.");
}

type Collected = { parts: string[]; el: XmlNode; inTable: boolean };

/**
 * 문서 순서(깊이 우선 전위)로 w:p를 모은다.
 * - 문단 객체는 들어가는 시점에 배열에 넣으므로 바깥 문단이 중첩 문단보다 먼저 번호를 받는다. (R-P-11, R-P-14)
 * - 텍스트는 가장 가까운 바깥 w:p에만 쌓는다. (R-P-14)
 * - inTable: 조상에 w:tc가 있는지 (R-P-52). 번호와 텍스트에는 영향을 주지 않는다.
 */
function collect(
  node: XmlNode,
  current: Collected | null,
  inMoveFrom: boolean,
  inTable: boolean,
  out: Collected[],
): void {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== ELEMENT_NODE) continue;

    // R-P-18: Fallback은 통째로 건너뛴다. (Choice는 아래 일반 재귀로 처리)
    if (isMc(child, "Fallback")) continue;

    if (isW(child, "p")) {
      const para: Collected = { parts: [], el: child, inTable };
      out.push(para);
      collect(child, para, inMoveFrom, inTable, out);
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
    collect(child, current, inMoveFrom || isW(child, "moveFrom"), inTable || isW(child, "tc"), out);
  }
}

function collectDocx(buf: ArrayBuffer): Collected[] {
  const body = findBody(readDocumentXml(buf));
  const collected: Collected[] = [];
  collect(body, null, false, false, collected);
  return collected;
}

function toParagraph(c: Collected, i: number): Paragraph {
  const text = c.parts.join("");
  return { id: paragraphId(i + 1), text, isEmpty: BLANK.test(text) };
}

export async function splitDocxParagraphs(buf: ArrayBuffer): Promise<Paragraph[]> {
  return collectDocx(buf).map(toParagraph);
}

// ---------------------------------------------------------------------------
// docx 문단과 XML 요소 (4.6절, Word 메모 출력용)
// ---------------------------------------------------------------------------

/** 문단과 그 문단의 w:p 요소. element는 받은 Document 안의 실제 노드 (R-P-62) */
export type DocxParagraphElement = Paragraph & { element: XmlElement };

/**
 * 이미 파싱된 document.xml에서 splitDocxParagraphs와 같은 순서·ID로 문단과 w:p 요소를 돌려준다. (R-P-60~64)
 * 문단 규칙은 collect 하나만 쓴다. doc은 바꾸지 않는다.
 */
export function splitDocxParagraphElements(doc: XmlDocument): DocxParagraphElement[] {
  const collected: Collected[] = [];
  collect(bodyOf(doc.documentElement), null, false, false, collected);
  return collected.map((c, i) => ({ ...toParagraph(c, i), element: c.el as XmlElement }));
}

// ---------------------------------------------------------------------------
// docx 제목 수준 (4.5절)
// ---------------------------------------------------------------------------

type StyleInfo = { basedOn: string | null; outline: number | undefined };
type Styles = { byId: Map<string, StyleInfo>; defaultId: string | null };

/** w: 네임스페이스 속성 값 */
function wAttr(node: XmlNode, localName: string): string | null {
  const el = node as unknown as { attributes?: { length: number; item(i: number): XmlNode | null } };
  const attrs = el.attributes;
  if (!attrs) return null;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs.item(i);
    if (a && a.localName === localName && a.namespaceURI !== null && W_NS.has(a.namespaceURI)) {
      return a.nodeValue;
    }
  }
  return null;
}

function wChild(node: XmlNode, localName: string): XmlNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (isW(c, localName)) return c;
  }
  return null;
}

/**
 * pPr 직속 w:outlineLvl 값. 0~9 정수면 그 값, 없거나 잘못된 값이면 undefined. (R-P-43, R-P-45)
 * w:pPrChange 안의 w:pPr은 직속 자식이 아니므로 보지 않는다.
 */
function outlineOf(pPr: XmlNode | null): number | undefined {
  if (!pPr) return undefined;
  const lvl = wChild(pPr, "outlineLvl");
  if (!lvl) return undefined;
  const val = wAttr(lvl, "val");
  if (val === null || !/^\d+$/.test(val)) return undefined;
  const n = Number(val);
  return n <= 9 ? n : undefined;
}

/** styles.xml을 읽는다. 없거나 깨졌으면 null (R-P-48) */
function readStyles(buf: ArrayBuffer): Styles | null {
  let xml: string;
  try {
    const files = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === STYLES_PATH });
    const bytes = files[STYLES_PATH];
    if (!bytes) return null;
    xml = strFromU8(bytes);
  } catch {
    return null;
  }

  let root: XmlNode | null;
  try {
    const parser = new DOMParser({
      onError: (level, msg) => {
        if (level !== "warning") throw new Error(msg);
      },
    });
    root = parser.parseFromString(xml, "text/xml").documentElement;
  } catch {
    return null;
  }
  if (!root || !isW(root, "styles")) return null;

  const byId = new Map<string, StyleInfo>();
  let defaultId: string | null = null;
  for (let c = root.firstChild; c; c = c.nextSibling) {
    if (!isW(c, "style") || wAttr(c, "type") !== "paragraph") continue;
    const id = wAttr(c, "styleId");
    if (id === null) continue;
    if (!byId.has(id)) {
      const basedOnEl = wChild(c, "basedOn");
      byId.set(id, {
        basedOn: basedOnEl ? wAttr(basedOnEl, "val") : null,
        outline: outlineOf(wChild(c, "pPr")),
      });
    }
    const def = wAttr(c, "default");
    if (defaultId === null && (def === "1" || def === "true" || def === "on")) defaultId = id;
  }
  return { byId, defaultId };
}

/** 문단 하나의 제목 수준 (R-P-43, R-P-44, R-P-46) */
function outlineLevelOf(p: XmlNode, styles: Styles | null): number | null {
  const pPr = wChild(p, "pPr");
  let found = outlineOf(pPr);

  if (found === undefined && styles) {
    const pStyle = pPr ? wChild(pPr, "pStyle") : null;
    const styleId = pStyle ? wAttr(pStyle, "val") : null;
    let cur = styleId !== null && styles.byId.has(styleId) ? styleId : styles.defaultId;
    const seen = new Set<string>();
    while (cur !== null && !seen.has(cur)) {
      seen.add(cur);
      const st = styles.byId.get(cur);
      if (!st) break;
      if (st.outline !== undefined) {
        found = st.outline;
        break;
      }
      cur = st.basedOn;
    }
  }

  return found === undefined || found === 9 ? null : found;
}

export async function splitDocxOutline(buf: ArrayBuffer): Promise<OutlinedParagraph[]> {
  // 문단 목록과 오류는 splitDocxParagraphs와 같은 경로로 만든다. (R-P-41)
  const collected = collectDocx(buf);
  const styles = readStyles(buf);
  return collected.map((c, i) => ({
    ...toParagraph(c, i),
    outlineLevel: outlineLevelOf(c.el, styles),
    inTable: c.inTable, // R-P-52
  }));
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

export function splitTextOutline(text: string): OutlinedParagraph[] {
  // R-P-50: txt/PDF는 표 구조를 알 수 없다
  return splitTextParagraphs(text).map((p) => ({ ...p, outlineLevel: null, inTable: false }));
}
