// PDF/TXT 정리본용: 문단 배열(p001…)로 새 docx를 만들고 같은 방식으로 메모를 단다. 브라우저에서 돈다.

import JSZip from "jszip";
import type { Issue, NoteParagraph } from "../../shared/types";
import { splitDocxParagraphs } from "../../shared/paragraphs";
import { annotateZip, DOCX_MIME, W_NS, type AnnotateOptions, type AnnotateReport } from "./annotate-docx";

/**
 * 문단 배열 → 메모 없는 새 docx(JSZip). 문단 하나가 w:p 하나가 된다.
 * ID 확인은 buildAnnotatedDocxWithReport에서 shared 공통 함수로 한다.
 */
export function buildDocxZip(paragraphs: NoteParagraph[]): JSZip {
  const body = paragraphs.map((p) => paragraphXml(p.text)).join("");
  const zip = new JSZip();
  const add = (path: string, xml: string) => zip.file(path, xml, { createFolders: false });
  add(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `</Types>`,
  );
  add(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`,
  );
  add(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );
  add(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="${W_NS}"><w:body>${body}` +
      `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>` +
      `</w:body></w:document>`,
  );
  return zip;
}

/** 문단 배열 + issues → 메모가 달린 새 docx(Blob) */
export async function buildAnnotatedDocx(
  paragraphs: NoteParagraph[],
  issues: Issue[],
  options: AnnotateOptions = {},
): Promise<Blob> {
  return (await buildAnnotatedDocxWithReport(paragraphs, issues, options)).blob;
}

export async function buildAnnotatedDocxWithReport(
  paragraphs: NoteParagraph[],
  issues: Issue[],
  options: AnnotateOptions = {},
): Promise<{ blob: Blob; report: AnnotateReport }> {
  const zip = buildDocxZip(paragraphs);
  const source = await zip.generateAsync({ type: "arraybuffer" });
  await assertSameIds(paragraphs, source);
  const report = await annotateZip(zip, issues, options, source);
  const blob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME, compression: "DEFLATE" });
  return { blob, report };
}

/** 만든 docx를 공통 함수로 다시 읽어 ID가 입력과 같은지 확인한다 (정리본 전체를 p001부터 넣었는지) */
async function assertSameIds(paragraphs: NoteParagraph[], source: ArrayBuffer): Promise<void> {
  const actual = await splitDocxParagraphs(source);
  paragraphs.forEach((p, i) => {
    const expected = actual[i]?.id;
    if (p.id !== expected) {
      throw new Error(
        `문단 ID가 순서와 다릅니다: ${i + 1}번째 문단의 id가 ${p.id}입니다 (기대값 ${expected}). ` +
          "목차 일부가 아니라 정리본 전체 문단을 p001부터 순서대로 넣어야 합니다.",
      );
    }
  });
}

/** 문단 글자 → w:p. 줄바꿈은 w:br, 탭은 w:tab. 빈 문단도 w:p 하나로 남긴다. */
function paragraphXml(text: string): string {
  if (text === "") return "<w:p/>";
  const parts: string[] = [];
  text.split("\n").forEach((line, li) => {
    if (li > 0) parts.push("<w:br/>");
    line.split("\t").forEach((seg, si) => {
      if (si > 0) parts.push("<w:tab/>");
      if (seg !== "") parts.push(`<w:t xml:space="preserve">${escapeXml(seg)}</w:t>`);
    });
  });
  return `<w:p><w:r>${parts.join("")}</w:r></w:p>`;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
