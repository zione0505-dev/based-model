// POST /api/check/start — 검사 시작, checkId 발급. 담당: C 이유경
// 로그인 사용자 세션(publishable key)으로 Postgres 함수 start_check()를 부른다.
// 함수가 auth.uid()로 본인 것만 세고 넣으며, 하루 한도(5)와 무제한 여부(unlimited_users)도 함수 안에서 정한다.
// 같은 사용자의 호출은 DB에서 한 줄로 세워지므로 두 탭에서 동시에 눌러도 6회가 되지 않는다.

import { NextResponse } from "next/server";
import type { CheckStartResponse } from "../../../../shared/types";
import { requireUser } from "../../../../lib/auth/require-user";
import { apiError } from "../../../../lib/db/http";
import { isValidSectionCount, MAX_SECTION_COUNT } from "../../../../lib/db/quota";

interface StartCheckRow {
  allowed: boolean;
  check_id: string | null;
  used: number;
  /** 무제한 사용자는 null */
  daily_limit: number | null;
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

  const { data, error } = await auth.supabase.rpc("start_check", { p_section_count: sectionCount });
  const row = (Array.isArray(data) ? data[0] : data) as StartCheckRow | null | undefined;
  if (error || !row) {
    return apiError(500, "db_error", "검사를 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  }

  if (!row.allowed || !row.check_id) {
    return apiError(429, "daily_limit", `오늘 검사 횟수(${row.daily_limit}회)를 모두 썼습니다.`, {
      remaining: 0,
      resetAt: new Date(row.reset_at).toISOString(),
    });
  }

  const limit = row.daily_limit;
  const res: CheckStartResponse = {
    checkId: row.check_id,
    remaining: limit === null ? null : Math.max(0, limit - row.used),
    limit,
  };
  return NextResponse.json(res);
}
