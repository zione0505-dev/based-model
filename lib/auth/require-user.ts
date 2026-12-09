// API(Route Handler)에서 쓰는 "현재 로그인 사용자 가져오기".
//
//   const auth = await requireUser();
//   if (!auth.ok) return auth.response;   // 로그인 안 했으면 401
//   auth.user.id                          // DB의 user_id는 이 값만 쓴다 (요청 본문으로 받지 않는다)
//   auth.supabase                         // 로그인 사용자 권한으로 동작하는 클라이언트 (RLS 적용)

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { hasSupabaseEnv } from "./env";
import { createSupabaseServerClient } from "./server";

export type RequireUserResult =
  | { ok: true; user: User; supabase: SupabaseClient }
  | { ok: false; response: NextResponse<{ error: string }> };

export async function requireUser(): Promise<RequireUserResult> {
  if (!hasSupabaseEnv()) {
    return { ok: false, response: NextResponse.json({ error: "서버 인증 설정이 없습니다." }, { status: 500 }) };
  }
  const supabase = await createSupabaseServerClient();
  // getUser()는 Auth 서버에 토큰을 직접 확인한다 (쿠키 값만 믿지 않는다)
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { ok: false, response: NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 }) };
  }
  return { ok: true, user: data.user, supabase };
}
