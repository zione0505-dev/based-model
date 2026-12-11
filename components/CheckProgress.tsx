"use client";

import { useEffect, useState } from "react";
import {
  Ban,
  Check,
  CircleDashed,
  CirclePause,
  CircleX,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import AlertBanner from "@/components/AlertBanner";
import Spinner from "@/components/Spinner";
import {
  CHECK_NOT_FOUND_MSG,
  NOT_CONFIGURED_MSG,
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
  /** 404·409 뒤 업로드 화면으로 돌아가기 (올려 둔 정리본·강의록은 남긴다) */
  onBack: () => void;
  /** "정리본·강의록 다시 올리기": 이 검사를 버리고 업로드 칸이 빈 처음 상태로 간다 */
  onReset: () => void;
  /** 실패한 단원을 빼고 결과 보기 */
  onSkipFailed: () => void;
  /** 로그인이 끝나 검사를 멈췄을 때 true. 안내를 보이고 다른 버튼은 숨긴다. */
  authExpired?: boolean;
  /** 안내 아래 "로그인하기" 버튼 */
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
  /**
   * 서버 설정 문제(500 auth_not_configured)로 모두 멈췄을 때 true.
   * 안내만 보이고 단원별 다시 검사·이어서 검사 버튼은 숨긴다. 재시도 없음.
   */
  notConfigured?: boolean;
}

// 무슨 일 + 어떻게 하면 되는지. 책임은 사용자가 아니라 서비스에게.
const ERROR_MSG: Record<CheckErrorKind, string> = {
  timeout: "검사가 오래 걸려 멈췄어요. 잠시 뒤 이 단원을 다시 검사해 주세요.",
  network: "인터넷 연결이 끊긴 것 같아요. 연결을 살핀 뒤 이 단원을 다시 검사해 주세요.",
  server: "서버에 문제가 생겨 이 단원을 검사하지 못했어요. 이 단원을 다시 검사해 주세요.",
  rateLimit: "지금 검사 요청이 많아요. 1분쯤 뒤에 이 단원을 다시 검사해 주세요.",
  unauthorized: "로그인이 끝나 다시 로그인해야 해요.",
  dailyLimit: "오늘 검사 횟수를 다 썼어요. 한국 시간 자정에 다시 검사할 수 있어요.",
  tooManySections: "단원이 너무 많아요(최대 30개). 정리본을 나눠서 올려 주세요.",
  tooLarge: "이 단원이 너무 길어서 검사할 수 없어요.",
  unavailable: "서비스를 잠시 쓸 수 없어요",
  retryLimit:
    "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요.",
  upstream: "잠시 문제가 생겼어요. 이 단원을 다시 검사해 주세요.",
  refused: "이 단원은 검사할 수 없었어요.",
  badRequest: "이 단원을 검사하지 못했어요.",
  checkGone: CHECK_NOT_FOUND_MSG,
  notConfigured: NOT_CONFIGURED_MSG,
  other: "이 단원을 검사하지 못했어요. 이 단원을 다시 검사해 주세요.",
};

export const AUTH_EXPIRED_MSG =
  "로그인이 끝나 다시 로그인해야 해요. 잠시 뒤 로그인 화면으로 옮겨 갈게요.";

export default function CheckProgress({
  sections,
  states,
  onRetry,
  onBack,
  onReset,
  onSkipFailed,
  authExpired = false,
  onLogin,
  serviceDown = false,
  onResume,
  resuming = false,
  resumeBlockedUntil = null,
  checkGone = null,
  notConfigured = false,
}: CheckProgressProps) {
  const gone = checkGone !== null;
  // 로그인이 끝났거나, 서비스를 쓸 수 없거나, 검사 정보를 더 쓸 수 없거나, 서버 설정 문제면 검사를 멈춘 상태다.
  const stopped = authExpired || serviceDown || gone || notConfigured;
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
  // 끝난 단원 = 성공 + 실패 + 검사 불가. 진행 표시줄은 이 수로만 채운다.
  const notChecked = failedCount + blockedCount;
  const finished = doneCount + notChecked;
  const allFinished = finished === total;
  const percent = total === 0 ? 0 : (finished / total) * 100;

  // 진행 중 = 지금 하는 일 + 어디까지 (+ 예상 시간)
  let headline: string;
  if (!allFinished) headline = `${finished}/${total} 단원 검사 중 · 단원당 1분쯤 걸려요`;
  else if (notChecked === 0) headline = `${total}/${total} 단원 검사를 마쳤어요`;
  else headline = `${total}개 중 ${notChecked}개 단원을 검사하지 못했어요`;
  if (stopped) headline = `${finished}/${total} 단원에서 검사를 멈췄어요`;

  return (
    <div className="flex w-full max-w-content flex-col gap-section lg:gap-section-lg">
      <header className="flex flex-col gap-stack">
        <h1 className="break-keep text-heading-1 lg:text-heading-1-lg">검사 진행</h1>

        {/* 지금 상태 알림 띠 (화면 위쪽) */}
        {authExpired && (
          <AlertBanner
            title={AUTH_EXPIRED_MSG}
            action={
              onLogin && (
                <button type="button" onClick={onLogin} className="btn-small">
                  로그인하기
                </button>
              )
            }
          />
        )}
        {notConfigured && !authExpired && <AlertBanner title={NOT_CONFIGURED_MSG} />}
        {gone && !authExpired && !notConfigured && (
          <AlertBanner
            title={checkGone}
            action={
              <button type="button" onClick={onBack} className="btn-small">
                업로드 화면으로 돌아가기
              </button>
            }
          >
            올려 둔 정리본과 강의록은 그대로 있어요. 새로 검사하면 오늘 검사 횟수 1회가 쓰여요.
          </AlertBanner>
        )}
        {serviceDown && !authExpired && !gone && !notConfigured && (
          <ServiceDownNotice
            // 대기 시각이 바뀌면 새로 그려 남은 시간을 지금부터 센다.
            key={resumeBlockedUntil ?? 0}
            onResume={onResume}
            resuming={resuming}
            blockedUntil={resumeBlockedUntil}
          />
        )}

        <div className="flex flex-col gap-tight">
          <p aria-live="polite" className="flex items-center gap-tight break-keep text-body font-semibold">
            {!allFinished && !stopped && <Spinner className="size-icon-md text-muted-foreground" />}
            {headline}
          </p>
          <div
            role="progressbar"
            aria-label="끝난 단원 수"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={finished}
            aria-valuetext={`${total}개 중 ${finished}개 끝남`}
            className="h-progress w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      </header>

      <ol className="flex flex-col rounded-lg border border-border bg-card">
        {sections.map((section, index) => {
          const state = states[section.sectionId] ?? { kind: "waiting" };
          return (
            <li
              key={section.sectionId}
              className={`flex flex-col gap-tight p-stack lg:px-block ${index > 0 ? "border-t border-border" : ""}`}
            >
              <div className="flex items-start justify-between gap-item">
                <span className="min-w-0 break-keep text-body wrap-anywhere">
                  <span className="text-muted-foreground">{index + 1}. </span>
                  {section.title}
                </span>
                <StatusLabel state={state} />
              </div>
              {state.kind === "blocked" && (
                <p className="break-keep text-body-sm text-muted-foreground">{ERROR_MSG.retryLimit}</p>
              )}
              {state.kind === "failed" && !stopped && (
                <div className="flex flex-col gap-tight sm:flex-row sm:items-center sm:justify-between sm:gap-item">
                  <p role="alert" className="break-keep text-body-sm text-destructive">
                    {ERROR_MSG[state.errorKind]}
                  </p>
                  {canRetryManually(state.errorKind) && (
                    <button
                      type="button"
                      onClick={() => onRetry(section.sectionId)}
                      className="btn-small self-start sm:self-auto"
                    >
                      <RotateCcw aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                      이 단원 다시 검사하기
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {/* 404·409는 알림 띠의 "업로드 화면으로 돌아가기"만 둔다(같은 일을 하는 버튼이 두 개가 되지 않게) */}
      {!authExpired && !gone && (
        <div className="flex flex-col gap-item sm:flex-row">
          {allFinished && failedCount > 0 && doneCount > 0 && !serviceDown && (
            <button type="button" onClick={onSkipFailed} className="btn-primary">
              실패한 단원 빼고 결과 보기
            </button>
          )}
          <button type="button" onClick={onReset} className="btn-secondary">
            정리본·강의록 다시 올리기
          </button>
        </div>
      )}
    </div>
  );
}

/** 단원 상태: 색 + 아이콘 + 문구 (색만으로 알리지 않는다) */
const STATUS_VIEW: Record<
  Exclude<SectionState["kind"], "running">,
  { label: string; Icon: LucideIcon; tone: string }
> = {
  waiting: { label: "대기", Icon: CircleDashed, tone: "text-muted-foreground" },
  stopped: { label: "중단", Icon: CirclePause, tone: "text-muted-foreground" },
  done: { label: "완료", Icon: Check, tone: "text-success" },
  failed: { label: "실패", Icon: CircleX, tone: "text-destructive" },
  blocked: { label: "검사 불가", Icon: Ban, tone: "text-muted-foreground" },
};

function StatusLabel({ state }: { state: SectionState }) {
  if (state.kind === "running") {
    return (
      <span className="flex shrink-0 items-center gap-tight text-label text-muted-foreground">
        <Spinner />
        검사 중
      </span>
    );
  }
  const { label, Icon, tone } = STATUS_VIEW[state.kind];
  return (
    <span className={`flex shrink-0 items-center gap-tight text-label ${tone}`}>
      <Icon aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
      {label}
    </span>
  );
}

/**
 * 503으로 멈췄을 때의 알림 띠와 "이어서 검사하기" 버튼.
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
  if (resuming) label = "이어서 검사하는 중…";
  else if (waiting) label = `이어서 검사하기 (${secondsLeft}초 뒤)`;

  return (
    <AlertBanner
      title={ERROR_MSG.unavailable}
      action={
        onResume && (
          <button
            type="button"
            onClick={onResume}
            disabled={resuming || waiting}
            aria-busy={resuming || undefined}
            className="btn-small"
          >
            {resuming ? (
              <Spinner />
            ) : (
              <RotateCcw aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
            )}
            {label}
          </button>
        )
      }
    >
      잠시 뒤 &lsquo;이어서 검사하기&rsquo;를 누르면 멈춘 단원부터 이어서 해요. (오늘 검사 횟수는 더
      빠지지 않아요. 24시간 안에 이어서 해 주세요)
    </AlertBanner>
  );
}
