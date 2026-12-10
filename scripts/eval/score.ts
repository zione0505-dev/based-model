// 테스트 세트 채점. 명세: docs/specs/eval-testsets.md 3·4절 (4.7~4.10절 포함)
// 순수 함수만 둔다. 파일·네트워크를 쓰지 않는다.

import type { ClaudeUsage } from "../../lib/checker/claudeClient";
import type { Category, Issue } from "../../shared/types";

export class EvalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalInputError";
  }
}

export type PageRange = { from: number; to: number };

/** key.json의 정답 하나. 그 밖의 필드는 읽지 않는다 */
export type AnswerKey = {
  id: string;
  concept: string;
  heading: string;
  sourcePage: string;
  category: Category;
};

export type KeyFile = { set: string; note?: string; answers: AnswerKey[] };

/** keywords.json: 정답 id → 키워드 */
export type Keywords = Record<string, string[]>;

export type LectureInfo = { pageCount: number; unreadablePages: readonly number[] };

/** R-E-10~13 */
export type IssueKind = "matched" | "candidate" | "pageMismatch" | "falsePositive";

export type ClassifiedIssue = {
  /** issues 배열 위치 */
  index: number;
  issue: Issue;
  kind: IssueKind;
  /** falsePositive면 null */
  answerId: string | null;
};

export type AnswerScore = {
  id: string;
  range: PageRange;
  found: boolean;
  /** R-E-60 */
  conceptFound: boolean;
  categoryMatch: boolean;
  /** "정답 일치(k)" 지적의 issues 위치, 오름차순 */
  matchedIndices: number[];
  duplicates: number;
  representativeCategory: Category | null;
  unreadablePages: number[];
  pagesOutOfLecture: number[];
};

export type RunTotals = {
  answers: number;
  found: number;
  /** R-E-61 */
  conceptFound: number;
  categoryMatched: number;
  /** categoryMatched / found. found가 0이면 null */
  categoryAgreement: number | null;
  matched: number;
  candidates: number;
  pageMismatches: number;
  falsePositives: number;
  /** R-E-65: 틀린 지적 후보(R-E-13)의 category별 수 */
  extraIssues: Record<Category, number>;
  duplicates: number;
};

export type RunScore = { answers: AnswerScore[]; issues: ClassifiedIssue[]; totals: RunTotals };

/** R-E-70: 쪽수와 상관없는 고정 기준(초) */
export const TIME_LIMIT_SECONDS = 120 as const;
export type TimeCheck = { seconds: number; pageCount: number; limitSeconds: number; overLimit: boolean };

/** R-E-80 */
export type RunStat = { min: number; max: number; mean: number; n: number };

export type FlipStat = { compared: number; changed: number; rate: number | null };
export type CategoryFlips = { answers: FlipStat; others: FlipStat; total: FlipStat };

export type Price = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type CostEntry = { model: string; usage: ClaudeUsage };

/** 달러 / 100만 토큰, 대략 (R-E-51) */
export const PRICES: Readonly<Record<string, Price>> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

const CATEGORIES: readonly Category[] = ["essential", "supplement", "optional"];

/** 3절 정규화에서 지우는 문자: 공백과 문장부호. 기호(\p{S})는 남긴다 */
const STRIP = /[\s\p{P}]/gu;

/** 3절 쪽 범위: p.N 또는 p.N–M (구분자 – - — ~) */
const PAGE_RANGE = /^\s*(?:p\s*\.?\s*)?(\d+)\s*(?:[–\-—~]\s*(\d+)\s*)?$/i;

/** 3절 텍스트 정규화 */
export function normalizeText(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(STRIP, "");
}

/** 3절 쪽 범위. 실패하면 EvalInputError (R-E-02) */
export function parsePageRange(s: string): PageRange {
  const m = PAGE_RANGE.exec(s);
  if (!m) throw new EvalInputError(`쪽 범위를 해석할 수 없습니다: ${JSON.stringify(s)}`);
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (from < 1 || from > to) throw new EvalInputError(`쪽 범위가 잘못되었습니다: ${JSON.stringify(s)}`);
  return { from, to };
}

/** R-E-01~03 */
export function validateEvalInput(key: KeyFile, keywords: Keywords): void {
  const answers = key?.answers;
  if (!Array.isArray(answers) || answers.length === 0) throw new EvalInputError("key.json의 answers가 비었습니다.");
  const ids = new Set<string>();
  for (const a of answers) {
    if (ids.has(a.id)) throw new EvalInputError(`정답 id가 중복됩니다: ${a.id}`);
    ids.add(a.id);
    if (!CATEGORIES.includes(a.category)) throw new EvalInputError(`정답 ${a.id}의 category가 잘못되었습니다.`);
    parsePageRange(a.sourcePage);
  }
  const kwIds = Object.keys(keywords ?? {});
  if (kwIds.length !== ids.size || kwIds.some((id) => !ids.has(id))) {
    throw new EvalInputError("keywords.json의 키가 정답 id와 다릅니다.");
  }
  for (const id of kwIds) {
    const list = keywords[id];
    if (!Array.isArray(list) || list.length === 0) throw new EvalInputError(`정답 ${id}의 키워드가 비었습니다.`);
    for (const k of list) {
      if (typeof k !== "string" || normalizeText(k) === "") {
        throw new EvalInputError(`정답 ${id}에 정규화하면 빈 키워드가 있습니다.`);
      }
    }
  }
}

type PreparedAnswer = { key: AnswerKey; range: PageRange; keywords: string[] };

function pageIn(r: PageRange, page: number): boolean {
  return r.from <= page && page <= r.to;
}

function keywordIn(a: PreparedAnswer, texts: readonly string[]): boolean {
  return a.keywords.some((k) => texts.some((t) => t.includes(k)));
}

/** R-E-10~13: 처음 맞는 분류 하나 */
function classify(issue: Issue, prepared: readonly PreparedAnswer[]): { kind: IssueKind; answerId: string | null } {
  const texts = [normalizeText(issue.concept ?? ""), normalizeText(issue.suggestedText ?? "")];
  const page = (a: PreparedAnswer) => pageIn(a.range, issue.sourcePage);
  const kw = (a: PreparedAnswer) => keywordIn(a, texts);
  const both = prepared.find((a) => page(a) && kw(a));
  if (both) return { kind: "matched", answerId: both.key.id };
  const onlyPage = prepared.find(page);
  if (onlyPage) return { kind: "candidate", answerId: onlyPage.key.id };
  const onlyKw = prepared.find(kw);
  if (onlyKw) return { kind: "pageMismatch", answerId: onlyKw.key.id };
  return { kind: "falsePositive", answerId: null };
}

function pagesOf(r: PageRange): number[] {
  const out: number[] = [];
  for (let p = r.from; p <= r.to; p++) out.push(p);
  return out;
}

/** R-E-65: 틀린 지적 후보(R-E-13)만 category별로. 세 키는 항상 있다 */
function countExtraIssues(classified: readonly ClassifiedIssue[]): Record<Category, number> {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;
  for (const c of classified) if (c.kind === "falsePositive") out[c.issue.category]++;
  return out;
}

/** 4.2~4.4절. 먼저 validateEvalInput을 거친다 */
export function scoreRun(
  key: KeyFile,
  keywords: Keywords,
  issues: readonly Issue[],
  lecture: LectureInfo,
): RunScore {
  validateEvalInput(key, keywords);
  const prepared: PreparedAnswer[] = key.answers.map((a) => ({
    key: a,
    range: parsePageRange(a.sourcePage),
    keywords: keywords[a.id].map(normalizeText),
  }));

  const classified: ClassifiedIssue[] = issues.map((issue, index) => ({ index, issue, ...classify(issue, prepared) }));

  const unreadable = new Set(lecture.unreadablePages);
  const answers: AnswerScore[] = prepared.map(({ key: a, range }) => {
    const matched = classified.filter((c) => c.kind === "matched" && c.answerId === a.id);
    const found = matched.length > 0;
    // R-E-60: 정답 일치 또는 쪽 불일치. 찾음 후보는 넣지 않는다 (R-E-62)
    const conceptFound = found || classified.some((c) => c.kind === "pageMismatch" && c.answerId === a.id);
    const pages = pagesOf(range);
    return {
      id: a.id,
      range,
      found,
      conceptFound,
      categoryMatch: matched.some((c) => c.issue.category === a.category), // R-E-21
      matchedIndices: matched.map((c) => c.index),
      duplicates: found ? matched.length - 1 : 0, // R-E-22
      representativeCategory: found ? matched[0].issue.category : null, // R-E-23
      unreadablePages: pages.filter((p) => unreadable.has(p)), // R-E-24
      pagesOutOfLecture: pages.filter((p) => p > lecture.pageCount), // R-E-25
    };
  });

  const count = (k: IssueKind) => classified.filter((c) => c.kind === k).length;
  const found = answers.filter((a) => a.found).length;
  const categoryMatched = answers.filter((a) => a.found && a.categoryMatch).length;
  const totals: RunTotals = {
    answers: answers.length,
    found,
    conceptFound: answers.filter((a) => a.conceptFound).length, // R-E-61
    categoryMatched,
    categoryAgreement: found === 0 ? null : categoryMatched / found,
    matched: count("matched"),
    candidates: count("candidate"),
    pageMismatches: count("pageMismatch"),
    falsePositives: count("falsePositive"),
    extraIssues: countExtraIssues(classified), // R-E-65
    duplicates: answers.reduce((n, a) => n + a.duplicates, 0),
  };
  return { answers, issues: classified, totals };
}

function flipStat(groups: Iterable<Category[]>): FlipStat {
  let compared = 0;
  let changed = 0;
  for (const cats of groups) {
    if (cats.length < 2) continue;
    compared++;
    if (cats.some((c) => c !== cats[0])) changed++;
  }
  return { compared, changed, rate: compared === 0 ? null : changed / compared };
}

/** 4.5절. 실행이 2번 미만이면 null (R-E-43) */
export function categoryFlips(runs: readonly RunScore[]): CategoryFlips | null {
  if (runs.length < 2) return null;

  // R-E-40: 정답 단위
  const byAnswer = new Map<string, Category[]>();
  for (const run of runs) {
    for (const a of run.answers) {
      if (a.representativeCategory === null) continue;
      const list = byAnswer.get(a.id) ?? [];
      list.push(a.representativeCategory);
      byAnswer.set(a.id, list);
    }
  }

  // R-E-41: 그 밖의 지적 단위 (sourcePage, 정규화 concept). 한 실행 안에서는 앞의 것
  const byKey = new Map<string, Category[]>();
  for (const run of runs) {
    const seen = new Set<string>();
    for (const c of run.issues) {
      if (c.kind === "matched") continue;
      const norm = normalizeText(c.issue.concept ?? "");
      if (norm === "") continue;
      const k = `${c.issue.sourcePage}\u0000${norm}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const list = byKey.get(k) ?? [];
      list.push(c.issue.category);
      byKey.set(k, list);
    }
  }

  const answers = flipStat(byAnswer.values());
  const others = flipStat(byKey.values());
  const compared = answers.compared + others.compared;
  const changed = answers.changed + others.changed;
  return { answers, others, total: { compared, changed, rate: compared === 0 ? null : changed / compared } }; // R-E-42
}

export function sumUsage(usages: readonly ClaudeUsage[]): ClaudeUsage {
  const out: ClaudeUsage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };
  for (const u of usages) {
    out.inputTokens += u.inputTokens;
    out.outputTokens += u.outputTokens;
    out.cacheCreationInputTokens += u.cacheCreationInputTokens;
    out.cacheReadInputTokens += u.cacheReadInputTokens;
  }
  return out;
}

/** 4.6절. 단가표에 없는 모델이 하나라도 있으면 null (R-E-52) */
export function estimateCost(entries: readonly CostEntry[]): number | null {
  let total = 0;
  for (const { model, usage } of entries) {
    const p = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
    if (!p) return null;
    total +=
      (usage.inputTokens * p.input +
        usage.outputTokens * p.output +
        usage.cacheCreationInputTokens * p.cacheWrite +
        usage.cacheReadInputTokens * p.cacheRead) /
      1_000_000;
  }
  return total;
}

/** 4.9절 (R-E-70~72) */
export function timeCheck(seconds: number, pageCount: number): TimeCheck {
  return { seconds, pageCount, limitSeconds: TIME_LIMIT_SECONDS, overLimit: seconds > TIME_LIMIT_SECONDS };
}

/** 4.10절. null은 빼고 계산, 남는 값이 없으면 null (R-E-80~82) */
export function summarizeRuns(values: readonly (number | null)[]): RunStat | null {
  const xs = values.filter((v): v is number => v !== null);
  if (xs.length === 0) return null;
  const sum = xs.reduce((a, b) => a + b, 0);
  return { min: Math.min(...xs), max: Math.max(...xs), mean: sum / xs.length, n: xs.length };
}

/** 4.12절 R-E-106. 정답별 여러 실행의 찾음·개념 맞음 횟수 */
export type AnswerTally = { id: string; runs: number; found: number; conceptFound: number };

/** 4.12절 R-E-106. 정답 순서는 첫 실행의 answers 순서. 인자를 바꾸지 않는다 */
export function answerTallies(runs: readonly RunScore[]): AnswerTally[] {
  if (runs.length === 0) return [];
  return runs[0].answers.map(({ id }) => {
    const scores = runs.map((r) => r.answers.find((a) => a.id === id));
    return {
      id,
      runs: runs.length,
      found: scores.filter((a) => a?.found).length,
      conceptFound: scores.filter((a) => a?.conceptFound).length,
    };
  });
}
