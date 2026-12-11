// 평가 스크립트의 단원 실행. 명세: docs/specs/eval-testsets.md 2.2절, 4.11절(R-E-90~94), 5.2절 6~7단계

import type { ClaudeClient } from "../../lib/checker/claudeClient";
import { checkSection } from "../../lib/checker/checkSection";
import {
  CheckInputError,
  ClaudeConfigError,
  ClaudeRefusalError,
  ClaudeUnavailableError,
} from "../../lib/checker/errors";
import type { CheckLog, CheckSectionInput } from "../../lib/checker/types";
import { failedSectionResult } from "../../shared/mergeResults";
import type { SectionCheckResult } from "../../shared/types";

/** 4.11절. 전체 중단 원인 */
export type EvalAbortReason = "billing" | "auth" | "config";

/** R-E-93: ClaudeUnavailableError → 그 reason, ClaudeConfigError → "config", 그 밖 → null */
export function evalAbortReason(e: unknown): EvalAbortReason | null {
  if (e instanceof ClaudeUnavailableError) return e.reason;
  if (e instanceof ClaudeConfigError) return "config";
  return null;
}

/** R-E-90·92: 전체 중단. message는 reason만으로 만든 고정 문장 (R-E-94) */
export class EvalAbortError extends Error {
  readonly reason: EvalAbortReason;
  constructor(reason: EvalAbortReason) {
    super(`Claude API를 쓸 수 없어 평가 전체를 중단했습니다(원인: ${reason}).`);
    this.name = "EvalAbortError";
    this.reason = reason;
  }
}

export type CheckSectionFn = (
  input: CheckSectionInput,
  client: ClaudeClient,
) => Promise<{ result: SectionCheckResult; log: CheckLog }>;

export type SectionOutcome = {
  sectionId: string;
  result: SectionCheckResult;
  /** 성공한 시도의 로그. 실패하면 null */
  log: CheckLog | null;
  attempts: number;
  error: string | null;
};

function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const extra = e as Error & { code?: unknown; status?: unknown };
  const tag = extra.code ?? extra.status;
  return tag === undefined ? `${e.name}: ${e.message}` : `${e.name} (${String(tag)}): ${e.message}`;
}

/** 한 번의 runAllSections 안에서 공유하는 중단 표시 */
type AbortState = { aborted: boolean };

/**
 * 5.2절 7단계. 중단 원인 오류는 재시도·출력 없이 EvalAbortError로 던진다(R-E-90, R-E-92).
 * 입력·거절 오류는 재시도하지 않고, 그 밖은 1번 재시도한다
 */
async function runSection(
  input: CheckSectionInput,
  client: ClaudeClient,
  check: CheckSectionFn,
  state: AbortState,
): Promise<SectionOutcome> {
  const sectionId = input.section.id;
  for (let attempt = 1; ; attempt++) {
    try {
      const { result, log } = await check(input, client);
      console.log(`  ${sectionId} 완료 (지적 ${result.issues.length}개${attempt > 1 ? ", 재시도 후" : ""})`);
      return { sectionId, result, log, attempts: attempt, error: null };
    } catch (e) {
      const reason = evalAbortReason(e);
      if (reason !== null) {
        state.aborted = true;
        throw new EvalAbortError(reason);
      }
      // 다른 단원이 이미 중단시켰으면 재시도·출력하지 않는다. 결과는 어차피 버려진다
      if (state.aborted) {
        return { sectionId, result: failedSectionResult(input.checkId, sectionId), log: null, attempts: attempt, error: describeError(e) };
      }
      const retryable = !(e instanceof CheckInputError || e instanceof ClaudeRefusalError);
      if (retryable && attempt < 2) {
        console.log(`  ${sectionId} 실패, 1번 다시 시도: ${describeError(e)}`);
        continue;
      }
      console.log(`  ${sectionId} 실패: ${describeError(e)}`);
      return { sectionId, result: failedSectionResult(input.checkId, sectionId), log: null, attempts: attempt, error: describeError(e) };
    }
  }
}

/**
 * 5.2절 6~7단계. 첫 단원 단독, 응답 뒤 나머지는 최대 2개씩 동시에. 결과는 입력 순서.
 * 중단 원인 오류가 나면 EvalAbortError로 거부한다 (R-E-90). check 기본값은 checkSection
 */
export async function runAllSections(
  inputs: readonly CheckSectionInput[],
  client: ClaudeClient,
  check: CheckSectionFn = checkSection,
): Promise<SectionOutcome[]> {
  const out: SectionOutcome[] = new Array(inputs.length);
  if (inputs.length === 0) return out;
  const state: AbortState = { aborted: false };
  out[0] = await runSection(inputs[0], client, check, state);
  let next = 1;
  // R-E-90: 중단되면 새 단원을 꺼내지 않는다. Promise.all은 첫 거부에서 바로 거부하므로 동시 호출을 기다리지 않는다
  const worker = async () => {
    while (!state.aborted && next < inputs.length) {
      const i = next++;
      out[i] = await runSection(inputs[i], client, check, state);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}

/** 콘솔 한 줄: `✖ 전체 중단 (원인: <reason>)` (R-E-92) */
export function abortLine(reason: EvalAbortReason): string {
  return `✖ 전체 중단 (원인: ${reason})`;
}
