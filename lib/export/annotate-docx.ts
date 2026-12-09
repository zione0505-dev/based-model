// 원본 docx에 Word 메모(댓글)를 단다. 브라우저에서 돈다 (서버 코드 아님).
//
// 본문 글자와 문단 순서는 바꾸지 않는다. 문단 안에 다음 세 가지만 추가한다.
//   w:commentRangeStart / w:commentRangeEnd (글자 없음)
//   w:r > w:commentReference (글자 없음, 메모 표시용)
// 그리고 word/comments.xml, [Content_Types].xml, word/_rels/document.xml.rels를 만들거나 보강한다.

import JSZip from "jszip";
import { DOMParser, XMLSerializer, type Document, type Element, type Node } from "@xmldom/xmldom";
import type { Issue } from "../../shared/types";
import { splitDocxParagraphs } from "../../shared/paragraphs";
import { issueCommentLines, locateIssues, notFoundCommentLines, type LocatedIssue } from "./comments";

export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
/** shared/paragraphs.ts와 같게 Strict 네임스페이스도 문단으로 본다 */
const W_NS_ALL = new Set([W_NS, "http://purl.oclc.org/ooxml/wordprocessingml/main"]);
const MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const COMMENTS_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
const COMMENTS_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml";
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export interface AnnotateOptions {
  /** 메모 작성자 이름 */
  author?: string;
  /** 메모 날짜 (테스트에서 고정할 때) */
  date?: Date;
}

export interface AnnotateReport {
  located: LocatedIssue[];
  notFound: LocatedIssue[];
}

/** 원본 docx + issues → 메모가 달린 docx(Blob) */
export async function annotateDocx(
  input: ArrayBuffer | Uint8Array,
  issues: Issue[],
  options: AnnotateOptions = {},
): Promise<Blob> {
  return (await annotateDocxWithReport(input, issues, options)).blob;
}

/** annotateDocx와 같고, 어떤 이슈가 어디에 달렸는지(또는 못 찾았는지)도 돌려준다. 화면 안내용 */
export async function annotateDocxWithReport(
  input: ArrayBuffer | Uint8Array,
  issues: Issue[],
  options: AnnotateOptions = {},
): Promise<{ blob: Blob; report: AnnotateReport }> {
  const source = toArrayBuffer(input);
  const zip = await JSZip.loadAsync(source);
  const report = await annotateZip(zip, issues, options, source);
  const blob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME, compression: "DEFLATE" });
  return { blob, report };
}

/**
 * JSZip 안의 docx를 직접 고친다. build-docx.ts에서도 쓴다.
 * 문단 ID·글자는 shared/paragraphs.ts의 splitDocxParagraphs가 정한다. source는 zip과 같은 docx의 원본
 * 바이트이고, 없으면 zip에서 다시 만든다.
 */
export async function annotateZip(
  zip: JSZip,
  issues: Issue[],
  options: AnnotateOptions = {},
  source?: ArrayBuffer,
): Promise<AnnotateReport> {
  const author = options.author ?? "based-model";
  const date = formatDate(options.date ?? new Date());

  const docPath = "word/document.xml";
  const doc = await readXml(zip, docPath);
  if (!doc) throw new Error("word/document.xml이 없습니다. docx 파일이 맞는지 확인하세요.");

  const paragraphs = await splitDocxParagraphs(source ?? (await zip.generateAsync({ type: "arraybuffer" })));
  if (paragraphs.length === 0) throw new Error("문서에 문단(w:p)이 없습니다.");
  const elements = listParagraphElements(doc);
  if (elements.length !== paragraphs.length) {
    // shared/paragraphs.ts의 문단 세는 규칙이 바뀌었는데 여기를 안 바꾼 경우. 엉뚱한 문단에 메모를 달지 않도록 멈춘다.
    throw new Error(
      `문단 수가 맞지 않습니다 (공통 함수 ${paragraphs.length}개, 메모 출력 ${elements.length}개). ` +
        "shared/paragraphs.ts의 문단 규칙과 lib/export/annotate-docx.ts의 listParagraphElements를 맞춰 주세요.",
    );
  }

  const located = locateIssues(paragraphs, issues);
  const placed = located.filter((l) => l.index !== null);
  const notFound = located.filter((l) => l.index === null);

  const comments = await ensureCommentsPart(zip);
  let nextId = Math.max(maxCommentId(comments.doc, "comment"), maxCommentId(doc, "commentRangeStart")) + 1;

  for (const item of placed) {
    const id = String(nextId++);
    appendComment(comments.doc, id, author, date, issueCommentLines(item.issue));
    // 글상자처럼 다른 문단 안에 든 문단이면 가장 바깥 문단에 단다
    anchorComment(doc, outermostParagraph(elements[item.index as number]), id);
  }
  if (notFound.length > 0) {
    const id = String(nextId++);
    appendComment(comments.doc, id, author, date, notFoundCommentLines(notFound.map((n) => n.issue)));
    anchorComment(doc, outermostParagraph(elements[0]), id);
  }

  writeXml(zip, docPath, doc);
  writeXml(zip, comments.path, comments.doc);
  return { located, notFound };
}

// ---------- 문단 요소 찾기 ----------

/**
 * splitDocxParagraphs와 같은 순서·같은 규칙으로 w:body 안의 w:p 요소를 모은다. ID는 만들지 않는다.
 * 규칙(docs/specs/paragraphs.md): 문서 순서(전위), 바깥 문단이 안쪽 문단보다 먼저, mc:Fallback 안은 세지 않음.
 */
export function listParagraphElements(doc: Document): Element[] {
  const root = doc.documentElement;
  let body: Node | null = null;
  if (root && isW(root, "document")) {
    for (let c = root.firstChild; c; c = c.nextSibling) if (isW(c, "body")) body = c;
  }
  if (!body) throw new Error("document.xml에 w:document/w:body가 없습니다.");

  const out: Element[] = [];
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      if (child.namespaceURI === MC_NS && child.localName === "Fallback") continue;
      if (isW(child, "p")) out.push(child as Element);
      walk(child);
    }
  };
  walk(body);
  return out;
}

/** 문단을 감싼 가장 바깥 w:p (글상자 안 문단 → 글상자를 품은 본문 문단). 감싼 문단이 없으면 자기 자신 */
export function outermostParagraph(paragraph: Element): Element {
  let result = paragraph;
  for (let n = paragraph.parentNode; n; n = n.parentNode) {
    if (isW(n, "p")) result = n as Element;
  }
  return result;
}

function isW(node: Node, localName: string): boolean {
  return node.nodeType === 1 && node.localName === localName && W_NS_ALL.has(node.namespaceURI ?? "");
}

// ---------- 메모 붙이기 ----------

function anchorComment(doc: Document, paragraph: Element, id: string): void {
  const start = wEl(doc, "commentRangeStart", { id });
  const end = wEl(doc, "commentRangeEnd", { id });
  const run = wEl(doc, "r");
  run.appendChild(wEl(doc, "commentReference", { id }));

  // w:pPr(문단 서식)는 항상 문단 맨 앞에 있어야 하므로 그 뒤에 넣는다
  let first = paragraph.firstChild;
  while (first && first.nodeType !== 1) first = first.nextSibling;
  const firstEl = first as Element | null;
  if (firstEl && isW(firstEl, "pPr")) {
    paragraph.insertBefore(start, firstEl.nextSibling);
  } else {
    paragraph.insertBefore(start, paragraph.firstChild);
  }
  paragraph.appendChild(end);
  paragraph.appendChild(run);
}

function appendComment(commentsDoc: Document, id: string, author: string, date: string, lines: string[]): void {
  const comment = wEl(commentsDoc, "comment", { id, author, date, initials: "BM" });
  lines.forEach((line, i) => {
    const p = wEl(commentsDoc, "p");
    if (i === 0) {
      const refRun = wEl(commentsDoc, "r");
      refRun.appendChild(wEl(commentsDoc, "annotationRef"));
      p.appendChild(refRun);
    }
    if (line !== "") {
      const r = wEl(commentsDoc, "r");
      const t = wEl(commentsDoc, "t");
      t.setAttribute("xml:space", "preserve");
      t.appendChild(commentsDoc.createTextNode(line));
      r.appendChild(t);
      p.appendChild(r);
    }
    comment.appendChild(p);
  });
  commentsDoc.documentElement!.appendChild(comment);
}

function maxCommentId(doc: Document, localName: string): number {
  const nodes = doc.getElementsByTagNameNS(W_NS, localName);
  let max = -1;
  for (let i = 0; i < nodes.length; i++) {
    const v = Number((nodes.item(i) as Element).getAttributeNS(W_NS, "id"));
    if (Number.isFinite(v) && v > max) max = v;
  }
  return max;
}

// ---------- comments.xml / rels / content types ----------

async function ensureCommentsPart(zip: JSZip): Promise<{ path: string; doc: Document }> {
  const relsPath = "word/_rels/document.xml.rels";
  const rels =
    (await readXml(zip, relsPath)) ?? parse(`${XML_DECL}<Relationships xmlns="${REL_NS}"></Relationships>`);
  const relNodes = rels.getElementsByTagNameNS(REL_NS, "Relationship");

  let target: string | null = null;
  const usedIds = new Set<string>();
  for (let i = 0; i < relNodes.length; i++) {
    const rel = relNodes.item(i) as Element;
    usedIds.add(rel.getAttribute("Id") ?? "");
    if (rel.getAttribute("Type") === COMMENTS_REL_TYPE) target = rel.getAttribute("Target");
  }

  if (!target) {
    target = "comments.xml";
    let n = 1;
    while (usedIds.has(`rId${n}`)) n++;
    const rel = rels.createElementNS(REL_NS, "Relationship");
    rel.setAttribute("Id", `rId${n}`);
    rel.setAttribute("Type", COMMENTS_REL_TYPE);
    rel.setAttribute("Target", target);
    rels.documentElement!.appendChild(rel);
    writeXml(zip, relsPath, rels);
  }

  const path = target.startsWith("/") ? target.slice(1) : `word/${target}`;
  await ensureContentTypeOverride(zip, "/" + path);

  const existing = await readXml(zip, path);
  return { path, doc: existing ?? parse(`${XML_DECL}<w:comments xmlns:w="${W_NS}"></w:comments>`) };
}

async function ensureContentTypeOverride(zip: JSZip, partName: string): Promise<void> {
  const ctPath = "[Content_Types].xml";
  const ct = await readXml(zip, ctPath);
  if (!ct) throw new Error("[Content_Types].xml이 없습니다. docx 파일이 맞는지 확인하세요.");
  const overrides = ct.getElementsByTagNameNS(CT_NS, "Override");
  for (let i = 0; i < overrides.length; i++) {
    if ((overrides.item(i) as Element).getAttribute("PartName") === partName) return;
  }
  const o = ct.createElementNS(CT_NS, "Override");
  o.setAttribute("PartName", partName);
  o.setAttribute("ContentType", COMMENTS_CT);
  ct.documentElement!.appendChild(o);
  writeXml(zip, ctPath, ct);
}

// ---------- XML 도우미 ----------

/** Uint8Array가 큰 버퍼의 일부일 수 있으므로 해당 구간만 복사한다 */
function toArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  return input instanceof Uint8Array ? input.slice().buffer : input;
}

function wEl(doc: Document, localName: string, attrs: Record<string, string> = {}): Element {
  const el = doc.createElementNS(W_NS, `w:${localName}`);
  for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(W_NS, `w:${k}`, v);
  return el;
}

function parse(xml: string): Document {
  return new DOMParser().parseFromString(xml, "text/xml");
}

async function readXml(zip: JSZip, path: string): Promise<Document | null> {
  const file = zip.file(path);
  return file ? parse(await file.async("string")) : null;
}

function writeXml(zip: JSZip, path: string, doc: Document): void {
  let xml = new XMLSerializer().serializeToString(doc);
  if (!xml.startsWith("<?xml")) xml = XML_DECL + xml;
  zip.file(path, xml, { createFolders: false });
}

/** Word가 읽는 형식: 밀리초 없는 UTC */
function formatDate(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
