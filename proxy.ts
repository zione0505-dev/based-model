// Next.js 16 proxy (구 middleware). 담당: C 이유경
// 요청마다 Supabase 세션 쿠키를 갱신하고, 로그인하지 않은 사용자가 /check·/results에 오면 /login으로 보낸다.
// /api는 여기서 리다이렉트하지 않는다. API는 lib/auth/require-user.ts로 401을 돌려준다.

import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/auth/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
