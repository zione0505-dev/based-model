// POST /api/rating — 이슈별 정확도 평가 (up/down). 담당: C 이유경
// 이슈 하나에 평가 하나. 같은 이슈를 다시 보내면 덮어쓴다 (ratings의 unique(user_id, check_id, issue_id) 기준 upsert).
// 로그인 사용자 세션 + RLS로만 쓴다.

import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/auth/require-user";
import { apiError } from "../../../lib/db/http";
import { badRequest, charLength, readJsonBody, requireOwnCheck } from "../../../lib/db/request";
import { MAX_SHORT_CHARS } from "../../../lib/db/save";

const RATINGS = ["up", "down"] as const;
type RatingValue = (typeof RATINGS)[number];

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const body = read.body as { checkId?: unknown; issueId?: unknown; rating?: unknown } | null;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest("요청 본문은 객체여야 합니다.").response;
  }

  const { issueId, rating } = body;
  if (typeof issueId !== "string" || issueId.trim() === "" || charLength(issueId) > MAX_SHORT_CHARS) {
    return badRequest(`issueId는 1~${MAX_SHORT_CHARS}자 문자열이어야 합니다.`).response;
  }
  if (!RATINGS.includes(rating as RatingValue)) {
    return badRequest('rating은 "up" 또는 "down"이어야 합니다.').response;
  }

  const own = await requireOwnCheck(auth.supabase, body.checkId);
  if (!own.ok) return own.response;

  const { error } = await auth.supabase.from("ratings").upsert(
    {
      check_id: own.checkId,
      user_id: auth.user.id,
      issue_id: issueId,
      rating: rating as RatingValue,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,check_id,issue_id" },
  );
  if (error) return apiError(500, "db_error", "평가를 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");

  return NextResponse.json({ ok: true });
}
