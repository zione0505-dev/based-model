// 시간·재시도 값은 이 파일에만 둔다. 명세: docs/specs/check-claude.md R-C1-27, docs/specs/claude-client.md R-CL-06

/** SDK 시도 1번당 타임아웃(ms) */
export const REQUEST_TIMEOUT_MS = 60_000;
/** SDK 재시도 횟수(408·409·429·5xx·529·연결 오류). 파싱 재시도와 별개 */
export const MAX_RETRIES = 1;
/** 목차 하나 전체 예산(ms). 모든 시도(SDK 재시도, 파싱 재시도)가 함께 쓴다 */
export const SECTION_DEADLINE_MS = 240_000;
/** 파싱 재시도를 포함한 client.complete 최대 호출 수 */
export const PARSE_MAX_ATTEMPTS = 2;
/** 파싱 재시도를 시작하려면 남아 있어야 하는 예산(ms) */
export const PARSE_RETRY_MIN_REMAINING_MS = 30_000;
