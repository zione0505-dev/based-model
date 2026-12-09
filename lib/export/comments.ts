// 메모 문구 만들기와 메모 위치 찾기. XML을 다루지 않는 순수 함수만 둔다.

import type { Category, Issue } from "../../shared/types";

export const CATEGORY_LABEL: Record<Category, string> = {
  essential: "빠졌어요",
  supplement: "보충하면 좋아요",
  optional: "이건 뺐네요",
};

export const NOT_FOUND_TITLE = "위치를 못 찾은 항목";

/** 메모 한 개의 줄 목록. 줄마다 메모 안의 문단 하나가 된다. */
export function issueCommentLines(issue: Issue): string[] {
  const lines = [
    `[${CATEGORY_LABEL[issue.category]}] ${issue.concept}`,
    `근거: 강의록 ${issue.sourcePage}쪽`,
    `"${issue.sourceQuote}"`,
  ];
  if (issue.suggestedText) lines.push(`추가 제안: ${issue.suggestedText}`);
  return lines;
}

/** 못 찾은 항목들을 첫 문단 메모 하나로 모을 때의 줄 목록 */
export function notFoundCommentLines(issues: Issue[]): string[] {
  const lines = [`${NOT_FOUND_TITLE} (${issues.length}개)`];
  for (const issue of issues) {
    lines.push("");
    lines.push(...issueCommentLines(issue));
    lines.push(`원래 위치: ${issue.targetParagraphId} / 찾던 문장: "${issue.targetText}"`);
  }
  return lines;
}

export type LocateMethod = "id" | "text" | "notFound";

export interface LocatedIssue {
  issue: Issue;
  /** 메모를 달 문단 순서(0부터). 못 찾으면 null */
  index: number | null;
  method: LocateMethod;
}

/** 공백 차이(줄바꿈·탭·연속 공백)는 무시하고 비교한다 */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * 이슈마다 메모를 달 문단을 찾는다.
 * 1) targetParagraphId 문단에 targetText가 들어 있으면 그 문단
 * 2) 아니면 전체 문단에서 targetText를 글자로 찾는다. 여러 곳이면 원래 번호와 가장 가까운 문단
 * 3) 그래도 없으면 notFound (호출한 쪽이 첫 문단 메모로 모은다)
 */
export function locateIssues(
  paragraphs: { id: string; text: string }[],
  issues: Issue[],
): LocatedIssue[] {
  const normalized = paragraphs.map((p) => normalizeText(p.text));
  const idToIndex = new Map(paragraphs.map((p, i) => [p.id, i]));

  return issues.map((issue) => {
    const target = normalizeText(issue.targetText ?? "");
    const idIndex = idToIndex.get(issue.targetParagraphId);

    if (idIndex !== undefined && normalized[idIndex].includes(target)) {
      return { issue, index: idIndex, method: "id" };
    }
    if (target === "") {
      return { issue, index: null, method: "notFound" };
    }

    const candidates: number[] = [];
    normalized.forEach((text, i) => {
      if (text.includes(target)) candidates.push(i);
    });
    if (candidates.length === 0) {
      return { issue, index: null, method: "notFound" };
    }

    const anchor = idIndex ?? idNumberToIndex(issue.targetParagraphId) ?? 0;
    let best = candidates[0];
    for (const c of candidates) {
      if (Math.abs(c - anchor) < Math.abs(best - anchor)) best = c;
    }
    return { issue, index: best, method: "text" };
  });
}

/** "p014" → 13. 형식이 다르면 null */
function idNumberToIndex(id: string): number | null {
  const m = /^p(\d+)$/.exec(id);
  return m ? Number(m[1]) - 1 : null;
}
