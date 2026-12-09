// 서버 전용 Supabase 클라이언트 (secret key, RLS 건너뜀). 담당: C 이유경
//
// 쓰는 곳은 POST /api/check/start 하나뿐이다. start_check() 함수는 service_role만 실행할 수 있어서
// 사용자가 브라우저에서 직접 불러 하루 횟수를 우회하지 못한다 (supabase/migrations 참고).
// 그 밖의 읽기·쓰기는 requireUser()가 주는 사용자 권한 클라이언트(RLS 적용)로 한다.
// 브라우저 코드에서 import하지 않는다.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseSecretKey, hasSupabaseEnv, getSupabaseEnv } from "../auth/env";

/** secret key가 없으면 null */
export function createSupabaseAdminClient(): SupabaseClient | null {
  const secret = getSupabaseSecretKey();
  if (!secret || !hasSupabaseEnv()) return null;
  return createClient(getSupabaseEnv().url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
