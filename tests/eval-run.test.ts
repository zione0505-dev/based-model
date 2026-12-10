// 명세: docs/specs/eval-testsets.md 2.2절, 4.11절(R-E-90~94), 5.2절 7단계, 6.1절
// 가짜 check 함수만 쓴다. 실제 API, 테스트 세트 파일, docs/plans/eval.md는 쓰지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClaudeClient } from "../lib/checker/claudeClient";
import {
  CheckInputError,
  ClaudeConfigError,
  ClaudeRefusalError,
  ClaudeTimeoutError,
  ClaudeUnavailableError,
} from "../lib/checker/errors";
import { DROP_REASONS, type CheckLog, type CheckSectionInput, type DropReason } from "../lib/checker/types";
import { abortLine, EvalAbortError, evalAbortReason, runAllSections, type CheckSectionFn } from "../scripts/eval/run";

// ---------------------------------------------------------------------------
// 가짜 입력과 check
// ---------------------------------------------------------------------------

const CLIENT = {} as ClaudeClient; // check를 주입하므로 쓰이지 않는다
const MARKER = "ORIGINAL-ERROR-MARKER-7f3a";

function inputs(n: number): CheckSectionInput[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `s${String(i + 1).padStart(2, "0")}`;
    return {
      checkId: "eval-test",
      section: { id, title: `단원 ${i + 1}` },
      note: { fileName: "planted.docx", format: "docx", paragraphs: [{ id: `${id}-p1`, text: "문단" }] },
      lecture: { fileName: "lecture.pdf", pages: [{ page: 1, text: "강의록" }] },
    } as CheckSectionInput;
  });
}

function fakeLog(): CheckLog {
  return {
    promptVersion: "test",
    attempts: 1,
    skipped: null,
    outlineMissing: false,
    received: 0,
    kept: 0,
    dropped: Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>,
    optionalSuggestedNulled: 0,
    quoteOver200: 0,
    extraFieldsIgnored: 0,
    model: "fake-model",
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    images: 0,
  };
}

/** 한 번의 호출에 대한 동작: 오류를 던지거나, 주어진 promise를 기다리거나, 바로 성공 */
type Step = Error | Promise<void> | "ok";

/** 단원 id별 호출 순서대로 동작을 정한다. 정하지 않은 호출은 바로 성공 */
function fakeCheck(plan: Record<string, Step[]> = {}) {
  const calls: string[] = [];
  const check: CheckSectionFn = async (input) => {
    const id = input.section.id;
    const nth = calls.filter((c) => c === id).length;
    calls.push(id);
    const step = plan[id]?.[nth] ?? "ok";
    if (step instanceof Error) throw step;
    if (step !== "ok") await step;
    return { result: { checkId: input.checkId, sectionId: id, status: "done", summary: { essential: 0, supplement: 0, optional: 0 }, issues: [] }, log: fakeLog() };
  };
  return { check, calls };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const printed = () => [...logSpy.mock.calls, ...errSpy.mock.calls].map((c) => c.map(String).join(" ")).join("\n");

// ---------------------------------------------------------------------------
// R-E-93 evalAbortReason
// ---------------------------------------------------------------------------

describe("evalAbortReason (R-E-93)", () => {
  it("ClaudeUnavailableError는 그 reason", () => {
    expect(evalAbortReason(new ClaudeUnavailableError("billing", 402))).toBe("billing");
    expect(evalAbortReason(new ClaudeUnavailableError("billing", 400))).toBe("billing");
    expect(evalAbortReason(new ClaudeUnavailableError("auth", 401))).toBe("auth");
    expect(evalAbortReason(new ClaudeUnavailableError("auth", 403))).toBe("auth");
  });

  it("ClaudeConfigError는 config", () => {
    expect(evalAbortReason(new ClaudeConfigError("ANTHROPIC_API_KEY가 없습니다"))).toBe("config");
  });

  it("그 밖은 null", () => {
    expect(evalAbortReason(new ClaudeRefusalError(null))).toBeNull();
    expect(evalAbortReason(new ClaudeTimeoutError(2, 1000))).toBeNull();
    expect(evalAbortReason(new CheckInputError("잘못된 입력"))).toBeNull();
    expect(evalAbortReason(new Error("x"))).toBeNull();
    expect(evalAbortReason("billing")).toBeNull();
    expect(evalAbortReason(null)).toBeNull();
    expect(evalAbortReason(undefined)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// R-E-92·94 메시지와 콘솔 한 줄
// ---------------------------------------------------------------------------

describe("EvalAbortError와 abortLine (R-E-92, R-E-94)", () => {
  it("abortLine은 정해진 한 줄", () => {
    expect(abortLine("billing")).toBe("✖ 전체 중단 (원인: billing)");
    expect(abortLine("auth")).toBe("✖ 전체 중단 (원인: auth)");
    expect(abortLine("config")).toBe("✖ 전체 중단 (원인: config)");
    for (const r of ["billing", "auth", "config"] as const) expect(abortLine(r)).not.toContain("\n");
  });

  it("EvalAbortError는 reason을 갖고, 메시지는 reason만으로 만든다", () => {
    const e = new EvalAbortError("auth");
    expect(e).toBeInstanceOf(Error);
    expect(e.reason).toBe("auth");
    expect(e.name).toBe("EvalAbortError");
    expect(e.message).toContain("auth");
    // 고정 문장: 같은 reason이면 같은 메시지, reason이 다르면 다른 메시지
    expect(new EvalAbortError("billing").message).toBe(new EvalAbortError("billing").message);
    expect(new EvalAbortError("billing").message).toContain("billing");
    expect(new EvalAbortError("billing").message).not.toBe(new EvalAbortError("config").message);
  });
});

// ---------------------------------------------------------------------------
// R-E-90 전체 중단
// ---------------------------------------------------------------------------

describe("runAllSections 전체 중단 (R-E-90)", () => {
  it("첫 단원에서 크레딧 오류 → 호출 1번, 재시도 없이 EvalAbortError(billing)", async () => {
    const { check, calls } = fakeCheck({ s01: [new ClaudeUnavailableError("billing", 402)] });
    const err = await runAllSections(inputs(4), CLIENT, check).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EvalAbortError);
    expect((err as EvalAbortError).reason).toBe("billing");
    await flush();
    expect(calls).toEqual(["s01"]);
  });

  it("5개 중 3번째에서 인증 오류 → 동시 호출을 기다리지 않고 거부하고, 그 뒤 새 단원은 시작하지 않음", async () => {
    const slow = deferred(); // s02는 s03이 실패한 뒤에도 끝나지 않은 채로 둔다
    const { check, calls } = fakeCheck({ s02: [slow.promise], s03: [new ClaudeUnavailableError("auth", 401)] });

    const err = await runAllSections(inputs(5), CLIENT, check).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EvalAbortError);
    expect((err as EvalAbortError).reason).toBe("auth");

    // s02가 끝나도 그 작업이 s04·s05를 꺼내지 않아야 한다
    slow.resolve();
    await flush();
    await flush();
    expect(calls).toEqual(["s01", "s02", "s03"]);
  });

  it("설정 오류 → 재시도 없이 EvalAbortError(config)", async () => {
    const { check, calls } = fakeCheck({ s02: [new ClaudeConfigError(MARKER)] });
    const err = await runAllSections(inputs(2), CLIENT, check).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EvalAbortError);
    expect((err as EvalAbortError).reason).toBe("config");
    await flush();
    expect(calls).toEqual(["s01", "s02"]);
  });

  it("중단 오류의 메시지와 콘솔에 원래 오류 내용과 그 단원의 실패 줄이 없음 (R-E-92, R-E-94)", async () => {
    const { check } = fakeCheck({ s02: [new ClaudeConfigError(MARKER)] });
    const err = (await runAllSections(inputs(3), CLIENT, check).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(EvalAbortError);
    expect(err.message).not.toContain(MARKER);
    await flush();
    const out = printed();
    expect(out).not.toContain(MARKER);
    expect(out).not.toMatch(/s02[^\n]*실패/);
  });
});

// ---------------------------------------------------------------------------
// 회귀: 5.2절 6~7단계의 기존 동작
// ---------------------------------------------------------------------------

describe("runAllSections 기존 재시도 규칙 (5.2절 7단계)", () => {
  it("모두 성공 → 결과는 입력 순서, attempts 1, error null", async () => {
    const late = deferred();
    const { check } = fakeCheck({ s02: [late.promise] });
    const run = runAllSections(inputs(4), CLIENT, check);
    await flush();
    late.resolve(); // s02가 s03보다 늦게 끝나도 순서는 입력 순서
    const out = await run;
    expect(out.map((o) => o.sectionId)).toEqual(["s01", "s02", "s03", "s04"]);
    for (const o of out) {
      expect(o.attempts).toBe(1);
      expect(o.error).toBeNull();
      expect(o.log).not.toBeNull();
      expect(o.result.status).toBe("done");
    }
  });

  it("일반 오류 1번 → 그 단원만 1번 재시도해 성공", async () => {
    const { check, calls } = fakeCheck({ s02: [new Error("일시 오류")] });
    const out = await runAllSections(inputs(3), CLIENT, check);
    expect(calls.filter((c) => c === "s02")).toHaveLength(2);
    expect(out[1]).toMatchObject({ sectionId: "s02", attempts: 2, error: null });
    expect(out[1].result.status).toBe("done");
  });

  it("시간 초과 2번 → 2번 시도 후 그 단원만 실패, 다른 단원은 계속", async () => {
    const { check, calls } = fakeCheck({ s01: [new ClaudeTimeoutError(2, 1000), new ClaudeTimeoutError(2, 1000)] });
    const out = await runAllSections(inputs(3), CLIENT, check);
    expect(calls.filter((c) => c === "s01")).toHaveLength(2);
    expect(out[0].attempts).toBe(2);
    expect(out[0].error).not.toBeNull();
    expect(out[0].log).toBeNull();
    expect(out[0].result).toMatchObject({ sectionId: "s01", status: "failed", issues: [] });
    expect(out[1].result.status).toBe("done");
    expect(out[2].result.status).toBe("done");
  });

  it("거절·입력 오류 → 재시도 없이 그 단원만 실패", async () => {
    const { check, calls } = fakeCheck({ s02: [new ClaudeRefusalError(null)], s03: [new CheckInputError("잘못된 입력")] });
    const out = await runAllSections(inputs(4), CLIENT, check);
    expect(calls.filter((c) => c === "s02")).toHaveLength(1);
    expect(calls.filter((c) => c === "s03")).toHaveLength(1);
    expect(out[1]).toMatchObject({ attempts: 1, log: null });
    expect(out[1].result.status).toBe("failed");
    expect(out[2]).toMatchObject({ attempts: 1, log: null });
    expect(out[2].result.status).toBe("failed");
    expect(out[3].result.status).toBe("done");
  });

  it("빈 입력 → 빈 배열, 호출 없음", async () => {
    const { check, calls } = fakeCheck();
    expect(await runAllSections([], CLIENT, check)).toEqual([]);
    expect(calls).toEqual([]);
  });
});
