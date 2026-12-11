"use client";

import { useId, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  MessageSquareOff,
  MessageSquarePlus,
  Quote,
  TriangleAlert,
} from "lucide-react";
import Spinner from "@/components/Spinner";
import type { Category, Issue } from "@/shared/types";
import type { Rating } from "@/lib/client/api";

/** 중요도 이름. 결과 화면 요약 카드·필터와 같이 쓴다. */
export const CATEGORY_LABEL: Record<Category, string> = {
  essential: "빠졌어요",
  supplement: "보충하면 좋아요",
  optional: "이건 뺐네요",
};

/** 중요도 배지 색 (배경 + 글자). 중요도 색은 누락 표시에만 쓴다. */
const BADGE_CLASS: Record<Category, string> = {
  essential: "bg-severity-essential-bg text-severity-essential",
  supplement: "bg-severity-supplement-bg text-severity-supplement",
  optional: "bg-severity-optional-bg text-severity-optional",
};

/** 누락 카드 왼쪽 4px 중요도 띠 */
const BAR_CLASS: Record<Category, string> = {
  essential: "bg-severity-essential",
  supplement: "bg-severity-supplement",
  optional: "bg-severity-optional",
};

export function CategoryBadge({ category }: { category: Category }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-tight py-hair text-label ${BADGE_CLASS[category]}`}
    >
      {CATEGORY_LABEL[category]}
    </span>
  );
}

interface IssueCardProps {
  issue: Issue;
  /** 사용자가 직접 고른 값. 없으면 기본값("메모에 넣기")으로 보여 주고 서버에는 보내지 않은 상태 */
  rating?: Rating;
  /** 메모에 넣기/안 넣기를 누를 때. 없으면 선택 버튼을 숨긴다 */
  onRate?: (rating: Rating) => void;
  /** 평가를 서버에 보내지 못했을 때 */
  rateError?: boolean;
  /** 고른 평가를 아직 서버에 보내는 중(검사 결과 저장을 기다리는 중 포함) */
  rateSending?: boolean;
}

/**
 * 세그먼트(두 버튼 하나로 된 선택)의 한 칸. 테두리 상자 안에서 고른 칸만 primary-container로 채운다.
 * 휴대폰에서는 두 칸이 폭을 반씩 나눠 갖는다.
 */
const SEGMENT_BUTTON =
  "inline-flex min-h-control-lg flex-1 items-center justify-center gap-tight rounded-sm px-item text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring sm:flex-none lg:min-h-control-sm";

/** 선택 이름 (design.md 9절 용어집). 서버 값: 메모에 넣기 = correct(up), 안 넣기 = wrong(down) */
const RATING_VIEW = {
  correct: { label: "메모에 넣기", Icon: MessageSquarePlus },
  wrong: { label: "안 넣기", Icon: MessageSquareOff },
} as const;

/** 근거 상자 한 칸의 작은 제목 */
const EVIDENCE_TITLE = "text-caption text-muted-foreground tabular-nums";

/**
 * 누락 카드 (design.md 7절): 흰 카드 + 왼쪽 4px 중요도 띠 + 배지 + 개념(heading-3) + 오른쪽 caption "S.15".
 * 안에 추가 제안 상자(muted), 근거 펼치기(강의록 원문 | 내 정리본 나란히), 그 아래 "메모에 넣기 / 안 넣기" 세그먼트.
 * 기본값은 "메모에 넣기"(아무것도 안 눌러도 Word 메모에 들어간다). "안 넣기"면 카드가 흐려지고 배지 옆에 "메모에서 뺌".
 */
export default function IssueCard({ issue, rating, onRate, rateError, rateSending }: IssueCardProps) {
  const [open, setOpen] = useState(false);
  const evidenceId = useId();
  const excluded = rating === "wrong";

  return (
    <article
      className={`relative flex min-w-0 flex-col gap-item overflow-hidden rounded-lg border border-border p-stack pl-block lg:p-block lg:pl-section ${excluded ? "bg-muted" : "bg-card"}`}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-severity-bar ${BAR_CLASS[issue.category]}`} />
      <div className="flex flex-col items-start gap-tight">
        <div className="flex w-full items-center justify-between gap-tight">
          <span className="flex min-w-0 flex-wrap items-center gap-tight">
            <CategoryBadge category={issue.category} />
            {excluded && (
              <span className="inline-flex shrink-0 items-center gap-hair rounded-full border border-border px-tight py-hair text-caption text-muted-foreground">
                <MessageSquareOff aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                메모에서 뺌
              </span>
            )}
          </span>
          <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
            <span className="sr-only">강의록 </span>S.{issue.sourcePage}
          </span>
        </div>
        <h3 className="break-keep text-heading-3 wrap-anywhere">{issue.concept}</h3>
        <p className="break-keep text-body-sm text-muted-foreground wrap-anywhere">{issue.reason}</p>
      </div>

      {issue.suggestedText !== null && (
        <div
          className={`flex flex-col gap-hair rounded-md p-item ${excluded ? "bg-card" : "bg-muted"}`}
        >
          <span className="text-label text-muted-foreground">추가 제안</span>
          <p className="break-keep text-body-sm wrap-anywhere">{issue.suggestedText}</p>
        </div>
      )}

      <div className="flex flex-col gap-item">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={evidenceId}
          className="btn-small self-start"
        >
          <Quote aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
          {open ? "근거 접기" : "근거 보기"}
          {open ? (
            <ChevronUp aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
          ) : (
            <ChevronDown aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
          )}
        </button>
        {/* aria-controls가 늘 가리킬 수 있게 숨김만 바꾼다. PC는 좌우 2칸, 휴대폰은 위아래. */}
        <div
          id={evidenceId}
          hidden={!open}
          className="grid-cols-1 gap-item sm:grid-cols-2 [&:not([hidden])]:grid"
        >
          <div className="flex min-w-0 flex-col gap-tight rounded-md border border-border p-item">
            <span className={EVIDENCE_TITLE}>강의록 S.{issue.sourcePage}</span>
            <blockquote className="break-keep text-body-sm wrap-anywhere">{issue.sourceQuote}</blockquote>
          </div>
          <div className="flex min-w-0 flex-col gap-tight rounded-md border border-border p-item">
            <span className={EVIDENCE_TITLE}>내 정리본</span>
            {issue.targetText?.trim() ? (
              <p className="break-keep text-body-sm wrap-anywhere">{issue.targetText}</p>
            ) : (
              <p className="break-keep text-body-sm text-muted-foreground">
                정리본에서 관련 문장을 찾지 못했어요
              </p>
            )}
          </div>
        </div>

        {onRate && (
          <div className="flex flex-col gap-tight">
            <div
              role="group"
              aria-label="Word 메모에 넣을지 고르기"
              className="flex w-full gap-hair rounded-md border border-border bg-card p-hair sm:w-auto sm:self-start"
            >
              {(["correct", "wrong"] as const).map((value) => {
                // 아무것도 안 눌렀으면 "메모에 넣기"가 골라진 것으로 보인다(서버에는 보내지 않음).
                const pressed = (rating ?? "correct") === value;
                const busy = rating === value && rateSending;
                const { label, Icon } = RATING_VIEW[value];
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={pressed}
                    aria-busy={busy || undefined}
                    onClick={() => onRate(value)}
                    className={`${SEGMENT_BUTTON} ${pressed ? "bg-primary-container text-primary-on-container" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  >
                    {busy ? (
                      <Spinner />
                    ) : (
                      <Icon aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                    )}
                    {label}
                  </button>
                );
              })}
            </div>
            <div aria-live="polite" className="empty:hidden">
              {rateError && (
                <p role="alert" className="flex items-center gap-tight break-keep text-caption text-destructive">
                  <TriangleAlert aria-hidden="true" strokeWidth={2} className="size-icon-sm shrink-0" />
                  선택을 서버에 보내지 못했어요. Word 메모에는 고른 대로 들어가요.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
