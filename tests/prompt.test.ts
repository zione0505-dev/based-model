import { describe, expect, it } from "vitest";
import { buildIssuePrompt } from "../lib/export/prompt";
import type { Issue } from "../shared/types";

const base: Issue = {
  id: "s01-1", section: "1. 당", concept: "개념", category: "supplement", reason: "이유",
  sourcePage: 3, sourceQuote: "강의록  원문\n인용", suggestedText: "제안", targetParagraphId: "p001", targetText: "넣을 자리 문장",
};

describe("buildIssuePrompt", () => {
  it("중요도 순으로 정렬하고 근거·자리·제안을 넣는다", () => {
    const out = buildIssuePrompt([
      { ...base, id: "a", concept: "선택", category: "optional" },
      { ...base, id: "b", concept: "보충", category: "supplement" },
      { ...base, id: "c", concept: "필수", category: "essential", suggestedText: null },
    ]);
    expect(out.indexOf("[빠졌어요] 필수")).toBeLessThan(out.indexOf("[보충하면 좋아요] 보충"));
    expect(out.indexOf("[보충하면 좋아요] 보충")).toBeLessThan(out.indexOf("[이건 뺐네요] 선택"));
    expect(out).toContain('강의록 p.3: "강의록 원문 인용"');
    expect(out).toContain('넣을 자리: "넣을 자리 문장" 근처');
    expect(out).toContain("누락 항목 3개");
    expect(out.match(/제안 문장/g)).toHaveLength(2);
  });

  it("긴 넣을 자리는 앞부분만 쓴다", () => {
    const out = buildIssuePrompt([{ ...base, targetText: "가".repeat(100) }]);
    expect(out).toContain(`"${"가".repeat(60)}…" 근처`);
  });
});
