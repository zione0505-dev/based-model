// 실제 Anthropic API를 한 번 불러 보는 스모크 스크립트. 명세: docs/specs/claude-client.md 7절 (R-CL-40~46)
// 실행: npm run smoke:check  (Node가 --env-file로 .env.local을 읽는다. 이 스크립트는 그 파일을 열지 않는다)
// npm test에 포함하지 않는다. 실행할 때마다 API 요금이 든다.
import {
  createAnthropicClaudeClient,
  DEFAULT_MODEL,
  STRUCTURED_OUTPUT_DEFAULT,
} from "../lib/checker/anthropicClient";
import { checkSection } from "../lib/checker/checkSection";
import type { CheckLog, CheckSectionInput } from "../lib/checker/types";

// R-CL-42: 실제 강의록이 아닌 [예시] 문장. ①(지시문)+②가 512토큰을 넘는다
const PAGE_1 = [
  "[예시] 심장 생리 1: 심박출량",
  "[예시] 심박출량은 심박수와 1회 박출량의 곱이다.",
  "[예시] 1회 박출량은 전부하, 후부하, 수축력의 영향을 받는다.",
  "[예시] 전부하는 이완기말 심실 용적을 의미한다.",
  "[예시] 이완기말 용적이 증가하면 1회 박출량이 증가한다. 이를 Frank-Starling 법칙이라 한다.",
  "[예시] 정상 성인의 안정 시 심박출량은 약 5 L/min이다.",
  "[예시] 운동 중에는 교감신경 자극으로 심박수와 수축력이 함께 증가한다.",
].join("\n");

const PAGE_2 = [
  "[예시] 심장 생리 2: 후부하와 수축력",
  "[예시] 후부하는 심실이 혈액을 내보낼 때 이겨야 하는 저항이다.",
  "[예시] 대동맥압이 높아지면 후부하가 증가하고 1회 박출량은 감소한다.",
  "[예시] 수축력은 전부하와 무관하게 심근이 수축하는 힘이다.",
  "[예시] 카테콜아민은 수축력을 증가시키는 양성 변력 작용을 한다.",
  "[예시] 박출률은 1회 박출량을 이완기말 용적으로 나눈 값이며 정상은 55% 이상이다.",
].join("\n");

const INPUT: CheckSectionInput = {
  checkId: "smoke-0001",
  section: { id: "s01", title: "심박출량" },
  outline: [{ id: "s01", title: "심박출량" }],
  note: {
    fileName: "예시_정리.txt",
    format: "txt",
    paragraphs: [
      { id: "p001", text: "심박출량(CO) = 심박수 × 1회 박출량" },
      { id: "p002", text: "1회 박출량 결정 인자: 전부하, 후부하" },
      { id: "p003", text: "전부하 = 이완기말 심실 용적" },
    ],
  },
  lecture: {
    fileName: "예시_강의록.pdf",
    pages: [
      { page: 1, text: PAGE_1 },
      { page: 2, text: PAGE_2 },
    ],
  },
};

function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const extra = e as Error & { code?: unknown; status?: unknown };
  const tag = extra.code ?? extra.status ?? "-";
  return `${e.name} (${String(tag)}): ${e.message}`;
}

function isBadRequest(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { status?: unknown }).status === 400;
}

function printRun(n: number, ms: number, result: unknown, log: CheckLog) {
  const u = log.usage;
  console.log(`\n=== ${n}번째 실행 ===`);
  console.log(JSON.stringify(result, null, 2));
  console.log(`걸린 시간: ${ms.toFixed(0)} ms`);
  console.log(`응답 모델: ${log.model ?? "(없음)"}  /  호출 횟수: ${log.attempts}`);
  console.log(
    `토큰: 입력 ${u.inputTokens}, 출력 ${u.outputTokens}, 캐시 쓰기 ${u.cacheCreationInputTokens}, 캐시 읽기 ${u.cacheReadInputTokens}`,
  );
  console.log(`캐시 적중: ${u.cacheReadInputTokens > 0 ? "✅" : "❌"}`);
}

async function main() {
  // R-CL-46: 키 값과 요청 본문은 출력하지 않는다
  const requestedModel = process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
  console.log(`요청 모델: ${requestedModel}  /  구조화 출력: ${STRUCTURED_OUTPUT_DEFAULT ? "켬" : "끔"}`);

  const client = createAnthropicClaudeClient();
  const logs: CheckLog[] = [];
  for (const n of [1, 2]) {
    const started = performance.now();
    const { result, log } = await checkSection(INPUT, client);
    printRun(n, performance.now() - started, result, log);
    logs.push(log);
  }

  const second = logs[1].usage.cacheReadInputTokens;
  console.log(
    `\n판정: 2번째 실행 캐시 읽기 ${second} 토큰 → ${second > 0 ? "✅ 캐시가 맞았습니다" : "❌ 캐시가 맞지 않았습니다"}`,
  );
  console.log(`요청 모델: ${requestedModel}  /  구조화 출력: ${STRUCTURED_OUTPUT_DEFAULT ? "켬" : "끔"}`);
}

main().catch((e: unknown) => {
  console.error(`\n오류: ${describeError(e)}`); // R-CL-45
  if (isBadRequest(e)) {
    console.error(
      "400 오류입니다. 구조화 출력과 fallback beta를 함께 쓸 수 없다는 내용이면 docs/specs/claude-client.md 6절 조건을 확인하세요.",
    );
  }
  process.exit(1);
});
