"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import IssueCard, { CATEGORY_LABEL } from "@/components/IssueCard";
import { loadCheckResult, loadDemoResult, type SavedCheck } from "@/lib/client/api";
import type { Category, Issue } from "@/shared/types";

type ViewState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "ready"; saved: SavedCheck };

const CATEGORIES: Category[] = ["essential", "supplement", "optional"];

const CATEGORY_TEXT: Record<Category, string> = {
  essential: "text-essential",
  supplement: "text-supplement",
  optional: "text-optional",
};

/** section 이름별로 묶는다. 순서는 결과에 처음 나온 순서. */
function groupBySection(issues: Issue[]): { section: string; issues: Issue[] }[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const list = groups.get(issue.section) ?? [];
    list.push(issue);
    groups.set(issue.section, list);
  }
  return [...groups.entries()].map(([section, list]) => ({ section, issues: list }));
}

export default function ResultsPage() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [filter, setFilter] = useState<Category | null>(null);

  useEffect(() => {
    // sessionStorage와 주소는 브라우저에서만 읽을 수 있다.
    const demo = new URLSearchParams(window.location.search).get("demo") === "1";
    const saved = demo ? loadDemoResult() : loadCheckResult();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 브라우저 저장값을 처음 한 번 읽는다.
    setView(saved ? { kind: "ready", saved } : { kind: "empty" });
  }, []);

  return (
    <main className="flex flex-1 flex-col bg-surface text-ink">
      <div className="page-shell gap-section">
        <h1 className="break-keep text-title font-bold tracking-tight sm:text-title-lg">
          누락지도
        </h1>

        {view.kind === "empty" && (
          <div className="flex flex-col gap-stack">
            <p className="break-keep text-body text-muted">검사 결과가 없어요.</p>
            <Link href="/check" className="btn-primary">
              파일 올리러 가기
            </Link>
          </div>
        )}

        {view.kind === "ready" && (
          <ResultBody saved={view.saved} filter={filter} onFilter={setFilter} />
        )}
      </div>
    </main>
  );
}

function ResultBody({
  saved,
  filter,
  onFilter,
}: {
  saved: SavedCheck;
  filter: Category | null;
  onFilter: (category: Category | null) => void;
}) {
  const { result, failedSections } = saved;
  // 요약 개수는 저장된 summary 대신 실제 이슈에서 센다 (필터와 숫자가 어긋나지 않게).
  const counts: Record<Category, number> = { essential: 0, supplement: 0, optional: 0 };
  for (const issue of result.issues) counts[issue.category]++;

  const visible = filter ? result.issues.filter((i) => i.category === filter) : result.issues;
  const groups = groupBySection(visible);

  return (
    <div className="flex flex-col gap-section">
      {failedSections.length > 0 && (
        <p role="alert" className="break-keep text-small text-danger">
          검사하지 못한 단원: {failedSections.join(", ")}
        </p>
      )}

      {result.issues.length === 0 ? (
        <p className="break-keep text-body text-muted">
          빠진 내용을 찾지 못했어요. 정리를 잘 하셨네요!
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-tight">
            <div role="group" aria-label="중요도로 거르기" className="flex flex-wrap gap-tight">
              {CATEGORIES.map((category) => {
                const pressed = filter === category;
                return (
                  <button
                    key={category}
                    type="button"
                    aria-pressed={pressed}
                    disabled={counts[category] === 0}
                    onClick={() => onFilter(pressed ? null : category)}
                    className={`flex h-control-sm items-center rounded-full border px-stack text-small font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${CATEGORY_TEXT[category]} ${pressed ? "border-current bg-surface-hover" : "border-line-strong bg-surface hover:bg-surface-hover"}`}
                  >
                    {CATEGORY_LABEL[category]} {counts[category]}
                  </button>
                );
              })}
            </div>
            <p aria-live="polite" className="break-keep text-caption text-subtle">
              {filter
                ? `"${CATEGORY_LABEL[filter]}"만 보는 중 · 다시 누르면 전체 보기`
                : "누르면 그 종류만 볼 수 있어요"}
            </p>
          </div>

          <div className="flex flex-col gap-section">
            {groups.map((group) => (
              <section key={group.section} className="flex flex-col gap-stack">
                <h2 className="break-keep text-lead font-bold">{group.section}</h2>
                <div className="flex flex-col gap-item">
                  {group.issues.map((issue) => (
                    <IssueCard key={issue.id} issue={issue} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      <Link href="/check" className="btn-secondary">
        파일 다시 고르기
      </Link>
    </div>
  );
}
