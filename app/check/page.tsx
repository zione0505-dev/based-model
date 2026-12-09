// [임시 페이지] 로그인 흐름 확인용. B 김민서가 실제 검사 화면으로 교체한다. (만든 사람: C 이유경)
// 로그인하지 않으면 proxy.ts가 /login으로 보내므로 여기서는 로그인 상태만 보여준다.

import { Suspense } from "react";
import { LogoutButton } from "@/lib/auth/logout-button";
import { getCurrentUser } from "@/lib/auth/server";

export default function CheckPage() {
  return (
    <main className="mx-auto w-full max-w-xl p-6 space-y-4">
      <h1 className="text-xl font-semibold">검사 (임시 페이지)</h1>
      {/* cacheComponents: 쿠키를 읽는 부분은 Suspense 안에서 요청 시점에 그린다 */}
      <Suspense fallback={<p>로그인 정보를 불러오는 중…</p>}>
        <CurrentUser />
      </Suspense>
      <LogoutButton />
    </main>
  );
}

async function CurrentUser() {
  const user = await getCurrentUser();
  return <p>{user ? `${user.email}(으)로 로그인됨` : "로그인 정보를 불러오지 못했습니다."}</p>;
}
