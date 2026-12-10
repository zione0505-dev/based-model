// Supabase 환경변수. 값은 .env.local에 둔다 (커밋 금지).
// NEXT_PUBLIC_ 값은 브라우저 번들에 들어가므로 process.env.이름 형태로 그대로 써야 한다.

export interface SupabaseEnv {
  url: string;
  key: string;
}

export function getSupabaseEnv(): SupabaseEnv {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase 환경변수가 없습니다. .env.local에 NEXT_PUBLIC_SUPABASE_URL과 " +
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY를 넣고 개발 서버를 다시 켜세요.",
    );
  }
  return { url, key };
}

export function hasSupabaseEnv(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

/**
 * 개발용 mock 모드에서만 로그인 검사를 건너뛴다.
 * 배포(NODE_ENV=production)에서는 NEXT_PUBLIC_USE_MOCK=1이 잘못 들어가 있어도 절대 건너뛰지 않는다.
 */
export function isAuthBypassed(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_MOCK === "1";
}
