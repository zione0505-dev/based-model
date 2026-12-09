// /api/check 맨 앞에서 부르는 checkId 확인 + 단원 호출 횟수 기록. 담당: C 이유경
//
// 사용 (A 강지원, app/api/check/route.ts):
//   const auth = await requireUser();
//   if (!auth.ok) return auth.response;
//   const check = await verifyCheck(body.checkId, body.section.id, { auth, outlineLength: body.outline.length });
//   if (!check.ok) return check.response;
//
// 통과하면 그 단원의 호출 횟수가 1 올라간다 (재시도 포함 단원당 3번까지). 그러니 /api/check 한 번에
// 한 번만 부른다. 확인과 기록은 DB 함수 use_check_section()이 로그인 사용자 권한(auth.uid())으로 한 번에 한다.
// auth를 넘기지 않으면 이 함수가 requireUser()를 직접 부른다 (Auth 서버 확인이 한 번 더 일어난다).

import type { NextResponse } from "next/server";
import { requireUser, type ApiErrorBody, type AuthedUser } from "../auth/require-user";
import { apiError } from "./http";
import { CHECK_TTL_HOURS, MAX_SECTION_CALLS } from "./quota";

export type VerifyCheckCode =
  | "unauthorized"
  | "auth_not_configured"
  | "invalid_check_id"
  | "invalid_section"
  | "check_not_found"
  | "check_expired"
  | "section_out_of_range"
  | "outline_mismatch"
  | "section_retry_limit"
  | "db_error";

export type VerifyCheckResult =
  | { ok: true; check: { id: string; sectionCount: number; /** 이번 호출을 포함한 이 단원의 호출 수 (1~3) */ calls: number } }
  | { ok: false; response: NextResponse<ApiErrorBody> };

export interface VerifyCheckOptions {
  /** requireUser() 결과. 넘기면 로그인 확인을 다시 하지 않는다 */
  auth?: AuthedUser;
  /** 요청의 outline 길이. 넘기면 발급 때 등록한 sectionCount와 같은지도 확인한다 */
  outlineLength?: number;
}

type UseSectionStatus = "ok" | "not_found" | "expired" | "out_of_range" | "outline_mismatch" | "retry_limit";

interface UseSectionRow {
  status: UseSectionStatus;
  section_count: number | null;
  calls: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTION_ID = /^s\d{2,}$/;

/**
 * checkId가 로그인한 사용자의 것인지, 24시간 안인지, sectionId(s01…)가 등록한 sectionCount 이내인지 확인하고
 * 그 단원의 호출 횟수를 기록한다. 실패하면 그대로 돌려줄 응답을 준다:
 *   400 invalid_check_id / invalid_section / section_out_of_range / outline_mismatch
 *   401 unauthorized, 404 check_not_found (없는 검사와 남의 검사를 구분하지 않는다)
 *   409 check_expired, 429 section_retry_limit, 500 db_error
 * 형식이 틀리거나 범위 밖인 요청은 횟수를 올리지 않는다.
 */
export async function verifyCheck(
  checkId: unknown,
  sectionId: unknown,
  options: VerifyCheckOptions = {},
): Promise<VerifyCheckResult> {
  let auth = options.auth;
  if (!auth) {
    const r = await requireUser();
    if (!r.ok) return r;
    auth = r;
  }

  if (typeof checkId !== "string" || !UUID.test(checkId)) {
    return fail(400, "invalid_check_id", "checkId 형식이 올바르지 않습니다. /api/check/start에서 받은 값을 쓰세요.");
  }
  if (typeof sectionId !== "string" || !SECTION_ID.test(sectionId)) {
    return fail(400, "invalid_section", "section.id 형식이 올바르지 않습니다 (예: s01).");
  }

  const { data, error } = await auth.supabase.rpc("use_check_section", {
    p_check_id: checkId,
    p_section_id: sectionId,
    p_outline_length: options.outlineLength ?? null,
  });
  const row = (Array.isArray(data) ? data[0] : data) as UseSectionRow | null | undefined;
  if (error || !row) return fail(500, "db_error", "검사 정보를 확인하지 못했습니다.");

  const sectionCount = Number(row.section_count);
  switch (row.status) {
    case "ok":
      return { ok: true, check: { id: checkId, sectionCount, calls: Number(row.calls) } };
    case "not_found":
      return fail(404, "check_not_found", "검사를 찾을 수 없습니다. 검사를 다시 시작해 주세요.");
    case "expired":
      return fail(409, "check_expired", `검사를 시작한 지 ${CHECK_TTL_HOURS}시간이 지났습니다. 검사를 다시 시작해 주세요.`);
    case "out_of_range":
      return fail(400, "section_out_of_range", `목차 번호가 검사 시작 때 등록한 목차 수(${sectionCount})를 넘습니다.`);
    case "outline_mismatch":
      return fail(400, "outline_mismatch", `outline 길이(${options.outlineLength})가 등록한 목차 수(${sectionCount})와 다릅니다.`);
    case "retry_limit":
      return fail(429, "section_retry_limit", `이 단원은 이미 ${MAX_SECTION_CALLS}번 검사했습니다.`);
    default:
      return fail(500, "db_error", "검사 정보를 확인하지 못했습니다.");
  }
}

function fail(status: number, code: VerifyCheckCode, message: string): { ok: false; response: NextResponse<ApiErrorBody> } {
  return { ok: false, response: apiError(status, code, message) };
}
