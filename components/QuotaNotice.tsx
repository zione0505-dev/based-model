"use client";

// 하루 검사 횟수 · 목차 수 제한 안내 자리.
// 지금은 mock 값으로만 보인다(실제 모드는 숨김). 서버와 연결하는 일은 작업 6에서 lib/client/api.ts만 고친다.

import { useEffect, useState } from "react";
import {
  DAILY_CHECK_LIMIT,
  MAX_SECTIONS,
  getCheckQuota,
  previewQuotaNotice,
  type CheckQuota,
  type QuotaNoticeKind,
} from "@/lib/client/api";

/** 남은 횟수와 띄울 안내. 남은 횟수가 0이면 "다 썼어요" 안내를 띄운다. */
export function useCheckQuota(): { quota: CheckQuota | null; notice: QuotaNoticeKind | null } {
  const [state, setState] = useState<{
    quota: CheckQuota | null;
    notice: QuotaNoticeKind | null;
  }>({ quota: null, notice: null });

  useEffect(() => {
    let alive = true;
    void getCheckQuota().then((quota) => {
      if (!alive) return;
      const notice = quota?.remaining === 0 ? "dailyLimit" : previewQuotaNotice();
      setState({ quota, notice });
    });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}

/** "오늘 남은 검사 n회" 한 줄. quota가 없으면 아무것도 그리지 않는다. */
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

const NOTICE: Record<QuotaNoticeKind, { title: string; body: string }> = {
  dailyLimit: {
    title: "오늘 검사 횟수를 다 썼어요",
    // 초기화 기준(자정/24시간)은 C 확인 뒤 문구를 맞춘다.
    body: `하루 ${DAILY_CHECK_LIMIT}번까지 검사할 수 있어요. 내일 다시 검사해 주세요.`,
  },
  tooManySections: {
    title: `목차가 너무 많아요(최대 ${MAX_SECTIONS}개)`,
    body: `한 번에 목차 ${MAX_SECTIONS}개까지 검사할 수 있어요. 정리본을 나눠서 올려 주세요.`,
  },
};

/** 검사를 시작할 수 없을 때의 안내 상자. 사용자 잘못이 아니라 회색으로 보여 준다. */
export function QuotaNotice({ kind }: { kind: QuotaNoticeKind | null }) {
  return (
    <div aria-live="polite">
      {kind && (
        <div
          role="status"
          className="flex flex-col gap-tight rounded-card border border-line-strong bg-surface-hover p-stack"
        >
          <p className="break-keep text-body font-semibold">{NOTICE[kind].title}</p>
          <p className="break-keep text-small text-muted">{NOTICE[kind].body}</p>
        </div>
      )}
    </div>
  );
}
