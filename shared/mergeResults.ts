// 단원별 검사 결과 합치기. 명세: docs/specs/merge-results.md
// 브라우저(app/check)가 단원별 /api/check 결과를 하나로 합칠 때 쓴다. 브라우저·Node 공용 순수 함수. (R-M-02, R-M-03)

import type { CheckResult, CheckSummary, Issue, SectionCheckResult } from "./types";

export type MergeResultsOutput = {
  result: CheckResult;
  /** outline에 있는데 쓸 수 있는 결과가 하나도 없는 단원 id. outline 순서 */
  missingSectionIds: string[];
  /** 고른 결과의 status가 "failed"인 단원 id. outline 순서 */
  failedSectionIds: string[];
};

/** 개념 정규화에서 지우는 문자: 공백과 문장부호. 기호(\p{S})는 남긴다 (명세 3절) */
const STRIP = /[\s\p{P}]/gu;

/** 개념 정규화: NFKC → 소문자 → 공백·문장부호 삭제 (명세 3절) */
function normalizeConcept(concept: string): string {
  return concept.normalize("NFKC").toLowerCase().replace(STRIP, "");
}

function emptySummary(): CheckSummary {
  return { essential: 0, supplement: 0, optional: 0 };
}

/** 재시도까지 실패한 단원을 나타내는 결과를 만든다 (R-M-50, R-M-51) */
export function failedSectionResult(checkId: string, sectionId: string): SectionCheckResult {
  return { checkId, sectionId, status: "failed", summary: emptySummary(), issues: [] };
}

export function mergeResults(
  checkId: string,
  outline: readonly { id: string; title: string }[],
  sectionResults: readonly SectionCheckResult[],
): MergeResultsOutput {
  // outline 고유 id, 처음 나온 순서 (R-M-12)
  const order: string[] = [];
  const known = new Set<string>();
  for (const { id } of outline) {
    if (!known.has(id)) {
      known.add(id);
      order.push(id);
    }
  }

  // 단원마다 결과 하나 고르기: done 우선, 같은 상태면 배열에서 뒤의 것 (R-M-10, R-M-11, R-M-13)
  const chosen = new Map<string, SectionCheckResult>();
  for (const r of sectionResults) {
    if (r.checkId !== checkId || !known.has(r.sectionId)) continue;
    const prev = chosen.get(r.sectionId);
    if (prev && prev.status === "done" && r.status !== "done") continue;
    chosen.set(r.sectionId, r);
  }

  const issues: Issue[] = [];
  const seen = new Set<string>();
  const failedSectionIds: string[] = [];
  const missingSectionIds: string[] = [];
  let succeeded = 0;

  for (const id of order) {
    const r = chosen.get(id);
    if (!r) {
      missingSectionIds.push(id); // R-M-41
      continue;
    }
    if (r.status !== "done") {
      failedSectionIds.push(id); // R-M-40, R-M-15
      continue;
    }
    succeeded++;
    // outline 순서, 단원 안은 배열 순서. 앞의 것을 남긴다 (R-M-20, R-M-21, R-M-25)
    for (const issue of r.issues) {
      const norm = normalizeConcept(issue.concept);
      if (norm !== "") {
        const key = `${issue.sourcePage}\u0000${norm}`;
        if (seen.has(key)) continue;
        seen.add(key);
      } // 빈 정규화 결과는 중복 판정에서 뺀다 (R-M-22)
      issues.push({ ...issue }); // 얕은 복사, 필드는 그대로 (R-M-05, R-M-24)
    }
  }

  // summary는 남은 issues로 다시 센다. 알 수 없는 category는 세지 않는다 (R-M-30, R-M-31)
  const summary = emptySummary();
  for (const issue of issues) {
    if (issue.category === "essential" || issue.category === "supplement" || issue.category === "optional") {
      summary[issue.category]++;
    }
  }

  return {
    result: {
      checkId, // R-M-06
      status: succeeded > 0 ? "done" : "failed", // R-M-32, R-M-33
      summary,
      issues,
    },
    missingSectionIds,
    failedSectionIds,
  };
}
