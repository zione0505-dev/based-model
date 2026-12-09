// 명세: docs/specs/check-claude.md §3, R-C1-01~03, R-C1-24, R-C1-26

/** 입력이 계약을 어긴 경우. route에서 400 제안 */
export class CheckInputError extends Error {
  readonly code = "CHECK_INPUT_INVALID" as const;
  constructor(message: string) {
    super(message);
    this.name = "CheckInputError";
  }
}

/** 재시도 뒤에도 모델 응답을 JSON으로 읽지 못한 경우. 메시지에 원문을 넣지 않는다 (R-C1-26) */
export class ClaudeOutputParseError extends Error {
  readonly code = "CLAUDE_OUTPUT_INVALID" as const;
  readonly attempts = 2 as const;
  constructor(message = "Claude 응답을 JSON으로 읽지 못했습니다(2회 시도).") {
    super(message);
    this.name = "ClaudeOutputParseError";
  }
}
