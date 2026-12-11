// POST /api/save — 검사 결과(issues) 저장. 담당: C 이유경
//
// 순서: requireUser → 본문 읽기(4MB) → 형식 검사 → 내 checkId인지 확인(RLS) → issues 저장 → checks.summary·saved_at 갱신.
// 로그인 사용자 세션(publishable key) + RLS로만 쓴다. 서버 전용 secret key는 쓰지 않는다.
//
// 같은 checkId로 다시 저장하면 그 검사의 issues가 이번 요청 내용으로 바뀐다 (중복 없음):
//   1) 이번 issues를 (check_id, issue_id) 기준 upsert
//   2) 이번 요청에 없는 이전 issue_id를 지운다
// 지우기를 나중에 하므로 중간에 실패해도 이전 결과가 먼저 사라지지 않고, 다시 보내면 같은 상태가 된다.

import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/auth/require-user";
import { apiError } from "../../../lib/db/http";
import { badRequest, readJsonBody, requireOwnCheck } from "../../../lib/db/request";
import { parseSaveRequest, summarize, toIssueRows } from "../../../lib/db/save";

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;

  const parsed = parseSaveRequest(read.body);
  if (!parsed.ok) {
    return badRequest(`${parsed.field}: ${parsed.message}`, parsed.field === "checkId" ? "invalid_check_id" : "invalid_request").response;
  }
  const req = parsed.value;

  const own = await requireOwnCheck(auth.supabase, req.checkId);
  if (!own.ok) return own.response;

  const dbError = () => apiError(500, "db_error", "검사 결과를 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  const rows = toIssueRows(req, auth.user.id);

  if (rows.length > 0) {
    const { error } = await auth.supabase.from("issues").upsert(rows, { onConflict: "check_id,issue_id" });
    if (error) return dbError();
  }

  const { data: existing, error: listError } = await auth.supabase
    .from("issues")
    .select("issue_id")
    .eq("check_id", req.checkId);
  if (listError) return dbError();
  const keep = new Set(rows.map((r) => r.issue_id));
  const stale = (existing ?? []).map((r: { issue_id: string }) => r.issue_id).filter((id) => !keep.has(id));
  if (stale.length > 0) {
    const { error } = await auth.supabase.from("issues").delete().eq("check_id", req.checkId).in("issue_id", stale);
    if (error) return dbError();
  }

  const { error: updateError } = await auth.supabase
    .from("checks")
    .update({ summary: summarize(req.issues), saved_at: new Date().toISOString() })
    .eq("id", req.checkId);
  if (updateError) return dbError();

  return NextResponse.json({ ok: true });
}
