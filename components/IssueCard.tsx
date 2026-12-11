"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Quote, ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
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
  /** 이 이슈에 고른 평가. 없으면 아직 안 고름 */
  rating?: Rating;
  /** 평가 버튼을 누를 때. 없으면 평가 버튼을 숨긴다 */
  onRate?: (rating: Rating) => void;
  /** 평가를 서버에 보내지 못했을 때 */
  rateError?: boolean;
}

/** btn-ghost와 같은 모양. 눌린 상태(selected)는 primary-container로 바꾼다(클래스가 겹치지 않게 따로 둔다). */
const RATE_BUTTON =
  "inline-flex min-h-control-lg shrink-0 items-center justify-center gap-tight rounded-md px-item text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 lg:min-h-control-sm";

const RATING_VIEW = {
  correct: { label: "맞아요", Icon: ThumbsUp },
  wrong: { label: "틀린 지적", Icon: ThumbsDown },
} as const;

/**
 * 누락 카드 (design.md 7절): 흰 카드 + 왼쪽 4px 중요도 띠 + 배지 + 개념(heading-3) + 오른쪽 caption "S.15".
 * 안에 추가 제안 상자(muted), 근거 펼치기, 맞아요/틀린 지적(ghost 버튼).
 */
export default function IssueCard({ issue, rating, onRate, rateError }: IssueCardProps) {
  const [open, setOpen] = useState(false);
  const evidenceId = useId();
  const rateLabelId = useId();
  const excluded = rating === "wrong";

  return (
    <article
      className={`relative flex min-w-0 flex-col gap-item overflow-hidden rounded-lg border border-border p-stack pl-block lg:p-block lg:pl-section ${excluded ? "bg-muted" : "bg-card"}`}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-severity-bar ${BAR_CLASS[issue.category]}`} />
      <div className="flex flex-col items-start gap-tight">
        <div className="flex w-full items-center justify-between gap-tight">
          <CategoryBadge category={issue.category} />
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
        {/* aria-controls가 늘 가리킬 수 있게 숨김만 바꾼다. */}
        <div id={evidenceId} hidden={!open} className="flex-col gap-tight [&:not([hidden])]:flex">
          <span className="text-caption text-muted-foreground tabular-nums">
            강의록 S.{issue.sourcePage}
          </span>
          <blockquote className="max-w-prose break-keep border-l-2 border-border pl-item text-body-sm wrap-anywhere">
            {issue.sourceQuote}
          </blockquote>
          <p className="max-w-prose break-keep text-body-sm text-muted-foreground wrap-anywhere">
            <span className="text-label text-foreground">내 정리본: </span>
            {issue.targetText}
          </p>
        </div>
      </div>

      {onRate && (
        <div className="flex flex-col gap-tight border-t border-border pt-item">
          <div className="flex flex-wrap items-center gap-tight">
            <span id={rateLabelId} className="mr-tight text-body-sm text-muted-foreground">
              이 지적이 맞나요?
            </span>
            <div role="group" aria-labelledby={rateLabelId} className="flex gap-hair">
              {(["correct", "wrong"] as const).map((value) => {
                const pressed = rating === value;
                const { label, Icon } = RATING_VIEW[value];
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => onRate(value)}
                    className={`${RATE_BUTTON} ${pressed ? "bg-primary-container text-primary-on-container" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  >
                    <Icon aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div aria-live="polite" className="empty:hidden">
            {excluded && (
              <p className="break-keep text-caption text-muted-foreground">Word 메모에서 빠져요.</p>
            )}
            {rateError && (
              <p role="alert" className="flex items-center gap-tight break-keep text-caption text-destructive">
                <TriangleAlert aria-hidden="true" strokeWidth={2} className="size-icon-sm shrink-0" />
                평가를 보내지 못했어요. 표시는 남겨 두었어요.
              </p>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
