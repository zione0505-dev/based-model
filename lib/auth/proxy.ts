// proxy.ts(루트)에서 부르는 세션 갱신 + 보호 경로 리다이렉트.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hasSupabaseEnv, getSupabaseEnv, isAuthBypassed } from "./env";
import { isProtectedPath, loginRedirectPath } from "./paths";

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  let response = NextResponse.next({ request });

  // 개발 + mock 모드: Supabase 없이 화면을 볼 수 있게 로그인 검사를 건너뛴다 (production에서는 꺼짐)
  if (isAuthBypassed()) return response;

  // 환경변수가 없으면 로그인 여부를 알 수 없다 → 보호 경로는 로그인 화면으로 (거기서 설정 오류를 보여준다)
  if (!hasSupabaseEnv()) {
    return isProtectedPath(pathname) ? redirectToLogin(request, pathname + search, response) : response;
  }

  const { url, key } = getSupabaseEnv();
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // 응답을 만들기 전에 불러야 토큰 갱신 결과가 쿠키에 쓰인다
  const { data } = await supabase.auth.getClaims();
  const loggedIn = Boolean(data?.claims?.sub);

  if (!loggedIn && isProtectedPath(pathname)) {
    return redirectToLogin(request, pathname + search, response);
  }
  return response;
}

function redirectToLogin(request: NextRequest, nextPath: string, carry: NextResponse): NextResponse {
  const redirect = NextResponse.redirect(new URL(loginRedirectPath(nextPath), request.url));
  // 갱신·삭제된 세션 쿠키를 리다이렉트 응답에도 옮긴다
  carry.cookies.getAll().forEach((c) => redirect.cookies.set(c));
  return redirect;
}
