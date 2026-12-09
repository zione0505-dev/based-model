"use client";

// 로그아웃 버튼. 화면 어디서든 가져다 쓴다 (디자인은 B 김민서가 맞춤).

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createSupabaseBrowserClient } from "./client";
import { LOGIN_PATH } from "./paths";

export function LogoutButton({ className }: { className?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    try {
      await createSupabaseBrowserClient().auth.signOut();
    } finally {
      router.replace(LOGIN_PATH);
      router.refresh();
    }
  }

  return (
    <button type="button" onClick={onClick} disabled={pending} className={className ?? "rounded border px-3 py-1"}>
      {pending ? "로그아웃 중…" : "로그아웃"}
    </button>
  );
}
