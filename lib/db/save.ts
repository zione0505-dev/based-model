// POST /api/save 요청 검사와 issues 행 만들기. 담당: C 이유경
//
// 저장하는 것은 이슈 하나당 정해진 칸뿐이다. 강의록·정리본 원문 전체나 원본 파일은 받지도 저장하지도 않는다.
// 강의록에서 온 인용(sourceQuote)과 정리본 문단(targetText)은 서버가 저장 직전에 200자(코드 포인트)로 자른다.
// 그 밖의 글자 칸은 길이 상한을 넘으면 400으로 거절한다 (원문을 통째로 넣는 것을 막는다).

import type { Category, CheckSummary, Issue, SaveRequest } from "../../shared/types";
import { charLength, isUuid, truncateChars } from "./request";

/** 한 번에 저장할 수 있는 최대 이슈 수 */
export const MAX_ISSUES = 500;
/** issue id·section·concept·targetParagraphId 최대 글자 수 */
export const MAX_SHORT_CHARS = 200;
/** reason·suggestedText 최대 글자 수 */
export const MAX_LONG_CHARS = 2000;

const CATEGORIES: readonly Category[] = ["essential", "supplement", "optional"];

export interface IssueRow {
  check_id: string;
  user_id: string;
  issue_id: string;
  section: string;
  concept: string;
  category: Category;
  reason: string;
  source_page: number;
  source_quote: string;
  suggested_text: string | null;
  target_paragraph_id: string;
  target_text: string;
  accepted: boolean;
}

type Parsed = { ok: true; value: SaveRequest } | { ok: false; field: string; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function textField(o: Record<string, unknown>, key: string, max: number, { allowEmpty = false } = {}): string | null {
  const v = o[key];
  if (typeof v !== "string") return null;
  if (!allowEmpty && v.trim() === "") return null;
  if (charLength(v) > max) return null;
  return v;
}

/** SaveRequest 형식 검사. checkId 형식은 여기서 보고, 본인 것인지는 route가 DB로 확인한다 */
export function parseSaveRequest(body: unknown): Parsed {
  if (!isObject(body)) return { ok: false, field: "body", message: "요청 본문은 객체여야 합니다." };
  if (!isUuid(body.checkId)) return { ok: false, field: "checkId", message: "checkId 형식이 올바르지 않습니다." };
  if (!Array.isArray(body.issues)) return { ok: false, field: "issues", message: "issues는 배열이어야 합니다." };
  if (body.issues.length > MAX_ISSUES) {
    return { ok: false, field: "issues", message: `issues는 최대 ${MAX_ISSUES}개까지 저장할 수 있습니다.` };
  }
  if (!Array.isArray(body.acceptedIssueIds) || !body.acceptedIssueIds.every((x) => typeof x === "string")) {
    return { ok: false, field: "acceptedIssueIds", message: "acceptedIssueIds는 문자열 배열이어야 합니다." };
  }

  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < body.issues.length; i++) {
    const raw: unknown = body.issues[i];
    const at = (f: string) => `issues[${i}].${f}`;
    if (!isObject(raw)) return { ok: false, field: `issues[${i}]`, message: "이슈는 객체여야 합니다." };

    const id = textField(raw, "id", MAX_SHORT_CHARS);
    if (id === null) return { ok: false, field: at("id"), message: `id는 1~${MAX_SHORT_CHARS}자 문자열이어야 합니다.` };
    if (seen.has(id)) return { ok: false, field: at("id"), message: `이슈 id "${id}"가 두 번 들어 있습니다.` };
    seen.add(id);

    const section = textField(raw, "section", MAX_SHORT_CHARS);
    const concept = textField(raw, "concept", MAX_SHORT_CHARS);
    const reason = textField(raw, "reason", MAX_LONG_CHARS);
    const targetParagraphId = textField(raw, "targetParagraphId", MAX_SHORT_CHARS);
    if (section === null) return { ok: false, field: at("section"), message: `section은 1~${MAX_SHORT_CHARS}자여야 합니다.` };
    if (concept === null) return { ok: false, field: at("concept"), message: `concept은 1~${MAX_SHORT_CHARS}자여야 합니다.` };
    if (reason === null) return { ok: false, field: at("reason"), message: `reason은 1~${MAX_LONG_CHARS}자여야 합니다.` };
    if (targetParagraphId === null) {
      return { ok: false, field: at("targetParagraphId"), message: `targetParagraphId는 1~${MAX_SHORT_CHARS}자여야 합니다.` };
    }

    if (!CATEGORIES.includes(raw.category as Category)) {
      return { ok: false, field: at("category"), message: "category는 essential·supplement·optional 중 하나여야 합니다." };
    }
    if (typeof raw.sourcePage !== "number" || !Number.isInteger(raw.sourcePage) || raw.sourcePage < 1) {
      return { ok: false, field: at("sourcePage"), message: "sourcePage는 1 이상의 정수여야 합니다." };
    }
    // 인용과 정리본 문단은 길이와 상관없이 받고 저장할 때 자른다 (빈 문자열은 받지 않는다)
    if (typeof raw.sourceQuote !== "string" || raw.sourceQuote.trim() === "") {
      return { ok: false, field: at("sourceQuote"), message: "sourceQuote는 빈 문자열이 아니어야 합니다." };
    }
    if (typeof raw.targetText !== "string") {
      return { ok: false, field: at("targetText"), message: "targetText는 문자열이어야 합니다." };
    }
    let suggestedText: string | null = null;
    if (raw.suggestedText !== null) {
      suggestedText = textField(raw, "suggestedText", MAX_LONG_CHARS, { allowEmpty: true });
      if (suggestedText === null) {
        return { ok: false, field: at("suggestedText"), message: `suggestedText는 null이거나 ${MAX_LONG_CHARS}자 이하여야 합니다.` };
      }
    }

    issues.push({
      id,
      section,
      concept,
      category: raw.category as Category,
      reason,
      sourcePage: raw.sourcePage,
      sourceQuote: raw.sourceQuote,
      suggestedText,
      targetParagraphId,
      targetText: raw.targetText,
    });
  }

  return { ok: true, value: { checkId: body.checkId, issues, acceptedIssueIds: body.acceptedIssueIds as string[] } };
}

/** 저장할 issues 행. sourceQuote·targetText는 여기서 200자로 자른다 */
export function toIssueRows(req: SaveRequest, userId: string): IssueRow[] {
  const accepted = new Set(req.acceptedIssueIds);
  return req.issues.map((i) => ({
    check_id: req.checkId,
    user_id: userId,
    issue_id: i.id,
    section: i.section,
    concept: i.concept,
    category: i.category,
    reason: i.reason,
    source_page: i.sourcePage,
    source_quote: truncateChars(i.sourceQuote),
    suggested_text: i.suggestedText,
    target_paragraph_id: i.targetParagraphId,
    target_text: truncateChars(i.targetText),
    accepted: accepted.has(i.id),
  }));
}

export function summarize(issues: Issue[]): CheckSummary {
  const summary: CheckSummary = { essential: 0, supplement: 0, optional: 0 };
  for (const i of issues) summary[i.category]++;
  return summary;
}
