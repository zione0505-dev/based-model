import Link from "next/link";
import LoginStatus from "@/components/LoginStatus";
import StartLink from "@/components/StartLink";

const STEPS = [
  { title: "올리기", description: "정리본과 강의록 PDF를 올려요." },
  { title: "확인", description: "빠진 내용을 강의록 쪽수·원문과 나란히 확인해요." },
  { title: "Word 받기", description: "메모가 달린 정리본을 받아요." },
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col bg-surface text-ink">
      <header className="mx-auto flex w-full max-w-page justify-end px-page-x pt-stack">
        <LoginStatus />
      </header>
      <div className="page-shell gap-section">
        <section className="flex flex-col gap-stack">
          <h1 className="flex flex-col gap-tight">
            <span className="text-body font-semibold text-subtle sm:text-lead">
              정리본 검사기
            </span>
            {/* 줄은 "시험 전날," 뒤에서만 바꾼다. break-keep(word-break: keep-all)으로 단어 중간에서 끊기지 않게 한다. */}
            <span className="break-keep text-display font-bold tracking-tight sm:text-display-lg">
              <span className="block">시험 전날,</span>
              <span className="block">내 정리본에 빠진 게 없을까?</span>
            </span>
          </h1>
          <div className="flex flex-col gap-tight">
            <p className="break-keep text-body text-muted sm:text-lead">
              강의록과 한 줄씩 대조해서 빠진 내용을 쪽수 근거와 함께 찾아 드려요.
            </p>
            <p className="break-keep text-small text-subtle">
              이미 만든 정리본은 그대로, 빠진 것만 메모로 달아 드려요.
            </p>
          </div>
        </section>

        <section aria-labelledby="steps-heading" className="flex flex-col gap-stack">
          <h2 id="steps-heading" className="text-small font-semibold text-subtle">
            사용 순서
          </h2>
          <ol className="grid grid-cols-1 gap-item sm:grid-cols-3">
            {STEPS.map((step, index) => (
              <li
                key={step.title}
                className="flex flex-col gap-tight rounded-card border border-line p-stack"
              >
                <span className="flex size-badge items-center justify-center rounded-full bg-ink text-small font-semibold text-on-ink">
                  {index + 1}
                </span>
                <span className="text-body font-semibold">{step.title}</span>
                <span className="break-keep text-small text-muted">
                  {step.description}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <div className="flex flex-col gap-item sm:flex-row">
          <StartLink className="btn-primary">검사 시작</StartLink>
          <Link
            href="/results?demo=1"
            className="btn-secondary"
          >
            예시 결과 보기
          </Link>
        </div>
      </div>
    </main>
  );
}
