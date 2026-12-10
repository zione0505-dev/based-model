// Anthropic SDK로 ClaudeClient를 구현한다. 명세: docs/specs/claude-client.md
// 이 파일에는 "server-only"를 넣지 않는다(테스트·스모크 스크립트에서 불러오기 위해). route는 server.ts로만 가져온다 (R-CL-08).
import Anthropic, { APIError } from "@anthropic-ai/sdk";
import type {
  BetaContentBlockParam,
  BetaMessage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ClaudeCallOptions, ClaudeClient, ClaudeRequest, ClaudeResponse, ContextBlock } from "./claudeClient";
import { ClaudeConfigError, ClaudeRefusalError, ClaudeTruncatedError, ClaudeUnavailableError } from "./errors";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "./limits";
import { OUTPUT_SCHEMA } from "./prompt";

export const SUPPORTED_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;
export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const MAX_TOKENS = 16000;
export const EFFORT = "medium";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** 6절: fallback beta와 함께 써서 400이 나면 false로 바꾸고 명세 변경 이력에 남긴다 */
export const STRUCTURED_OUTPUT_DEFAULT = true;

type Env = Record<string, string | undefined>;

export interface ClientConfig {
  model: string;
  structuredOutput: boolean;
}

/** SDK에서 쓰는 부분만. 테스트는 가짜 객체를 주입한다 */
export interface SdkLike {
  beta: {
    messages: {
      create(params: object, opts: { timeout: number; signal?: AbortSignal }): Promise<BetaMessage>;
    };
  };
}

/** R-CL-01, R-CL-02, R-CL-04, R-CL-05. 오류 메시지에 키 값을 넣지 않는다 (R-CL-36) */
export function readConfig(env: Env): { apiKey: string; model: string } {
  const apiKey = env.ANTHROPIC_API_KEY?.trim() ?? "";
  if (apiKey === "") {
    throw new ClaudeConfigError("ANTHROPIC_API_KEY 환경변수가 없습니다.");
  }
  const model = env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
  if (!(SUPPORTED_MODELS as readonly string[]).includes(model)) {
    throw new ClaudeConfigError(`ANTHROPIC_MODEL은 ${SUPPORTED_MODELS.join(", ")} 중 하나여야 합니다.`);
  }
  return { apiKey, model };
}

/** R-CL-03, R-CL-06: 다른 인증 수단을 쓰지 않도록 authToken은 null */
export function buildSdkOptions(apiKey: string) {
  return { apiKey, authToken: null, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES };
}

/** R-CL-12, 23, 25: 캐시 구간 블록을 SDK 블록으로 바꾸고 마지막 블록에만 cache_control을 단다 */
function contextContent(blocks: readonly ContextBlock[]): BetaContentBlockParam[] {
  const last = blocks[blocks.length - 1];
  if (last === undefined || last.type !== "text") {
    // R-CL-25: 엔진 버그. 메시지에 블록 내용을 넣지 않는다 (R-CL-36)
    throw new Error("캐시 구간은 text 블록으로 끝나야 합니다.");
  }
  return blocks.map((b, i): BetaContentBlockParam => {
    const cache = i === blocks.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {};
    if (b.type === "text") return { type: "text", text: b.text, ...cache };
    return { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.data }, ...cache };
  });
}

/** R-CL-10~17: 순수 함수. 캐시 접두사(①②)가 바뀌지 않게 시각·난수를 넣지 않는다 */
export function buildMessageParams(req: ClaudeRequest, config: ClientConfig): object {
  // 반환 타입은 명세(§4)대로 object. 조립할 때는 SDK 타입으로 검사한다
  const params: MessageCreateParamsNonStreaming = {
    model: config.model,
    max_tokens: MAX_TOKENS,
    system: req.system,
    messages: [
      {
        role: "user",
        content: [...contextContent(req.cachedContext), { type: "text", text: req.userContent }],
      },
    ],
    output_config: config.structuredOutput
      ? { effort: EFFORT, format: { type: "json_schema", schema: OUTPUT_SCHEMA } }
      : { effort: EFFORT },
    betas: [FALLBACK_BETA],
    fallbacks: "default",
  };
  return params;
}

/** R-CL-30~34 */
export function parseMessage(message: BetaMessage): ClaudeResponse {
  if (message.stop_reason === "refusal") {
    throw new ClaudeRefusalError(message.stop_details?.category ?? null);
  }
  if (message.stop_reason === "max_tokens" || message.stop_reason === "model_context_window_exceeded") {
    throw new ClaudeTruncatedError();
  }
  let text = "";
  for (const block of message.content) {
    if (block.type === "text") text += block.text;
  }
  const u = message.usage;
  return {
    text,
    usage: {
      inputTokens: u?.input_tokens ?? 0,
      outputTokens: u?.output_tokens ?? 0,
      cacheCreationInputTokens: u?.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: u?.cache_read_input_tokens ?? 0,
    },
    model: message.model,
  };
}

function createSdk(apiKey: string): SdkLike {
  const anthropic = new Anthropic(buildSdkOptions(apiKey));
  return {
    beta: {
      messages: {
        create: (params, opts) =>
          anthropic.beta.messages.create(params as MessageCreateParamsNonStreaming, opts),
      },
    },
  };
}

export function createAnthropicClaudeClient(options: {
  env?: Env;
  sdk?: SdkLike;
  structuredOutput?: boolean;
} = {}): ClaudeClient {
  // 키·모델 검사가 SDK 생성보다 먼저다 (R-CL-02)
  const { apiKey, model } = readConfig(options.env ?? process.env);
  const config: ClientConfig = {
    model,
    structuredOutput: options.structuredOutput ?? STRUCTURED_OUTPUT_DEFAULT,
  };
  const sdk = options.sdk ?? createSdk(apiKey); // R-CL-06: 클라이언트 생성 1번에 SDK 1번

  return {
    async complete(req: ClaudeRequest, callOptions?: ClaudeCallOptions): Promise<ClaudeResponse> {
      // R-CL-19: 요청별 옵션은 본문과 분리해 캐시 접두사를 유지한다
      const requestOptions = callOptions
        ? { timeout: callOptions.timeoutMs, signal: callOptions.signal }
        : { timeout: REQUEST_TIMEOUT_MS };
      let message: BetaMessage;
      try {
        // R-CL-18: create는 정확히 1번
        message = await sdk.beta.messages.create(buildMessageParams(req, config), requestOptions);
      } catch (e) {
        // R-CL-35: 다시 보내도 성공하지 않는 오류만 바꾸고, 나머지는 감싸지 않고 그대로 전달한다
        throw classifyUnavailable(e) ?? e;
      }
      return parseMessage(message);
    },
  };
}


const CREDIT_TOO_LOW = /credit balance is too low/i;

/**
 * R-CL-37: SDK 오류 중 다시 보내도 성공하지 않는 것(인증·권한 실패, 크레딧 부족)을 가려낸다. 순수 함수.
 * 위에서부터 먼저 맞는 조건을 쓴다. ④(메시지 문구)는 실제로 받은 400 크레딧 부족 응답 때문에 둔 보조 조건이다.
 */
export function classifyUnavailable(err: unknown): ClaudeUnavailableError | null {
  if (!(err instanceof APIError)) return null;
  const status = err.status;
  if (status === 401 || status === 403) return new ClaudeUnavailableError("auth", status);
  if (status === 402) return new ClaudeUnavailableError("billing", status);
  if (err.type === "billing_error") return new ClaudeUnavailableError("billing", status ?? 0);
  if (status === 400 && CREDIT_TOO_LOW.test(err.apiMessage ?? err.message)) {
    return new ClaudeUnavailableError("billing", status);
  }
  return null;
}

/** R-CL-39: SDK의 APIError(연결 오류 등 하위 클래스 포함)인지. route가 SDK를 import하지 않고 구분하게 한다 */
export function isClaudeApiError(e: unknown): boolean {
  return e instanceof APIError;
}
