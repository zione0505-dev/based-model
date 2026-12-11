import type { ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";

/**
 * 알림 띠 (design.md 7절 Alert). 화면 위쪽에 머무는 "지금 상태" 안내.
 * 503 중단, 하루 횟수 소진, 일부 단원 실패, 로그인 만료, 검사 정보 만료 등에 쓴다.
 * 색만으로 알리지 않도록 늘 아이콘 + 문구(+ 있으면 행동 버튼)를 함께 둔다.
 *
 * tone
 *   "destructive" 오류·실패 (destructive 테두리·바탕 + ⚠)
 *   "neutral"     알림 (warning·info 색이 없으므로 muted 바탕 + ⓘ)
 */
export default function AlertBanner({
  tone = "destructive",
  title,
  children,
  action,
}: {
  tone?: "destructive" | "neutral";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const destructive = tone === "destructive";
  const Icon = destructive ? TriangleAlert : Info;
  return (
    <div
      role={destructive ? "alert" : "status"}
      className={`flex min-w-0 gap-item rounded-lg border p-stack ${
        destructive ? "border-destructive bg-destructive-container" : "border-border bg-muted"
      }`}
    >
      <Icon
        aria-hidden="true"
        strokeWidth={2}
        className={`mt-hair size-icon-md shrink-0 ${destructive ? "text-destructive" : "text-muted-foreground"}`}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-item">
        <div className="flex flex-col gap-hair">
          <p
            className={`break-keep text-body font-semibold wrap-anywhere ${
              destructive ? "text-destructive" : "text-foreground"
            }`}
          >
            {title}
          </p>
          {children && (
            <div className="break-keep text-body-sm text-foreground wrap-anywhere">{children}</div>
          )}
        </div>
        {action && <div className="flex flex-wrap gap-tight">{action}</div>}
      </div>
    </div>
  );
}
