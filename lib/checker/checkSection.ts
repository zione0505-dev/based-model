// 목차 하나 검사 진입점. 명세: docs/specs/check-claude.md
import type { CheckSummary, SectionCheckResult } from "../../shared/types";
import type { ClaudeClient } from "./claudeClient";
import { CheckInputError, ClaudeOutputParseError } from "./errors";
import { buildPrompt, PROMPT_VERSION } from "./prompt";
import { DROP_REASONS, type CheckLog, type CheckSectionInput, type DropReason } from "./types";
import { isBlank, parseModelOutput, validateItems } from "./validate";

const MAX_ATTEMPTS = 2; // R-C1-23: 파싱 실패 시 1회만 재시도

/** R-C1-01~03. 메시지에 입력 텍스트를 넣지 않는다 */
function assertInput(input: CheckSectionInput): void {
  const pages = input.lecture.pages;
  if (pages.length === 0) throw new CheckInputError("강의록 쪽이 비어 있습니다.");
  if (new Set(pages.map((p) => p.page)).size !== pages.length) {
    throw new CheckInputError("강의록 쪽 번호가 중복됩니다.");
  }
  const ids = input.note.paragraphs.map((p) => p.id);
  if (new Set(ids).size !== ids.length) {
    throw new CheckInputError("정리본 문단 ID가 중복됩니다.");
  }
}

function emptyDropped(): Record<DropReason, number> {
  return Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>;
}

export async function checkSection(
  input: CheckSectionInput,
  client: ClaudeClient,
): Promise<{ result: SectionCheckResult; log: CheckLog }> {
  assertInput(input);

  const log: CheckLog = {
    promptVersion: PROMPT_VERSION,
    attempts: 0,
    skipped: null,
    outlineMissing: !input.outline || input.outline.length === 0, // R-C1-05
    received: 0,
    kept: 0,
    dropped: emptyDropped(),
    optionalSuggestedNulled: 0,
    quoteOver200: 0,
    extraFieldsIgnored: 0,
  };
  const result: SectionCheckResult = {
    checkId: input.checkId,
    sectionId: input.section.id,
    status: "done", // R-C1-54: 실패는 throw로 알린다
    summary: { essential: 0, supplement: 0, optional: 0 },
    issues: [],
  };

  const paragraphs = new Map(
    input.note.paragraphs.filter((p) => !isBlank(p.text)).map((p) => [p.id, p.text] as const),
  );
  if (paragraphs.size === 0) {
    log.skipped = "no_paragraphs"; // R-C1-04
    return { result, log };
  }

  // R-C1-20, R-C1-23~25: 같은 요청으로 최대 2번. client 오류는 잡지 않고 그대로 전달
  const request = buildPrompt(input);
  let items: unknown[] | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && items === null; attempt++) {
    const { text } = await client.complete(request);
    log.attempts = attempt as 1 | 2;
    items = parseModelOutput(text);
  }
  if (items === null) throw new ClaudeOutputParseError();

  const outcome = validateItems(items, {
    sectionId: input.section.id,
    sectionTitle: input.section.title,
    paragraphs,
    pages: new Map(input.lecture.pages.map((p) => [p.page, p.text] as const)),
  });

  const summary: CheckSummary = { essential: 0, supplement: 0, optional: 0 };
  for (const issue of outcome.issues) summary[issue.category]++; // R-C1-53

  result.issues = outcome.issues;
  result.summary = summary;
  log.received = items.length;
  log.kept = outcome.issues.length;
  log.dropped = outcome.dropped;
  log.optionalSuggestedNulled = outcome.optionalSuggestedNulled;
  log.quoteOver200 = outcome.quoteOver200;
  log.extraFieldsIgnored = outcome.extraFieldsIgnored;
  return { result, log };
}
