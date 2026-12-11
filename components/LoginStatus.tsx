"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { LogoutButton } from "@/lib/auth/logout-button";
import { RAIL_LABEL } from "@/components/rail";
import { getLoginAccount, isLoggedIn, loginHref, type LoginAccount } from "@/lib/client/api";

type Status = { kind: "checking" } | { kind: "guest" } | { kind: "user"; account: LoginAccount };

/** 이메일 앞부분 (minseo@… → minseo). 없으면 "로그인됨" */
function displayName(email: string | null): string {
  if (!email) return "로그인됨";
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

/** 아바타 이니셜: 이메일 첫 글자(대문자). 없으면 "나" */
function initial(email: string | null): string {
  const first = email?.trim()[0];
  return first ? first.toUpperCase() : "나";
}

/**
 * 로그인 상태 (사이드바 맨 아래·헤더 오른쪽).
 * variant "header"(태블릿·모바일 헤더 바): 로그인 안 했으면 "로그인하기" 아이콘 버튼, 했으면 이니셜 아바타.
 *   아바타를 누르면 이메일과 "로그아웃"이 아래로 열린다.
 * variant "sidebar"(PC 레일): RailAccount. 레일을 펼치면 이름과 "로그아웃"이 아바타 옆에 보인다.
 * variant 생략("inline", 예전 모양): 로그인 안 했으면 "로그인", 했으면 이메일 앞부분 + "로그아웃" 버튼을 늘 보여 준다.
 *   app/check/layout.tsx·app/results/layout.tsx(C 담당)가 이 모양으로 쓴다.
 */
export default function LoginStatus({ variant = "inline" }: { variant?: "sidebar" | "header" | "inline" }) {
  const [status, setStatus] = useState<Status>({ kind: "checking" });
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const onBrand = variant === "sidebar";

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

  // 바깥을 누르거나 Esc를 누르면 닫는다.
  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (onBrand) return <RailAccount status={status} />;
  if (variant === "inline") return <InlineAccount status={status} />;

  const iconButton =
    "flex size-icon-button items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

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
        className={`${iconButton} shrink-0`}
      >
        <LogIn aria-hidden="true" strokeWidth={2} className="size-icon-lg" />
      </a>
    );
  }

  const { account } = status;
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`내 계정: ${displayName(account.email)}`}
        title={account.email ?? "내 계정"}
        onClick={() => setOpen((v) => !v)}
        className={iconButton}
      >
        <span
          aria-hidden="true"
          className="flex size-avatar items-center justify-center rounded-full bg-muted text-label text-foreground"
        >
          {initial(account.email)}
        </span>
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-40 mt-tight flex w-max max-w-popover flex-col gap-item rounded-md border border-border bg-card p-stack text-foreground shadow-popover"
        >
          <p className="break-all text-body-sm text-muted-foreground">
            {account.email ?? "로그인됨"}
          </p>
          {account.canLogout && <LogoutButton className="btn-small w-full" />}
        </div>
      )}
    </div>
  );
}

/**
 * PC 사이드바 맨 아래. 접힘: 이니셜 아바타(로그인 안 했으면 로그인 아이콘)만.
 * 펼침(hover·focus): 옆에 사용자 이름과 "로그아웃"(로그인 안 했으면 "로그인하기" 라벨).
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
    <div className="mx-item flex items-center gap-item">
      <span className="flex size-control-md shrink-0 items-center justify-center">
        <span
          aria-hidden="true"
          className="flex size-avatar items-center justify-center rounded-full bg-brand-surface-fg text-label text-foreground"
        >
          {initial(account.email)}
        </span>
      </span>
      <div className={`flex min-w-0 flex-col items-start gap-hair ${RAIL_LABEL}`}>
        <span className="max-w-full truncate text-label text-brand-surface-fg" title={account.email ?? undefined}>
          <span className="sr-only">로그인: </span>
          {displayName(account.email)}
        </span>
        {account.canLogout && (
          <LogoutButton className="rounded-sm text-body-sm text-brand-surface-muted underline-offset-4 transition-colors hover:not-disabled:text-brand-surface-fg hover:not-disabled:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent disabled:cursor-wait" />
        )}
      </div>
    </div>
  );
}

/**
 * 예전 모양(variant 생략): 로그인 안 했으면 "로그인" 링크, 했으면 이메일 앞부분 + "로그아웃" 버튼.
 * 확인하는 동안에도 같은 높이를 잡아 두어 아래 내용이 밀리지 않게 한다.
 */
function InlineAccount({ status }: { status: Status }) {
  return (
    <div className="flex min-h-control-sm min-w-0 items-center justify-end gap-item text-body-sm">
      {/* 로그인 화면은 <a>로 전체 페이지를 새로 연다. <Link>는 이전 로그인 폼 단계가 남는다. */}
      {status.kind === "guest" && (
        <a href={loginHref("/")} className="link flex min-h-control-sm items-center font-semibold">
          로그인
        </a>
      )}
      {status.kind === "user" && (
        <>
          <span className="min-w-0 truncate text-muted-foreground" title={status.account.email ?? undefined}>
            <span className="sr-only">로그인: </span>
            {displayName(status.account.email)}
          </span>
          {status.account.canLogout && <LogoutButton className="btn-small" />}
        </>
      )}
    </div>
  );
}
