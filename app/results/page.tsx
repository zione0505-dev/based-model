"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import IssueCard, { CATEGORY_LABEL } from "@/components/IssueCard";
import { QuotaNotice, RemainingChecks, useCheckQuota } from "@/components/QuotaNotice";
import {
  acceptedIssueIds,
  canExportWord,
  getSummaryFile,
  CheckError,
  clearLecture,
  exportWord,
  loadCheckResult,
  loadDemoResult,
  loadRatings,
  rateIssue,
  saveCheck,
  saveRatings,
  sendFeedback,
  type Rating,
  type SavedCheck,
} from "@/lib/client/api";
import type { Category, Issue } from "@/shared/types";

type ViewState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "ready"; saved: SavedCheck; demo: boolean };

const CATEGORIES: Category[] = ["essential", "supplement", "optional"];

const CATEGORY_TEXT: Record<Category, string> = {
  essential: "text-essential",
  supplement: "text-supplement",
  optional: "text-optional",
};

const FEEDBACK_MAX = 1000;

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

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 내려받기가 시작된 뒤 지운다.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function ResultsPage() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });

  useEffect(() => {
    // sessionStorage와 주소는 브라우저에서만 읽을 수 있다.
    const demo = new URLSearchParams(window.location.search).get("demo") === "1";
    const saved = demo ? loadDemoResult() : loadCheckResult();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 브라우저 저장값을 처음 한 번 읽는다.
    setView(saved ? { kind: "ready", saved, demo } : { kind: "empty" });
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
            <Link href="/check" className="btn-primary sm:self-start">
              파일 올리러 가기
            </Link>
          </div>
        )}

        {view.kind === "ready" && (
          <ResultBody
            key={view.saved.result.checkId}
            saved={view.saved}
            demo={view.demo}
          />
        )}
      </div>
    </main>
  );
}

function ResultBody({ saved, demo }: { saved: SavedCheck; demo: boolean }) {
  const { result, failedSections } = saved;
  const checkId = result.checkId;
  const [filter, setFilter] = useState<Category | null>(null);
  // 예시 결과는 평가를 기억하지 않는다.
  const [ratings, setRatings] = useState<Record<string, Rating>>(() =>
    demo ? {} : loadRatings(checkId),
  );
  const [rateErrors, setRateErrors] = useState<Record<string, boolean>>({});

  function handleRate(issueId: string, rating: Rating) {
    if (ratings[issueId] === rating) return;
    const next = { ...ratings, [issueId]: rating };
    setRatings(next);
    setRateErrors((prev) => ({ ...prev, [issueId]: false }));
    if (demo) return;
    saveRatings(checkId, next);
    rateIssue(checkId, issueId, rating).catch(() => {
      setRateErrors((prev) => ({ ...prev, [issueId]: true }));
    });
  }

  // 요약 개수는 저장된 summary 대신 실제 이슈에서 센다 (필터와 숫자가 어긋나지 않게).
  const counts: Record<Category, number> = { essential: 0, supplement: 0, optional: 0 };
  for (const issue of result.issues) counts[issue.category]++;

  const visible = filter ? result.issues.filter((i) => i.category === filter) : result.issues;
  const groups = groupBySection(visible);

  return (
    <div className="flex flex-col gap-section">
      {failedSections.length > 0 && (
        <p role="alert" className="break-keep text-small text-danger wrap-anywhere">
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
                    onClick={() => setFilter(pressed ? null : category)}
                    className={`flex min-h-control-sm items-center rounded-full border px-stack text-small font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${CATEGORY_TEXT[category]} ${pressed ? "border-current bg-surface-hover" : "border-line-strong bg-surface hover:bg-surface-hover"}`}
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
                <h2 className="break-keep text-lead font-bold wrap-anywhere">{group.section}</h2>
                <div className="flex flex-col gap-item">
                  {group.issues.map((issue) => (
                    <IssueCard
                      key={issue.id}
                      issue={issue}
                      rating={ratings[issue.id]}
                      onRate={(rating) => handleRate(issue.id, rating)}
                      rateError={rateErrors[issue.id]}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <WordSection
            checkId={checkId}
            issues={result.issues}
            ratings={ratings}
            demo={demo}
          />
        </>
      )}

      <FeedbackSection checkId={demo ? null : checkId} />

      <AgainSection />
    </div>
  );
}

/** 다시 검사하러 가기. 오늘 남은 검사 횟수(마지막 검사 시작 때 받은 값)와 제한 안내를 함께 보여 준다. */
function AgainSection() {
  const { quota, notice } = useCheckQuota();
  return (
    <div className="flex flex-col gap-item">
      <QuotaNotice notice={notice} />
      <Link href="/check" className="btn-secondary sm:self-start">
        파일 다시 고르기
      </Link>
      <RemainingChecks quota={quota} />
    </div>
  );
}

type WordState =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "done"; notFoundCount: number; saveFailed: boolean }
  | { kind: "error"; message: string };

function WordSection({
  checkId,
  issues,
  ratings,
  demo,
}: {
  checkId: string;
  issues: Issue[];
  ratings: Record<string, Rating>;
  demo: boolean;
}) {
  const [state, setState] = useState<WordState>({ kind: "idle" });
  // 원본 정리본은 이 탭의 메모리에만 있어서, 렌더 중이 아닌 브라우저에서 확인한다.
  const [available, setAvailable] = useState<boolean | null>(null);
  const hintId = useId();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 메모리에 원본이 있는지 처음 한 번 확인한다.
    setAvailable(canExportWord(checkId));
  }, [checkId]);

  const accepted = acceptedIssueIds(issues, ratings);
  const working = state.kind === "working";
  const disabled = !available || accepted.length === 0 || working;

  async function handleExport() {
    setState({ kind: "working" });
    try {
      const summaryFile = getSummaryFile(checkId);
      if (!summaryFile) {
        setAvailable(false);
        setState({ kind: "idle" });
        return;
      }
      // 업로드 때 받은 원본 정리본과 "틀린 지적"이 아닌 이슈 전부를 넘긴다.
      const word = await exportWord(summaryFile, issues, accepted);
      download(word.blob, word.fileName);
      let saveFailed = false;
      if (!demo) {
        // 저장이 안 돼도 Word는 이미 받았다.
        saveFailed = await saveCheck(checkId, issues, accepted).then(
          () => false,
          () => true,
        );
      }
      setState({ kind: "done", notFoundCount: word.notFoundCount, saveFailed });
    } catch (error) {
      setState({
        kind: "error",
        message:
          error instanceof CheckError
            ? error.message
            : "Word 파일을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.",
      });
    }
  }

  return (
    <section aria-labelledby="word-heading" className="flex flex-col gap-stack">
      <h2 id="word-heading" className="text-lead font-bold">
        메모 단 Word 받기
      </h2>
      <div className="flex flex-col gap-tight sm:flex-row sm:items-center sm:gap-stack">
        <button
          type="button"
          onClick={handleExport}
          disabled={disabled}
          aria-describedby={hintId}
          className="btn-primary"
        >
          {working ? "만드는 중…" : `Word 받기 (${accepted.length}개)`}
        </button>
        <p id={hintId} className="break-keep text-caption text-subtle">
          틀린 지적으로 표시한 항목은 Word에서 빠져요
        </p>
      </div>
      <div aria-live="polite" className="flex flex-col gap-tight">
        {available === false && (
          <p className="break-keep text-small text-muted">
            {demo
              ? "예시 결과는 Word로 받을 수 없어요. 내 파일로 검사하면 받을 수 있어요."
              : "원본 정리본이 이 탭에 남아 있지 않아요. 파일을 다시 올려 검사하면 Word를 받을 수 있어요."}
          </p>
        )}
        {available && accepted.length === 0 && (
          <p className="break-keep text-small text-muted">
            모두 틀린 지적으로 표시해서 Word에 넣을 항목이 없어요.
          </p>
        )}
        {state.kind === "done" && (
          <>
            <p className="text-body font-semibold">다운로드 완료!</p>
            <p className="break-keep text-small text-muted">
              Word 파일을 받았어요. 정리본 문장은 그대로 두고 메모만 달았어요.
            </p>
            {state.notFoundCount > 0 && (
              <p className="break-keep text-small text-muted">
                {state.notFoundCount}개는 정리본에서 달 자리를 찾지 못해 첫 문단 메모에 모아
                두었어요.
              </p>
            )}
            {state.saveFailed && (
              <p className="break-keep text-small text-muted">
                검사 기록은 저장하지 못했어요. Word 파일에는 영향이 없어요.
              </p>
            )}
            {/* 자동으로 옮겨 가지 않는다. 사용자가 고른다. */}
            <div className="flex flex-col gap-item pt-tight sm:flex-row">
              <Link
                href="/check"
                // 업로드 칸이 빈 새 상태로 시작하도록, 이 탭에 남은 강의록 글자를 지운다.
                onClick={() => clearLecture()}
                className="btn-primary"
              >
                다른 정리본 검사하기
              </Link>
              <Link href="/" className="btn-secondary">
                처음으로
              </Link>
            </div>
          </>
        )}
        {state.kind === "error" && (
          <p role="alert" className="break-keep text-small text-danger">
            {state.message}
          </p>
        )}
      </div>
    </section>
  );
}

type FeedbackState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error" };

function FeedbackSection({ checkId }: { checkId: string | null }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<FeedbackState>({ kind: "idle" });
  const inputId = useId();
  const sending = state.kind === "sending";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    setState({ kind: "sending" });
    try {
      await sendFeedback(checkId, message);
      setText("");
      setState({ kind: "sent" });
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-tight">
      <label htmlFor={inputId} className="text-small font-semibold">
        써 보니 어땠나요? <span className="font-normal text-subtle">(선택)</span>
      </label>
      <textarea
        id={inputId}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (state.kind !== "sending") setState({ kind: "idle" });
        }}
        maxLength={FEEDBACK_MAX}
        rows={3}
        placeholder="불편했던 점이나 바라는 점을 적어 주세요."
        className="w-full resize-y rounded-card border border-line-strong bg-surface p-item text-small text-ink placeholder:text-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      />
      <div className="flex flex-wrap items-center justify-between gap-tight">
        <div aria-live="polite">
          {state.kind === "sent" && (
            <p className="text-small text-muted">보냈어요. 고마워요!</p>
          )}
          {state.kind === "error" && (
            <p role="alert" className="break-keep text-small text-danger">
              보내지 못했어요. 잠시 뒤 다시 보내 주세요.
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={!text.trim() || sending}
          className="btn-small ml-auto"
        >
          {sending ? "보내는 중…" : "의견 보내기"}
        </button>
      </div>
    </form>
  );
}
