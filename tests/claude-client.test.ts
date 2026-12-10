// 명세: docs/specs/claude-client.md
// 실제 API·네트워크를 쓰지 않는다. SDK는 주입한 가짜 객체로 대체한다.
// 강의록·정리본은 실제 학습자료가 아닌 [예시] 문장을 쓴다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it, vi } from "vitest";
import {
  buildMessageParams,
  buildSdkOptions,
  classifyUnavailable,
  createAnthropicClaudeClient,
  DEFAULT_MODEL,
  isClaudeApiError,
  parseMessage,
  readConfig,
  type ClientConfig,
  type SdkLike,
} from "../lib/checker/anthropicClient";
import type { ClaudeRequest, ContextBlock } from "../lib/checker/claudeClient";
import {
  ClaudeConfigError,
  ClaudeRefusalError,
  ClaudeTruncatedError,
  ClaudeUnavailableError,
} from "../lib/checker/errors";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "../lib/checker/limits";
import { OUTPUT_SCHEMA, PROMPT_VERSION } from "../lib/checker/prompt";

// ---------------------------------------------------------------------------
// 테스트 데이터
// ---------------------------------------------------------------------------

const FAKE_KEY = "sk-test-FAKEKEY-0000";
const ENV = { ANTHROPIC_API_KEY: FAKE_KEY };

const CACHED_TEXT = "<lecture>\n[page 1]\nCACHED-② [예시] 이완기말 용적\n</lecture>";

const REQ: ClaudeRequest = {
  system: "SYSTEM-① [예시] 지시문",
  cachedContext: [{ type: "text", text: CACHED_TEXT }],
  userContent: '<section id="s01">\n제목: [예시]\n\n[p001] USER-③ 심박출량\n</section>',
};

const CONFIG_ON: ClientConfig = { model: "claude-sonnet-5-5", structuredOutput: true };
const CONFIG_OFF: ClientConfig = { model: "claude-sonnet-5-5", structuredOutput: false };

const REPLY_TEXT = '{"issues":[]}';

function message(over: Record<string, unknown> = {}): BetaMessage {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text: REPLY_TEXT, citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    stop_details: null,
    usage: {
      input_tokens: 120,
      output_tokens: 45,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 3000,
    },
    ...over,
  } as unknown as BetaMessage;
}

/** 받은 요청을 기록하고 미리 정한 응답(또는 오류)을 돌려주는 가짜 SDK */
function fakeSdk(result: BetaMessage | Error = message()) {
  const create = vi.fn<SdkLike["beta"]["messages"]["create"]>(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const sdk: SdkLike = { beta: { messages: { create } } };
  return { sdk, create };
}

function params(config: ClientConfig = CONFIG_ON): Record<string, unknown> {
  return buildMessageParams(REQ, config) as Record<string, unknown>;
}

/** 중첩 객체에서 키 경로를 따라 값을 꺼낸다(any 없이 스키마를 읽기 위해) */
function at(obj: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], obj);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function errorOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 5.1 설정
// ---------------------------------------------------------------------------

describe("5.1 설정", () => {
  it.each([
    ["키 없음", {}],
    ["빈 문자열", { ANTHROPIC_API_KEY: "" }],
    ["공백뿐", { ANTHROPIC_API_KEY: "  \n" }],
  ])("R-CL-01·02 %s → ClaudeConfigError, SDK 호출 0회", (_label, env) => {
    const { sdk, create } = fakeSdk();
    const err = errorOf(() => createAnthropicClaudeClient({ env, sdk }));
    expect(err).toBeInstanceOf(ClaudeConfigError);
    expect((err as ClaudeConfigError).code).toBe("CLAUDE_CONFIG_INVALID");
    expect(create).not.toHaveBeenCalled();
  });

  it("R-CL-01·02 SDK를 주입하지 않아도 키가 없으면 SDK를 만들기 전에 throw한다", () => {
    expect(() => createAnthropicClaudeClient({ env: {} })).toThrow(ClaudeConfigError);
  });

  it("R-CL-03·06 SDK 생성 옵션: apiKey 명시, authToken null, limits.ts의 timeout·maxRetries", () => {
    expect(buildSdkOptions("k")).toEqual({ apiKey: "k", authToken: null, timeout: 60000, maxRetries: 1 });
    expect(buildSdkOptions("k").timeout).toBe(REQUEST_TIMEOUT_MS);
    expect(buildSdkOptions("k").maxRetries).toBe(MAX_RETRIES);
  });

  it.each([
    ["없음", undefined],
    ["빈 문자열", ""],
    ["공백뿐", "   "],
  ])("R-CL-04 ANTHROPIC_MODEL %s → 기본 모델 claude-sonnet-5-5", (_label, model) => {
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5-5");
    expect(readConfig({ ...ENV, ANTHROPIC_MODEL: model })).toEqual({ apiKey: FAKE_KEY, model: "claude-sonnet-5-5" });
  });

  it("R-CL-04 ANTHROPIC_MODEL 앞뒤 공백을 지운다", () => {
    expect(readConfig({ ...ENV, ANTHROPIC_MODEL: " claude-opus-5-5 " }).model).toBe("claude-opus-5-5");
  });

  it("R-CL-04 지정한 모델로 요청을 보낸다", async () => {
    const { sdk, create } = fakeSdk();
    const client = createAnthropicClaudeClient({ env: { ...ENV, ANTHROPIC_MODEL: "claude-opus-5-5" }, sdk });
    await client.complete(REQ);
    expect((create.mock.calls[0][0] as { model: string }).model).toBe("claude-opus-5-5");
  });

  it.each([["claude-opus-4-8"], ["claude-sonet-5-5"], ["gpt-x"]])(
    "R-CL-05 지원하지 않는 모델 %s → ClaudeConfigError, 메시지에 키 없음",
    (model) => {
      const err = errorOf(() => readConfig({ ...ENV, ANTHROPIC_MODEL: model }));
      expect(err).toBeInstanceOf(ClaudeConfigError);
      expect((err as Error).message).not.toContain(FAKE_KEY);
      expect(() => createAnthropicClaudeClient({ env: { ...ENV, ANTHROPIC_MODEL: model }, sdk: fakeSdk().sdk })).toThrow(
        ClaudeConfigError,
      );
    },
  );

  it("R-CL-08 lib/checker/server.ts의 첫 문장은 import \"server-only\"이다", () => {
    const path = fileURLToPath(new URL("../lib/checker/server.ts", import.meta.url));
    const src = readFileSync(path, "utf8");
    const firstStatement = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("//"))[0];
    expect(firstStatement).toMatch(/^import\s+["']server-only["'];?$/);
    expect(src).toContain("createAnthropicClaudeClient");
    expect(src).toContain("checkSection");
  });
});

// ---------------------------------------------------------------------------
// 5.2 요청 조립
// ---------------------------------------------------------------------------

describe("5.2 요청 조립", () => {
  it("R-CL-10·11 model, max_tokens 16000, system 그대로, 스트리밍 안 함", () => {
    const p = params();
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.max_tokens).toBe(16000);
    expect(p.system).toBe(REQ.system);
    expect(p.stream).toBeUndefined();
  });

  it("R-CL-12 user 메시지 하나, 블록 두 개: ②(cache_control) → ③", () => {
    expect(params().messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: CACHED_TEXT, cache_control: { type: "ephemeral" } },
          { type: "text", text: REQ.userContent },
        ],
      },
    ]);
  });

  it.each([
    ["구조화 출력 켬", CONFIG_ON],
    ["구조화 출력 끔", CONFIG_OFF],
  ])("R-CL-13 %s: cache_control은 요청 전체에 정확히 1개, 최상위에는 없음", (_label, config) => {
    const p = params(config);
    expect(countOccurrences(JSON.stringify(p), '"cache_control"')).toBe(1);
    expect(p.cache_control).toBeUndefined();
  });

  it("R-CL-14 effort medium, thinking·temperature·top_p·top_k 없음", () => {
    const p = params();
    expect((p.output_config as Record<string, unknown>).effort).toBe("medium");
    for (const key of ["thinking", "temperature", "top_p", "top_k"]) {
      expect(p, key).not.toHaveProperty(key);
    }
  });

  it("R-CL-15 구조화 출력 켬 → output_config.format = json_schema + OUTPUT_SCHEMA", () => {
    const oc = params(CONFIG_ON).output_config as Record<string, unknown>;
    expect(oc.format).toEqual({ type: "json_schema", schema: OUTPUT_SCHEMA });
  });

  it("R-CL-15 구조화 출력 끔 → format 키 없음, effort는 유지", () => {
    const oc = params(CONFIG_OFF).output_config as Record<string, unknown>;
    expect(oc).not.toHaveProperty("format");
    expect(oc.effort).toBe("medium");
  });

  it.each([
    ["켬", CONFIG_ON],
    ["끔", CONFIG_OFF],
  ])("R-CL-16 구조화 출력 %s이어도 fallback beta와 fallbacks: \"default\"가 있다", (_label, config) => {
    const p = params(config);
    expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(p.fallbacks).toBe("default");
  });

  it("R-CL-17 같은 입력으로 두 번 조립하면 깊은 비교로 같다", () => {
    expect(buildMessageParams({ ...REQ }, { ...CONFIG_ON })).toEqual(buildMessageParams(REQ, CONFIG_ON));
  });

  it("R-CL-18 complete 1번 → create 1번, 본문은 buildMessageParams 결과", async () => {
    const { sdk, create } = fakeSdk();
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    await client.complete(REQ);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual(buildMessageParams(REQ, CONFIG_ON));
  });

  it("R-CL-18 structuredOutput: false로 만들면 format 없는 본문을 보낸다", async () => {
    const { sdk, create } = fakeSdk();
    const client = createAnthropicClaudeClient({ env: ENV, sdk, structuredOutput: false });
    await client.complete(REQ);
    expect(create.mock.calls[0][0]).toEqual(buildMessageParams(REQ, CONFIG_OFF));
  });

  it("R-CL-19 options → SDK 요청별 옵션 { timeout, signal }, 본문은 옵션과 무관", async () => {
    const { sdk, create } = fakeSdk();
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const signal = new AbortController().signal;

    await client.complete(REQ, { timeoutMs: 40000, signal });
    await client.complete(REQ);

    expect(create.mock.calls[0][1]).toEqual({ timeout: 40000, signal });
    expect(create.mock.calls[0][1].signal).toBe(signal);
    expect(create.mock.calls[1][1]).toEqual({ timeout: REQUEST_TIMEOUT_MS });
    expect(create.mock.calls[0][0]).toEqual(create.mock.calls[1][0]);
  });
});

// ---------------------------------------------------------------------------
// 5.2 요청 조립: 쪽 이미지 블록 (비전 입력 1-a, R-CL-12·13·17·23~25)
// ---------------------------------------------------------------------------

/** JPEG 시작 바이트(FF D8 FF)로 시작하는 가짜 base64. 내용 표식 IMGDATA를 포함한다 */
const IMG_A = "/9j/IMGDATA-A-0000";
const IMG_B = "/9j/IMGDATA-B-1111";

const VISION_FIRST = "VISION-PRE\n\n<lecture>\n[page 1]\nCACHED-② [예시] 그림 쪽";

const VISION_BLOCKS: ContextBlock[] = [
  { type: "text", text: VISION_FIRST },
  { type: "image", mediaType: "image/jpeg", data: IMG_A },
  { type: "text", text: "\n\n[page 2]\n[예시] 둘째 쪽" },
  { type: "image", mediaType: "image/jpeg", data: IMG_B },
  { type: "text", text: "\n</lecture>\n\n<outline>\n[s01] [예시]\n</outline>" },
];

const REQ_VISION: ClaudeRequest = { ...REQ, cachedContext: VISION_BLOCKS };

function contentOf(req: ClaudeRequest): Record<string, unknown>[] {
  const p = buildMessageParams(req, CONFIG_ON) as { messages: { content: Record<string, unknown>[] }[] };
  expect(p.messages).toHaveLength(1);
  return p.messages[0].content;
}

describe("5.2 요청 조립: 쪽 이미지 블록", () => {
  it("R-CL-12·23 cachedContext 블록을 순서대로 바꾸고 userContent를 맨 뒤에 붙인다", () => {
    expect(contentOf(REQ_VISION)).toEqual([
      { type: "text", text: VISION_FIRST },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: IMG_A } },
      { type: "text", text: "\n\n[page 2]\n[예시] 둘째 쪽" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: IMG_B } },
      {
        type: "text",
        text: "\n</lecture>\n\n<outline>\n[s01] [예시]\n</outline>",
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: REQ.userContent },
    ]);
  });

  it("R-CL-23 image 블록의 data는 입력과 같은 문자열이다(다시 인코딩하지 않음)", () => {
    const c = contentOf(REQ_VISION);
    expect((c[1].source as Record<string, unknown>).data).toBe(IMG_A);
    expect((c[3].source as Record<string, unknown>).data).toBe(IMG_B);
  });

  it("R-CL-12·13 이미지가 있어도 cache_control은 캐시 구간의 마지막 블록 하나뿐이다", () => {
    const c = contentOf(REQ_VISION);
    const marked = c.map((b, i) => (b.cache_control ? i : -1)).filter((i) => i >= 0);
    expect(marked).toEqual([VISION_BLOCKS.length - 1]);
    expect(countOccurrences(JSON.stringify(buildMessageParams(REQ_VISION, CONFIG_ON)), '"cache_control"')).toBe(1);
    expect(countOccurrences(JSON.stringify(buildMessageParams(REQ_VISION, CONFIG_OFF)), '"cache_control"')).toBe(1);
  });

  it("R-CL-17 이미지가 있는 입력도 두 번 조립하면 깊은 비교로 같다", () => {
    expect(buildMessageParams(structuredClone(REQ_VISION), CONFIG_ON)).toEqual(
      buildMessageParams(REQ_VISION, CONFIG_ON),
    );
  });

  it("R-CL-24 이미지가 없으면 content는 변경 전 모양과 같다", () => {
    expect(contentOf(REQ)).toEqual([
      { type: "text", text: CACHED_TEXT, cache_control: { type: "ephemeral" } },
      { type: "text", text: REQ.userContent },
    ]);
  });

  it.each([
    ["빈 배열", [] as ContextBlock[]],
    ["마지막이 image", VISION_BLOCKS.slice(0, 4)],
  ])("R-CL-25 cachedContext가 %s이면 throw, SDK 호출 0회, 메시지에 내용 없음", async (_label, blocks) => {
    const bad: ClaudeRequest = { ...REQ, cachedContext: blocks };
    const err = errorOf(() => buildMessageParams(bad, CONFIG_ON));
    expect(err).toBeInstanceOf(Error);
    for (const fragment of ["IMGDATA", "CACHED-②", "USER-③", "VISION-PRE"]) {
      expect((err as Error).message).not.toContain(fragment);
    }

    const { sdk, create } = fakeSdk();
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    await expect(client.complete(bad)).rejects.toBeInstanceOf(Error);
    expect(create).toHaveBeenCalledTimes(0);
  });
});

// ---------------------------------------------------------------------------
// 5.3 출력 스키마
// ---------------------------------------------------------------------------

/** schema가 허용하는 JSON 타입 목록 (type 문자열·배열, anyOf 모두 지원) */
function allowedTypes(schema: Record<string, unknown>): string[] {
  if (Array.isArray(schema.anyOf)) {
    return (schema.anyOf as Record<string, unknown>[]).flatMap(allowedTypes).sort();
  }
  const t = schema.type;
  return (Array.isArray(t) ? [...t] : [t]).map(String).sort();
}

describe("5.3 출력 스키마", () => {
  const FIELDS = [
    "category",
    "concept",
    "reason",
    "sourcePage",
    "sourceQuote",
    "suggestedText",
    "targetParagraphId",
  ];

  it("R-CL-20 최상위는 { issues: array }, additionalProperties: false", () => {
    const s = OUTPUT_SCHEMA;
    expect(at(s, "type")).toBe("object");
    expect(at(s, "additionalProperties")).toBe(false);
    expect(at(s, "required")).toEqual(["issues"]);
    expect(at(s, "properties", "issues", "type")).toBe("array");
  });

  it("R-CL-20 항목은 7개 필드가 모두 required, additionalProperties: false", () => {
    const itemSchema = at(OUTPUT_SCHEMA, "properties", "issues", "items");
    expect(at(itemSchema, "type")).toBe("object");
    expect(at(itemSchema, "additionalProperties")).toBe(false);
    expect([...(at(itemSchema, "required") as string[])].sort()).toEqual(FIELDS);
    expect(Object.keys(at(itemSchema, "properties") as object).sort()).toEqual(FIELDS);
  });

  it("R-CL-20 필드 타입: category enum 3개, sourcePage integer, suggestedText string|null", () => {
    const props = at(OUTPUT_SCHEMA, "properties", "issues", "items", "properties");
    const field = (name: string) => at(props, name) as Record<string, unknown>;
    expect([...(at(props, "category", "enum") as string[])].sort()).toEqual(["essential", "optional", "supplement"]);
    expect(allowedTypes(field("sourcePage"))).toEqual(["integer"]);
    expect(allowedTypes(field("suggestedText"))).toEqual(["null", "string"]);
    for (const f of ["concept", "reason", "sourceQuote", "targetParagraphId"]) {
      expect(allowedTypes(field(f)), f).toEqual(["string"]);
    }
  });

  it("R-CL-21 OUTPUT_SCHEMA 도입으로 PROMPT_VERSION을 올렸다", () => {
    expect(PROMPT_VERSION).not.toBe("check-claude/2026-12-10.2");
    expect(PROMPT_VERSION.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 5.4 응답 해석
// ---------------------------------------------------------------------------

describe("5.4 응답 해석", () => {
  it("R-CL-30 stop_reason refusal → ClaudeRefusalError, category = stop_details.category", () => {
    const err = errorOf(() =>
      parseMessage(
        message({
          stop_reason: "refusal",
          stop_details: { type: "refusal", category: "bio", explanation: "[예시] 설명" },
        }),
      ),
    );
    expect(err).toBeInstanceOf(ClaudeRefusalError);
    expect((err as ClaudeRefusalError).code).toBe("CLAUDE_REFUSED");
    expect((err as ClaudeRefusalError).category).toBe("bio");
  });

  it("R-CL-30 stop_details가 없으면 category null", () => {
    const err = errorOf(() => parseMessage(message({ stop_reason: "refusal", stop_details: null })));
    expect(err).toBeInstanceOf(ClaudeRefusalError);
    expect((err as ClaudeRefusalError).category).toBeNull();
  });

  it("R-CL-31 stop_reason max_tokens → ClaudeTruncatedError", () => {
    const err = errorOf(() => parseMessage(message({ stop_reason: "max_tokens" })));
    expect(err).toBeInstanceOf(ClaudeTruncatedError);
    expect((err as ClaudeTruncatedError).code).toBe("CLAUDE_TRUNCATED");
  });

  it("R-CL-31 stop_reason model_context_window_exceeded → ClaudeTruncatedError", () => {
    const err = errorOf(() => parseMessage(message({ stop_reason: "model_context_window_exceeded" })));
    expect(err).toBeInstanceOf(ClaudeTruncatedError);
    expect((err as ClaudeTruncatedError).code).toBe("CLAUDE_TRUNCATED");
  });

  it("R-CL-32 text 블록만 순서대로 구분자 없이 잇고, thinking 등은 무시한다", () => {
    const out = parseMessage(
      message({
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: '{"issues":', citations: null },
          { type: "text", text: "[]}", citations: null },
        ],
      }),
    );
    expect(out.text).toBe('{"issues":[]}');
  });

  it("R-CL-32 text 블록이 없으면 빈 문자열", () => {
    const out = parseMessage(message({ content: [{ type: "thinking", thinking: "", signature: "sig" }] }));
    expect(out.text).toBe("");
  });

  it("R-CL-33 usage 4개 값을 옮긴다", () => {
    const out = parseMessage(
      message({
        usage: {
          input_tokens: 11,
          output_tokens: 22,
          cache_creation_input_tokens: 33,
          cache_read_input_tokens: 44,
        },
      }),
    );
    expect(out.usage).toEqual({
      inputTokens: 11,
      outputTokens: 22,
      cacheCreationInputTokens: 33,
      cacheReadInputTokens: 44,
    });
  });

  it("R-CL-33 cache 필드가 null이거나 없으면 0", () => {
    const out = parseMessage(
      message({ usage: { input_tokens: 5, output_tokens: 6, cache_creation_input_tokens: null } }),
    );
    expect(out.usage).toEqual({
      inputTokens: 5,
      outputTokens: 6,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
    });
  });

  it("R-CL-34 model은 응답 값 그대로(fallback으로 요청 모델과 달라도)", async () => {
    const { sdk } = fakeSdk(message({ model: "claude-sonnet-5" }));
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const out = await client.complete(REQ);
    expect(out.model).toBe("claude-sonnet-5");
    expect(out.text).toBe(REPLY_TEXT);
  });

  it("R-CL-35 SDK가 throw하면 같은 오류 객체를 그대로 전달하고 create는 1번", async () => {
    const sdkError = new Error("[예시] 429 rate limited");
    const { sdk, create } = fakeSdk(sdkError);
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const err = await client.complete(REQ).catch((e: unknown) => e);
    expect(err).toBe(sdkError);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("R-CL-36 오류 메시지에 키·②·③·응답 텍스트가 없다", async () => {
    const secretText = "RESPONSE-SECRET 이완기말";
    const cases: BetaMessage[] = [
      message({
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "bio", explanation: null },
        content: [{ type: "text", text: secretText, citations: null }],
      }),
      message({ stop_reason: "max_tokens", content: [{ type: "text", text: secretText, citations: null }] }),
    ];
    const messages: string[] = [];
    for (const m of cases) {
      const client = createAnthropicClaudeClient({ env: ENV, sdk: fakeSdk(m).sdk });
      const err = (await client.complete(REQ).catch((e: unknown) => e)) as Error;
      expect(err).toBeInstanceOf(Error);
      messages.push(err.message);
    }
    for (const env of [{ ANTHROPIC_API_KEY: "" }, { ...ENV, ANTHROPIC_MODEL: "claude-opus-4-8" }]) {
      messages.push((errorOf(() => createAnthropicClaudeClient({ env, sdk: fakeSdk().sdk })) as Error).message);
    }
    for (const msg of messages) {
      for (const fragment of [FAKE_KEY, "CACHED-②", "USER-③", "SYSTEM-①", "RESPONSE-SECRET", "이완기말"]) {
        expect(msg).not.toContain(fragment);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 5.5 다시 보내도 성공하지 않는 오류 (R-CL-35, 37~39)
// ---------------------------------------------------------------------------

const SDK_REQUEST_ID = "req_SDKREQID0001";

/** 실제 SDK가 응답을 보고 만드는 것과 같은 방법으로 SDK 오류를 만든다 (네트워크 없음) */
function sdkError(status: number, type: string, message: string): APIError {
  return APIError.generate(
    status,
    { type: "error", error: { type, message } },
    undefined,
    new Headers({ "request-id": SDK_REQUEST_ID }),
  );
}

const CREDIT_MSG =
  "SDK-MSG-credit Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

describe("5.5 다시 보내도 성공하지 않는 오류", () => {
  it.each<[string, () => APIError, "billing" | "auth", number]>([
    ["401 authentication_error", () => sdkError(401, "authentication_error", "SDK-MSG-401 invalid x-api-key"), "auth", 401],
    ["403 permission_error", () => sdkError(403, "permission_error", "SDK-MSG-403 not allowed"), "auth", 403],
    ["402", () => sdkError(402, "billing_error", "SDK-MSG-402 payment required"), "billing", 402],
    ["400 billing_error", () => sdkError(400, "billing_error", "SDK-MSG-400 billing"), "billing", 400],
    ["400 크레딧 부족 문구", () => sdkError(400, "invalid_request_error", CREDIT_MSG), "billing", 400],
    ["400 크레딧 부족 문구(대문자)", () => sdkError(400, "invalid_request_error", CREDIT_MSG.toUpperCase()), "billing", 400],
  ])("R-CL-37 %s → ClaudeUnavailableError", (_name, make, reason, status) => {
    const out = classifyUnavailable(make());
    expect(out).toBeInstanceOf(ClaudeUnavailableError);
    expect(out?.reason).toBe(reason);
    expect(out?.status).toBe(status);
  });

  it.each<[string, () => unknown]>([
    ["400 다른 메시지", () => sdkError(400, "invalid_request_error", "SDK-MSG messages: field required")],
    ["404", () => sdkError(404, "not_found_error", "SDK-MSG model not found")],
    ["408", () => sdkError(408, "timeout_error", "SDK-MSG timeout")],
    ["429", () => sdkError(429, "rate_limit_error", "SDK-MSG rate limited")],
    ["500", () => sdkError(500, "api_error", "SDK-MSG internal")],
    ["529", () => sdkError(529, "overloaded_error", "SDK-MSG overloaded")],
    ["APIConnectionError", () => new APIConnectionError({ message: "SDK-MSG connection" })],
    ["APIUserAbortError", () => new APIUserAbortError()],
    ["new Error()", () => new Error("credit balance is too low")],
    ["문자열", () => "credit balance is too low"],
    ["null", () => null],
  ])("R-CL-37 %s → null", (_name, make) => {
    expect(classifyUnavailable(make())).toBeNull();
  });

  it("R-CL-35 SDK 401 → complete가 ClaudeUnavailableError를 throw하고 create는 1번", async () => {
    const { sdk, create } = fakeSdk(sdkError(401, "authentication_error", "SDK-MSG-401"));
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const err = await client.complete(REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeUnavailableError);
    expect((err as ClaudeUnavailableError).reason).toBe("auth");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("R-CL-35 SDK 400 크레딧 부족 → complete가 ClaudeUnavailableError(billing)를 throw", async () => {
    const { sdk, create } = fakeSdk(sdkError(400, "invalid_request_error", CREDIT_MSG));
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const err = await client.complete(REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeUnavailableError);
    expect((err as ClaudeUnavailableError).reason).toBe("billing");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => Error]>([
    ["429", () => sdkError(429, "rate_limit_error", "SDK-MSG rate limited")],
    ["500", () => sdkError(500, "api_error", "SDK-MSG internal")],
    ["400 다른 메시지", () => sdkError(400, "invalid_request_error", "SDK-MSG bad")],
  ])("R-CL-35 SDK %s → 같은 오류 객체를 그대로 전달, create 1번", async (_name, make) => {
    const sdkErr = make();
    const { sdk, create } = fakeSdk(sdkErr);
    const client = createAnthropicClaudeClient({ env: ENV, sdk });
    const err = await client.complete(REQ).catch((e: unknown) => e);
    expect(err).toBe(sdkErr);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("R-CL-38 ClaudeUnavailableError의 code·name, 메시지에 SDK 메시지·요청 ID가 없다", () => {
    const direct = new ClaudeUnavailableError("billing", 402);
    expect(direct.code).toBe("CLAUDE_UNAVAILABLE");
    expect(direct.name).toBe("ClaudeUnavailableError");
    expect(direct.reason).toBe("billing");
    expect(direct.status).toBe(402);
    expect(direct).toBeInstanceOf(Error);

    for (const e of [
      sdkError(401, "authentication_error", "SDK-MSG-401 " + FAKE_KEY),
      sdkError(400, "invalid_request_error", CREDIT_MSG),
    ]) {
      const out = classifyUnavailable(e);
      expect(out).toBeInstanceOf(ClaudeUnavailableError);
      for (const fragment of ["SDK-MSG", SDK_REQUEST_ID, FAKE_KEY, "credit balance"]) {
        expect(out?.message).not.toContain(fragment);
      }
    }
  });

  it.each<[string, () => unknown, boolean]>([
    ["APIError", () => sdkError(400, "invalid_request_error", "SDK-MSG"), true],
    ["RateLimitError", () => sdkError(429, "rate_limit_error", "SDK-MSG"), true],
    ["APIConnectionError", () => new APIConnectionError({ message: "SDK-MSG" }), true],
    ["new Error()", () => new Error("x"), false],
    ["ClaudeRefusalError", () => new ClaudeRefusalError(null), false],
    ["null", () => null, false],
  ])("R-CL-39 isClaudeApiError(%s) → %s", (_name, make, expected) => {
    expect(isClaudeApiError(make())).toBe(expected);
  });

  it("R-CL-39 lib/checker/server.ts가 isClaudeApiError를 anthropicClient에서 내보낸다", () => {
    const path = fileURLToPath(new URL("../lib/checker/server.ts", import.meta.url));
    const src = readFileSync(path, "utf8");
    expect(src).toMatch(/export\s*\{[^}]*\bisClaudeApiError\b[^}]*\}\s*from\s*["']\.\/anthropicClient["']/);
  });
});
