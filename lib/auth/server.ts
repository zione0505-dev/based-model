// 서버용 Supabase 클라이언트 (서버 컴포넌트, Route Handler, Server Action).

import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { getSupabaseEnv, hasSupabaseEnv } from "./env";

/**
 * 서버 클라이언트는 반드시 이 함수로 만든다 (getCurrentUser·requireUser도 여기를 거친다).
 * Supabase가 세션 만료를 확인하며 Date.now()를 부르므로, cacheComponents에서
 * "Blocking Route … Date.now()" 경고가 나지 않게 먼저 connection()으로 요청 시점까지 기다린다.
 * 그래서 페이지마다 따로 처리할 필요가 없다.
 */
export async function createSupabaseServerClient() {
  await connection();
  const { url, key } = getSupabaseEnv();
  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // 서버 컴포넌트에서는 쿠키를 쓸 수 없다. 세션 갱신은 proxy.ts가 맡는다.
        }
      },
    },
  });
}

/** 서버 컴포넌트용: 로그인한 사용자 또는 null. Auth 서버에 토큰을 확인한다. */
export async function getCurrentUser(): Promise<User | null> {
  if (!hasSupabaseEnv()) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return error ? null : data.user;
}
