// POST /api/check/start — 검사 시작, checkId 발급. 담당: C 이유경
// 하루 5회(한국 시간 자정 기준) 세기와 checks 행 넣기는 Postgres 함수 start_check()가 한 번에 한다.
// 두 탭에서 동시에 눌러도 같은 사용자 호출은 DB에서 한 줄로 세워지므로 6회가 되지 않는다.

import { NextResponse } from "next/server";
import type { CheckStartResponse } from "../../../../shared/types";
import { requireUser } from "../../../../lib/auth/require-user";
import { createSupabaseAdminClient } from "../../../../lib/db/admin";
import { apiError } from "../../../../lib/db/http";
import { DAILY_CHECK_LIMIT, isUnlimitedEmail, isValidSectionCount, MAX_SECTION_COUNT } from "../../../../lib/db/quota";

interface StartCheckRow {
  allowed: boolean;
  check_id: string | null;
  used: number;
  reset_at: string;
}

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const body: unknown = await request.json().catch(() => null);
  const sectionCount = (body as { sectionCount?: unknown } | null)?.sectionCount;
  if (!isValidSectionCount(sectionCount)) {
    return apiError(400, "too_many_sections", `목차 수는 1~${MAX_SECTION_COUNT}개여야 합니다.`);
  }

  const limit = isUnlimitedEmail(auth.user.email) ? null : DAILY_CHECK_LIMIT;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return apiError(500, "server_misconfigured", "서버 설정(SUPABASE_SECRET_KEY)이 없습니다.");
  }

  const { data, error } = await admin.rpc("start_check", {
    p_user_id: auth.user.id, // 요청 본문이 아니라 로그인 세션에서
    p_section_count: sectionCount,
    p_daily_limit: limit,
  });
  const row = (Array.isArray(data) ? data[0] : data) as StartCheckRow | null | undefined;
  if (error || !row) {
    return apiError(500, "db_error", "검사를 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  }

  if (!row.allowed || !row.check_id) {
    return apiError(429, "daily_limit", `오늘 검사 횟수(${DAILY_CHECK_LIMIT}회)를 모두 썼습니다.`, {
      remaining: 0,
      resetAt: new Date(row.reset_at).toISOString(),
    });
  }

  const res: CheckStartResponse = {
    checkId: row.check_id,
    remaining: limit === null ? null : Math.max(0, limit - row.used),
    limit,
  };
  return NextResponse.json(res);
}
