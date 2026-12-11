import LoginStatus from "@/components/LoginStatus";

// 오른쪽 위 로그인 상태(이메일 앞부분 + 로그아웃 버튼). 홈 헤더와 같은 컴포넌트·자리.
export default function ResultsLayout({ children }: LayoutProps<"/results">) {
  return (
    <>
      <header className="bg-surface text-ink">
        <div className="mx-auto flex w-full max-w-page justify-end px-page-x pt-stack">
          <LoginStatus />
        </div>
      </header>
      {children}
    </>
  );
}
