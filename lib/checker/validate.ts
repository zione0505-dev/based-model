// 모델 응답 파싱과 항목 검증. 명세: docs/specs/check-claude.md §5.3, §5.4, §5.6
import type { Category, Issue } from "../../shared/types";
import { DROP_REASONS, type DropReason } from "./types";
import { verifyQuote } from "./verifyQuote";

const BLANK = /^\s*$/;
const CATEGORIES: readonly Category[] = ["essential", "supplement", "optional"];
const MODEL_FIELDS = new Set([
  "concept",
  "category",
  "reason",
  "sourcePage",
  "sourceQuote",
  "suggestedText",
  "targetParagraphId",
]);
const CODE_FENCE = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/;

export function isBlank(text: string): boolean {
  return BLANK.test(text);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonBlankString(v: unknown): v is string {
  return typeof v === "string" && !isBlank(v);
}

/** R-C1-21, R-C1-22: issues 배열을 돌려준다. 파싱 실패면 null */
export function parseModelOutput(text: string): unknown[] | null {
  let body = text.trim();
  const fenced = CODE_FENCE.exec(body);
  if (fenced) body = fenced[1];

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.issues)) return null;
  return parsed.issues;
}

export interface ValidateContext {
  sectionId: string;
  sectionTitle: string;
  /** 유효 문단(빈 문단 제외) id → 원문 */
  paragraphs: ReadonlyMap<string, string>;
  /** 쪽 번호 → 쪽 텍스트 */
  pages: ReadonlyMap<number, string>;
}

export interface ValidateOutcome {
  issues: Issue[];
  dropped: Record<DropReason, number>;
  optionalSuggestedNulled: number;
  quoteOver200: number;
  extraFieldsIgnored: number;
}

interface ModelItem {
  concept: string;
  category: Category;
  reason: string;
  sourcePage: number;
  sourceQuote: string;
  suggestedText: string | null;
  targetParagraphId: string;
}

/** R-C1-30~34: 처음 걸린 이유 하나를 돌려준다. 통과하면 정리된 항목 */
function check(raw: unknown, ctx: ValidateContext): DropReason | ModelItem {
  if (!isRecord(raw)) return "missing_field";
  const { concept, category, reason, sourcePage, sourceQuote, suggestedText, targetParagraphId } = raw;
  if (
    !isNonBlankString(concept) ||
    !isNonBlankString(reason) ||
    !isNonBlankString(sourceQuote) ||
    typeof category !== "string" ||
    typeof targetParagraphId !== "string" ||
    typeof sourcePage !== "number" ||
    !Number.isInteger(sourcePage) ||
    !Object.prototype.hasOwnProperty.call(raw, "suggestedText") ||
    (suggestedText !== null && typeof suggestedText !== "string")
  ) {
    return "missing_field";
  }
  if (!(CATEGORIES as readonly string[]).includes(category)) return "invalid_category";
  if (!ctx.paragraphs.has(targetParagraphId)) return "unknown_paragraph";
  const pageText = ctx.pages.get(sourcePage);
  if (pageText === undefined) return "page_out_of_range";
  if (!verifyQuote(sourceQuote, pageText)) return "quote_not_found";

  return {
    concept,
    category: category as Category,
    reason,
    sourcePage,
    sourceQuote,
    suggestedText: suggestedText as string | null,
    targetParagraphId,
  };
}

export function validateItems(items: readonly unknown[], ctx: ValidateContext): ValidateOutcome {
  const out: ValidateOutcome = {
    issues: [],
    dropped: Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>,
    optionalSuggestedNulled: 0,
    quoteOver200: 0,
    extraFieldsIgnored: 0,
  };

  for (const raw of items) {
    // R-C1-39: 남긴 항목·버린 항목 모두 센다
    if (isRecord(raw) && Object.keys(raw).some((k) => !MODEL_FIELDS.has(k))) {
      out.extraFieldsIgnored++;
    }

    const checked = check(raw, ctx);
    if (typeof checked === "string") {
      out.dropped[checked]++;
      continue;
    }

    let suggestedText = checked.suggestedText;
    if (suggestedText !== null && isBlank(suggestedText)) suggestedText = null; // R-C1-37
    if (checked.category === "optional" && suggestedText !== null) {
      suggestedText = null; // R-C1-35
      out.optionalSuggestedNulled++;
    }
    if ([...checked.sourceQuote].length > 200) out.quoteOver200++; // R-C1-38 (코드 포인트)

    // R-C1-50~52: 정해진 필드만 새로 조립한다 (R-C1-39)
    out.issues.push({
      id: `${ctx.sectionId}-${out.issues.length + 1}`,
      section: ctx.sectionTitle,
      concept: checked.concept,
      category: checked.category,
      reason: checked.reason,
      sourcePage: checked.sourcePage,
      sourceQuote: checked.sourceQuote,
      suggestedText,
      targetParagraphId: checked.targetParagraphId,
      targetText: ctx.paragraphs.get(checked.targetParagraphId) as string,
    });
  }
  return out;
}
