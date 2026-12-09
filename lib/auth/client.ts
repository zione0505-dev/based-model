// 브라우저용 Supabase 클라이언트. 클라이언트 컴포넌트에서만 쓴다.

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

export function createSupabaseBrowserClient() {
  const { url, key } = getSupabaseEnv();
  return createBrowserClient(url, key);
}
