"use client";

// 화면 공용 틀 (design.md 5절 화면 구조). 랜딩 · /check · /results가 이 틀을 쓴다. /login(C 담당)은 쓰지 않는다.
//   PC(≥1024px)   왼쪽에 붙은 딥그린 레일(접힘 64px). 마우스를 올리거나 키보드로 포커스하면 220px로 본문 위에 겹쳐 펼친다.
//   태블릿·모바일 위쪽 헤더 바: 화면 폭과 같다. 왼쪽 메뉴 아이콘 3개(처음이 로고 역할)는 모자라면 그 영역만 가로 스와이프,
//                 오른쪽 남은 횟수 칩 + 아바타 + 로그아웃(sm 이상 아이콘+글자, 좁으면 아이콘만)은 늘 보인다.
//   /check·/results 본문 위쪽 툴바: "← 처음으로" · "새 검사"(이전 검사 정보를 지우고 빈 업로드 화면을 새로 연다).
// 서체 Pretendard를 여기서 불러와 이 틀 안에만 쓴다(app/layout.tsx·globals.css는 /login과 함께 쓰므로 건드리지 않는다).

import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FilePlus, FileSearch, House, ListChecks, type LucideIcon } from "lucide-react";
import LoginStatus from "@/components/LoginStatus";
import StartLink from "@/components/StartLink";
import { RAIL_LABEL } from "@/components/rail";
import { QuotaChip, useCheckQuota } from "@/components/QuotaNotice";
import { resetCheckSession } from "@/lib/client/api";

interface NavItem {
  href: "/" | "/check" | "/results";
  label: string;
  Icon: LucideIcon;
}

const NAV: NavItem[] = [
  { href: "/", label: "처음", Icon: House },
  { href: "/check", label: "검사", Icon: FileSearch },
  { href: "/results", label: "결과", Icon: ListChecks },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { quota } = useCheckQuota();

  return (
    // overflow-x-clip: 무엇이 넘쳐도 페이지 전체가 좌우로 밀리지 않게 자른다. 가로로 밀리는 것은 헤더 바 메뉴 영역뿐.
    // (hidden과 달리 스크롤 영역을 만들지 않아 헤더 바의 sticky가 그대로 동작한다)
    <div className="app-theme flex flex-1 flex-col overflow-x-clip bg-background font-pretendard text-body text-foreground antialiased lg:flex-row">
      {/* PC: 접힌 레일 폭만큼 자리를 잡는다. 레일은 화면에 고정되고, 펼칠 때는 본문을 밀지 않고 위에 겹친다. */}
      <div className="hidden shrink-0 lg:block lg:w-sidebar-collapsed">
        <nav
          aria-label="주 메뉴"
          className="group/rail fixed inset-y-0 left-0 z-40 flex w-sidebar-collapsed flex-col gap-section overflow-hidden bg-brand-surface py-stack text-brand-surface-fg focus-within:w-sidebar-expanded focus-within:shadow-popover hover:w-sidebar-expanded hover:shadow-popover motion-safe:transition-[width] motion-safe:duration-180 motion-safe:ease-out"
        >
          {/* 로고: 아이콘만 (레일 메뉴 아이콘과 같은 세로줄) */}
          <span role="img" aria-label="누락지도" className="mx-item flex size-control-md shrink-0 items-center justify-center">
            <FileSearch aria-hidden="true" strokeWidth={2} className="size-icon-md text-brand-surface-fg" />
          </span>
          <ul className="flex flex-col gap-tight">
            {NAV.map((item) => (
              <li key={item.href} className="relative">
                <RailLink item={item} active={isActive(pathname, item.href)} />
              </li>
            ))}
          </ul>
          <div className="mt-auto">
            <LoginStatus variant="sidebar" />
          </div>
        </nav>
      </div>

      {/* 태블릿·모바일: 위쪽 헤더 바 (화면 폭과 같다. 로고는 두지 않고 "처음" 아이콘이 그 역할을 한다) */}
      <header className="sticky top-0 z-30 flex w-full min-w-0 items-center gap-tight border-b border-border bg-card px-page-x py-tight lg:hidden">
        <HeaderNav pathname={pathname} />
        <div className="flex shrink-0 items-center gap-tight">
          <QuotaChip quota={quota} />
          <LoginStatus variant="header" />
        </div>
      </header>

      <div className="flex min-w-0 flex-1 flex-col">
        <PageToolbar pathname={pathname} quota={quota} />
        {children}
      </div>
    </div>
  );
}

/** 검사·결과 화면 위쪽 툴바를 보여 줄 화면 */
function hasToolbar(pathname: string): boolean {
  return isActive(pathname, "/check") || isActive(pathname, "/results");
}

/**
 * "새 검사": 이전 검사 정보(결과·강의록 글자·평가·checkId)를 지우고 업로드 칸이 빈 /check를 새로 연다.
 * router 이동은 보존된 이전 /check 화면(진행 상태)이 되살아나므로 전체 페이지로 연다.
 * 검사 중이면 그 검사도 버린다(이미 쓴 오늘 횟수는 돌아오지 않는다).
 */
function startNewCheck() {
  resetCheckSession();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 보존된 이전 /check 화면 대신 새로 연다.
  window.location.assign("/check");
}

/**
 * 본문 위쪽 한 줄.
 *   검사·결과 화면: 왼쪽 "← 처음으로" · "새 검사" (예전 app/check·app/results layout의 길)
 *   PC: 오른쪽에 남은 횟수 칩 (태블릿·모바일은 헤더 바에 있다)
 */
function PageToolbar({
  pathname,
  quota,
}: {
  pathname: string;
  quota: ReturnType<typeof useCheckQuota>["quota"];
}) {
  const links = hasToolbar(pathname);
  if (!links && !quota) return null;
  const linkClass =
    "inline-flex min-h-control-lg items-center gap-tight rounded-md px-tight text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring lg:min-h-control-sm";
  return (
    <div className={`px-page-x pt-tight lg:px-page-x-lg lg:pt-block ${links ? "" : "hidden lg:block"}`}>
      <div className="mx-auto flex w-full max-w-page items-center justify-between gap-tight">
        {links ? (
          <nav aria-label="검사 바로 가기" className="-ml-tight flex flex-wrap items-center gap-hair">
            <Link href="/" className={linkClass}>
              <ArrowLeft aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
              처음으로
            </Link>
            <button type="button" onClick={startNewCheck} className={linkClass}>
              <FilePlus aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
              새 검사
            </button>
          </nav>
        ) : (
          <span />
        )}
        {quota && (
          <div className="hidden lg:block">
            <QuotaChip quota={quota} />
          </div>
        )}
      </div>
    </div>
  );
}

function isActive(pathname: string, href: NavItem["href"]): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** "검사"는 로그인하지 않았으면 로그인 화면으로 보내는 StartLink를 쓴다. */
function MenuLink({
  href,
  className,
  active,
  ariaLabel,
  children,
}: {
  href: NavItem["href"];
  className: string;
  active: boolean;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const common = {
    className,
    "aria-label": ariaLabel,
    "aria-current": active ? ("page" as const) : undefined,
  };
  return href === "/check" ? (
    <StartLink {...common}>{children}</StartLink>
  ) : (
    <Link href={href} {...common}>
      {children}
    </Link>
  );
}

/**
 * 레일 메뉴 한 줄. 접힘: 40px 원 안의 24px 아이콘. 펼침: 아이콘 옆 라벨, 줄 전체가 눌리는 영역.
 * 현재 화면: 은은한 흰 배경(접힘은 아이콘 뒤 원, 펼침은 줄 전체) + 레일 왼쪽 끝 3px brand-accent 막대.
 * 라벨 글자가 이름이 되므로 툴팁·aria-label은 두지 않는다.
 */
function RailLink({ item, active }: { item: NavItem; active: boolean }) {
  const { href, label, Icon } = item;
  return (
    <>
      {active && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1/2 h-icon-lg w-active-bar -translate-y-1/2 rounded-r-sm bg-brand-accent"
        />
      )}
      <MenuLink
        href={href}
        active={active}
        className={`mx-item flex h-control-md items-center gap-item rounded-full px-tight text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-accent ${
          active
            ? "bg-brand-surface-highlight text-brand-surface-fg"
            : "text-brand-surface-muted hover:bg-brand-surface-fg/8 hover:text-brand-surface-fg"
        }`}
      >
        <Icon aria-hidden="true" strokeWidth={2} className="size-icon-lg shrink-0" />
        <span className={RAIL_LABEL}>{label}</span>
      </MenuLink>
    </>
  );
}

/**
 * 헤더 바 메뉴 영역. 남은 폭을 채우고, 아이콘이 다 들어가지 않으면 이 영역만 가로로 스와이프된다(스크롤바 숨김).
 * 더 있다는 걸 알 수 있게, 넘치고 아직 끝까지 밀지 않았을 때만 오른쪽 끝을 흐리게 자른다.
 */
function HeaderNav({ pathname }: { pathname: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [moreOnRight, setMoreOnRight] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    function update() {
      if (!el) return;
      setMoreOnRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <nav aria-label="주 메뉴" className="min-w-0 flex-1">
      <div
        ref={scrollRef}
        className={`no-scrollbar overflow-x-auto overscroll-x-contain ${moreOnRight ? "fade-end" : ""}`}
      >
        <ul className="flex w-max items-center gap-hair">
          {NAV.map((item) => (
            <li key={item.href}>
              <HeaderLink item={item} active={isActive(pathname, item.href)} />
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/**
 * 헤더 바 메뉴 하나: 아이콘(24px)만 있는 44px 원. 이름은 aria-label로 읽는다.
 * 스와이프 영역 안에서는 툴팁이 잘리므로 두지 않는다. 포커스 링도 잘리지 않게 안쪽에 그린다.
 * 현재 화면은 은은한 primary-container 배경.
 */
function HeaderLink({ item, active }: { item: NavItem; active: boolean }) {
  const { href, label, Icon } = item;
  return (
    <MenuLink
      href={href}
      active={active}
      ariaLabel={label}
      className={`flex size-icon-button items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring ${
        active
          ? "bg-primary-container text-primary-on-container"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      <Icon aria-hidden="true" strokeWidth={2} className="size-icon-lg" />
    </MenuLink>
  );
}
