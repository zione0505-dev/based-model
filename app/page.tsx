import Link from "next/link";
import { FileSearch } from "lucide-react";
import AppShell from "@/components/AppShell";
import StartLink from "@/components/StartLink";

const STEPS = [
  { title: "올리기", description: "정리본과 강의록 PDF를 올려요." },
  { title: "빠진 내용 보기", description: "빠진 내용을 강의록 쪽수·근거와 나란히 봐요." },
  { title: "Word 받기", description: "메모 달린 Word로 정리본을 받아요." },
];

export default function Home() {
  return (
    <AppShell>
      <main className="flex flex-1 flex-col">
        <div className="page-shell">
          <div className="flex w-full max-w-content flex-col gap-section sm:gap-section-lg">
            <section className="flex flex-col gap-stack">
              <h1 className="flex flex-col gap-tight">
                <span className="text-label text-muted-foreground">정리본 검사기 - 누락지도</span>
                {/* 줄은 "시험 전날," 뒤에서만 바꾼다. break-keep(word-break: keep-all)으로 단어 중간에서 끊기지 않게 한다. */}
                <span className="break-keep text-display sm:text-display-lg">
                  <span className="block">시험 전날,</span>
                  <span className="block">내 정리본에 빠진 게 없을까?</span>
                </span>
              </h1>
              <div className="flex flex-col gap-tight">
                <p className="break-keep text-body text-muted-foreground">
                  강의록과 한 줄씩 대조해서 빠진 내용을 쪽수 근거와 함께 찾아 드려요.
                </p>
                <p className="break-keep text-body-sm text-muted-foreground">
                  이미 만든 정리본은 그대로, 빠진 것만 메모로 달아 드려요.
                </p>
              </div>
            </section>

            <section aria-labelledby="steps-heading" className="flex flex-col gap-stack">
              <h2 id="steps-heading" className="text-heading-2">
                사용 순서
              </h2>
              {/* items-start: 카드끼리 높이를 맞추지 않고 내용만큼만 높게 */}
              <ol className="grid grid-cols-1 items-start gap-stack sm:grid-cols-3 lg:gap-block">
                {STEPS.map((step, index) => (
                  <li key={step.title} className="flex flex-col gap-tight rounded-lg border border-border bg-card p-block">
                    <span className="flex items-center gap-tight">
                      <span className="flex size-avatar shrink-0 items-center justify-center rounded-full bg-primary-container text-label text-primary-on-container tabular-nums">
                        {index + 1}
                      </span>
                      <span className="break-keep text-heading-3">{step.title}</span>
                    </span>
                    <span className="break-keep text-body-sm text-muted-foreground">
                      {step.description}
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            <div className="flex flex-col gap-item sm:flex-row">
              <StartLink className="btn-primary">
                <FileSearch aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                검사 시작하기
              </StartLink>
              <Link href="/results?demo=1" className="btn-secondary">
                예시 결과 보기
              </Link>
            </div>
          </div>
        </div>
      </main>
    </AppShell>
  );
}
