"use client";

import { useId, useState } from "react";
import type { Category, Issue } from "@/shared/types";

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

export default function IssueCard({ issue }: { issue: Issue }) {
  const [open, setOpen] = useState(false);
  const evidenceId = useId();

  return (
    <article className="flex min-w-0 flex-col gap-item rounded-card border border-line p-stack">
      <div className="flex flex-col items-start gap-tight">
        <CategoryBadge category={issue.category} />
        <h3 className="break-keep text-body font-semibold wrap-anywhere">
          {issue.concept}
        </h3>
        <p className="break-keep text-small text-muted wrap-anywhere">{issue.reason}</p>
      </div>

      {issue.suggestedText !== null && (
        <div className="flex flex-col gap-tight rounded-card bg-surface-hover p-item">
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
    </article>
  );
}
