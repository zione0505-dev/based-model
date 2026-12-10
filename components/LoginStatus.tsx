"use client";

import { useEffect, useState } from "react";
import { LogoutButton } from "@/lib/auth/logout-button";
import { getLoginAccount, isLoggedIn, loginHref, type LoginAccount } from "@/lib/client/api";

type Status = { kind: "checking" } | { kind: "guest" } | { kind: "user"; account: LoginAccount };

/** 이메일 앞부분 (minseo@… → minseo). 없으면 "로그인됨" */
function displayName(email: string | null): string {
  if (!email) return "로그인됨";
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

/** 랜딩 오른쪽 위의 작은 로그인 상태. 로그인 안 했으면 "로그인", 했으면 이메일 앞부분과 "로그아웃". */
export default function LoginStatus() {
  const [status, setStatus] = useState<Status>({ kind: "checking" });

  useEffect(() => {
    let alive = true;
    void (async () => {
      const loggedIn = await isLoggedIn();
      const next: Status = loggedIn
        ? { kind: "user", account: await getLoginAccount() }
        : { kind: "guest" };
      if (alive) setStatus(next);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 확인하는 동안에도 같은 높이를 잡아 두어 아래 내용이 밀리지 않게 한다.
  return (
    <div className="flex min-h-control-sm min-w-0 items-center justify-end gap-item text-small">
      {/* 로그인 화면은 <a>로 전체 페이지를 새로 연다. <Link>는 이전 로그인 폼 단계가 남는다. */}
      {status.kind === "guest" && (
        <a
          href={loginHref("/")}
          className="flex min-h-control-sm items-center font-semibold text-ink underline-offset-4 hover:underline"
        >
          로그인
        </a>
      )}
      {status.kind === "user" && (
        <>
          <span
            className="min-w-0 truncate text-muted"
            title={status.account.email ?? undefined}
          >
            {displayName(status.account.email)}
          </span>
          {status.account.canLogout && <LogoutButton className="btn-small" />}
        </>
      )}
    </div>
  );
}
