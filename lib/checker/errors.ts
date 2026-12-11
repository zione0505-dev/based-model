// 명세: docs/specs/check-claude.md §3, R-C1-01~03, R-C1-23~29 / docs/specs/claude-client.md §4, R-CL-30~36
// 오류 메시지에는 API 키, 강의록·정리본 텍스트, 모델 응답 원문을 넣지 않는다.

/** 입력이 계약을 어긴 경우. route에서 400 제안 */
export class CheckInputError extends Error {
  readonly code = "CHECK_INPUT_INVALID" as const;
  constructor(message: string) {
    super(message);
    this.name = "CheckInputError";
  }
}

/** 이미지 크기 한도를 넘은 경우. route에서 413 payload_too_large. CheckInputError를 상속하지 않는다 (check-route.md R-RT-25·36) */
export class CheckPayloadTooLargeError extends Error {
  readonly code = "CHECK_PAYLOAD_TOO_LARGE" as const;
  constructor(message: string) {
    super(message);
    this.name = "CheckPayloadTooLargeError";
  }
}

/** 모델 응답을 JSON으로 읽지 못한 경우. 예산이 부족해 재시도하지 못했으면 attempts = 1 (R-C1-23) */
export class ClaudeOutputParseError extends Error {
  readonly code = "CLAUDE_OUTPUT_INVALID" as const;
  readonly attempts: 1 | 2;
  constructor(attempts: 1 | 2 = 2) {
    super(`Claude 응답을 JSON으로 읽지 못했습니다(${attempts}회 시도).`);
    this.name = "ClaudeOutputParseError";
    this.attempts = attempts;
  }
}

/** 목차 예산(SECTION_DEADLINE_MS)을 넘긴 경우 (R-C1-29) */
export class ClaudeTimeoutError extends Error {
  readonly code = "CLAUDE_TIMEOUT" as const;
  readonly attempts: 1 | 2;
  readonly deadlineMs: number;
  constructor(attempts: 1 | 2, deadlineMs: number) {
    super(`Claude 호출이 목차 시간 예산(${deadlineMs}ms)을 넘었습니다(${attempts}회 호출).`);
    this.name = "ClaudeTimeoutError";
    this.attempts = attempts;
    this.deadlineMs = deadlineMs;
  }
}

/** 키·모델 설정 오류 (R-CL-02, R-CL-05) */
export class ClaudeConfigError extends Error {
  readonly code = "CLAUDE_CONFIG_INVALID" as const;
  constructor(message: string) {
    super(message);
    this.name = "ClaudeConfigError";
  }
}

/** fallback까지 모두 거절 (R-CL-30) */
export class ClaudeRefusalError extends Error {
  readonly code = "CLAUDE_REFUSED" as const;
  readonly category: string | null;
  constructor(category: string | null) {
    super(`Claude가 요청을 거절했습니다(분류: ${category ?? "없음"}).`);
    this.name = "ClaudeRefusalError";
    this.category = category;
  }
}

/** max_tokens에 걸려 응답이 잘림 (R-CL-31) */
export class ClaudeTruncatedError extends Error {
  readonly code = "CLAUDE_TRUNCATED" as const;
  constructor() {
    super("Claude 응답이 max_tokens에서 잘렸습니다.");
    this.name = "ClaudeTruncatedError";
  }
}

export type ClaudeUnavailableReason = "billing" | "auth";

/**
 * 크레딧 부족(billing), API 키 인증·권한 실패(auth). 다시 보내도 성공하지 않는다.
 * 명세: docs/specs/claude-client.md 5.5, R-CL-37~38. 메시지에 SDK 오류 내용을 넣지 않는다
 */
export class ClaudeUnavailableError extends Error {
  readonly code = "CLAUDE_UNAVAILABLE" as const;
  readonly reason: ClaudeUnavailableReason;
  /** 원래 SDK 오류의 HTTP 상태 */
  readonly status: number;
  constructor(reason: ClaudeUnavailableReason, status: number) {
    super(`Claude API를 지금 사용할 수 없습니다(원인: ${reason}, 상태: ${status}).`);
    this.name = "ClaudeUnavailableError";
    this.reason = reason;
    this.status = status;
  }
}
