import Link from "next/link";
import LoginStatus from "@/components/LoginStatus";

// 상단 줄: 왼쪽 "처음으로"·"새 검사", 오른쪽 로그인 상태(이메일 앞부분 + 로그아웃 버튼, 홈 헤더와 같은 컴포넌트).
export default function ResultsLayout({ children }: LayoutProps<"/results">) {
  return (
    <>
      <header className="bg-surface text-ink">
        <div className="mx-auto flex w-full max-w-page items-center justify-between gap-item px-page-x pt-stack">
          <nav className="flex shrink-0 items-center gap-stack text-small">
            <Link href="/" className="flex min-h-control-sm items-center font-semibold text-ink underline-offset-4 hover:underline">
              ← 처음으로
            </Link>
            {/* <a>로 전체 새로 연다. <Link>는 cacheComponents가 숨겨 둔 이전 /check 화면(직전 검사 진행 상태)을 다시 보여 줄 수 있다. */}
            <a href="/check" className="flex min-h-control-sm items-center font-semibold text-ink underline-offset-4 hover:underline">
              새 검사
            </a>
          </nav>
          <LoginStatus />
        </div>
      </header>
      {children}
    </>
  );
}
