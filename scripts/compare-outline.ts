// 같은 정리본의 Word·PDF 버전이 같은 목차(outline)를 내는지 비교한다. 로컬 전용 진단 스크립트.
// 실행: npx tsx scripts/compare-outline.ts [폴더]   (기본: uploads/notes-sample)
// 폴더 안의 .docx 하나와 .pdf 하나를 읽는다. uploads/는 .gitignore 대상이다.
//
// 사람이 직접 확인하는 항목: docs/specs/extract-pages.md H-09
//
// 유지 규칙 — 출력에 정리본 글자를 넣지 않는다.
// 제목·본문 글자와 파일 이름은 출력하지 않는다. 숫자, 방식, 번호 표지 종류, 일치/불일치만 찍는다.
// 결과 파일도 만들지 않는다. 이 스크립트를 고칠 때도 이 규칙을 지킨다.

import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { extractNoteParagraphs, type FileLike } from "../shared/extractPages.node";
import type { OutlinedParagraph } from "../shared/paragraphs";
import { isHeadingLine, splitSections, type Section } from "../shared/sections";

const dir = resolve(process.argv[2] ?? "uploads/notes-sample");

/** 코드 포인트 수 */
function cp(s: string): number {
  return [...s].length;
}

function norm(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 번호 표지 종류 (내용 없이 형식만, 출력용). 후보 판정은 isHeadingLine이 한다 */
function markerKind(line: string): string {
  const t = line.replace(/^\s+/, "");
  if (/^제\s*\d+\s*(장|편|부)(?=\s|$)/.test(t)) return "제N장";
  if (/^([Ⅰ-Ⅻ]|[IVX]+)\s*\.(?![0-9])/.test(t)) return "로마.";
  if (/^([Ⅰ-Ⅻ]|[IVX]+)\s*\)(?![0-9])/.test(t)) return "로마)";
  if (/^\d{1,3}\s*\.(?![0-9])/.test(t)) return "N.";
  if (/^\d{1,3}\s*\)(?![0-9])/.test(t)) return "N)";
  if (/^[가나다라마바사아자차카타파하]\s*[.)](?![0-9])/.test(t)) return "가.";
  return "기타";
}

function firstLine(text: string): string {
  const t = text.replace(/^\s+/, "");
  const i = t.indexOf("\n");
  return i < 0 ? t : t.slice(0, i);
}

function countBy<T>(xs: T[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const x of xs) m[String(x)] = (m[String(x)] ?? 0) + 1;
  return m;
}

function sectionLength(s: Section): number {
  return s.paragraphs.reduce((n, p) => n + cp(p.text), 0);
}

function mode(ps: OutlinedParagraph[]): string {
  const counts = countBy(ps.filter((p) => !p.isEmpty && p.outlineLevel !== null).map((p) => p.outlineLevel));
  return Object.values(counts).some((n) => n >= 2) ? "제목 방식" : "번호 패턴 방식";
}

/**
 * rank 2("N."·"N)") 묶음 진단: 각 단원 안에서(제목 문단 제외) outlineLevel을 지우고 다시 나눠,
 * 한 단계 아래 제목으로 뽑힌 표지 종류를 센다. 실제 splitLong이 쓰는 R-S-23~25와 같은 함수를 거친다.
 */
function rank2Probe(sections: Section[]) {
  return sections.map((s) => {
    // 제목 문단(첫 줄이 단원 제목과 같은 문단)까지 빼고 그 뒤만 본다. 머리말이 붙은 첫 단원도 같은 기준.
    const h = s.paragraphs.findIndex((p) => !p.isEmpty && norm(firstLine(p.text)) === norm(s.title));
    const body = s.paragraphs.slice(h + 1).map((p) => ({ ...p, outlineLevel: null }));
    const lines = body.flatMap((p) => (p.isEmpty ? [] : p.text.split("\n")));
    const candLines = lines.filter(isHeadingLine).map(markerKind);
    const sub = splitSections(body);
    // 하위 단원 제목의 표지 종류. "머리말"·첫 줄 제목은 "기타"로 잡힌다.
    const picked = sub.sections.length > 1 ? sub.sections.map((x) => markerKind(x.title)) : [];
    return {
      후보줄_N점: candLines.filter((k) => k === "N.").length,
      후보줄_N괄호: candLines.filter((k) => k === "N)").length,
      하위단원수: sub.sections.length,
      뽑힌표지: countBy(picked),
    };
  });
}

/** PDF에서 문단 첫 줄이 아닌 자리에 묻힌 후보 줄 수 (제목이 본문 문단에 섞인 경우) */
function buriedCandidates(ps: OutlinedParagraph[]) {
  const kinds: string[] = [];
  for (const p of ps) {
    if (p.isEmpty) continue;
    const ls = p.text.split("\n");
    for (let i = 1; i < ls.length; i++) if (isHeadingLine(ls[i])) kinds.push(markerKind(ls[i]));
  }
  return countBy(kinds);
}

async function load(name: string) {
  const path = join(dir, name);
  const buf = await readFile(path);
  const file: FileLike = {
    name,
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
  };
  const ps = await extractNoteParagraphs(file);
  const split = splitSections(ps);
  return { ps, split };
}

function report(label: string, r: Awaited<ReturnType<typeof load>>) {
  const { ps, split } = r;
  const content = ps.filter((p) => !p.isEmpty);
  console.log(`\n=== ${label} ===`);
  console.log(`방식: ${mode(ps)}`);
  console.log(`문단 수: ${ps.length} (내용 있음 ${content.length}, 여러 줄 문단 ${content.filter((p) => p.text.includes("\n")).length})`);
  console.log(`outlineLevel 분포: ${JSON.stringify(countBy(content.map((p) => p.outlineLevel)))}`);
  console.log(`문단 첫 줄 후보 표지: ${JSON.stringify(countBy(content.map((p) => firstLine(p.text)).filter(isHeadingLine).map(markerKind)))}`);
  console.log(`문단 중간에 묻힌 후보 줄: ${JSON.stringify(buriedCandidates(ps))}`);
  console.log(`단원 수: ${split.sections.length}`);
  console.table(
    split.sections.map((s) => ({
      id: s.id,
      제목표지: markerKind(s.title),
      제목글자수: cp(s.title),
      문단수: s.paragraphs.length,
      단원글자수: sectionLength(s),
    })),
  );
  console.log("하위 제목 진단 (단원별, 제목 문단 제외 후 다시 나눔):");
  console.table(rank2Probe(split.sections).map((x, i) => ({ id: split.sections[i].id, ...x, 뽑힌표지: JSON.stringify(x.뽑힌표지) })));
}

async function main() {
  const entries = await readdir(dir);
  const docx = entries.filter((f) => f.toLowerCase().endsWith(".docx"));
  const pdf = entries.filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (docx.length !== 1 || pdf.length !== 1) {
    throw new Error(`폴더에 .docx와 .pdf가 하나씩 있어야 합니다 (지금 docx ${docx.length}개, pdf ${pdf.length}개)`);
  }

  const w = await load(docx[0]);
  const p = await load(pdf[0]);
  report("Word", w);
  report("PDF", p);

  const ws = w.split.sections;
  const pss = p.split.sections;
  console.log("\n=== 비교 ===");
  console.log(`단원 수: Word ${ws.length} / PDF ${pss.length} → ${ws.length === pss.length ? "일치" : "불일치"}`);
  const n = Math.max(ws.length, pss.length);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const a = ws[i];
    const b = pss[i];
    rows.push({
      순번: i + 1,
      제목: a && b ? (norm(a.title) === norm(b.title) ? "일치" : "불일치") : "한쪽 없음",
      Word글자수: a ? sectionLength(a) : "-",
      PDF글자수: b ? sectionLength(b) : "-",
    });
  }
  console.table(rows);
  const wTitles = new Set(ws.map((s) => norm(s.title)));
  console.log(`PDF 단원 제목 중 Word 단원 제목에 있는 것: ${pss.filter((s) => wTitles.has(norm(s.title))).length}/${pss.length}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
