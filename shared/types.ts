// 공용 타입. 변경 시 3명 합의 후 docs/api-contract.md와 함께 수정한다.

export type Category = "essential" | "supplement" | "optional";

export type CheckStatus = "pending" | "processing" | "done" | "failed";

export interface Issue {
  id: string;
  section: string;
  concept: string;
  category: Category;
  reason: string;
  /** 강의록 PDF 페이지 번호 */
  sourcePage: number;
  /** 강의록 원문 인용. 지어내지 않는다. */
  sourceQuote: string;
  /** 추가 제안 문장. 제안할 수 없으면 null */
  suggestedText: string | null;
  /** 메모를 달 기존 정리본 문단 ID */
  targetParagraphId: string;
  /** 해당 문단의 원문 (수정하지 않는다) */
  targetText: string;
}

export interface CheckSummary {
  essential: number;
  supplement: number;
  optional: number;
}

export interface CheckResult {
  checkId: string;
  status: CheckStatus;
  summary: CheckSummary;
  issues: Issue[];
}
