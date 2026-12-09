// /api/check 맨 앞에서 부르는 checkId 확인. 담당: C 이유경
//
// 사용 (A 강지원, app/api/check/route.ts):
//   const auth = await requireUser();
//   if (!auth.ok) return auth.response;
//   const check = await verifyCheck(body.checkId, body.section.id, { auth, outlineLength: body.outline.length });
//   if (!check.ok) return check.response;
//
// auth를 넘기지 않으면 이 함수가 requireUser()를 직접 부른다 (Auth 서버 확인이 한 번 더 일어난다).

import type { NextResponse } from "next/server";
import { requireUser, type ApiErrorBody, type AuthedUser } from "../auth/require-user";
import { apiError } from "./http";

export type VerifyCheckCode =
  | "unauthorized"
  | "auth_not_configured"
  | "invalid_check_id"
  | "invalid_section"
  | "check_not_found"
  | "section_out_of_range"
  | "outline_mismatch"
  | "db_error";

export type VerifyCheckResult =
  | { ok: true; check: { id: string; sectionCount: number; createdAt: string } }
  | { ok: false; response: NextResponse<ApiErrorBody> };

export interface VerifyCheckOptions {
  /** requireUser() 결과. 넘기면 로그인 확인을 다시 하지 않는다 */
  auth?: AuthedUser;
  /** 요청의 outline 길이. 넘기면 발급 때 등록한 sectionCount와 같은지도 확인한다 */
  outlineLength?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTION_ID = /^s(\d{2,})$/;

/**
 * checkId가 로그인한 사용자의 것인지, sectionId(s01…)가 발급 때 등록한 sectionCount 이내인지 확인한다.
 * 실패하면 그대로 돌려줄 응답을 준다:
 *   400 invalid_check_id / invalid_section / section_out_of_range / outline_mismatch
 *   401 unauthorized, 404 check_not_found (없는 검사와 남의 검사를 구분하지 않는다), 500 db_error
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
  const m = typeof sectionId === "string" ? SECTION_ID.exec(sectionId) : null;
  if (!m) {
    return fail(400, "invalid_section", "section.id 형식이 올바르지 않습니다 (예: s01).");
  }

  // RLS로 본인 행만 보이지만, user_id 조건도 명시해 둔다
  const { data, error } = await auth.supabase
    .from("checks")
    .select("id, section_count, created_at")
    .eq("id", checkId)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error) return fail(500, "db_error", "검사 정보를 확인하지 못했습니다.");
  if (!data) return fail(404, "check_not_found", "검사를 찾을 수 없습니다. 검사를 다시 시작해 주세요.");

  const sectionCount = Number(data.section_count);
  const n = Number(m[1]);
  if (n < 1 || n > sectionCount) {
    return fail(400, "section_out_of_range", `목차 번호가 검사 시작 때 등록한 목차 수(${sectionCount})를 넘습니다.`);
  }
  if (options.outlineLength !== undefined && options.outlineLength !== sectionCount) {
    return fail(400, "outline_mismatch", `outline 길이(${options.outlineLength})가 등록한 목차 수(${sectionCount})와 다릅니다.`);
  }

  return { ok: true, check: { id: data.id as string, sectionCount, createdAt: data.created_at as string } };
}

function fail(status: number, code: VerifyCheckCode, message: string): { ok: false; response: NextResponse<ApiErrorBody> } {
  return { ok: false, response: apiError(status, code, message) };
}
