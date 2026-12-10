// 목차 하나 검사 진입점. 명세: docs/specs/check-claude.md
import type { CheckSummary, SectionCheckResult } from "../../shared/types";
import type { ClaudeClient, ClaudeRequest, ClaudeResponse } from "./claudeClient";
import { CheckInputError, ClaudeOutputParseError, ClaudeTimeoutError } from "./errors";
import {
  PARSE_MAX_ATTEMPTS,
  PARSE_RETRY_MIN_REMAINING_MS,
  REQUEST_TIMEOUT_MS,
  SECTION_DEADLINE_MS,
} from "./limits";
import { buildPrompt, PROMPT_VERSION, promptVersionFor } from "./prompt";
import { DROP_REASONS, type CheckLog, type CheckSectionInput, type DropReason } from "./types";
import { isBlank, parseModelOutput, validateItems } from "./validate";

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
  // R-C1-06: 이미지 쪽은 쪽 집합 안에 있고 겹치지 않아야 한다. 형식·크기는 route가 검사한다
  const imagePages = (input.lecture.images ?? []).map((img) => img.page);
  const pageSet = new Set(pages.map((p) => p.page));
  if (imagePages.some((p) => !pageSet.has(p))) throw new CheckInputError("이미지 쪽 번호가 강의록에 없습니다.");
  if (new Set(imagePages).size !== imagePages.length) throw new CheckInputError("이미지 쪽 번호가 중복됩니다.");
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
    model: null,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    images: 0, // R-C1-66: 호출하지 않으면 0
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

  // R-C1-20, R-C1-23~29: 같은 요청으로 최대 2번, 모든 시도가 목차 예산 하나를 함께 쓴다
  const request = buildPrompt(input);
  log.images = request.cachedContext.filter((b) => b.type === "image").length; // R-C1-66
  log.promptVersion = promptVersionFor(log.images); // R-C1-62
  const items = await callWithBudget(request, client, log);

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

/**
 * R-C1-23~29: 목차 예산(SECTION_DEADLINE_MS) 안에서 client를 부르고 issues 배열을 돌려준다.
 * 경과 시간은 Date.now()로 잰다. 끝나면 예산 타이머를 반드시 지운다 (R-C1-27).
 */
async function callWithBudget(request: ClaudeRequest, client: ClaudeClient, log: CheckLog): Promise<unknown[]> {
  const deadlineAt = Date.now() + SECTION_DEADLINE_MS;
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // 예산 오류를 먼저 확정한 뒤 abort한다. abort로 client가 reject해도 시간 초과로 본다 (R-C1-29)
      timedOut = true;
      reject(new Error("deadline"));
      controller.abort();
    }, SECTION_DEADLINE_MS);
  });
  deadline.catch(() => {}); // 경주가 없을 때 처리되지 않은 rejection을 남기지 않는다

  try {
    for (let attempt = 1; attempt <= PARSE_MAX_ATTEMPTS; attempt++) {
      const remaining = deadlineAt - Date.now();
      if (attempt > 1 && remaining < PARSE_RETRY_MIN_REMAINING_MS) {
        throw new ClaudeOutputParseError(1); // R-C1-23: 재시도할 시간이 부족하다
      }
      log.attempts = attempt as 1 | 2;

      let response: ClaudeResponse;
      try {
        // client가 동기로 throw해도 같은 경로로 처리한다. 늦게 온 결과·오류는 race가 이미 구독해 무시된다
        const call = new Promise<ClaudeResponse>((resolve) =>
          resolve(
            client.complete(request, {
              timeoutMs: Math.min(REQUEST_TIMEOUT_MS, remaining),
              signal: controller.signal,
            }),
          ),
        );
        response = await Promise.race([call, deadline]);
      } catch (e) {
        if (timedOut) throw new ClaudeTimeoutError(attempt as 1 | 2, SECTION_DEADLINE_MS);
        throw e; // R-C1-25
      }

      // R-C1-64, R-C1-65
      if (response.usage) {
        log.usage.inputTokens += response.usage.inputTokens;
        log.usage.outputTokens += response.usage.outputTokens;
        log.usage.cacheCreationInputTokens += response.usage.cacheCreationInputTokens;
        log.usage.cacheReadInputTokens += response.usage.cacheReadInputTokens;
      }
      log.model = response.model ?? null;

      const items = parseModelOutput(response.text);
      if (items !== null) return items;
    }
    throw new ClaudeOutputParseError(2); // R-C1-24
  } finally {
    clearTimeout(timer);
  }
}
