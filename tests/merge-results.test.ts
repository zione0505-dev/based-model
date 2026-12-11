// 명세: docs/specs/merge-results.md
// 입력은 SectionCheckResult를 직접 만들어 쓴다. 실제 강의록·정리본은 쓰지 않는다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  failedSectionResult,
  mergeResults,
  type MergeResultsOutput,
} from "../shared/mergeResults";
import type { Category, CheckSummary, Issue, SectionCheckResult } from "../shared/types";

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

const CHECK_ID = "c-test-0001";

type Outline = { id: string; title: string }[];

function outlineOf(...ids: string[]): Outline {
  return ids.map((id, i) => ({ id, title: `단원 ${i + 1}` }));
}

const OUTLINE3 = outlineOf("s01", "s02", "s03");

/** 이슈 하나. id만 필수, 나머지는 기본값 */
function issue(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    section: "단원",
    concept: `개념 ${id}`,
    category: "essential",
    reason: "이유",
    sourcePage: 1,
    sourceQuote: `인용 ${id}`,
    suggestedText: null,
    targetParagraphId: "p001",
    targetText: "정리본 문단",
    ...over,
  };
}

function countSummary(issues: Issue[]): CheckSummary {
  const s: CheckSummary = { essential: 0, supplement: 0, optional: 0 };
  for (const i of issues) s[i.category]++;
  return s;
}

/** 성공한 단원 결과. summary는 일부러 틀린 값을 넣을 수 있다(R-M-30) */
function done(sectionId: string, issues: Issue[], over: Partial<SectionCheckResult> = {}): SectionCheckResult {
  return {
    checkId: CHECK_ID,
    sectionId,
    status: "done",
    summary: countSummary(issues),
    issues,
    ...over,
  };
}

function failed(sectionId: string, over: Partial<SectionCheckResult> = {}): SectionCheckResult {
  return {
    checkId: CHECK_ID,
    sectionId,
    status: "failed",
    summary: { essential: 0, supplement: 0, optional: 0 },
    issues: [],
    ...over,
  };
}

const ids = (out: MergeResultsOutput): string[] => out.result.issues.map((i) => i.id);

/** R-M-42 불변식을 함께 확인하면서 mergeResults를 부른다 */
function run(
  outline: Outline,
  results: SectionCheckResult[],
  checkId = CHECK_ID,
): MergeResultsOutput {
  const out = mergeResults(checkId, outline, results);
  const failedSet = new Set(out.failedSectionIds);
  const missingSet = new Set(out.missingSectionIds);
  for (const id of out.failedSectionIds) expect(missingSet.has(id)).toBe(false);
  // R-M-30: summary는 항상 남은 issues와 맞는다 (세 category만 있는 입력에서)
  if (out.result.issues.every((i) => ["essential", "supplement", "optional"].includes(i.category))) {
    expect(out.result.summary).toEqual(countSummary(out.result.issues));
  }
  // R-M-42: 성공 + failed + missing = outline 고유 id
  const uniqueOutline = [...new Set(outline.map((o) => o.id))];
  const accounted = uniqueOutline.filter((id) => failedSet.has(id) || missingSet.has(id));
  expect(out.failedSectionIds.length + out.missingSectionIds.length).toBe(accounted.length);
  return out;
}

// ---------------------------------------------------------------------------
// 4.1 공통
// ---------------------------------------------------------------------------

describe("4.1 공통", () => {
  it("R-M-01: mergeResults·failedSectionResult를 export한다", () => {
    expect(typeof mergeResults).toBe("function");
    expect(typeof failedSectionResult).toBe("function");
  });

  it("R-M-02: ./types의 타입만 import한다", () => {
    const src = readFileSync(join(__dirname, "..", "shared", "mergeResults.ts"), "utf8");
    const imports = [...src.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gm)];
    for (const m of imports) {
      expect(m[1]).toBe("./types");
      expect(m[0]).toMatch(/^\s*import\s+type\b/);
    }
    expect(src).not.toMatch(/\brequire\s*\(/);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });

  it("R-M-03: 같은 입력이면 같은 결과", () => {
    const results = [done("s02", [issue("s02-1")]), done("s01", [issue("s01-1")]), failed("s03")];
    expect(run(OUTLINE3, results)).toEqual(run(OUTLINE3, results));
  });

  it("R-M-04: 인자를 바꾸지 않는다", () => {
    const outline = OUTLINE3;
    const results = [
      done("s02", [issue("s02-1", { concept: "A", sourcePage: 3 })], { summary: { essential: 9, supplement: 9, optional: 9 } }),
      done("s01", [issue("s01-1", { concept: "a", sourcePage: 3 }), issue("s01-2")]),
      failed("s03", { issues: [issue("s03-1")] }),
    ];
    const outlineCopy = structuredClone(outline);
    const resultsCopy = structuredClone(results);
    run(outline, results);
    expect(outline).toEqual(outlineCopy);
    expect(results).toEqual(resultsCopy);
  });

  it("R-M-05: 반환한 이슈와 배열은 새 객체다", () => {
    const original = issue("s01-1");
    const results = [done("s01", [original])];
    const out = run(OUTLINE3, results);
    expect(out.result.issues[0]).toEqual(original);
    expect(out.result.issues[0]).not.toBe(original);
    expect(out.result.issues).not.toBe(results[0].issues);
    out.result.issues[0].concept = "바꿈";
    out.missingSectionIds.push("x");
    expect(original.concept).toBe("개념 s01-1");
    expect(results[0].issues).toHaveLength(1);
  });

  it("R-M-06: result.checkId는 인자 checkId", () => {
    expect(run(OUTLINE3, [done("s01", [])]).result.checkId).toBe(CHECK_ID);
    expect(run(OUTLINE3, []).result.checkId).toBe(CHECK_ID);
  });

  it("반환 형태: result는 checkId·status·summary·issues만 가진다", () => {
    const out = run(OUTLINE3, [done("s01", [issue("s01-1")])]);
    expect(Object.keys(out).sort()).toEqual(["failedSectionIds", "missingSectionIds", "result"]);
    expect(Object.keys(out.result).sort()).toEqual(["checkId", "issues", "status", "summary"]);
  });
});

// ---------------------------------------------------------------------------
// 4.2 결과 고르기
// ---------------------------------------------------------------------------

describe("4.2 결과 고르기", () => {
  it("R-M-10: checkId가 다른 결과는 버린다", () => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1")], { checkId: "c-other" }),
      failed("s02", { checkId: "c-other" }),
      done("s03", [issue("s03-1")]),
    ]);
    expect(ids(out)).toEqual(["s03-1"]);
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual(["s01", "s02"]);
  });

  it("R-M-10: 버린 결과만 있으면 status는 failed", () => {
    const out = run(OUTLINE3, [done("s01", [issue("s01-1")], { checkId: "c-other" })]);
    expect(out.result.status).toBe("failed");
  });

  it("R-M-11: outline에 없는 sectionId 결과는 버린다", () => {
    const out = run(outlineOf("s01", "s02"), [
      done("s09", [issue("s09-1")]),
      failed("s08"),
      done("s02", [issue("s02-1")]),
    ]);
    expect(ids(out)).toEqual(["s02-1"]);
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual(["s01"]);
  });

  it("R-M-12: outline의 중복 id는 처음 위치만 쓴다", () => {
    const outline = [
      { id: "s01", title: "가" },
      { id: "s02", title: "나" },
      { id: "s01", title: "가(중복)" },
      { id: "s03", title: "다" },
    ];
    const out = run(outline, [
      done("s03", [issue("s03-1")]),
      done("s01", [issue("s01-1")]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s03-1"]);
    expect(out.missingSectionIds).toEqual(["s02"]);
    expect(out.failedSectionIds).toEqual([]);
  });

  it("R-M-13: 실패 뒤 성공이 오면 성공을 쓴다", () => {
    const out = run(OUTLINE3, [failed("s01"), done("s01", [issue("s01-1")])]);
    expect(ids(out)).toEqual(["s01-1"]);
    expect(out.failedSectionIds).toEqual([]);
  });

  it("R-M-13: 성공 뒤 실패가 와도 성공을 쓴다", () => {
    const out = run(OUTLINE3, [done("s01", [issue("s01-1")]), failed("s01")]);
    expect(ids(out)).toEqual(["s01-1"]);
    expect(out.failedSectionIds).toEqual([]);
  });

  it("R-M-13: 성공이 여럿이면 배열에서 가장 뒤의 것", () => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { concept: "옛 결과" })]),
      done("s02", [issue("s02-1")]),
      done("s01", [issue("s01-1", { concept: "새 결과" }), issue("s01-2")]),
    ]);
    expect(out.result.issues.map((i) => i.concept)).toEqual(["새 결과", "개념 s01-2", "개념 s02-1"]);
  });

  it("R-M-13: 실패만 여럿이면 failed로 한 번만 센다", () => {
    const out = run(OUTLINE3, [failed("s02"), failed("s02"), done("s01", [])]);
    expect(out.failedSectionIds).toEqual(["s02"]);
    expect(out.missingSectionIds).toEqual(["s03"]);
  });

  it("R-M-14: 고르지 않은 결과의 issues는 쓰지 않는다", () => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1"), issue("s01-2"), issue("s01-3")]),
      done("s01", [issue("s01-9")]),
    ]);
    expect(ids(out)).toEqual(["s01-9"]);
  });

  it("R-M-15: 실패 결과의 issues는 비어 있지 않아도 쓰지 않는다", () => {
    const out = run(OUTLINE3, [
      failed("s01", { issues: [issue("s01-1")], summary: { essential: 1, supplement: 0, optional: 0 } }),
      done("s02", [issue("s02-1")]),
    ]);
    expect(ids(out)).toEqual(["s02-1"]);
    expect(out.failedSectionIds).toEqual(["s01"]);
  });
});

// ---------------------------------------------------------------------------
// 4.3 이슈 합치기와 중복 제거
// ---------------------------------------------------------------------------

describe("4.3 이슈 합치기와 중복 제거", () => {
  it("R-M-20: 입력 순서와 상관없이 outline 순서, 단원 안은 배열 순서", () => {
    const out = run(OUTLINE3, [
      done("s03", [issue("s03-2"), issue("s03-1")]),
      done("s01", [issue("s01-1"), issue("s01-2")]),
      done("s02", [issue("s02-1")]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s01-2", "s02-1", "s03-2", "s03-1"]);
  });

  it("R-M-20: outline 순서는 id 문자열 순서가 아니다", () => {
    const outline = outlineOf("s02", "s10", "s01");
    const out = run(outline, [
      done("s01", [issue("s01-1")]),
      done("s10", [issue("s10-1")]),
      done("s02", [issue("s02-1")]),
    ]);
    expect(ids(out)).toEqual(["s02-1", "s10-1", "s01-1"]);
  });

  it("R-M-21: 단원 사이 중복은 outline에서 앞선 단원 것을 남긴다", () => {
    const out = run(OUTLINE3, [
      done("s03", [issue("s03-1", { sourcePage: 12, concept: "Frank-Starling 법칙", category: "essential" })]),
      done("s01", [issue("s01-1", { sourcePage: 12, concept: "Frank-Starling 법칙", category: "optional" })]),
    ]);
    expect(ids(out)).toEqual(["s01-1"]);
    expect(out.result.summary).toEqual({ essential: 0, supplement: 0, optional: 1 });
  });

  it("R-M-21: 같은 단원 안의 중복은 앞의 것을 남긴다", () => {
    const out = run(OUTLINE3, [
      done("s01", [
        issue("s01-1", { sourcePage: 5, concept: "후부하" }),
        issue("s01-2", { sourcePage: 5, concept: "후부하" }),
        issue("s01-3", { sourcePage: 6, concept: "후부하" }),
      ]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s01-3"]);
  });

  it("R-M-21: 셋 이상 겹치면 하나만 남는다", () => {
    const c = { sourcePage: 7, concept: "RAAS" };
    const out = run(OUTLINE3, [
      done("s02", [issue("s02-1", c)]),
      done("s03", [issue("s03-1", c)]),
      done("s01", [issue("s01-1", c)]),
    ]);
    expect(ids(out)).toEqual(["s01-1"]);
  });

  it("R-M-21: sourcePage가 다르면 concept가 같아도 중복이 아니다", () => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { sourcePage: 12, concept: "전부하" })]),
      done("s02", [issue("s02-1", { sourcePage: 13, concept: "전부하" })]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s02-1"]);
  });

  it.each([
    ["Frank-Starling 법칙", "frank starling  법칙."],
    ["Frank-Starling 법칙", "ＦＲＡＮＫ－Starling 법칙"],
    ["Frank-Starling 법칙", "FRANK·STARLING 법칙"],
    ['"후부하"의 정의', "후부하의 정의"],
    ["압수용체 반사 (경로)", "압수용체반사경로"],
    ["심박출량\t정의", "심박출량\n정의"],
    ["전부하", "전부하　"],
  ])("R-M-21·개념 정규화: %j 와 %j 는 중복", (a, b) => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { sourcePage: 3, concept: a })]),
      done("s02", [issue("s02-1", { sourcePage: 3, concept: b })]),
    ]);
    expect(ids(out)).toEqual(["s01-1"]);
  });

  it.each([
    ["Na+ 채널", "Na 채널"],
    ["K+ 유출", "K 유출"],
    ["A→B 경로", "AB 경로"],
    ["P = Q × R", "P Q R"],
    ["전부하", "후부하"],
  ])("개념 정규화: 기호(\\p{S})는 남긴다 — %j 와 %j 는 다르다", (a, b) => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { sourcePage: 3, concept: a })]),
      done("s02", [issue("s02-1", { sourcePage: 3, concept: b })]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s02-1"]);
  });

  it("R-M-22: 정규화 결과가 빈 concept는 중복으로 보지 않는다", () => {
    const out = run(OUTLINE3, [
      done("s01", [
        issue("s01-1", { sourcePage: 3, concept: "—" }),
        issue("s01-2", { sourcePage: 3, concept: "—" }),
        issue("s01-3", { sourcePage: 3, concept: " . " }),
        issue("s01-4", { sourcePage: 3, concept: "" }),
      ]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s01-2", "s01-3", "s01-4"]);
  });

  it("R-M-23: 같은 쪽·같은 인용이라도 concept가 다르면 둘 다 남긴다", () => {
    const quote = "전부하는 이완기말 용적이고, 후부하는 박출 시 이겨야 하는 저항이다.";
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { sourcePage: 13, sourceQuote: quote, concept: "전부하" })]),
      done("s02", [issue("s02-1", { sourcePage: 13, sourceQuote: quote, concept: "후부하" })]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s02-1"]);
  });

  it("R-M-23: 인용이 달라도 쪽·concept가 같으면 중복이다", () => {
    const out = run(OUTLINE3, [
      done("s01", [issue("s01-1", { sourcePage: 13, sourceQuote: "가", concept: "후부하" })]),
      done("s02", [issue("s02-1", { sourcePage: 13, sourceQuote: "나", concept: "후부하" })]),
    ]);
    expect(ids(out)).toEqual(["s01-1"]);
  });

  it("R-M-24: 남은 이슈의 필드를 바꾸지 않는다", () => {
    const a = issue("s01-1", {
      section: "심장 생리",
      concept: "  Frank-Starling 법칙. ",
      category: "supplement",
      sourcePage: 12,
      sourceQuote: "원문 그대로",
      suggestedText: "제안",
      targetParagraphId: "p014",
      targetText: "정리본",
    });
    const out = run(OUTLINE3, [done("s01", [a]), done("s02", [issue("s02-1", { sourcePage: 12, concept: "frank starling 법칙" })])]);
    expect(out.result.issues).toEqual([a]);
  });

  it("R-M-25: 중복을 지운 뒤에도 상대 순서를 유지한다", () => {
    const out = run(OUTLINE3, [
      done("s02", [
        issue("s02-1", { sourcePage: 1, concept: "X" }),
        issue("s02-2", { sourcePage: 2, concept: "Y" }),
        issue("s02-3", { sourcePage: 3, concept: "Z" }),
      ]),
      done("s01", [issue("s01-1", { sourcePage: 2, concept: "y" })]),
      done("s03", [issue("s03-1", { sourcePage: 3, concept: "z" }), issue("s03-2", { sourcePage: 4, concept: "W" })]),
    ]);
    expect(ids(out)).toEqual(["s01-1", "s02-1", "s02-3", "s03-2"]);
  });
});

// ---------------------------------------------------------------------------
// 4.4 summary와 status
// ---------------------------------------------------------------------------

describe("4.4 summary와 status", () => {
  it("R-M-30: summary는 중복을 지운 issues로 다시 센다(입력 summary 무시)", () => {
    const out = run(OUTLINE3, [
      done(
        "s01",
        [
          issue("s01-1", { category: "essential", sourcePage: 1, concept: "A" }),
          issue("s01-2", { category: "supplement", sourcePage: 2, concept: "B" }),
        ],
        { summary: { essential: 99, supplement: 99, optional: 99 } },
      ),
      done("s02", [
        issue("s02-1", { category: "essential", sourcePage: 1, concept: "a" }),
        issue("s02-2", { category: "optional", sourcePage: 3, concept: "C" }),
      ]),
    ]);
    expect(out.result.summary).toEqual({ essential: 1, supplement: 1, optional: 1 });
  });

  it("R-M-31: 알 수 없는 category는 issues에 남기고 summary에 세지 않는다", () => {
    const weird = issue("s01-2", { category: "critical" as unknown as Category });
    const out = mergeResults(CHECK_ID, OUTLINE3, [done("s01", [issue("s01-1")]), done("s02", [])].map((r, i) =>
      i === 0 ? { ...r, issues: [...r.issues, weird], summary: { essential: 1, supplement: 0, optional: 0 } } : r,
    ));
    expect(ids(out)).toEqual(["s01-1", "s01-2"]);
    expect(out.result.summary).toEqual({ essential: 1, supplement: 0, optional: 0 });
  });

  it("R-M-32: 모두 성공하면 done", () => {
    const out = run(OUTLINE3, [done("s01", []), done("s02", []), done("s03", [])]);
    expect(out.result.status).toBe("done");
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual([]);
  });

  it("R-M-32: 하나만 성공해도 done (나머지는 목록으로 알린다)", () => {
    const out = run(OUTLINE3, [failed("s01"), done("s02", [])]);
    expect(out.result.status).toBe("done");
    expect(out.failedSectionIds).toEqual(["s01"]);
    expect(out.missingSectionIds).toEqual(["s03"]);
  });

  it("R-M-32: 이슈가 0개인 성공도 성공 단원이다", () => {
    const out = run(OUTLINE3, [done("s03", [])]);
    expect(out.result.status).toBe("done");
    expect(out.result.issues).toEqual([]);
  });

  it("R-M-33: outline이 비면 failed", () => {
    const out = run([], []);
    expect(out.result).toEqual({
      checkId: CHECK_ID,
      status: "failed",
      summary: { essential: 0, supplement: 0, optional: 0 },
      issues: [],
    });
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual([]);
  });

  it("R-M-33: 결과가 하나도 없으면 failed, 모두 missing", () => {
    const out = run(OUTLINE3, []);
    expect(out.result.status).toBe("failed");
    expect(out.result.issues).toEqual([]);
    expect(out.missingSectionIds).toEqual(["s01", "s02", "s03"]);
  });

  it("R-M-33: 모두 실패하면 failed (실패 결과의 issues가 있어도)", () => {
    const out = run(OUTLINE3, [
      failed("s01", { issues: [issue("s01-1")] }),
      failed("s02"),
      failed("s03"),
    ]);
    expect(out.result.status).toBe("failed");
    expect(out.result.issues).toEqual([]);
    expect(out.result.summary).toEqual({ essential: 0, supplement: 0, optional: 0 });
    expect(out.failedSectionIds).toEqual(["s01", "s02", "s03"]);
  });
});

// ---------------------------------------------------------------------------
// 4.5 실패·누락 단원 목록
// ---------------------------------------------------------------------------

describe("4.5 실패·누락 단원 목록", () => {
  it("R-M-40·41: 둘 다 outline 순서다(입력 순서와 무관)", () => {
    const outline = outlineOf("s01", "s02", "s03", "s04", "s05", "s06");
    const out = run(outline, [failed("s05"), done("s03", []), failed("s02")]);
    expect(out.failedSectionIds).toEqual(["s02", "s05"]);
    expect(out.missingSectionIds).toEqual(["s01", "s04", "s06"]);
  });

  it("R-M-42: 각 단원은 성공·failed·missing 중 정확히 한 곳", () => {
    const outline = outlineOf("s01", "s02", "s03", "s04");
    const out = run(outline, [done("s01", []), failed("s02"), failed("s03"), done("s03", [])]);
    expect(out.failedSectionIds).toEqual(["s02"]);
    expect(out.missingSectionIds).toEqual(["s04"]);
  });
});

// ---------------------------------------------------------------------------
// 4.6 실패 결과 도우미
// ---------------------------------------------------------------------------

describe("4.6 failedSectionResult", () => {
  it("R-M-50: 정해진 값과 같고 다른 필드는 없다", () => {
    expect(failedSectionResult(CHECK_ID, "s02")).toStrictEqual({
      checkId: CHECK_ID,
      sectionId: "s02",
      status: "failed",
      summary: { essential: 0, supplement: 0, optional: 0 },
      issues: [],
    });
  });

  it("R-M-51: 호출마다 새 객체다", () => {
    const a = failedSectionResult(CHECK_ID, "s01");
    const b = failedSectionResult(CHECK_ID, "s01");
    expect(a).not.toBe(b);
    expect(a.summary).not.toBe(b.summary);
    expect(a.issues).not.toBe(b.issues);
    a.summary.essential = 5;
    a.issues.push(issue("s01-1"));
    expect(b.summary.essential).toBe(0);
    expect(b.issues).toEqual([]);
  });

  it("R-M-52: mergeResults에 넣으면 failedSectionIds에 들어간다", () => {
    const out = run(OUTLINE3, [done("s01", []), failedSectionResult(CHECK_ID, "s02")]);
    expect(out.failedSectionIds).toEqual(["s02"]);
    expect(out.missingSectionIds).toEqual(["s03"]);
  });

  it("R-M-52·13: 다시 검사에 성공하면 성공 결과를 쓴다", () => {
    const out = run(OUTLINE3, [
      failedSectionResult(CHECK_ID, "s02"),
      done("s02", [issue("s02-1")]),
    ]);
    expect(ids(out)).toEqual(["s02-1"]);
    expect(out.failedSectionIds).toEqual([]);
  });

  it("R-M-52·10: checkId가 다르면 버린다", () => {
    const out = run(OUTLINE3, [failedSectionResult("c-other", "s02")]);
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual(["s01", "s02", "s03"]);
  });
});

// ---------------------------------------------------------------------------
// 연동: mock-result.json 형태
// ---------------------------------------------------------------------------

describe("연동: shared/mock-result.json", () => {
  it("mock 결과를 단원별로 나눠 뒤섞어 넣으면 mock과 같은 결과가 된다", () => {
    const mock = JSON.parse(
      readFileSync(join(__dirname, "..", "shared", "mock-result.json"), "utf8"),
    ) as { checkId: string; status: "done"; summary: CheckSummary; issues: Issue[] };
    const bySection = (sid: string) => mock.issues.filter((i) => i.id.startsWith(sid + "-"));
    const outline = [
      { id: "s01", title: "심장 생리" },
      { id: "s02", title: "혈압 조절" },
    ];
    const results: SectionCheckResult[] = ["s02", "s01"].map((sid) => ({
      checkId: mock.checkId,
      sectionId: sid,
      status: "done",
      summary: countSummary(bySection(sid)),
      issues: bySection(sid),
    }));
    const out = mergeResults(mock.checkId, outline, results);
    expect(out.result).toEqual({
      checkId: mock.checkId,
      status: mock.status,
      summary: mock.summary,
      issues: mock.issues,
    });
    expect(out.failedSectionIds).toEqual([]);
    expect(out.missingSectionIds).toEqual([]);
  });
});
