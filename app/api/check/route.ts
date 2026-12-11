// POST /api/check — 목차 하나 검사. 담당: A 강지원. 명세: docs/specs/check-route.md
// 순서: requireUser → JSON 읽기 → verifyCheck(요청당 1번) → 이미지 입력 스위치 → 형식 검사 → checkSection → 응답 (R-RT-01~12)
// route 안에서는 재시도하지 않는다. 재시도는 브라우저가 상태 코드와 code로 정한다 (R-RT-10).
// 로그·응답에는 강의록·정리본 텍스트, 파일 이름, 잡은 오류의 message를 넣지 않는다 (R-RT-32, R-RT-42).

import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/auth/require-user";
import { verifyCheck } from "../../../lib/db/checks";
import {
  CheckInputError,
  CheckPayloadTooLargeError,
  ClaudeConfigError,
  ClaudeOutputParseError,
  ClaudeRefusalError,
  ClaudeTimeoutError,
  ClaudeTruncatedError,
  ClaudeUnavailableError,
} from "../../../lib/checker/errors";
import { parseCheckRequest } from "../../../lib/checker/request";
import { checkSection, createAnthropicClaudeClient, isClaudeApiError } from "../../../lib/checker/server";

/** 목차 하나의 예산 240초(SECTION_DEADLINE_MS) + 로그인·DB 확인 여유 (R-RT-09) */
export const maxDuration = 300;

type CheckRouteErrorCode =
  | "invalid_request"
  | "images_not_allowed"
  | "payload_too_large"
  | "claude_refused"
  | "claude_output_invalid"
  | "claude_truncated"
  | "claude_timeout"
  | "service_unavailable"
  | "claude_upstream_error"
  | "internal_error";

interface RouteError {
  status: number;
  code: CheckRouteErrorCode;
  error: string;
}

const INVALID_REQUEST: RouteError = { status: 400, code: "invalid_request", error: "요청 형식이 올바르지 않습니다." };
const SERVICE_UNAVAILABLE: RouteError = {
  status: 503,
  code: "service_unavailable",
  error: "검사 서비스를 지금 사용할 수 없습니다.",
};

/** R-RT-11, 6절 4행 */
const IMAGES_NOT_ALLOWED: RouteError = {
  status: 400,
  code: "images_not_allowed",
  error: "이미지 입력은 사용할 수 없습니다.",
};

/** R-RT-12: 정확히 "true"일 때만 켜짐. 요청마다 읽는다. 엔진(lib/checker)은 이 변수를 읽지 않는다 */
function isVisionEnabled(): boolean {
  return process.env.CHECK_VISION_ENABLED === "true";
}

/** R-RT-11: lecture가 객체이고 lecture.images가 길이 1 이상의 배열. 형식·크기는 보지 않는다 */
function hasImages(lecture: unknown): boolean {
  if (typeof lecture !== "object" || lecture === null) return false;
  const images = (lecture as { images?: unknown }).images;
  return Array.isArray(images) && images.length > 0;
}

/** 6절 표 5~14행. 위에서부터 먼저 맞는 행을 쓴다 (R-RT-30~36) */
function mapError(e: unknown): RouteError {
  if (e instanceof CheckInputError) return INVALID_REQUEST;
  // R-RT-36: 이미지 크기 한도 초과 (CheckInputError를 상속하지 않는다)
  if (e instanceof CheckPayloadTooLargeError) {
    return { status: 413, code: "payload_too_large", error: "요청 크기가 너무 큽니다." };
  }
  if (e instanceof ClaudeRefusalError) return { status: 422, code: "claude_refused", error: "이 단원은 검사할 수 없습니다." };
  if (e instanceof ClaudeOutputParseError) {
    return { status: 502, code: "claude_output_invalid", error: "검사 결과를 읽지 못했습니다." };
  }
  if (e instanceof ClaudeTruncatedError) {
    return { status: 502, code: "claude_truncated", error: "검사 결과가 너무 길어 잘렸습니다." };
  }
  if (e instanceof ClaudeTimeoutError) return { status: 504, code: "claude_timeout", error: "검사 시간이 초과되었습니다." };
  // 둘 다 다시 보내도 성공하지 않는다. 원인은 로그의 클래스 이름으로 구분한다 (R-RT-33, R-RT-41)
  if (e instanceof ClaudeConfigError || e instanceof ClaudeUnavailableError) return SERVICE_UNAVAILABLE;
  if (isClaudeApiError(e)) {
    return { status: 502, code: "claude_upstream_error", error: "검사 서버와 통신하지 못했습니다." };
  }
  return { status: 500, code: "internal_error", error: "서버 오류가 발생했습니다." };
}

interface LogContext {
  checkId?: string;
  sectionId?: string;
}

/** R-RT-41: 오류 응답을 만들 때 한 번 남긴다. 오류의 message는 남기지 않는다 (R-RT-42) */
function errorResponse(mapped: RouteError, ctx: LogContext, e?: unknown) {
  const entry: Record<string, unknown> = { ...ctx, status: mapped.status, code: mapped.code };
  if (e !== undefined) entry.errorName = e instanceof Error ? e.name : typeof e;
  if (e instanceof ClaudeUnavailableError) {
    entry.reason = e.reason;
    entry.sdkStatus = e.status;
  }
  console.error("[api/check] error", entry);
  return NextResponse.json({ error: mapped.error, code: mapped.code }, { status: mapped.status });
}

export async function POST(request: Request) {
  // R-RT-01, 02: body를 읽기 전에 로그인 확인. 실패하면 그 응답을 그대로 (로그는 남기지 않는다)
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  // R-RT-03: JSON이 아니거나 객체가 아니면 verifyCheck를 부르지 않는다 (호출 수가 오르지 않는다)
  const body: unknown = await request.json().catch(() => undefined);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse(INVALID_REQUEST, {});
  }
  const raw = body as { checkId?: unknown; section?: unknown; outline?: unknown; lecture?: unknown };
  const sectionId =
    typeof raw.section === "object" && raw.section !== null ? (raw.section as { id?: unknown }).id : undefined;

  // R-RT-04, 05: 형식 검사보다 먼저, 요청당 정확히 1번. 통과하면 이 단원의 호출 수가 1 오른다
  const check = await verifyCheck(raw.checkId, sectionId, {
    auth,
    outlineLength: Array.isArray(raw.outline) ? raw.outline.length : undefined,
  });
  if (!check.ok) return check.response;

  // verifyCheck를 통과했으므로 checkId(UUID)와 sectionId(s01 형식)는 로그에 남겨도 된다
  const ctx: LogContext = { checkId: check.check.id, sectionId: String(sectionId) };

  // R-RT-11, 12: 이미지 입력이 꺼져 있으면 형식 검사·엔진 전에 거절한다. 로그에는 code만 (data 없음)
  if (!isVisionEnabled() && hasImages(raw.lecture)) return errorResponse(IMAGES_NOT_ALLOWED, ctx);

  try {
    const input = parseCheckRequest(body); // R-RT-06
    const client = createAnthropicClaudeClient(); // R-RT-07
    const { result, log } = await checkSection(input, client);
    console.info("[api/check] done", { ...ctx, log }); // R-RT-40
    return NextResponse.json(result); // R-RT-08: log는 응답에 넣지 않는다
  } catch (e) {
    return errorResponse(mapError(e), ctx, e);
  }
}
