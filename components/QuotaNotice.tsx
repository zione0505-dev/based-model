"use client";

// 하루 검사 횟수 · 목차 수 제한 안내 자리.
// 남은 횟수는 검사 시작(/api/check/start) 응답으로 알게 되므로, 처음 들어왔을 때는 이 탭에 기억한 값을 보여 준다.
// 검사 시작이 429 daily_limit·400 too_many_sections로 거절되면 화면이 setNotice로 안내를 띄운다.

import { useEffect, useState } from "react";
import {
  MAX_SECTIONS,
  formatResetAt,
  getCheckQuota,
  previewQuotaNotice,
  type CheckQuota,
  type QuotaNoticeKind,
} from "@/lib/client/api";

/** 띄울 안내. dailyLimit은 다시 열리는 시각(resetAt)을 함께 들고 있을 수 있다. */
export interface QuotaNoticeState {
  kind: QuotaNoticeKind;
  resetAt?: string;
}

/** 남은 횟수와 띄울 안내. 남은 횟수가 0이면 "다 썼어요" 안내를 띄운다. */
export function useCheckQuota(): {
  quota: CheckQuota | null;
  notice: QuotaNoticeState | null;
  setQuota: (quota: CheckQuota | null) => void;
  setNotice: (notice: QuotaNoticeState | null) => void;
} {
  const [quota, setQuota] = useState<CheckQuota | null>(null);
  const [notice, setNotice] = useState<QuotaNoticeState | null>(null);

  useEffect(() => {
    let alive = true;
    void getCheckQuota().then((saved) => {
      if (!alive) return;
      setQuota(saved);
      const preview = previewQuotaNotice();
      if (saved?.remaining === 0) setNotice({ kind: "dailyLimit" });
      else if (preview) setNotice({ kind: preview });
    });
    return () => {
      alive = false;
    };
  }, []);

  return { quota, notice, setQuota, setNotice };
}

/** "오늘 남은 검사 n회" 한 줄. quota가 없으면(처음·무제한 사용자) 아무것도 그리지 않는다. */
export function RemainingChecks({ quota }: { quota: CheckQuota | null }) {
  if (!quota) return null;
  return (
    <p className="break-keep text-small text-subtle">
      오늘 남은 검사{" "}
      <span className="font-semibold text-ink">{quota.remaining}회</span>
      <span> / {quota.limit}회</span>
    </p>
  );
}

function noticeText(notice: QuotaNoticeState): { title: string; body: string } {
  if (notice.kind === "dailyLimit") {
    const at = formatResetAt(notice.resetAt);
    return {
      title: "오늘 검사 횟수를 다 썼어요",
      body: `자정(한국 시간)에 다시 열려요.${at ? ` (${at})` : ""}`,
    };
  }
  return {
    title: `목차가 너무 많아요(최대 ${MAX_SECTIONS}개)`,
    body: "정리본을 나눠서 올려 주세요.",
  };
}

/** 검사를 시작할 수 없을 때의 안내 상자. 사용자 잘못이 아니라 회색으로 보여 준다. */
export function QuotaNotice({ notice }: { notice: QuotaNoticeState | null }) {
  const text = notice ? noticeText(notice) : null;
  return (
    <div aria-live="polite">
      {text && (
        <div
          role="status"
          className="flex flex-col gap-tight rounded-card border border-line-strong bg-surface-hover p-stack"
        >
          <p className="break-keep text-body font-semibold">{text.title}</p>
          <p className="break-keep text-small text-muted">{text.body}</p>
        </div>
      )}
    </div>
  );
}
