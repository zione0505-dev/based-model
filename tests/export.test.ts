import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Issue } from "../shared/types";
import mock from "../shared/mock-result.json";
import {
  annotateDocx,
  annotateDocxWithReport,
  buildAnnotatedDocxWithReport,
  NOT_FOUND_TITLE,
} from "../lib/export";
import { FIXTURE_TEXTS, makeFixtureDocx, readDocx, TEXTBOX_TEXTS } from "./helpers/docx-fixture";

const DATE = new Date("2026-12-10T00:00:00Z");

function issue(over: Partial<Issue> & Pick<Issue, "id" | "targetParagraphId" | "targetText">): Issue {
  return {
    section: "심장 생리",
    concept: `개념-${over.id}`,
    category: "essential",
    reason: "[예시] 테스트",
    sourcePage: 1,
    sourceQuote: `[예시] 인용-${over.id}`,
    suggestedText: `제안-${over.id}`,
    ...over,
  };
}

const ISSUES: Issue[] = [
  // 1) ID와 글자가 맞음 (run 2개로 나뉜 문단)
  issue({ id: "a", targetParagraphId: "p003", targetText: "심박출량은 심박수와 1회 박출량의 곱이다." }),
  // 2) 표 안 문단, suggestedText 없음, supplement
  issue({ id: "b", targetParagraphId: "p006", targetText: "후부하", category: "supplement", suggestedText: null }),
  // 3) ID가 틀림(빈 문단) → 글자로 다시 찾음 → p010
  issue({ id: "c", targetParagraphId: "p002", targetText: "중간 문단." }),
  // 4) 같은 문장 두 번(p008, p011). 원래 위치 p010 → 더 가까운 p011
  issue({ id: "d", targetParagraphId: "p010", targetText: "같은 문장입니다.", category: "optional" }),
  // 5) 같은 문장 두 번. 원래 위치 p007 → 더 가까운 p008
  issue({ id: "e", targetParagraphId: "p007", targetText: "같은 문장입니다." }),
  // 6) 어디에도 없는 문장 → 첫 문단에 모음
  issue({ id: "f", targetParagraphId: "p003", targetText: "정리본에 없는 문장" }),
  // 7) 없는 문단 ID + 없는 문장 → 첫 문단에 모음
  issue({ id: "g", targetParagraphId: "p999", targetText: "이것도 없는 문장" }),
];

/** 메모 글자로 어떤 이슈의 메모인지 찾는다 */
function commentsOn(read: Awaited<ReturnType<typeof readDocx>>, index: number): string[] {
  return read.commentIdsByParagraph[index].map((id) => read.commentText.get(id) ?? "");
}

describe("annotateDocx (원본 docx에 메모)", () => {
  it("입력과 출력의 문단 텍스트·순서·글자가 완전히 같다", async () => {
    const input = await makeFixtureDocx();
    const before = await readDocx(input);
    expect(before.texts).toEqual(FIXTURE_TEXTS); // 빈 문단·표 안 문단 포함 11개

    const out = await annotateDocx(input, ISSUES, { date: DATE });
    expect(out.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const after = await readDocx(out);

    expect(after.texts).toEqual(before.texts);
    expect(after.allRuns).toEqual(before.allRuns);
    expect(after.dirEntries).toEqual([]);
  });

  it("메모가 맞는 문단에 달린다", async () => {
    const { blob, report } = await annotateDocxWithReport(await makeFixtureDocx(), ISSUES, { date: DATE });
    const read = await readDocx(blob);

    const where = Object.fromEntries(report.located.map((l) => [l.issue.id, [l.index, l.method]]));
    expect(where).toEqual({
      a: [2, "id"],
      b: [5, "id"],
      c: [9, "text"],
      d: [10, "text"],
      e: [7, "text"],
      f: [null, "notFound"],
      g: [null, "notFound"],
    });

    expect(commentsOn(read, 2)).toEqual([
      '[빠졌어요] 개념-a\n근거: 강의록 1쪽\n"[예시] 인용-a"\n추가 제안: 제안-a',
    ]);
    // suggestedText가 null이면 "추가 제안" 줄이 없다
    expect(commentsOn(read, 5)).toEqual(['[보충하면 좋아요] 개념-b\n근거: 강의록 1쪽\n"[예시] 인용-b"']);
    expect(commentsOn(read, 9)[0]).toContain("개념-c");
    expect(commentsOn(read, 10)[0]).toMatch(/^\[이건 뺐네요\] 개념-d/);
    expect(commentsOn(read, 7)[0]).toContain("개념-e");
    // 메모가 없어야 하는 문단
    for (const i of [1, 3, 4, 6, 8]) expect(read.commentIdsByParagraph[i]).toEqual([]);
  });

  it("못 찾은 항목은 첫 문단 메모 하나로 모인다", async () => {
    const read = await readDocx(await annotateDocx(await makeFixtureDocx(), ISSUES, { date: DATE }));
    const first = commentsOn(read, 0);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(new RegExp(`^${NOT_FOUND_TITLE} \\(2개\\)`));
    expect(first[0]).toContain("개념-f");
    expect(first[0]).toContain("개념-g");
    expect(first[0]).toContain("원래 위치: p999");
    expect(first[0]).not.toContain("개념-a");
  });

  it("docx 구성 파일(comments.xml, rels, content types)을 만든다", async () => {
    const read = await readDocx(await annotateDocx(await makeFixtureDocx(), ISSUES, { date: DATE }));
    expect(read.files["[Content_Types].xml"]).toContain('PartName="/word/comments.xml"');
    expect(read.files["word/_rels/document.xml.rels"]).toMatch(/relationships\/comments" Target="comments.xml"/);
    expect(read.files["word/_rels/document.xml.rels"]).toContain('Id="rId2"'); // rId1은 이미 사용 중
    expect(read.files["word/document.xml"].startsWith("<?xml")).toBe(true);
    expect(read.commentText.size).toBe(6); // 찾은 5개 + 못 찾은 항목 모음 1개
    // w:pPr는 문단 맨 앞에 남아 있어야 한다
    expect(read.files["word/document.xml"]).toMatch(/<w:p><w:pPr>.*?<\/w:pPr><w:commentRangeStart/);
  });

  it("기존 메모는 그대로 두고 새 메모 id가 겹치지 않는다", async () => {
    const input = await makeFixtureDocx({ withExistingComment: true });
    const read = await readDocx(await annotateDocx(input, ISSUES, { date: DATE }));
    expect(read.commentText.get("5")).toBe("원래 있던 메모");
    expect([...read.commentText.keys()].sort()).toEqual(["10", "11", "5", "6", "7", "8", "9"]);
    expect(read.files["[Content_Types].xml"].match(/\/word\/comments.xml/g)).toHaveLength(1);
    expect(read.files["word/_rels/document.xml.rels"].match(/relationships\/comments"/g)).toHaveLength(1);
    expect(read.texts).toEqual(FIXTURE_TEXTS);
  });

  it("이슈가 없으면 본문을 바꾸지 않는다", async () => {
    const input = await makeFixtureDocx();
    const read = await readDocx(await annotateDocx(input, [], { date: DATE }));
    expect(read.texts).toEqual(FIXTURE_TEXTS);
    expect(read.commentText.size).toBe(0);
  });
});

describe("글상자 문단 (shared/paragraphs.ts 규칙)", () => {
  const TEXTBOX_ISSUES: Issue[] = [
    // 글상자 안 문단(p013) → 메모는 바깥 문단(p012)에
    issue({ id: "tb", targetParagraphId: "p013", targetText: "글상자 안 문장." }),
    // mc:Fallback 안 문단은 세지 않으므로 글상자 뒤 문단이 p014
    issue({ id: "after", targetParagraphId: "p014", targetText: "글상자 뒤 문단." }),
  ];

  it("문단 번호는 공통 함수와 같다 (Fallback 문단은 세지 않음)", async () => {
    const read = await readDocx(await makeFixtureDocx({ withTextBox: true }));
    expect(read.texts).toEqual([...FIXTURE_TEXTS, ...TEXTBOX_TEXTS]);
  });

  it("글상자 안 문단의 메모는 바깥 문단에 달리고 본문은 그대로다", async () => {
    const input = await makeFixtureDocx({ withTextBox: true });
    const before = await readDocx(input);
    const { blob, report } = await annotateDocxWithReport(input, TEXTBOX_ISSUES, { date: DATE });
    const read = await readDocx(blob);

    expect(report.located.map((l) => [l.issue.id, l.index, l.method])).toEqual([
      ["tb", 12, "id"],
      ["after", 13, "id"],
    ]);
    expect(commentsOn(read, 11)).toEqual(['[빠졌어요] 개념-tb\n근거: 강의록 1쪽\n"[예시] 인용-tb"\n추가 제안: 제안-tb']);
    expect(read.commentIdsByParagraph[12]).toEqual([]); // 글상자 안에는 메모 표시가 없다
    expect(commentsOn(read, 13)[0]).toContain("개념-after");
    // 글상자 안(Choice·Fallback 모두)에 메모 요소가 들어가지 않았다
    expect(read.files["word/document.xml"]).not.toMatch(/<w:txbxContent>(?:(?!<\/w:txbxContent>).)*comment/);

    expect(read.texts).toEqual(before.texts);
    expect(read.allRuns).toEqual(before.allRuns);
  });
});

describe("buildAnnotatedDocx (PDF/TXT 정리본용 새 docx)", () => {
  const paragraphs = FIXTURE_TEXTS.map((text, i) => ({ id: `p${String(i + 1).padStart(3, "0")}`, text }));

  it("문단 배열 그대로 새 docx를 만들고 같은 방식으로 메모를 단다", async () => {
    const withBreak = [...paragraphs, { id: "p012", text: "줄바꿈\n있는 문단\t탭 & <기호>" }];
    const { blob, report } = await buildAnnotatedDocxWithReport(withBreak, ISSUES, { date: DATE });
    const read = await readDocx(blob);

    expect(read.texts).toEqual(withBreak.map((p) => p.text));
    expect(report.located.map((l) => l.index)).toEqual([2, 5, 9, 10, 7, null, null]);
    expect(commentsOn(read, 0)[0]).toMatch(new RegExp(`^${NOT_FOUND_TITLE}`));
    expect(commentsOn(read, 2)[0]).toContain("개념-a");
    expect(read.dirEntries).toEqual([]);
  });

  it("문단 ID가 p001부터 순서대로가 아니면 오류를 낸다", async () => {
    await expect(buildAnnotatedDocxWithReport([{ id: "p005", text: "a" }], [])).rejects.toThrow(/문단 ID/);
  });
});

// uploads/는 .gitignore 대상. 파일이 있을 때만 돈다. 내용은 출력하지 않는다.
const ORIGINAL = "uploads/original.docx";
describe.skipIf(!existsSync(ORIGINAL))("uploads/original.docx (로컬 전용)", () => {
  it("메모를 달아 uploads/에 저장하고 본문은 그대로다", async () => {
    const input = new Uint8Array(readFileSync(ORIGINAL));
    const { blob, report } = await annotateDocxWithReport(input, mock.issues as Issue[]);
    const out = new Uint8Array(await blob.arrayBuffer());
    writeFileSync("uploads/original.annotated.docx", out);

    const [before, after] = [await readDocx(input), await readDocx(out)];
    expect(after.texts).toEqual(before.texts);
    expect(after.allRuns).toEqual(before.allRuns);
    console.log(
      `[uploads] 문단 ${before.texts.length}개, 메모 위치 찾음 ${report.located.length - report.notFound.length}개, ` +
        `못 찾음 ${report.notFound.length}개 → uploads/original.annotated.docx`,
    );
  });
});
