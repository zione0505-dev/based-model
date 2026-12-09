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
 * 서버 전용 Supabase secret key (sb_secret_…). RLS를 건너뛰므로 서버 코드에서만 읽는다.
 * NEXT_PUBLIC_를 붙이지 않는다 (붙이면 브라우저 번들에 들어간다). 없으면 null.
 */
export function getSupabaseSecretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY || null;
}
