// 테스트 세트로 검사 엔진 정확도를 평가한다. 명세: docs/specs/eval-testsets.md 5절
// 실행: npm run eval -- [--set set1|set2|all] [--runs N] [--dry-run]
// Node가 --env-file로 .env.local을 읽는다. 이 스크립트는 그 파일을 열지 않는다.
// 실제 Anthropic API를 부르므로 npm test에 포함하지 않는다. 실행할 때마다 요금이 든다.
//
// 정답 유출 금지: key.json·keywords.json은 채점에만 쓰고 checkSection 입력에 넣지 않는다. original.docx는 열지 않는다.

import { existsSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";

import { createAnthropicClaudeClient, DEFAULT_MODEL } from "../lib/checker/anthropicClient";
import type { ClaudeClient } from "../lib/checker/claudeClient";
import { checkSection } from "../lib/checker/checkSection";
import { CheckInputError, ClaudeConfigError, ClaudeRefusalError } from "../lib/checker/errors";
import { PROMPT_VERSION } from "../lib/checker/prompt";
import { DROP_REASONS, type CheckLog, type CheckSectionInput, type DropReason } from "../lib/checker/types";
import { extractLecturePages, extractNoteParagraphs, type ExtractedLecture, type FileLike } from "../shared/extractPages.node";
import { failedSectionResult, mergeResults } from "../shared/mergeResults";
import { splitSections, type SplitSectionsResult } from "../shared/sections";
import type { Category, Issue, SectionCheckResult } from "../shared/types";
import {
  categoryFlips,
  estimateCost,
  scoreRun,
  sumUsage,
  summarizeRuns,
  TIME_LIMIT_SECONDS,
  timeCheck,
  validateEvalInput,
  type CategoryFlips,
  type FlipStat,
  type KeyFile,
  type Keywords,
  type LectureInfo,
  type RunScore,
  type RunStat,
  type TimeCheck,
} from "./eval/score";

// ---------------------------------------------------------------------------
// 경로와 명령줄
// ---------------------------------------------------------------------------

const ROOT = process.cwd(); // npm run은 package.json 폴더에서 실행한다
const TESTSETS_DIR = resolve(ROOT, "uploads/testsets");
const REPORT_DIR = resolve(ROOT, "uploads/eval");
const EVAL_MD = resolve(ROOT, "docs/plans/eval.md");
const ALL_SETS = ["set1", "set2"] as const;

const USAGE = `사용법: npm run eval -- [--set set1|set2|all] [--runs N] [--dry-run]

  --set      평가할 세트 (기본 all = set1, set2)
  --runs     같은 세트를 반복할 횟수, 1 이상의 정수 (기본 1)
  --dry-run  파일 확인·텍스트 추출·단원 나누기·key.json/keywords.json 검사만 한다.
             API를 부르지 않고 기록도 남기지 않는다.
  -h, --help 이 도움말

모델은 ANTHROPIC_MODEL 환경변수로 정한다 (없으면 ${DEFAULT_MODEL}).
기록: docs/plans/eval.md (숫자만), 자세한 보고서: uploads/eval/ (커밋하지 않음)`;

type Cli = { sets: string[]; runs: number; dryRun: boolean };

function usageError(message: string): never {
  console.error(`오류: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function parseCli(argv: string[]): Cli {
  let values: { set?: string; runs?: string; help?: boolean; "dry-run"?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        set: { type: "string" },
        runs: { type: "string" },
        help: { type: "boolean", short: "h" },
        "dry-run": { type: "boolean" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    usageError(e instanceof Error ? e.message : String(e));
  }
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const set = values.set ?? "all";
  if (set !== "all" && !(ALL_SETS as readonly string[]).includes(set)) {
    usageError(`--set은 ${ALL_SETS.join(", ")}, all 중 하나여야 합니다: ${JSON.stringify(set)}`);
  }
  const runsText = values.runs ?? "1";
  if (!/^\d+$/.test(runsText) || Number(runsText) < 1) {
    usageError(`--runs는 1 이상의 정수여야 합니다: ${JSON.stringify(runsText)}`);
  }
  return { sets: set === "all" ? [...ALL_SETS] : [set], runs: Number(runsText), dryRun: values["dry-run"] ?? false };
}

// ---------------------------------------------------------------------------
// 세트 불러오기 (5.2절 1~4단계)
// ---------------------------------------------------------------------------

type LoadedSet = {
  name: string;
  lectureFileName: string;
  lecture: ExtractedLecture;
  noteFileName: string;
  split: SplitSectionsResult;
  paragraphCount: number;
  /** 채점에만 쓴다. checkSection 입력에 넣지 않는다 */
  key: KeyFile;
  keywords: Keywords;
};

class SetError extends Error {}

async function fileLike(path: string, name: string): Promise<FileLike> {
  const buf = await readFile(path);
  return { name, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
}

async function readJson<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (e) {
    throw new SetError(`${path}를 읽을 수 없습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function loadSet(name: string): Promise<LoadedSet> {
  const dir = join(TESTSETS_DIR, name);
  if (!existsSync(dir)) throw new SetError(`세트 폴더가 없습니다: ${dir}`);
  const entries = await readdir(dir);
  const pdfs = entries.filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (pdfs.length !== 1) throw new SetError(`${name}: 강의록 PDF가 정확히 하나여야 합니다 (지금 ${pdfs.length}개)`);
  for (const f of ["planted.docx", "key.json", "keywords.json"]) {
    if (!entries.includes(f)) throw new SetError(`${name}: ${f}가 없습니다`);
  }

  const lectureFileName = pdfs[0];
  const noteFileName = "planted.docx";
  const lecture = await extractLecturePages(await fileLike(join(dir, lectureFileName), lectureFileName));
  const paragraphs = await extractNoteParagraphs(await fileLike(join(dir, noteFileName), noteFileName));
  const split = splitSections(paragraphs);
  if (split.sections.length === 0) throw new SetError(`${name}: 정리본에서 단원을 하나도 만들지 못했습니다`);

  const key = await readJson<KeyFile>(join(dir, "key.json"));
  const keywords = await readJson<Keywords>(join(dir, "keywords.json"));
  validateEvalInput(key, keywords); // R-E-01~03

  return { name, lectureFileName, lecture, noteFileName, split, paragraphCount: paragraphs.length, key, keywords };
}

function lectureInfo(s: LoadedSet): LectureInfo {
  return { pageCount: s.lecture.pages.length, unreadablePages: s.lecture.unreadablePages };
}

// ---------------------------------------------------------------------------
// 단원 검사 (5.2절 5~8단계)
// ---------------------------------------------------------------------------

type SectionOutcome = {
  sectionId: string;
  result: SectionCheckResult;
  /** 성공한 시도의 로그. 실패하면 null */
  log: CheckLog | null;
  attempts: number;
  error: string | null;
};

function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const extra = e as Error & { code?: unknown; status?: unknown };
  const tag = extra.code ?? extra.status;
  return tag === undefined ? `${e.name}: ${e.message}` : `${e.name} (${String(tag)}): ${e.message}`;
}

/** 5.2절 7단계: 입력·거절 오류는 재시도하지 않고, 설정 오류는 전체 중단, 그 밖은 1번 재시도 */
async function runSection(input: CheckSectionInput, client: ClaudeClient): Promise<SectionOutcome> {
  const sectionId = input.section.id;
  for (let attempt = 1; ; attempt++) {
    try {
      const { result, log } = await checkSection(input, client);
      console.log(`  ${sectionId} 완료 (지적 ${result.issues.length}개${attempt > 1 ? ", 재시도 후" : ""})`);
      return { sectionId, result, log, attempts: attempt, error: null };
    } catch (e) {
      if (e instanceof ClaudeConfigError) throw e;
      const retryable = !(e instanceof CheckInputError || e instanceof ClaudeRefusalError);
      if (retryable && attempt < 2) {
        console.log(`  ${sectionId} 실패, 1번 다시 시도: ${describeError(e)}`);
        continue;
      }
      console.log(`  ${sectionId} 실패: ${describeError(e)}`);
      return { sectionId, result: failedSectionResult(input.checkId, sectionId), log: null, attempts: attempt, error: describeError(e) };
    }
  }
}

/** 첫 단원 단독, 응답 뒤 나머지는 최대 2개씩 동시에. 결과는 입력 순서 */
async function runAllSections(inputs: CheckSectionInput[], client: ClaudeClient): Promise<SectionOutcome[]> {
  const out: SectionOutcome[] = new Array(inputs.length);
  if (inputs.length === 0) return out;
  out[0] = await runSection(inputs[0], client);
  let next = 1;
  const worker = async () => {
    while (next < inputs.length) {
      const i = next++;
      out[i] = await runSection(inputs[i], client);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}

function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

type RunReport = {
  set: string;
  run: number;
  checkId: string;
  score: RunScore;
  outcomes: SectionOutcome[];
  sectionCount: number;
  seconds: number;
  /** R-E-70~72: 기준 120초, 강의록 쪽 수 */
  time: TimeCheck;
  models: string[];
  usage: ReturnType<typeof sumUsage>;
  cost: number | null;
  dropped: Record<DropReason, number>;
  droppedTotal: number;
  retriedSections: number;
  failedSectionIds: string[];
  issues: Issue[];
};

async function runOnce(s: LoadedSet, run: number, client: ClaudeClient): Promise<RunReport> {
  const checkId = `eval-${today().replaceAll("-", "")}-${s.name}-r${run}-${randomBytes(2).toString("hex")}`;
  const { outline, sections } = s.split;

  // CheckRequest와 같은 모양. 강의록·outline은 추출 결과 객체 그대로 (프롬프트 캐싱)
  const inputs: CheckSectionInput[] = sections.map((sec) => ({
    checkId,
    section: { id: sec.id, title: sec.title },
    outline,
    note: {
      fileName: s.noteFileName,
      format: "docx",
      paragraphs: sec.paragraphs.map(({ id, text }) => ({ id, text })),
    },
    lecture: { fileName: s.lectureFileName, pages: s.lecture.pages },
  }));

  console.log(`\n▶ ${s.name} 실행 ${run} · checkId ${checkId} · 단원 ${sections.length}개`);
  const started = performance.now();
  const outcomes = await runAllSections(inputs, client);
  const merged = mergeResults(checkId, outline, outcomes.map((o) => o.result));
  const seconds = (performance.now() - started) / 1000;

  const score = scoreRun(s.key, s.keywords, merged.result.issues, lectureInfo(s));

  const logs = outcomes.flatMap((o) => (o.log ? [o.log] : []));
  const requested = process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
  const dropped = Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>;
  for (const l of logs) for (const r of DROP_REASONS) dropped[r] += l.dropped[r];

  return {
    set: s.name,
    run,
    checkId,
    score,
    outcomes,
    sectionCount: sections.length,
    seconds,
    time: timeCheck(seconds, s.lecture.pages.length),
    models: [...new Set(logs.map((l) => l.model).filter((m): m is string => m !== null))],
    usage: sumUsage(logs.map((l) => l.usage)),
    cost: estimateCost(logs.map((l) => ({ model: l.model ?? requested, usage: l.usage }))),
    dropped,
    droppedTotal: DROP_REASONS.reduce((n, r) => n + dropped[r], 0),
    retriedSections: outcomes.filter((o) => o.attempts > 1).length,
    failedSectionIds: [...merged.failedSectionIds, ...merged.missingSectionIds],
    issues: merged.result.issues,
  };
}

// ---------------------------------------------------------------------------
// 출력 (5.3절)
// ---------------------------------------------------------------------------

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const money = (x: number | null) => (x === null ? "" : x.toFixed(3));
const issueLine = (i: Issue) => `p.${i.sourcePage} ${i.category} ${i.id} "${i.concept}"`;
const CATEGORY_ORDER: readonly Category[] = ["essential", "supplement", "optional"];
const extraText = (e: Record<Category, number>) => CATEGORY_ORDER.map((c) => e[c]).join("/");
const timeText = (t: TimeCheck) =>
  t.overLimit ? `⚠ 기준 ${t.limitSeconds}초 초과` : `기준 ${t.limitSeconds}초 이내`;

function answerWarnings(a: RunScore["answers"][number]): string {
  const w: string[] = [];
  if (a.unreadablePages.length) w.push(`⚠ 글자 못 읽는 쪽: ${a.unreadablePages.join(", ")}`);
  if (a.pagesOutOfLecture.length) w.push(`⚠ 강의록에 없는 쪽: ${a.pagesOutOfLecture.join(", ")}`);
  return w.length ? "  " + w.join("  ") : "";
}

/** 콘솔과 자세한 보고서에 같이 쓰는 본문. 개념 이름이 들어가므로 docs/에는 쓰지 않는다 */
function detailLines(s: LoadedSet, r: RunReport): string[] {
  const t = r.score.totals;
  const L: string[] = [];
  L.push(
    `찾음 ${t.found}/${t.answers} · 개념 맞음 ${t.conceptFound}/${t.answers}` +
      ` · 중요도 일치 ${t.categoryMatched}/${t.found} (${pct(t.categoryAgreement)})`,
  );
  for (const a of r.score.answers) {
    const k = s.key.answers.find((x) => x.id === a.id)!;
    const head = `  ${a.id} p.${a.range.from}${a.range.to !== a.range.from ? `–${a.range.to}` : ""} ${k.category} "${k.concept}"`;
    if (a.found) {
      const hits = a.matchedIndices.map((i) => r.issues[i]);
      L.push(`${head} → 찾음, 중요도 ${a.categoryMatch ? "일치" : "불일치"}${answerWarnings(a)}`);
      for (const i of hits) L.push(`      ${issueLine(i)}`);
    } else if (a.conceptFound) {
      const hits = r.score.issues.filter((c) => c.kind === "pageMismatch" && c.answerId === a.id);
      L.push(`${head} → 개념 맞음(쪽 불일치)${answerWarnings(a)}`);
      for (const c of hits) L.push(`      ${issueLine(c.issue)}`);
    } else {
      L.push(`${head} → 놓침${answerWarnings(a)}`);
    }
  }
  const group = (title: string, kind: string, withAnswer: boolean, withReason = false) => {
    const list = r.score.issues.filter((c) => c.kind === kind);
    L.push(`${title}: ${list.length}개`);
    for (const c of list) {
      L.push(`  - ${withAnswer ? `[${c.answerId}] ` : ""}${issueLine(c.issue)}`);
      if (withReason) L.push(`      이유: ${c.issue.reason}`); // R-E-67
    }
  };
  group("찾음 후보(사람 확인, 찾음으로 세지 않음)", "candidate", true);
  group("쪽 불일치(키워드는 맞고 쪽이 범위 밖, 개념 맞음으로 셈)", "pageMismatch", true);
  group(
    `틀린 지적 후보(정답표에 없음, 사람 확인 필요 — 틀렸다고 단정하지 않음; 필수/보충/선택 ${extraText(t.extraIssues)})`,
    "falsePositive",
    false,
    true,
  );
  L.push(`같은 정답 중복 지적: ${t.duplicates}개`);
  const reasons = DROP_REASONS.filter((d) => r.dropped[d] > 0).map((d) => `${d} ${r.dropped[d]}`);
  L.push(`근거 검증으로 버려진 지적: ${r.droppedTotal}개${reasons.length ? ` (${reasons.join(", ")})` : ""}`);
  const failed = r.outcomes.filter((o) => o.error);
  L.push(`실패 단원: ${failed.length ? failed.map((o) => `${o.sectionId} (${o.error})`).join("; ") : "없음"}`);
  const u = r.usage;
  L.push(
    `단원 ${r.sectionCount}개 · 강의록 ${r.time.pageCount}쪽 · ${r.seconds.toFixed(1)}초 (${timeText(r.time)})` +
      ` · 모델 ${r.models.join(", ") || "(응답 없음)"} · PROMPT_VERSION ${PROMPT_VERSION}`,
  );
  L.push(
    `토큰: 입력 ${u.inputTokens} · 출력 ${u.outputTokens} · 캐시 쓰기 ${u.cacheCreationInputTokens} · 캐시 읽기 ${u.cacheReadInputTokens}` +
      ` · 비용 ${r.cost === null ? "(단가표에 없는 모델)" : `약 $${r.cost.toFixed(3)}`}`,
  );
  if (r.retriedSections > 0 || failed.length > 0) {
    L.push(`재시도 ${r.retriedSections}회 (실패한 시도의 토큰은 합계에 들어가지 않음)`);
  }
  return L;
}

function flipText(label: string, f: FlipStat): string {
  return `${label} ${f.changed}/${f.compared} (${pct(f.rate)})`;
}

function flipLine(f: CategoryFlips): string {
  return [flipText("정답", f.answers), flipText("그 밖", f.others), flipText("전체", f.total)].join(" · ");
}

// 4.10절 반복 실행 요약
type StatFormat = "count" | "seconds" | "rate" | "money";

/** `최소–최대 (평균)`. 평균은 소수 첫째 자리, 비율은 %, 비용은 다른 비용 칸과 같게 소수 셋째 자리 */
function statText(st: RunStat | null, f: StatFormat): string {
  if (st === null) return "–";
  const v = (x: number, mean: boolean) => {
    if (f === "rate") return `${Math.round(x * 100)}%`;
    if (f === "money") return x.toFixed(3);
    if (mean) return x.toFixed(1);
    return f === "seconds" ? x.toFixed(0) : String(x);
  };
  return `${v(st.min, false)}–${v(st.max, false)} (${v(st.mean, true)})`;
}

type SummaryItem = { label: string; format: StatFormat; pick: (r: RunReport) => number | null; suffix?: (r: RunReport) => string };

/** R-E-83: 요약할 지표 */
const SUMMARY_ITEMS: readonly SummaryItem[] = [
  { label: "찾음", format: "count", pick: (r) => r.score.totals.found, suffix: (r) => `/${r.score.totals.answers}` },
  { label: "개념 맞음", format: "count", pick: (r) => r.score.totals.conceptFound, suffix: (r) => `/${r.score.totals.answers}` },
  { label: "중요도 일치 수", format: "count", pick: (r) => r.score.totals.categoryMatched },
  { label: "중요도 일치율", format: "rate", pick: (r) => r.score.totals.categoryAgreement },
  { label: "틀린 후보", format: "count", pick: (r) => r.score.totals.falsePositives },
  { label: "틀린 후보(필수)", format: "count", pick: (r) => r.score.totals.extraIssues.essential },
  { label: "틀린 후보(보충)", format: "count", pick: (r) => r.score.totals.extraIssues.supplement },
  { label: "틀린 후보(선택)", format: "count", pick: (r) => r.score.totals.extraIssues.optional },
  { label: "찾음 후보", format: "count", pick: (r) => r.score.totals.candidates },
  { label: "쪽 불일치", format: "count", pick: (r) => r.score.totals.pageMismatches },
  { label: "중복", format: "count", pick: (r) => r.score.totals.duplicates },
  { label: "버려짐", format: "count", pick: (r) => r.droppedTotal },
  { label: "실패 단원", format: "count", pick: (r) => r.failedSectionIds.length },
  { label: "시간(s)", format: "seconds", pick: (r) => r.seconds },
  { label: "입력", format: "count", pick: (r) => r.usage.inputTokens },
  { label: "출력", format: "count", pick: (r) => r.usage.outputTokens },
  { label: "캐시 쓰기", format: "count", pick: (r) => r.usage.cacheCreationInputTokens },
  { label: "캐시 읽기", format: "count", pick: (r) => r.usage.cacheReadInputTokens },
  { label: "비용($, 대략)", format: "money", pick: (r) => r.cost },
];

function summaryCell(reports: readonly RunReport[], label: string): string {
  const item = SUMMARY_ITEMS.find((i) => i.label === label);
  if (!item) throw new Error(`요약 지표가 없습니다: ${label}`);
  const text = statText(summarizeRuns(reports.map(item.pick)), item.format);
  return item.suffix && text !== "–" ? `${text}${item.suffix(reports[0])}` : text;
}

const overText = (reports: readonly RunReport[]) => `${reports.filter((r) => r.time.overLimit).length}/${reports.length}`;

function summaryLines(reports: readonly RunReport[]): string[] {
  return [
    ...SUMMARY_ITEMS.map((i) => `${i.label}: ${summaryCell(reports, i.label)}`),
    `기준 ${TIME_LIMIT_SECONDS}초 초과: ${overText(reports)}`,
  ];
}

// docs/plans/eval.md: 숫자만 (5.3절)
const MD_COLUMNS = [
  "날짜", "모델", "PROMPT_VERSION", "세트", "실행", "찾음", "개념 맞음", "중요도 일치", "틀린 후보",
  "틀린 후보(필수/보충/선택)", "찾음 후보", "쪽 불일치", "중복", "버려짐", "실패 단원", "단원", "강의록 쪽",
  "시간(s)", "기준 초과", "입력", "출력", "캐시 쓰기", "캐시 읽기", "비용($, 대략)",
] as const;
const MD_HEADER = [`| ${MD_COLUMNS.join(" | ")} |`, `|${"---|".repeat(MD_COLUMNS.length)}`];
/** 새 열의 뜻. docs/plans/eval.md 첫머리와 같게 유지한다 */
const MD_COLUMN_NOTES = [
  "- 개념 맞음 = 쪽과 상관없이 개념이 맞은 정답 수/정답 수 (찾음 + 쪽만 범위 밖인 것).",
  "- 틀린 후보(필수/보충/선택) = 정답표와 맞지 않는 지적 수를 category별로 나눈 것. 합은 `틀린 후보`와 같다. 사람이 확인할 후보이며 틀렸다고 단정하지 않는다.",
  "- 강의록 쪽 = 추출된 강의록 쪽 수.",
  "- 기준 초과 = 검사 시간이 쪽수와 상관없이 120초를 넘으면 ⚠. `요약` 행에서는 초과한 실행 수/실행 수.",
  "- `요약` 행: `--runs` ≥ 2일 때 칸마다 `최소–최대 (평균)`. 평균은 소수 첫째 자리, 비율은 %, 비용은 소수 셋째 자리.",
];
const MD_INTRO = [
  "# 테스트 세트 평가 기록",
  "",
  "`npm run eval`이 행을 자동으로 더한다. 명세: [docs/specs/eval-testsets.md](../specs/eval-testsets.md) 5.3절.",
  "",
  "- 숫자만 적는다. 개념 이름, 키워드, 인용문, 정리본·강의록 문장은 넣지 않는다(테스트 세트는 공유 금지 자료). 자세한 보고서는 `uploads/eval/`(커밋 안 됨)에 있다.",
  "- 찾음 = 찾은 정답 수/정답 수. 중요도 일치 = 일치 수/찾은 수. 비용은 대략(달러).",
  "- `변동` 행: `--runs` ≥ 2일 때 실행 간 category가 바뀐 수/비교 대상 수 (정답 단위 · 그 밖의 지적 · 전체).",
  ...MD_COLUMN_NOTES,
  "",
];

function mdRow(r: RunReport): string {
  const t = r.score.totals;
  const u = r.usage;
  const cells = [
    today(),
    r.models.join(", ") || "–",
    PROMPT_VERSION,
    r.set,
    String(r.run),
    `${t.found}/${t.answers}`,
    `${t.conceptFound}/${t.answers}`,
    `${t.categoryMatched}/${t.found}`,
    String(t.falsePositives),
    extraText(t.extraIssues),
    String(t.candidates),
    String(t.pageMismatches),
    String(t.duplicates),
    String(r.droppedTotal),
    String(r.failedSectionIds.length),
    String(r.sectionCount),
    String(r.time.pageCount),
    r.seconds.toFixed(0),
    r.time.overLimit ? "⚠" : "",
    String(u.inputTokens),
    String(u.outputTokens),
    String(u.cacheCreationInputTokens),
    String(u.cacheReadInputTokens),
    money(r.cost),
  ];
  return `| ${cells.join(" | ")} |`;
}

function mdFlipRow(set: string, models: string[], f: CategoryFlips): string {
  const cells = [today(), models.join(", ") || "–", PROMPT_VERSION, set, "변동", flipLine(f)];
  while (cells.length < MD_COLUMNS.length) cells.push("");
  return `| ${cells.join(" | ")} |`;
}

/** 5.3절 `요약` 행. 열 순서는 MD_COLUMNS와 같다 */
function mdSummaryRow(reports: readonly RunReport[]): string {
  const c = (label: string) => summaryCell(reports, label);
  const models = [...new Set(reports.flatMap((r) => r.models))];
  const pages = [...new Set(reports.map((r) => r.time.pageCount))];
  const sections = [...new Set(reports.map((r) => r.sectionCount))];
  const cells = [
    today(),
    models.join(", ") || "–",
    PROMPT_VERSION,
    reports[0].set,
    "요약",
    c("찾음"),
    c("개념 맞음"),
    c("중요도 일치율"),
    c("틀린 후보"),
    [c("틀린 후보(필수)"), c("틀린 후보(보충)"), c("틀린 후보(선택)")].join(" / "),
    c("찾음 후보"),
    c("쪽 불일치"),
    c("중복"),
    c("버려짐"),
    c("실패 단원"),
    sections.join(", "),
    pages.join(", "),
    c("시간(s)"),
    overText(reports),
    c("입력"),
    c("출력"),
    c("캐시 쓰기"),
    c("캐시 읽기"),
    c("비용($, 대략)"),
  ];
  return `| ${cells.join(" | ")} |`;
}

/** 파일 끝 표의 머리 줄. 끝이 표가 아니면 null */
function lastTableHeader(text: string): string | null {
  const lines = text.trimEnd().split("\n");
  if (!(lines.at(-1) ?? "").startsWith("|")) return null;
  let i = lines.length - 1;
  while (i > 0 && lines[i - 1].startsWith("|")) i--;
  return lines[i];
}

/**
 * 표 끝에 행을 더한다. 파일이 없으면 첫머리 설명과 머리를 만든다.
 * 끝이 표가 아니거나 끝 표의 머리가 지금 머리와 다르면(열이 바뀜) 기존 표를 두고 새 표를 시작한다.
 */
async function appendEvalMd(rows: string[]): Promise<void> {
  if (!existsSync(EVAL_MD)) {
    await writeFile(EVAL_MD, [...MD_INTRO, ...MD_HEADER, ...rows].join("\n") + "\n");
    return;
  }
  const text = await readFile(EVAL_MD, "utf8");
  const prefix = text.endsWith("\n") ? "" : "\n";
  const lines = lastTableHeader(text) === MD_HEADER[0] ? rows : ["", ...MD_HEADER, ...rows];
  await appendFile(EVAL_MD, prefix + lines.join("\n") + "\n");
}

/** uploads/eval/ 에 자세한 보고서. sourceQuote는 넣지 않는다 */
async function writeDetailReport(s: LoadedSet, r: RunReport, lines: string[]): Promise<string> {
  await mkdir(REPORT_DIR, { recursive: true });
  const base = join(REPORT_DIR, `${stamp()}-${r.set}-r${r.run}`);
  const strip = (i: Issue) => {
    const { sourceQuote: _q, ...rest } = i; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest;
  };
  const md = [
    `# 평가 보고서: ${r.set} 실행 ${r.run}`,
    "",
    `- 날짜: ${today()} · checkId: ${r.checkId}`,
    `- 모델: ${r.models.join(", ") || "–"} · PROMPT_VERSION: ${PROMPT_VERSION}`,
    `- 강의록 ${s.lecture.pages.length}쪽 (글자 못 읽는 쪽: ${s.lecture.unreadablePages.join(", ") || "없음"}) · 정리본 문단 ${s.paragraphCount}개`,
    `- 검사 시간: ${r.seconds.toFixed(1)}초 (${timeText(r.time)})`,
    "",
    "```",
    ...lines,
    "```",
    "",
  ].join("\n");
  const json = {
    set: r.set,
    run: r.run,
    checkId: r.checkId,
    date: today(),
    promptVersion: PROMPT_VERSION,
    models: r.models,
    seconds: r.seconds,
    time: r.time,
    usage: r.usage,
    cost: r.cost,
    outline: s.split.outline,
    issues: r.issues.map(strip),
    sections: r.outcomes.map((o) => ({ sectionId: o.sectionId, attempts: o.attempts, error: o.error, log: o.log })),
    score: {
      totals: r.score.totals,
      answers: r.score.answers,
      issues: r.score.issues.map((c) => ({ index: c.index, kind: c.kind, answerId: c.answerId, issueId: c.issue.id })),
    },
  };
  await writeFile(`${base}.md`, md);
  await writeFile(`${base}.json`, JSON.stringify(json, null, 2) + "\n");
  return base;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function printSetInfo(s: LoadedSet): void {
  console.log(`\n■ ${s.name}: ${s.key.set}`);
  console.log(
    `  강의록 ${s.lecture.pages.length}쪽 (글자 못 읽는 쪽: ${s.lecture.unreadablePages.join(", ") || "없음"}) · 정리본 문단 ${s.paragraphCount}개 · 단원 ${s.split.sections.length}개`,
  );
  const empty = scoreRun(s.key, s.keywords, [], lectureInfo(s));
  for (const a of empty.answers) {
    const kw = s.keywords[a.id].length;
    console.log(`  ${a.id} p.${a.range.from}${a.range.to !== a.range.from ? `–${a.range.to}` : ""} 키워드 ${kw}개${answerWarnings(a)}`);
  }
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  let hadError = false;

  // 클라이언트는 실제 실행에서만 만든다 (--dry-run은 API 키도 보지 않는다)
  let client: ClaudeClient | null = null;

  for (const name of cli.sets) {
    let s: LoadedSet;
    try {
      s = await loadSet(name);
    } catch (e) {
      hadError = true;
      console.error(`\n✖ ${name}: ${describeError(e)}`);
      continue;
    }
    printSetInfo(s);
    if (cli.dryRun) continue;

    client ??= createAnthropicClaudeClient();
    const reports: RunReport[] = [];
    for (let run = 1; run <= cli.runs; run++) {
      const r = await runOnce(s, run, client);
      reports.push(r);
      const lines = detailLines(s, r);
      console.log(lines.map((l) => "  " + l).join("\n"));
      const base = await writeDetailReport(s, r, lines);
      await appendEvalMd([mdRow(r)]);
      console.log(`  보고서: ${base}.md / .json · 기록: docs/plans/eval.md`);
    }
    // R-E-83·84: 2번 이상일 때만 요약. 표 순서는 실행 행 → 요약 → 변동
    if (reports.length >= 2) {
      console.log(`\n  요약 (${s.name}, ${cli.runs}회, 최소–최대 (평균)):`);
      console.log(summaryLines(reports).map((l) => "    " + l).join("\n"));
      await appendEvalMd([mdSummaryRow(reports)]);
    }
    const flips = categoryFlips(reports.map((r) => r.score));
    if (flips) {
      console.log(`\n  category 변동 (${s.name}, ${cli.runs}회): ${flipLine(flips)}`);
      await appendEvalMd([mdFlipRow(s.name, [...new Set(reports.flatMap((r) => r.models))], flips)]);
    }
  }

  if (cli.dryRun) console.log("\n(--dry-run: API를 부르지 않았고 기록도 남기지 않았습니다)");
  if (hadError) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(`\n오류: ${describeError(e)}`);
  if (e instanceof ClaudeConfigError) console.error("설정 오류라 전체를 중단했습니다. ANTHROPIC_API_KEY, ANTHROPIC_MODEL을 확인하세요.");
  process.exit(1);
});
