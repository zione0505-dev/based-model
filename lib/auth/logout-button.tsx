"use client";

// 로그아웃 버튼. 화면 어디서든 가져다 쓴다 (디자인은 B 김민서가 맞춤).
//
// 로그아웃 뒤에는 router 이동이 아니라 전체 새로고침으로 /login을 연다.
// cacheComponents가 켜져 있으면 Next.js가 이전 화면을 <Activity>로 숨겨 두고 상태를 보존하므로,
// router.replace로 가면 로그인 폼이 직전 "6자리 코드" 단계와 입력값을 그대로 보여 준다.
// 전체 새로고침은 클라이언트 상태와 라우터 캐시를 모두 버려 폼이 처음(이메일 입력) 상태로 열린다.

import { useState } from "react";
import { createSupabaseBrowserClient } from "./client";
import { LOGIN_PATH } from "./paths";

export function LogoutButton({ className }: { className?: string }) {
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    try {
      await createSupabaseBrowserClient().auth.signOut();
    } finally {
      window.location.assign(LOGIN_PATH);
    }
  }

  return (
    <button type="button" onClick={onClick} disabled={pending} className={className ?? "rounded border px-3 py-1"}>
      {pending ? "로그아웃 중…" : "로그아웃"}
    </button>
  );
}
