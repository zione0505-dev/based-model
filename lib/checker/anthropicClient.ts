// Anthropic SDK로 ClaudeClient를 구현한다. 명세: docs/specs/claude-client.md
// TODO(Red): 구현 전 스텁. 상수만 명세 값이고 함수는 아직 동작하지 않는다.
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ClaudeClient, ClaudeRequest, ClaudeResponse } from "./claudeClient";

export const SUPPORTED_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;
export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const MAX_TOKENS = 16000;
export const EFFORT = "medium";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
export const STRUCTURED_OUTPUT_DEFAULT = true;

type Env = Record<string, string | undefined>;

export interface ClientConfig {
  model: string;
  structuredOutput: boolean;
}

export interface SdkLike {
  beta: {
    messages: {
      create(params: object, opts: { timeout: number; signal?: AbortSignal }): Promise<BetaMessage>;
    };
  };
}

const notImplemented = (): never => {
  throw new Error("미구현");
};

export function readConfig(_env: Env): { apiKey: string; model: string } {
  return notImplemented();
}

export function buildSdkOptions(_apiKey: string): {
  apiKey: string;
  authToken: null;
  timeout: number;
  maxRetries: number;
} {
  return notImplemented();
}

export function buildMessageParams(_req: ClaudeRequest, _config: ClientConfig): object {
  return notImplemented();
}

export function parseMessage(_message: BetaMessage): ClaudeResponse {
  return notImplemented();
}

export function createAnthropicClaudeClient(_options?: {
  env?: Env;
  sdk?: SdkLike;
  structuredOutput?: boolean;
}): ClaudeClient {
  return notImplemented();
}
