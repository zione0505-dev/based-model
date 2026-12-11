"use client";

import { useEffect, useState } from "react";
import {
  CHECK_NOT_FOUND_MSG,
  canRetryManually,
  type CheckErrorKind,
  type SectionInfo,
} from "@/lib/client/api";

export type SectionState =
  | { kind: "waiting" }
  | { kind: "running" }
  | { kind: "done" }
  | { kind: "failed"; errorKind: CheckErrorKind }
  /** 서비스를 쓸 수 없어(503) 검사를 멈춰 결과를 받지 못한 단원 */
  | { kind: "stopped" }
  /** 이 단원 호출 횟수를 다 써(429 section_retry_limit) 더는 보내지 않는 단원 */
  | { kind: "blocked" };

interface CheckProgressProps {
  sections: SectionInfo[];
  states: Record<string, SectionState>;
  onRetry: (sectionId: string) => void;
  /** 업로드 화면으로 돌아가기 */
  onBack: () => void;
  /** 실패한 단원을 빼고 결과 보기 */
  onSkipFailed: () => void;
  /** 로그인이 끝나 검사를 멈췄을 때 true. 안내를 보이고 다른 버튼은 숨긴다. */
  authExpired?: boolean;
  /** 안내 아래 "지금 로그인하기" 버튼 */
  onLogin?: () => void;
  /**
   * 서비스를 쓸 수 없어(503) 검사를 모두 멈췄을 때 true.
   * 안내와 "이어서 검사하기"만 보이고 단원별 다시 검사·결과 보기 버튼은 숨긴다.
   */
  serviceDown?: boolean;
  /** 503으로 멈춘 뒤 같은 검사로 멈춘 단원부터 이어서 보낸다 */
  onResume?: () => void;
  /** 이어서 하기의 첫 단원을 보내 서비스가 돌아왔는지 확인하는 중 */
  resuming?: boolean;
  /** 이 시각(ms)까지 "이어서 검사하기"를 누를 수 없다. 확인한 첫 단원도 503이면 1분 */
  resumeBlockedUntil?: number | null;
  /**
   * 이 checkId를 더 쓸 수 없어(404 check_not_found · 409 check_expired · 400 invalid_check_id) 모두 멈췄을 때
   * 보여 줄 안내 문구. null이면 멈추지 않은 상태. 안내와 "업로드 화면으로 돌아가기"(onBack)만 보인다. 재시도 없음.
   */
  checkGone?: string | null;
}

// 사용자 탓이 아니라 지금 상황과 할 일을 알려 주는 투로 쓴다.
const ERROR_MSG: Record<CheckErrorKind, string> = {
  timeout: "검사가 오래 걸려 멈췄어요. 잠시 뒤 다시 검사해 주세요.",
  network: "인터넷 연결이 끊긴 것 같아요. 연결을 확인하고 다시 검사해 주세요.",
  server: "서버에 문제가 생겨 이 단원을 검사하지 못했어요. 다시 검사해 주세요.",
  rateLimit: "지금 검사 요청이 많아요. 1분쯤 뒤에 다시 검사해 주세요.",
  unauthorized: "로그인이 끝나 다시 로그인해야 해요.",
  dailyLimit: "오늘 검사 횟수를 다 썼어요. 자정(한국 시간)에 다시 열려요.",
  tooManySections: "목차가 너무 많아요(최대 30개). 정리본을 나눠서 올려 주세요.",
  tooLarge: "이 단원이 너무 길어서 검사할 수 없어요.",
  unavailable: "서비스를 잠시 쓸 수 없어요.",
  retryLimit:
    "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요.",
  upstream: "잠시 문제가 생겼어요. 다시 검사해 주세요.",
  refused: "이 단원은 검사할 수 없었어요.",
  badRequest: "이 단원을 검사하지 못했어요.",
  checkGone: CHECK_NOT_FOUND_MSG,
  other: "이 단원을 검사하지 못했어요. 다시 검사해 주세요.",
};

export const AUTH_EXPIRED_MSG =
  "로그인이 끝나 다시 로그인해야 해요. 잠시 뒤 로그인 화면으로 옮겨 갈게요.";

export default function CheckProgress({
  sections,
  states,
  onRetry,
  onBack,
  onSkipFailed,
  authExpired = false,
  onLogin,
  serviceDown = false,
  onResume,
  resuming = false,
  resumeBlockedUntil = null,
  checkGone = null,
}: CheckProgressProps) {
  const gone = checkGone !== null;
  // 로그인이 끝났거나, 서비스를 쓸 수 없거나, 검사 정보를 더 쓸 수 없으면 검사를 멈춘 상태다.
  const stopped = authExpired || serviceDown || gone;
  const total = sections.length;
  let doneCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  for (const s of sections) {
    const kind = states[s.sectionId]?.kind;
    if (kind === "done") doneCount++;
    else if (kind === "failed") failedCount++;
    else if (kind === "blocked") blockedCount++;
  }
  // 끝난 단원 = 성공 + 실패 + 검사 불가. 진행 막대는 이 수로만 채운다.
  const notChecked = failedCount + blockedCount;
  const finished = doneCount + notChecked;
  const allFinished = finished === total;
  const percent = total === 0 ? 0 : (finished / total) * 100;

  let headline: string;
  if (!allFinished) headline = `${finished}/${total} 단원 검사 중`;
  else if (notChecked === 0) headline = `${total}/${total} 단원 검사 완료`;
  else headline = `${total}개 중 ${notChecked}개 단원을 검사하지 못했어요`;
  if (stopped) headline = `${finished}/${total} 단원에서 검사를 멈췄어요`;

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col gap-stack">
        <h1 className="break-keep text-title font-bold tracking-tight sm:text-title-lg">
          검사 진행
        </h1>
        <div className="flex flex-col gap-tight">
          <p aria-live="polite" className="break-keep text-body font-semibold">
            {headline}
          </p>
          <div
            role="progressbar"
            aria-label="끝난 단원 수"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={finished}
            aria-valuetext={`${total}개 중 ${finished}개 끝남`}
            className="h-progress w-full overflow-hidden rounded-full bg-line"
          >
            <div
              className="h-full rounded-full bg-ink transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
        {authExpired && (
          <div className="flex flex-col gap-item rounded-card border border-danger p-stack">
            <p role="alert" className="break-keep text-small text-danger">
              {AUTH_EXPIRED_MSG}
            </p>
            {onLogin && (
              <button type="button" onClick={onLogin} className="btn-small self-start">
                지금 로그인하기
              </button>
            )}
          </div>
        )}
        {gone && !authExpired && (
          <div className="flex flex-col gap-item rounded-card border border-danger p-stack">
            <div className="flex flex-col gap-tight">
              <p role="alert" className="break-keep text-small text-danger">
                {checkGone}
              </p>
              <p className="break-keep text-small text-muted">
                올려 둔 파일은 그대로 있어요. 새로 검사하면 오늘 검사 횟수 1회가 쓰여요.
              </p>
            </div>
            <button type="button" onClick={onBack} className="btn-small self-start">
              업로드 화면으로 돌아가기
            </button>
          </div>
        )}
        {serviceDown && !authExpired && !gone && (
          <ServiceDownNotice
            // 대기 시각이 바뀌면 새로 그려 남은 시간을 지금부터 센다.
            key={resumeBlockedUntil ?? 0}
            onResume={onResume}
            resuming={resuming}
            blockedUntil={resumeBlockedUntil}
          />
        )}
      </header>

      <ol className="flex flex-col rounded-card border border-line">
        {sections.map((section, index) => {
          const state = states[section.sectionId] ?? { kind: "waiting" };
          return (
            <li
              key={section.sectionId}
              className={`flex flex-col gap-tight p-stack ${index > 0 ? "border-t border-line" : ""}`}
            >
              <div className="flex items-start justify-between gap-item">
                <span className="min-w-0 break-keep text-body wrap-anywhere">
                  <span className="text-subtle">{index + 1}. </span>
                  {section.title}
                </span>
                <StatusLabel state={state} />
              </div>
              {state.kind === "blocked" && (
                <p className="break-keep text-small text-muted">{ERROR_MSG.retryLimit}</p>
              )}
              {state.kind === "failed" && !stopped && (
                <div className="flex flex-col gap-tight sm:flex-row sm:items-center sm:justify-between sm:gap-item">
                  <p role="alert" className="break-keep text-small text-danger">
                    {ERROR_MSG[state.errorKind]}
                  </p>
                  {canRetryManually(state.errorKind) && (
                    <button
                      type="button"
                      onClick={() => onRetry(section.sectionId)}
                      className="btn-small self-start sm:self-auto"
                    >
                      이 단원 다시 검사
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {/* 404·409는 안내 상자의 "업로드 화면으로 돌아가기"만 둔다(같은 일을 하는 버튼이 두 개가 되지 않게) */}
      {!authExpired && !gone && (
        <div className="flex flex-col gap-item sm:flex-row">
          {allFinished && failedCount > 0 && doneCount > 0 && !serviceDown && (
            <button type="button" onClick={onSkipFailed} className="btn-primary">
              실패한 단원 빼고 결과 보기
            </button>
          )}
          <button type="button" onClick={onBack} className="btn-secondary">
            파일 다시 고르기
          </button>
        </div>
      )}
    </div>
  );
}

function StatusLabel({ state }: { state: SectionState }) {
  switch (state.kind) {
    case "waiting":
      return <span className="shrink-0 text-small text-subtle">대기</span>;
    case "running":
      return <span className="shrink-0 text-small text-muted">검사 중…</span>;
    case "stopped":
      return <span className="shrink-0 text-small text-subtle">중단</span>;
    case "done":
      return (
        <span className="shrink-0 text-small font-semibold text-ink">
          <span aria-hidden="true">✓</span>
          <span className="sr-only">완료</span>
        </span>
      );
    case "failed":
      return <span className="shrink-0 text-small font-semibold text-danger">실패</span>;
    case "blocked":
      return <span className="shrink-0 text-small text-subtle">검사 불가</span>;
  }
}

/**
 * 503으로 멈췄을 때의 안내와 "이어서 검사하기" 버튼.
 * 같은 checkId로 이어서 보내므로 검사 시작(/api/check/start)을 다시 부르지 않는다 → 오늘 횟수는 그대로.
 * 확인한 첫 단원도 503이면 1분 동안 버튼을 막고 남은 시간을 보여 준다.
 */
function ServiceDownNotice({
  onResume,
  resuming,
  blockedUntil,
}: {
  onResume?: () => void;
  resuming: boolean;
  blockedUntil: number | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const waiting = blockedUntil !== null && blockedUntil > now;

  useEffect(() => {
    if (blockedUntil === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= blockedUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [blockedUntil]);

  const secondsLeft = waiting ? Math.ceil((blockedUntil - now) / 1000) : 0;
  let label = "이어서 검사하기";
  if (resuming) label = "확인하는 중…";
  else if (waiting) label = `이어서 검사하기 (${secondsLeft}초 뒤)`;

  return (
    <div className="flex flex-col gap-item rounded-card border border-danger p-stack">
      <div className="flex flex-col gap-tight">
        <p role="alert" className="break-keep text-small text-danger">
          {ERROR_MSG.unavailable}
        </p>
        <p className="break-keep text-small text-muted">
          잠시 뒤 &lsquo;이어서 검사하기&rsquo;를 누르면 멈춘 단원부터 이어서 해요. (오늘 검사
          횟수는 더 빠지지 않아요. 24시간 안에 이어서 해 주세요)
        </p>
      </div>
      {onResume && (
        <button
          type="button"
          onClick={onResume}
          disabled={resuming || waiting}
          className="btn-small self-start"
        >
          {label}
        </button>
      )}
    </div>
  );
}
