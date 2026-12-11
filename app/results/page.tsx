"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Check,
  CircleCheck,
  FileDown,
  House,
  ListChecks,
  MessageSquare,
  RotateCcw,
  Send,
} from "lucide-react";
import AlertBanner from "@/components/AlertBanner";
import AppShell from "@/components/AppShell";
import IssueCard, { CATEGORY_LABEL } from "@/components/IssueCard";
import { QuotaNotice, useCheckQuota } from "@/components/QuotaNotice";
import Spinner from "@/components/Spinner";
import StartLink from "@/components/StartLink";
import { useToast } from "@/components/Toast";
import {
  acceptedIssueIds,
  canExportWord,
  getResetMarker,
  getSummaryFile,
  CheckError,
  exportWord,
  loadCheckResult,
  loadDemoResult,
  loadRatings,
  rateIssue,
  resetCheckSession,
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

/** 요약 카드 보조 설명과 배지 (design.md 7절 요약 카드 4장) */
const SUMMARY_CARD: Record<Category, { help: string; badge: string; badgeClass: string }> = {
  essential: {
    help: "핵심 개념 누락",
    badge: "필수",
    badgeClass: "bg-severity-essential-bg text-severity-essential",
  },
  supplement: {
    help: "설명 보강 추천",
    badge: "보충",
    badgeClass: "bg-severity-supplement-bg text-severity-supplement",
  },
  optional: {
    help: "지엽적 내용",
    badge: "참고",
    badgeClass: "bg-severity-optional-bg text-severity-optional",
  },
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

/**
 * "다른 정리본 검사하기": 이전 검사 정보(결과·강의록 글자·평가·checkId)를 지우고
 * 업로드 칸이 빈 처음 상태의 /check를 새로 연다(router 이동은 보존된 이전 /check 화면이 되살아난다).
 */
function startOver() {
  resetCheckSession();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 보존된 이전 /check 화면 대신 새로 연다.
  window.location.assign("/check");
}

function loadView(): ViewState {
  const demo = new URLSearchParams(window.location.search).get("demo") === "1";
  const saved = demo ? loadDemoResult() : loadCheckResult();
  return saved ? { kind: "ready", saved, demo } : { kind: "empty" };
}

export default function ResultsPage() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const seenResetMarker = useRef<string | null>(null);

  useEffect(() => {
    // sessionStorage와 주소는 브라우저에서만 읽을 수 있다.
    seenResetMarker.current = getResetMarker();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 브라우저 저장값을 처음 한 번 읽는다.
    setView(loadView());
    // "다른 정리본 검사하기" 뒤 뒤로 가기로 이 화면이 캐시에서 되살아나면, 지워진 이전 결과를 다시 보여 주지 않는다.
    function sync() {
      const marker = getResetMarker();
      if (marker === seenResetMarker.current) return;
      seenResetMarker.current = marker;
      setView(loadView());
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) sync();
    }
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  return (
    <AppShell>
      <main className="flex flex-1 flex-col">
        <div className="page-shell">
          <h1 className="break-keep text-heading-1 lg:text-heading-1-lg">검사 결과</h1>

          {view.kind === "empty" && (
            <div className="flex flex-col items-center gap-stack py-section text-center">
              <ListChecks aria-hidden="true" strokeWidth={2} className="size-icon-lg text-muted-foreground" />
              <div className="flex flex-col gap-tight">
                <p className="break-keep text-body font-semibold">아직 검사 결과가 없어요</p>
                <p className="break-keep text-body-sm text-muted-foreground">
                  정리본과 강의록을 올려 검사하면 여기에 빠진 내용이 나와요.
                </p>
              </div>
              <StartLink className="btn-primary">검사 시작하기</StartLink>
            </div>
          )}

          {view.kind === "ready" && (
            <ResultBody key={view.saved.result.checkId} saved={view.saved} demo={view.demo} />
          )}
        </div>
      </main>
    </AppShell>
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

  // 검사한 단원 수: 저장된 전체 단원 수가 없으면(예시·예전 저장값) 결과에 나온 단원 + 실패한 단원으로 센다.
  const total =
    saved.totalSections ?? new Set(result.issues.map((i) => i.section)).size + failedSections.length;
  const checked = Math.max(total - failedSections.length, 0);

  const visible = filter ? result.issues.filter((i) => i.category === filter) : result.issues;
  const groups = groupBySection(visible);
  const noIssues = result.issues.length === 0;

  return (
    <>
      {/* 부분 성공: 결과는 보여 주고, 위쪽 알림 띠에 검사하지 못한 단원 */}
      {failedSections.length > 0 && (
        <AlertBanner title={`검사하지 못한 단원이 ${failedSections.length}개 있어요`}>
          {failedSections.join(", ")} — 이 단원은 결과에 들어 있지 않아요. 다시 검사하려면 정리본과
          강의록을 다시 올려 주세요.
        </AlertBanner>
      )}

      <section aria-label="요약" className="flex flex-col gap-tight">
        <div className="grid grid-cols-2 gap-stack lg:grid-cols-4 lg:gap-block">
          {CATEGORIES.map((category) => {
            const selected = filter === category;
            const card = SUMMARY_CARD[category];
            return (
              <button
                key={category}
                type="button"
                aria-pressed={selected}
                disabled={counts[category] === 0}
                onClick={() => setFilter(selected ? null : category)}
                className={`flex min-w-0 flex-col gap-tight rounded-lg border-2 bg-brand-surface p-stack text-left text-brand-surface-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:text-brand-surface-muted lg:p-block ${
                  selected
                    ? "border-brand-accent"
                    : "border-transparent hover:not-disabled:border-brand-accent/60"
                }`}
              >
                <span className="flex items-start justify-between gap-tight">
                  <span className="break-keep text-label">{CATEGORY_LABEL[category]}</span>
                  <span className={`shrink-0 rounded-full px-tight text-caption ${card.badgeClass}`}>
                    {card.badge}
                  </span>
                </span>
                <span className="text-kpi tabular-nums">{counts[category]}</span>
                <span className="break-keep text-body-sm text-brand-surface-muted">
                  {selected ? "이것만 보는 중" : card.help}
                </span>
              </button>
            );
          })}
          <div className="flex min-w-0 flex-col gap-tight rounded-lg border-2 border-transparent bg-brand-surface p-stack text-brand-surface-fg lg:p-block">
            <span className="flex items-start justify-between gap-tight">
              <span className="break-keep text-label">검사한 단원</span>
              {failedSections.length === 0 ? (
                <span className="inline-flex shrink-0 items-center gap-hair rounded-full bg-primary-container px-tight text-caption text-primary-on-container">
                  <Check aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                  완료
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-destructive-container px-tight text-caption text-destructive">
                  일부 실패
                </span>
              )}
            </span>
            <span className="text-kpi tabular-nums">
              {checked}/{total}
            </span>
            <span className="text-body-sm text-brand-surface-muted">
              실패 {failedSections.length}
            </span>
          </div>
        </div>
        {!noIssues && (
          <p aria-live="polite" className="break-keep text-caption text-muted-foreground">
            {filter
              ? `"${CATEGORY_LABEL[filter]}"만 보는 중 · 카드를 다시 누르면 전체 보기`
              : "카드를 누르면 그 중요도만 볼 수 있어요"}
          </p>
        )}
      </section>

      {noIssues ? (
        // 빈 화면: 왜 비었는지 + 다음 행동
        <div className="flex flex-col items-center gap-stack py-section text-center">
          <CircleCheck aria-hidden="true" strokeWidth={2} className="size-icon-lg text-success" />
          <p className="break-keep text-body font-semibold">
            빠진 내용을 찾지 못했어요. 정리를 잘하셨네요!
          </p>
          <button type="button" onClick={startOver} className="btn-primary">
            <RotateCcw aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
            다른 정리본 검사하기
          </button>
        </div>
      ) : (
        <div className="flex w-full max-w-content flex-col gap-section lg:gap-section-lg">
          {groups.map((group) => (
            <section key={group.section} className="flex flex-col gap-stack">
              <h2 className="break-keep text-heading-2 wrap-anywhere">{group.section}</h2>
              <div className="flex flex-col gap-stack lg:gap-block">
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

          <WordSection checkId={checkId} issues={result.issues} ratings={ratings} demo={demo} />
        </div>
      )}

      <div className="flex w-full max-w-content flex-col gap-section lg:gap-section-lg">
        <FeedbackSection checkId={demo ? null : checkId} />
        <AgainSection showButton={!noIssues} />
      </div>
    </>
  );
}

/** 다시 검사하러 가기. 하루 횟수 소진 안내(알림 띠)와 함께 보여 준다. */
function AgainSection({ showButton }: { showButton: boolean }) {
  const { notice } = useCheckQuota();
  return (
    <div className="flex flex-col gap-item empty:hidden">
      <QuotaNotice notice={notice} />
      {showButton && (
        <button type="button" onClick={startOver} className="btn-secondary sm:self-start">
          <RotateCcw aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
          다른 정리본 검사하기
        </button>
      )}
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
            : "메모 달린 Word를 만들지 못했어요. 잠시 뒤 Word 받기를 다시 눌러 주세요.",
      });
    }
  }

  return (
    <section aria-labelledby="word-heading" className="card flex flex-col gap-stack">
      <h2 id="word-heading" className="text-heading-2">
        메모 달린 Word 받기
      </h2>
      <div className="flex flex-col gap-tight sm:flex-row sm:items-center sm:gap-stack">
        <button
          type="button"
          onClick={handleExport}
          disabled={disabled}
          aria-busy={working || undefined}
          aria-describedby={hintId}
          className="btn-primary"
        >
          {working ? (
            <Spinner />
          ) : (
            <FileDown aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
          )}
          {working ? "만드는 중…" : `Word 받기 (${accepted.length}개)`}
        </button>
        <p id={hintId} className="break-keep text-caption text-muted-foreground">
          틀린 지적으로 표시한 항목은 Word에서 빠져요
        </p>
      </div>
      <div aria-live="polite" className="flex flex-col gap-tight empty:hidden">
        {available === false && (
          <p className="break-keep text-body-sm text-muted-foreground">
            {demo
              ? "예시 결과는 Word로 받을 수 없어요. 내 정리본으로 검사하면 받을 수 있어요."
              : "원본 정리본이 이 탭에 남아 있지 않아요. 정리본과 강의록을 다시 올려 검사하면 Word를 받을 수 있어요."}
          </p>
        )}
        {available && accepted.length === 0 && (
          <p className="break-keep text-body-sm text-muted-foreground">
            모두 틀린 지적으로 표시해서 Word에 넣을 항목이 없어요.
          </p>
        )}
        {state.kind === "done" && (
          <>
            <p className="flex items-center gap-tight text-body font-semibold text-success">
              <CircleCheck aria-hidden="true" strokeWidth={2} className="size-icon-md shrink-0" />
              메모 달린 Word를 받았어요
            </p>
            <p className="break-keep text-body-sm text-muted-foreground">
              정리본 문장은 그대로 두고 메모만 달았어요.
            </p>
            {state.notFoundCount > 0 && (
              <p className="break-keep text-body-sm text-muted-foreground">
                {state.notFoundCount}개는 정리본에서 달 자리를 찾지 못해 첫 문단 메모에 모아
                두었어요.
              </p>
            )}
            {state.saveFailed && (
              <p className="break-keep text-body-sm text-muted-foreground">
                검사 기록은 저장하지 못했어요. 받은 Word에는 영향이 없어요.
              </p>
            )}
            {/* 자동으로 옮겨 가지 않는다. 사용자가 고른다. 주 버튼은 Word 받기 하나라 둘 다 보조 버튼이다. */}
            <div className="flex flex-col gap-item pt-tight sm:flex-row">
              <button type="button" onClick={startOver} className="btn-secondary">
                <RotateCcw aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                다른 정리본 검사하기
              </button>
              <Link href="/" className="btn-secondary">
                <House aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                처음 화면으로 가기
              </Link>
            </div>
          </>
        )}
        {state.kind === "error" && <AlertBanner title={state.message} />}
      </div>
    </section>
  );
}

type FeedbackState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error" };

/**
 * 피드백 "써 보니 어땠나요?".
 * 보내는 중: 버튼 "보내는 중…" + 비활성(두 번 보내지지 않게). 빈 내용: 버튼 비활성.
 * 성공: 입력칸·버튼 자리에 ✓ "소중한 피드백을 전달했어요!" + 같은 문구 토스트.
 * 실패: 안내 + "다시 보내기" (적은 내용은 남긴다).
 */
function FeedbackSection({ checkId }: { checkId: string | null }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<FeedbackState>({ kind: "idle" });
  const inputId = useId();
  const toast = useToast();
  const sending = state.kind === "sending";
  const empty = text.trim() === "";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    setState({ kind: "sending" });
    try {
      await sendFeedback(checkId, message);
      setText("");
      setState({ kind: "sent" });
      toast.show("소중한 피드백을 전달했어요!");
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <section aria-labelledby={`${inputId}-heading`} className="card flex flex-col gap-stack">
      <h2 id={`${inputId}-heading`} className="flex items-center gap-tight text-heading-2">
        <MessageSquare aria-hidden="true" strokeWidth={2} className="size-icon-md text-muted-foreground" />
        써 보니 어땠나요?
      </h2>
      {state.kind === "sent" ? (
        <p role="status" className="flex items-center gap-tight text-body font-semibold text-success">
          <CircleCheck aria-hidden="true" strokeWidth={2} className="size-icon-md shrink-0" />
          소중한 피드백을 전달했어요!
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-tight">
          <label htmlFor={inputId} className="text-label text-foreground">
            불편했던 점이나 바라는 점 <span className="text-muted-foreground">(선택)</span>
          </label>
          <textarea
            id={inputId}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (state.kind === "error") setState({ kind: "idle" });
            }}
            readOnly={sending}
            aria-invalid={state.kind === "error" || undefined}
            maxLength={FEEDBACK_MAX}
            rows={3}
            placeholder="불편했던 점이나 바라는 점을 적어 주세요."
            className="w-full resize-y rounded-md border border-input bg-card p-item text-body-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring read-only:bg-muted"
          />
          <div className="flex flex-col gap-tight sm:flex-row sm:items-center sm:justify-between">
            <div aria-live="polite" className="empty:hidden">
              {state.kind === "error" && (
                <p role="alert" className="break-keep text-body-sm text-destructive">
                  피드백을 보내지 못했어요. 다시 시도해 주세요
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={empty || sending}
              aria-busy={sending || undefined}
              className="btn-secondary sm:ml-auto"
            >
              {sending ? (
                <Spinner />
              ) : (
                <Send aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
              )}
              {sending ? "보내는 중…" : state.kind === "error" ? "다시 보내기" : "피드백 보내기"}
            </button>
          </div>
        </form>
      )}
      {toast.node}
    </section>
  );
}
