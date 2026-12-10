"use client";

import {
  SERVICE_UNAVAILABLE_MSG,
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
  | { kind: "stopped" };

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
   * 다시 보내도 안 되므로 안내 한 줄만 보이고 다시 검사·결과 보기 버튼을 모두 숨긴다.
   */
  serviceDown?: boolean;
  /** 503으로 멈춘 뒤 같은 검사로 중단·실패한 단원을 이어서 보낸다 */
  onResume?: () => void;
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
  unavailable: SERVICE_UNAVAILABLE_MSG,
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
}: CheckProgressProps) {
  // 로그인이 끝났거나 서비스를 쓸 수 없으면 검사를 멈춘 상태다.
  const stopped = authExpired || serviceDown;
  const total = sections.length;
  let doneCount = 0;
  let failedCount = 0;
  for (const s of sections) {
    const kind = states[s.sectionId]?.kind;
    if (kind === "done") doneCount++;
    else if (kind === "failed") failedCount++;
  }
  // 끝난 단원 = 성공 + 실패. 진행 막대는 이 수로만 채운다.
  const finished = doneCount + failedCount;
  const allFinished = finished === total;
  const percent = total === 0 ? 0 : (finished / total) * 100;

  let headline: string;
  if (!allFinished) headline = `${finished}/${total} 단원 검사 중`;
  else if (failedCount === 0) headline = `${total}/${total} 단원 검사 완료`;
  else headline = `${total}개 중 ${failedCount}개 단원을 검사하지 못했어요`;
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
        {serviceDown && !authExpired && (
          <div className="flex flex-col gap-tight rounded-card border border-danger p-stack">
            <p role="alert" className="break-keep text-small text-danger">
              {SERVICE_UNAVAILABLE_MSG}
            </p>
            {/* 같은 checkId로 이어서 보내므로 검사 시작(/api/check/start)을 다시 부르지 않는다. */}
            <p className="break-keep text-small text-muted">
              잠시 후 다시 검사를 누르면 이어서 할 수 있어요 (오늘 횟수는 더 안 빠져요)
            </p>
            {onResume && (
              <button type="button" onClick={onResume} className="btn-small self-start">
                다시 검사
              </button>
            )}
          </div>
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

      {!authExpired && (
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
  }
}
