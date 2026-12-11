// POST /api/feedback — 서비스 전반 피드백. 담당: C 이유경
// checkId는 비워도 된다(null). 넣으면 본인 검사여야 한다. message는 1~2000자 (DB check와 같은 글자 단위).
// 로그인 사용자 세션 + RLS로만 쓴다.

import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/auth/require-user";
import { apiError } from "../../../lib/db/http";
import { badRequest, charLength, readJsonBody, requireOwnCheck } from "../../../lib/db/request";

const MAX_FEEDBACK_CHARS = 2000;

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const body = read.body as { checkId?: unknown; message?: unknown } | null;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest("요청 본문은 객체여야 합니다.").response;
  }

  const { message } = body;
  if (typeof message !== "string" || message.trim() === "" || charLength(message) > MAX_FEEDBACK_CHARS) {
    return badRequest(`message는 1~${MAX_FEEDBACK_CHARS}자여야 합니다.`).response;
  }

  let checkId: string | null = null;
  if (body.checkId !== undefined && body.checkId !== null) {
    const own = await requireOwnCheck(auth.supabase, body.checkId);
    if (!own.ok) return own.response;
    checkId = own.checkId;
  }

  const { error } = await auth.supabase.from("feedback").insert({ user_id: auth.user.id, check_id: checkId, message });
  if (error) return apiError(500, "db_error", "피드백을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");

  return NextResponse.json({ ok: true });
}
