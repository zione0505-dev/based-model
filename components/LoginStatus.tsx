"use client";

import { useEffect, useState } from "react";
import { LogIn, LogOut } from "lucide-react";
import { LogoutButton } from "@/lib/auth/logout-button";
import { RAIL_LABEL } from "@/components/rail";
import {
  getLoginAccount,
  isLoggedIn,
  loginHref,
  mockLogout,
  type LoginAccount,
} from "@/lib/client/api";

type Status = { kind: "checking" } | { kind: "guest" } | { kind: "user"; account: LoginAccount };

/**
 * 로그아웃 버튼. 실제 사용자는 lib/auth의 LogoutButton(signOut + 전체 새로고침으로 /login) 그대로,
 * mock 가짜 사용자는 같은 모양의 버튼으로 /login으로만 옮겨 간다.
 */
function LogoutControl({ account, className }: { account: LoginAccount; className: string }) {
  if (!account.mock) return <LogoutButton className={className} />;
  return (
    <button type="button" onClick={mockLogout} className={className}>
      로그아웃
    </button>
  );
}

/**
 * 로그인 상태. AppShell에서만 쓴다.
 * variant "header"(태블릿·모바일 헤더 바 오른쪽):
 *   로그인 안 했으면 "로그인하기" 아이콘 버튼.
 *   로그인했으면 이니셜 아바타 + 늘 보이는 로그아웃 버튼(sm 이상 아이콘+글자, 좁으면 아이콘만).
 * variant "sidebar"(PC 레일 맨 아래):
 *   로그인했으면 아바타 + 늘 보이는 로그아웃 아이콘. 레일을 펼치면 이름과 "로그아웃" 라벨이 보인다.
 * 로그아웃은 lib/auth의 LogoutButton을 그대로 쓴다(signOut 뒤 전체 새로고침으로 /login).
 * mock(NEXT_PUBLIC_USE_MOCK=1)에서 실제 세션이 없으면 가짜 사용자("테스트 사용자", T)로 보이고,
 * 로그아웃은 실제 로그아웃 없이 /login으로만 옮겨 간다.
 */
export default function LoginStatus({ variant }: { variant: "sidebar" | "header" }) {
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

  return variant === "sidebar" ? <RailAccount status={status} /> : <HeaderAccount status={status} />;
}

function HeaderAccount({ status }: { status: Status }) {
  if (status.kind === "checking") {
    // 자리만 잡아 두어 확인이 끝날 때 줄이 움직이지 않게 한다.
    return <div aria-hidden="true" className="size-icon-button shrink-0" />;
  }

  if (status.kind === "guest") {
    // 로그인 화면은 <a>로 전체 페이지를 새로 연다. <Link>는 이전 로그인 폼 단계가 남는다.
    return (
      <a
        href={loginHref("/")}
        aria-label="로그인하기"
        title="로그인하기"
        className="flex size-icon-button shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        <LogIn aria-hidden="true" strokeWidth={2} className="size-icon-lg" />
      </a>
    );
  }

  const { account } = status;
  return (
    <div className="flex shrink-0 items-center gap-hair">
      {/* 누르는 곳이 아니라 표시만. 이메일 전체는 마우스를 올리면 보인다. */}
      <span
        title={account.email ?? account.name}
        className="flex size-avatar shrink-0 items-center justify-center rounded-full bg-muted text-label text-foreground"
      >
        <span aria-hidden="true">{account.initial}</span>
        <span className="sr-only">로그인: {account.name}</span>
      </span>
      {account.canLogout && (
        // LogoutButton은 글자("로그아웃"/"로그아웃 중…")만 그리므로 아이콘을 위에 겹친다.
        // 좁은 화면은 글자 크기를 0으로 해 아이콘만 보이게 하고, 글자는 그대로 남아 버튼 이름이 된다.
        <span className="relative inline-flex shrink-0">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 flex w-icon-button items-center justify-center text-foreground"
          >
            <LogOut strokeWidth={2} className="size-icon-md" />
          </span>
          <LogoutControl account={account} className="h-icon-button min-w-icon-button whitespace-nowrap rounded-full pl-icon-button text-[0px] text-foreground transition-colors hover:not-disabled:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring disabled:cursor-wait disabled:opacity-60 sm:pr-item sm:text-label" />
        </span>
      )}
    </div>
  );
}

/**
 * PC 사이드바 맨 아래. 접힘: 이니셜 아바타와 그 아래 로그아웃 아이콘(로그인 안 했으면 로그인 아이콘)만.
 * 펼침(hover·focus): 아바타 옆에 사용자 이름, 로그아웃 아이콘 옆에 "로그아웃"(로그인 안 했으면 "로그인하기").
 */
function RailAccount({ status }: { status: Status }) {
  if (status.kind === "checking") {
    return <div aria-hidden="true" className="mx-item size-control-md" />;
  }

  if (status.kind === "guest") {
    // 로그인 화면은 <a>로 전체 페이지를 새로 연다.
    return (
      <a
        href={loginHref("/")}
        className="mx-item flex h-control-md items-center gap-item rounded-full px-tight text-label text-brand-surface-muted transition-colors hover:bg-brand-surface-fg/8 hover:text-brand-surface-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-accent"
      >
        <LogIn aria-hidden="true" strokeWidth={2} className="size-icon-lg shrink-0" />
        <span className={RAIL_LABEL}>로그인하기</span>
      </a>
    );
  }

  const { account } = status;
  return (
    <div className="flex flex-col gap-tight">
      <div className="mx-item flex items-center gap-item">
        <span className="flex size-control-md shrink-0 items-center justify-center">
          <span
            aria-hidden="true"
            className="flex size-avatar items-center justify-center rounded-full bg-brand-surface-fg text-label text-foreground"
          >
            {account.initial}
          </span>
        </span>
        <span
          className={`min-w-0 truncate text-label text-brand-surface-fg ${RAIL_LABEL}`}
          title={account.email ?? account.name}
        >
          <span className="sr-only">로그인: </span>
          {account.name}
        </span>
      </div>
      {account.canLogout && (
        // 아이콘은 레일 메뉴 아이콘과 같은 세로줄(왼쪽 8px)에 늘 보인다.
        // "로그아웃" 글자는 접혀 있을 때 투명(레일 밖으로 잘림), 레일을 펼치면 나타난다.
        <div className="relative mx-item">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-tight flex items-center text-brand-surface-muted"
          >
            <LogOut strokeWidth={2} className="size-icon-lg" />
          </span>
          <LogoutControl account={account} className="flex h-control-md w-full items-center whitespace-nowrap rounded-full pl-icon-button text-label text-transparent hover:not-disabled:bg-brand-surface-fg/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-accent disabled:cursor-wait group-hover/rail:text-brand-surface-muted group-focus-within/rail:text-brand-surface-muted motion-safe:transition-colors motion-safe:duration-180 motion-safe:ease-out" />
        </div>
      )}
    </div>
  );
}
