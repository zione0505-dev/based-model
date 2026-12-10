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

// 이미지 한도 (비전 입력 1-a). 명세: docs/specs/render-pages.md §4, docs/specs/check-route.md R-RT-24·25
// 단위는 10진수(1 KB = 1000 B)

/** 요청 하나의 최대 이미지 수 */
export const MAX_IMAGES = 40;
/** 한 장, base64 디코딩 후 바이트 */
export const MAX_IMAGE_BYTES = 300_000;
/** 합계, base64 문자열 길이 */
export const MAX_IMAGES_BASE64_TOTAL = 3_500_000;
