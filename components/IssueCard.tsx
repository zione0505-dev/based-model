"use client";

import { useId, useState } from "react";
import type { Category, Issue } from "@/shared/types";
import type { Rating } from "@/lib/client/api";

/** 중요도 이름. 결과 화면 요약·필터와 같이 쓴다. */
export const CATEGORY_LABEL: Record<Category, string> = {
  essential: "빠졌어요",
  supplement: "보충하면 좋아요",
  optional: "이건 뺐네요",
};

/** 중요도 색 (글자·테두리). 강조색은 여기서만 쓴다. */
export const CATEGORY_COLOR: Record<Category, string> = {
  essential: "text-essential border-essential",
  supplement: "text-supplement border-supplement",
  optional: "text-optional border-optional",
};

export function CategoryBadge({ category }: { category: Category }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-tight text-caption font-semibold ${CATEGORY_COLOR[category]}`}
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

const RATING_LABEL: Record<Rating, string> = {
  correct: "맞아요",
  wrong: "틀린 지적",
};

export default function IssueCard({ issue, rating, onRate, rateError }: IssueCardProps) {
  const [open, setOpen] = useState(false);
  const evidenceId = useId();
  const rateLabelId = useId();
  const excluded = rating === "wrong";

  return (
    <article
      className={`flex min-w-0 flex-col gap-item rounded-card border border-line p-stack ${excluded ? "bg-surface-hover" : ""}`}
    >
      <div className="flex flex-col items-start gap-tight">
        <CategoryBadge category={issue.category} />
        <h3 className="break-keep text-body font-semibold wrap-anywhere">
          {issue.concept}
        </h3>
        <p className="break-keep text-small text-muted wrap-anywhere">{issue.reason}</p>
      </div>

      {issue.suggestedText !== null && (
        <div
          className={`flex flex-col gap-tight rounded-card p-item ${excluded ? "bg-surface" : "bg-surface-hover"}`}
        >
          <span className="text-caption font-semibold text-subtle">추가 제안</span>
          <p className="break-keep text-small wrap-anywhere">{issue.suggestedText}</p>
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
          {open ? "근거 접기" : "근거 보기"}
        </button>
        {/* aria-controls가 늘 가리킬 수 있게 숨김만 바꾼다. */}
        <div id={evidenceId} hidden={!open} className="flex-col gap-tight [&:not([hidden])]:flex">
          <span className="text-small font-semibold">S.{issue.sourcePage}</span>
          <blockquote className="break-keep border-l-2 border-line-strong pl-item text-small wrap-anywhere">
            {issue.sourceQuote}
          </blockquote>
          <p className="break-keep text-small text-muted wrap-anywhere">
            <span className="font-semibold text-subtle">내 정리본: </span>
            {issue.targetText}
          </p>
        </div>
      </div>

      {onRate && (
        <div className="flex flex-col gap-tight border-t border-line pt-item">
          <div className="flex flex-wrap items-center gap-tight">
            <span id={rateLabelId} className="mr-tight text-small text-muted">
              이 지적이 맞나요?
            </span>
            <div role="group" aria-labelledby={rateLabelId} className="flex gap-tight">
              {(["correct", "wrong"] as const).map((value) => {
                const pressed = rating === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => onRate(value)}
                    className={`flex min-h-control-sm shrink-0 items-center justify-center rounded-card border px-stack text-small font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${pressed ? "border-ink bg-ink text-on-ink hover:bg-ink-hover" : "border-line-strong bg-surface text-ink hover:bg-surface-hover"}`}
                  >
                    {RATING_LABEL[value]}
                  </button>
                );
              })}
            </div>
          </div>
          <div aria-live="polite">
            {excluded && (
              <p className="break-keep text-caption text-subtle">Word 메모에서 빠져요.</p>
            )}
            {rateError && (
              <p role="alert" className="break-keep text-caption text-danger">
                평가를 보내지 못했어요. 표시는 남겨 두었어요.
              </p>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
