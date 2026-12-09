// 로그인 화면. 기능: C 이유경 / 디자인: B 김민서가 나중에 맞춤 (지금은 최소)

import { Suspense } from "react";
import { hasSupabaseEnv, safeNextPath } from "@/lib/auth";
import { LogoutButton } from "@/lib/auth/logout-button";
import { getCurrentUser } from "@/lib/auth/server";
import { LoginForm } from "./login-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="mb-4 text-xl font-semibold">로그인</h1>
      {/* cacheComponents: searchParams·쿠키를 읽는 부분은 Suspense 안에서 요청 시점에 그린다 */}
      <Suspense fallback={<p>불러오는 중…</p>}>
        <LoginContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function LoginContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);

  if (!hasSupabaseEnv()) {
    return <p className="text-red-600">서버 인증 설정이 없습니다. .env.local의 Supabase 값을 확인하세요.</p>;
  }

  const user = await getCurrentUser();
  if (!user) return <LoginForm next={next} />;

  return (
    <div className="space-y-3">
      <p>{user.email}(으)로 로그인되어 있습니다.</p>
      <div className="flex gap-2">
        <a href={next} className="rounded bg-black px-3 py-1 text-white">
          계속하기
        </a>
        <LogoutButton />
      </div>
    </div>
  );
}
