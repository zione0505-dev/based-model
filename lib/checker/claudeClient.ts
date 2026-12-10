// Claude 호출 경계. 명세: docs/specs/check-claude.md §3, 실제 구현: docs/specs/claude-client.md

/** 캐시 구간의 블록 하나 (check-claude.md R-C1-18) */
export type ContextBlock =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/jpeg"; data: string };

export interface ClaudeRequest {
  /** ① 지시문. 입력과 상관없이 고정 */
  system: string;
  /** ② 캐시 구간: 강의록 전체(텍스트와 쪽 이미지) + 목차 목록. 실제 구현은 마지막 블록에만 cache_control을 둔다 (R-C1-18, R-CL-12) */
  cachedContext: ContextBlock[];
  /** ③ 매번 바뀌는 구간: 정리본 목차 하나 */
  userContent: string;
}

export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}

export interface ClaudeResponse {
  text: string;
  /** 실제 클라이언트는 항상 채운다 (R-CL-33). 테스트용 가짜 클라이언트는 생략할 수 있다 */
  usage?: ClaudeUsage;
  /** 실제로 응답한 모델 ID. fallback이 일어나면 요청한 모델과 다르다 (R-CL-34) */
  model?: string;
}

export interface ClaudeCallOptions {
  /** 이 호출의 시도 1번당 타임아웃(ms). checkSection이 남은 예산 이하로 준다 (R-C1-28) */
  timeoutMs: number;
  /** 목차 예산이 끝나면 abort된다 (R-C1-29) */
  signal: AbortSignal;
}

export interface ClaudeClient {
  complete(req: ClaudeRequest, options?: ClaudeCallOptions): Promise<ClaudeResponse>;
}
