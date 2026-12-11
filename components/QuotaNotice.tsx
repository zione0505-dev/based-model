"use client";

// 하루 검사 횟수 · 단원 수 제한 안내 자리.
// 남은 횟수는 검사 시작(/api/check/start) 응답으로 알게 되므로, 처음 들어왔을 때는 이 탭에 기억한 값을 보여 준다.
// 검사 시작이 429 daily_limit·400 too_many_sections로 거절되면 화면이 setNotice로 안내를 띄운다.

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import AlertBanner from "@/components/AlertBanner";
import {
  MAX_SECTIONS,
  QUOTA_CHANGED_EVENT,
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

/**
 * 남은 횟수와 띄울 안내. 남은 횟수가 0이면 "다 썼어요" 안내를 띄운다.
 * 검사 시작 등으로 남은 횟수가 바뀌면(api.ts가 이벤트를 보냄) 같은 탭의 모든 자리가 새 값을 읽는다.
 */
export function useCheckQuota(): {
  quota: CheckQuota | null;
  notice: QuotaNoticeState | null;
  setQuota: (quota: CheckQuota | null) => void;
  setNotice: Dispatch<SetStateAction<QuotaNoticeState | null>>;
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
    function refresh() {
      void getCheckQuota().then((saved) => {
        if (alive) setQuota(saved);
      });
    }
    window.addEventListener(QUOTA_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(QUOTA_CHANGED_EVENT, refresh);
    };
  }, []);

  return { quota, notice, setQuota, setNotice };
}

/**
 * 상태 칩 "오늘 남은 검사 n회" (헤더 오른쪽). quota가 없으면(처음·무제한 사용자) 그리지 않는다.
 * 휴대폰(640px 미만)에서는 "n회"만 보인다. 화면 읽기 프로그램은 늘 전체 문장을 읽는다.
 */
export function QuotaChip({ quota }: { quota: CheckQuota | null }) {
  if (!quota) return null;
  return (
    <p
      className="inline-flex shrink-0 items-center gap-tight rounded-full bg-primary-container px-item py-hair text-label text-primary-on-container"
      aria-label={`오늘 남은 검사 ${quota.remaining}회, 하루 ${quota.limit}회까지`}
    >
      <span aria-hidden="true" className="size-tight rounded-full bg-primary-on-container" />
      <span aria-hidden="true">
        <span className="hidden sm:inline">오늘 남은 검사 </span>
        <span className="whitespace-nowrap tabular-nums">{quota.remaining}회</span>
      </span>
    </p>
  );
}

function noticeText(notice: QuotaNoticeState): { title: string; body: string } {
  if (notice.kind === "dailyLimit") {
    const at = formatResetAt(notice.resetAt);
    return {
      title: "오늘 검사 횟수를 다 썼어요",
      body: `한국 시간 자정에 다시 검사할 수 있어요.${at ? ` (${at})` : ""}`,
    };
  }
  return {
    title: `단원이 너무 많아요(최대 ${MAX_SECTIONS}개)`,
    body: "정리본을 나눠서 올려 주세요.",
  };
}

/** 검사를 시작할 수 없을 때의 알림 띠. 사용자 잘못이 아니라 회색(muted)으로 보여 준다. */
export function QuotaNotice({ notice }: { notice: QuotaNoticeState | null }) {
  const text = notice ? noticeText(notice) : null;
  return (
    <div aria-live="polite" className="empty:hidden">
      {text && (
        <AlertBanner tone="neutral" title={text.title}>
          {text.body}
        </AlertBanner>
      )}
    </div>
  );
}
