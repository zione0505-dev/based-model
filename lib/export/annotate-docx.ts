// 원본 docx에 Word 메모(댓글)를 단다. 브라우저에서 돈다 (서버 코드 아님).
//
// 본문 글자와 문단 순서는 바꾸지 않는다. 문단 안에 다음 세 가지만 추가한다.
//   w:commentRangeStart / w:commentRangeEnd (글자 없음)
//   w:r > w:commentReference (글자 없음, 메모 표시용)
// 그리고 word/comments.xml, [Content_Types].xml, word/_rels/document.xml.rels를 만들거나 보강한다.

import JSZip from "jszip";
import { DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import type { Issue } from "../../shared/types";
import { listDocxParagraphs, W_NS } from "./paragraphs";
import { issueCommentLines, locateIssues, notFoundCommentLines, type LocatedIssue } from "./comments";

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
  const zip = await JSZip.loadAsync(input);
  const report = await annotateZip(zip, issues, options);
  const blob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME, compression: "DEFLATE" });
  return { blob, report };
}

/** JSZip 안의 docx를 직접 고친다. build-docx.ts에서도 쓴다. */
export async function annotateZip(zip: JSZip, issues: Issue[], options: AnnotateOptions = {}): Promise<AnnotateReport> {
  const author = options.author ?? "based-model";
  const date = formatDate(options.date ?? new Date());

  const docPath = "word/document.xml";
  const doc = await readXml(zip, docPath);
  if (!doc) throw new Error("word/document.xml이 없습니다. docx 파일이 맞는지 확인하세요.");

  const paragraphs = listDocxParagraphs(doc);
  if (paragraphs.length === 0) throw new Error("문서에 문단(w:p)이 없습니다.");

  const located = locateIssues(paragraphs, issues);
  const placed = located.filter((l) => l.index !== null);
  const notFound = located.filter((l) => l.index === null);

  const comments = await ensureCommentsPart(zip);
  let nextId = Math.max(maxCommentId(comments.doc, "comment"), maxCommentId(doc, "commentRangeStart")) + 1;

  for (const item of placed) {
    const id = String(nextId++);
    appendComment(comments.doc, id, author, date, issueCommentLines(item.issue));
    anchorComment(doc, paragraphs[item.index as number].element, id);
  }
  if (notFound.length > 0) {
    const id = String(nextId++);
    appendComment(comments.doc, id, author, date, notFoundCommentLines(notFound.map((n) => n.issue)));
    anchorComment(doc, paragraphs[0].element, id);
  }

  writeXml(zip, docPath, doc);
  writeXml(zip, comments.path, comments.doc);
  return { located, notFound };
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
  if (firstEl && firstEl.namespaceURI === W_NS && firstEl.localName === "pPr") {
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
