// 테스트용 docx를 코드로 만든다. 실제 강의 자료는 쓰지 않는다.

import JSZip from "jszip";
import { DOMParser, type Element, type Node } from "@xmldom/xmldom";
import { splitDocxParagraphs } from "../../shared/paragraphs";
import { listParagraphElements, W_NS } from "../../lib/export/annotate-docx";

const W = `xmlns:w="${W_NS}"`;

const run = (text: string, bold = false) =>
  `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (inner: string, styled = false) =>
  `<w:p>${styled ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : ""}${inner}</w:p>`;
const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${para(run(text))}</w:tc>`;

/**
 * 문단 구성 (모든 w:p를 위에서부터 셈)
 * p001 제목: 심장 생리          (w:pPr 있음)
 * p002 (빈 문단)
 * p003 심박출량은 + 심박수와 1회 박출량의 곱이다.   (run 2개로 나뉨)
 * p004 전부하        p005 이완기말 용적      (표 1행)
 * p006 후부하        p007 대동맥압          (표 2행)
 * p008 같은 문장입니다.
 * p009 (빈 문단, self-closing)
 * p010 중간 문단.
 * p011 같은 문장입니다.
 */
export const FIXTURE_TEXTS = [
  "제목: 심장 생리",
  "",
  "심박출량은 심박수와 1회 박출량의 곱이다.",
  "전부하",
  "이완기말 용적",
  "후부하",
  "대동맥압",
  "같은 문장입니다.",
  "",
  "중간 문단.",
  "같은 문장입니다.",
];

const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const WPS = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

/**
 * 글상자 픽스처 (withTextBox). FIXTURE_TEXTS 뒤에 붙는다.
 * p012 바깥 문단 (글상자를 품음)
 * p013 글상자 안 문장.     (mc:Choice 안. 같은 내용의 mc:Fallback 문단은 세지 않음)
 * p014 글상자 뒤 문단.
 */
export const TEXTBOX_TEXTS = ["바깥 문단 ", "글상자 안 문장.", "글상자 뒤 문단."];

const textBoxParagraphs =
  `<w:p>${run("바깥 문단 ")}<w:r><mc:AlternateContent xmlns:mc="${MC}">` +
  `<mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="${WPS}"><w:txbxContent>` +
  para(run("글상자 안 문장.")) +
  `</w:txbxContent></wps:txbx></w:drawing></mc:Choice>` +
  `<mc:Fallback><w:pict><w:txbxContent>${para(run("글상자 안 문장."))}</w:txbxContent></w:pict></mc:Fallback>` +
  `</mc:AlternateContent></w:r></w:p>` +
  para(run("글상자 뒤 문단."));

export async function makeFixtureDocx(
  opts: { withExistingComment?: boolean; withTextBox?: boolean } = {},
): Promise<Uint8Array> {
  const existing = opts.withExistingComment;
  const body =
    para((existing ? '<w:commentRangeStart w:id="5"/>' : "") + run("제목: 심장 생리") +
      (existing ? '<w:commentRangeEnd w:id="5"/><w:r><w:commentReference w:id="5"/></w:r>' : ""), true) +
    "<w:p></w:p>" +
    para(run("심박출량은 ", true) + run("심박수와 1회 박출량의 곱이다.")) +
    `<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/></w:tblPr>` +
    `<w:tr>${cell("전부하")}${cell("이완기말 용적")}</w:tr>` +
    `<w:tr>${cell("후부하")}${cell("대동맥압")}</w:tr></w:tbl>` +
    para(run("같은 문장입니다.")) +
    "<w:p/>" +
    para(run("중간 문단.")) +
    para(run("같은 문장입니다.")) +
    (opts.withTextBox ? textBoxParagraphs : "") +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>`;

  const zip = new JSZip();
  // 실제 Word 파일처럼 폴더 항목 없이 만든다
  const addFile = (path: string, xml: string) => zip.file(path, xml, { createFolders: false });
  addFile(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      (existing
        ? `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>`
        : "") +
      `</Types>`,
  );
  addFile(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`,
  );
  addFile(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      (existing
        ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>`
        : "") +
      `</Relationships>`,
  );
  addFile(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
  );
  if (existing) {
    addFile(
      "word/comments.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments ${W}>` +
        `<w:comment w:id="5" w:author="학생" w:date="2026-12-01T00:00:00Z"><w:p><w:r><w:t>원래 있던 메모</w:t></w:r></w:p></w:comment>` +
        `</w:comments>`,
    );
  }
  return zip.generateAsync({ type: "uint8array" });
}

// ---------- 결과 docx 읽기 ----------

export interface ReadDocx {
  /** 문단 글자 (순서대로) */
  texts: string[];
  /** 문단 순서(0부터) → 그 문단에 직접 달린 메모 id들 (안쪽 글상자 문단 것은 빼고) */
  commentIdsByParagraph: string[][];
  /** 메모 id → 메모 글자 (줄은 \n으로 이음) */
  commentText: Map<string, string>;
  /** 모든 w:t 글자를 순서대로 (본문이 바뀌지 않았는지 확인용) */
  allRuns: string[];
  files: Record<string, string>;
  /** zip 안 폴더 항목 (Word 원본에는 없음) */
  dirEntries: string[];
}

export async function readDocx(data: Blob | Uint8Array | ArrayBuffer): Promise<ReadDocx> {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const zip = await JSZip.loadAsync(buf);
  const files: Record<string, string> = {};
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir && /\.(xml|rels)$/.test(name)) files[name] = await zip.files[name].async("string");
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(files["word/document.xml"], "text/xml");
  // 문단 글자·순서는 공통 함수(shared)로, 메모 위치 확인용 요소는 lib/export로 읽는다
  const paragraphs = await splitDocxParagraphs(buf instanceof Uint8Array ? buf.slice().buffer : buf);
  const elements = listParagraphElements(doc);
  if (elements.length !== paragraphs.length) throw new Error("문단 수 불일치");

  const commentIdsByParagraph = elements.map((el) => {
    const refs = el.getElementsByTagNameNS(W_NS, "commentReference");
    const ids: string[] = [];
    for (let i = 0; i < refs.length; i++) {
      const ref = refs.item(i) as Element;
      if (nearestParagraph(ref) === el) ids.push(ref.getAttributeNS(W_NS, "id") ?? "");
    }
    return ids;
  });

  const commentText = new Map<string, string>();
  if (files["word/comments.xml"]) {
    const cdoc = parser.parseFromString(files["word/comments.xml"], "text/xml");
    const comments = cdoc.getElementsByTagNameNS(W_NS, "comment");
    for (let i = 0; i < comments.length; i++) {
      const c = comments.item(i) as Element;
      const ps = c.getElementsByTagNameNS(W_NS, "p");
      const lines: string[] = [];
      for (let j = 0; j < ps.length; j++) lines.push(ps.item(j)?.textContent ?? "");
      commentText.set(c.getAttributeNS(W_NS, "id") ?? "", lines.join("\n"));
    }
  }

  const ts = doc.getElementsByTagNameNS(W_NS, "t");
  const allRuns: string[] = [];
  for (let i = 0; i < ts.length; i++) allRuns.push(ts.item(i)?.textContent ?? "");

  const dirEntries = Object.keys(zip.files).filter((n) => zip.files[n].dir);
  return { texts: paragraphs.map((p) => p.text), commentIdsByParagraph, commentText, allRuns, files, dirEntries };
}

function nearestParagraph(node: Node): Node | null {
  for (let n = node.parentNode; n; n = n.parentNode) {
    if (n.nodeType === 1 && n.namespaceURI === W_NS && n.localName === "p") return n;
  }
  return null;
}
