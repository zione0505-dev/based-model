// Claude 호출 경계. 실제 구현(fetch 또는 SDK)은 범위 밖. 명세: docs/specs/check-claude.md §3

export interface ClaudeRequest {
  /** ① 지시문. 입력과 상관없이 고정 */
  system: string;
  /** ② 캐시 구간: 강의록 전체 (+ 목차 목록). 실제 구현은 이 블록 끝에 cache_control을 둔다 */
  cachedContext: string;
  /** ③ 매번 바뀌는 구간: 정리본 목차 하나 */
  userContent: string;
}

export interface ClaudeClient {
  complete(req: ClaudeRequest): Promise<{ text: string }>;
}
