// matches(정리본 문단 ↔ 강의록 쪽 연결) 평가. 명세: docs/specs/matches.md 6절
// 실행: npx tsx scripts/eval-matches.ts --set <set|all> [--tune] [--target 0.8]
// API를 부르지 않는다. 출력과 docs 기록에는 숫자·세트 이름·버전·상수만 쓴다 (R-MV-01·02).
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { extractLecturePages, extractNoteParagraphs, type FileLike } from "../shared/extractPages.node";
import {
  computeMatches,
  CONTEXT_WINDOW,
  isUsable,
  LINK_MIN_SCORE,
  LINK_REL_MIN,
  MATCHES_VERSION,
  RANGE_MASS,
  type ConfidenceThresholds,
  type MatchPage,
  type MatchSection,
} from "../shared/matches";
import { splitSections } from "../shared/sections";
import {
  confidenceGrid,
  findRemovedParagraphs,
  pairRemoved,
  pickConfidence,
  scoreMatches,
  weakPageScore,
  type MatchScore,
  type Pairing,
  type TuneChoice,
  type TuneRow,
} from "./eval/matchScore";
import { parsePageRange, type PageRange } from "./eval/score";

const ROOT = process.cwd();
const TESTSETS_DIR = resolve(ROOT, "uploads/testsets");
const REPORT_DIR = resolve(ROOT, "uploads/eval");
const EVAL_MD = resolve(ROOT, "docs/plans/matches-eval.md");
const EVAL_MARK = "<!-- eval-rows -->";
const TUNE_MARK = "<!-- tune-rows -->";

class SetError extends Error {}

// ---------------------------------------------------------------------------
// 세트 읽기 (R-MV-04·10~13)
// ---------------------------------------------------------------------------

type KeyAnswer = { id: string; sourcePage: string; removedText: string };
type LoadedSet = {
  name: string;
  pages: MatchPage[];
  sections: MatchSection[];
  plantedSections: MatchSection[];
  removedCount: number;
  pairs: Pairing[];
  unpaired: number;
  ranges: Record<string, PageRange>;
  usableIds: string[];
};

async function fileLike(path: string, name: string): Promise<FileLike> {
  const buf = await readFile(path);
  return { name, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
}

const toMatchSections = (paras: Awaited<ReturnType<typeof extractNoteParagraphs>>): MatchSection[] =>
  splitSections(paras).sections.map((s) => ({ id: s.id, paragraphs: s.paragraphs.map(({ id, text }) => ({ id, text })) }));

async function loadSet(name: string): Promise<LoadedSet> {
  const dir = join(TESTSETS_DIR, name);
  if (!existsSync(dir)) throw new SetError(`${name}: 세트 폴더가 없습니다`);
  const entries = await readdir(dir);
  const pdfs = entries.filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (pdfs.length !== 1) throw new SetError(`${name}: 강의록 PDF가 정확히 하나여야 합니다 (지금 ${pdfs.length}개)`);
  for (const f of ["original.docx", "planted.docx", "key.json"]) {
    if (!entries.includes(f)) throw new SetError(`${name}: ${f}가 없습니다`);
  }

  const lecture = await extractLecturePages(await fileLike(join(dir, pdfs[0]), pdfs[0]));
  const original = await extractNoteParagraphs(await fileLike(join(dir, "original.docx"), "original.docx"));
  const planted = await extractNoteParagraphs(await fileLike(join(dir, "planted.docx"), "planted.docx"));

  let answers: KeyAnswer[];
  try {
    const key = JSON.parse(await readFile(join(dir, "key.json"), "utf8")) as { answers?: KeyAnswer[] };
    answers = Array.isArray(key.answers) ? key.answers : [];
  } catch {
    throw new SetError(`${name}: key.json을 읽을 수 없습니다`);
  }
  if (answers.length === 0) throw new SetError(`${name}: key.json의 answers가 비었습니다`);
  let keywords: Record<string, string[]> | undefined;
  if (entries.includes("keywords.json")) {
    try {
      keywords = JSON.parse(await readFile(join(dir, "keywords.json"), "utf8")) as Record<string, string[]>;
    } catch {
      throw new SetError(`${name}: keywords.json을 읽을 수 없습니다`);
    }
  }

  const ranges: Record<string, PageRange> = {};
  for (const a of answers) {
    try {
      ranges[a.id] = parsePageRange(a.sourcePage);
    } catch {
      throw new SetError(`${name}: ${a.id}의 쪽 범위를 해석할 수 없습니다`);
    }
  }

  const removedIds = findRemovedParagraphs(original, planted);
  const byId = new Map(original.map((p) => [p.id, p]));
  const removed = removedIds.map((id) => ({ id, text: byId.get(id)!.text }));
  const { pairs, unpaired } = pairRemoved(
    removed,
    answers.map((a) => ({ id: a.id, removedText: typeof a.removedText === "string" ? a.removedText : "" })),
    keywords,
  );

  return {
    name,
    pages: lecture.pages,
    sections: toMatchSections(original),
    plantedSections: toMatchSections(planted),
    removedCount: removedIds.length,
    pairs,
    unpaired: unpaired.length,
    ranges,
    usableIds: original.filter((p) => isUsable(p.text)).map((p) => p.id),
  };
}

const scoreOf = (s: LoadedSet, th?: { confidence: ConfidenceThresholds; sectionConfidence: ConfidenceThresholds }) => {
  const result = computeMatches(s.sections, s.pages, th);
  return {
    result,
    score: scoreMatches({
      result,
      sections: s.sections,
      pairs: s.pairs,
      ranges: s.ranges,
      usableParagraphIds: s.usableIds,
      pageCount: s.pages.length,
    }),
  };
};

// ---------------------------------------------------------------------------
// 출력 형식 (숫자만)
// ---------------------------------------------------------------------------

const pct = (a: number, b: number) => (b === 0 ? "–" : `${((100 * a) / b).toFixed(0)}%`);
const frac = (a: number, b: number) => `${a}/${b}`;
const f3 = (x: number | null) => (x === null ? "–" : x.toFixed(3));
const thText = (t: ConfidenceThresholds | null) => (t ? `${t.minScore.toFixed(2)}/${t.minMargin.toFixed(2)}` : "없음(1/1 유지)");
const today = () => new Date().toISOString().slice(0, 10);

function evalRow(s: LoadedSet, sc: MatchScore, weak: { weakPages: number; answersHit: number }): string {
  const a = sc.paragraphs;
  const c = sc.confident;
  const d = sc.ranges;
  const answers = Object.keys(s.ranges).length;
  return [
    today(),
    MATCHES_VERSION,
    s.name,
    s.pages.length,
    s.sections.length,
    `${s.removedCount}/${s.pairs.length}/${s.unpaired}`,
    frac(a.top1, a.paired),
    frac(a.top3, a.paired),
    frac(a.top3Loose, a.paired),
    a.empty,
    frac(sc.answers.top3, sc.answers.withPairs),
    `${c.pairedHit}/${c.pairedConfident}`,
    `${c.usableConfident}/${c.usable} (${pct(c.usableConfident, c.usable)})`,
    `${c.sectionHit}/${c.sectionConfident}`,
    frac(d.contained, d.answers),
    frac(d.overlapped, d.answers),
    f3(d.meanWidth),
    f3(d.maxWidth),
    d.nullSections,
    `${weak.weakPages}쪽 · ${frac(weak.answersHit, answers)}`,
  ].join(" | ");
}

async function appendRow(mark: string, row: string): Promise<void> {
  const md = await readFile(EVAL_MD, "utf8");
  if (!md.includes(mark)) throw new Error(`${EVAL_MD}에 ${mark} 표시가 없습니다`);
  await writeFile(EVAL_MD, md.replace(mark, `| ${row} |\n${mark}`));
}

async function writeReport(s: LoadedSet, label: string, body: unknown): Promise<string> {
  await mkdir(REPORT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const path = join(REPORT_DIR, `${stamp}-${s.name}-${label}.json`);
  await writeFile(path, JSON.stringify(body, null, 2));
  return path;
}

// ---------------------------------------------------------------------------
// 평가 실행 (R-MV-20~25)
// ---------------------------------------------------------------------------

async function runEval(sets: LoadedSet[]): Promise<void> {
  for (const s of sets) {
    const { result, score } = scoreOf(s);
    const weak = weakPageScore(computeMatches(s.plantedSections, s.pages), s.ranges);
    const a = score.paragraphs;
    const d = score.ranges;
    console.log(
      `[${s.name}] 쪽 ${s.pages.length} · 단원 ${s.sections.length} · 지운/짝/짝없음 ${s.removedCount}/${s.pairs.length}/${s.unpaired}\n` +
        `  A 문단: 1위 ${frac(a.top1, a.paired)} · 상위3 ${frac(a.top3, a.paired)} · 상위3(±1) ${frac(a.top3Loose, a.paired)} · 빈 연결 ${a.empty}\n` +
        `  B 정답 단위 상위3: ${frac(score.answers.top3, score.answers.withPairs)}\n` +
        `  C confident: 1위 ${score.confident.pairedHit}/${score.confident.pairedConfident} · 칩 ${score.confident.usableConfident}/${score.confident.usable} · 단원 ${score.confident.sectionHit}/${score.confident.sectionConfident}\n` +
        `  D range: 포함 ${frac(d.contained, d.answers)} · 겹침 ${frac(d.overlapped, d.answers)} · 폭 평균 ${f3(d.meanWidth)} · 최대 ${f3(d.maxWidth)} · null 단원 ${d.nullSections}\n` +
        `  E weak(planted): 쪽 ${weak.weakPages} · 정답 포함 ${frac(weak.answersHit, Object.keys(s.ranges).length)}`,
    );
    await appendRow(EVAL_MARK, evalRow(s, score, weak));
    // R-MV-03: id·쪽·점수만
    const paired = new Set(s.pairs.map((p) => p.paragraphId));
    await writeReport(s, "matches", {
      set: s.name,
      version: MATCHES_VERSION,
      constants: { CONTEXT_WINDOW, LINK_MIN_SCORE, LINK_REL_MIN, RANGE_MASS },
      pairs: s.pairs,
      ranges: s.ranges,
      byParagraph: Object.fromEntries(Object.entries(result.byParagraph).filter(([id]) => paired.has(id))),
      bySection: result.bySection,
      weakPages: result.weakPages,
      score,
      weak,
    });
  }
}

// ---------------------------------------------------------------------------
// 기준 고르기 (R-MV-30~34)
// ---------------------------------------------------------------------------

type SetRows = { para: TuneRow[]; sec: TuneRow[]; chips: Map<string, { usable: number; confident: number }> };
const key = (t: ConfidenceThresholds) => `${t.minScore}/${t.minMargin}`;

function tuneRows(s: LoadedSet): SetRows {
  const para: TuneRow[] = [];
  const sec: TuneRow[] = [];
  const chips = new Map<string, { usable: number; confident: number }>();
  for (const th of confidenceGrid()) {
    const { score } = scoreOf(s, { confidence: th, sectionConfidence: th });
    const c = score.confident;
    para.push({ thresholds: th, confident: c.pairedConfident, hits: c.pairedHit });
    sec.push({ thresholds: th, confident: c.sectionConfident, hits: c.sectionHit });
    chips.set(key(th), { usable: c.usable, confident: c.usableConfident });
  }
  return { para, sec, chips };
}

function sumRows(list: TuneRow[][]): TuneRow[] {
  return list[0].map((r, i) => ({
    thresholds: r.thresholds,
    confident: list.reduce((a, rows) => a + rows[i].confident, 0),
    hits: list.reduce((a, rows) => a + rows[i].hits, 0),
  }));
}

const lookup = (rows: TuneRow[], t: ConfidenceThresholds | null) => (t ? rows.find((r) => key(r.thresholds) === key(t)) ?? null : null);
const choiceText = (c: TuneChoice) =>
  `${thText(c.thresholds)} · 정밀도 ${c.precision === null ? "–" : c.precision.toFixed(3)} (${c.hits}/${c.confident})${c.sampleShort ? " · 표본 부족" : ""}`;

async function runTune(sets: LoadedSet[], target: number): Promise<void> {
  const rows = new Map(sets.map((s) => [s.name, tuneRows(s)]));
  for (const kind of ["para", "sec"] as const) {
    const label = kind === "para" ? "문단" : "단원";
    const all = pickConfidence(sumRows(sets.map((s) => rows.get(s.name)![kind])), target);
    console.log(`[tune ${label}] 목표 ${target} · 전체: ${choiceText(all)}`);
    const cross: string[] = [];
    for (const s of sets) {
      const own = pickConfidence(rows.get(s.name)![kind], target);
      const parts = [`${s.name}로 고름: ${choiceText(own)}`];
      for (const o of sets) {
        if (o.name === s.name) continue;
        const r = lookup(rows.get(o.name)![kind], own.thresholds);
        const txt = r ? `${r.hits}/${r.confident}${r.confident < 10 ? " 표본 부족" : ""}` : "–";
        parts.push(`→ ${o.name} ${txt}`);
        cross.push(`${s.name}→${o.name} ${txt}`);
      }
      console.log(`  ${parts.join(" ")}`);
    }
    const chipText = sets
      .map((s) => {
        const ch = all.thresholds ? rows.get(s.name)!.chips.get(key(all.thresholds)) : undefined;
        return ch ? `${s.name} ${ch.confident}/${ch.usable} (${pct(ch.confident, ch.usable)})` : `${s.name} –`;
      })
      .join(", ");
    if (kind === "para") console.log(`  칩 비율(전체 기준값): ${chipText}`);
    await appendRow(
      TUNE_MARK,
      [
        today(),
        MATCHES_VERSION,
        sets.map((s) => s.name).join("+"),
        label,
        target,
        thText(all.thresholds),
        all.precision === null ? "–" : all.precision.toFixed(3),
        `${all.hits}/${all.confident}`,
        all.sampleShort ? "표본 부족" : "",
        cross.join(", ") || "–",
        kind === "para" ? chipText : "–",
      ].join(" | "),
    );
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      set: { type: "string", default: "all" },
      tune: { type: "boolean", default: false },
      target: { type: "string", default: "0.8" },
    },
  });
  const target = Number(values.target);
  if (!(target > 0 && target <= 1)) {
    console.error("--target은 0보다 크고 1 이하여야 합니다");
    return 2;
  }
  const names =
    values.set === "all" || values.tune
      ? (await readdir(TESTSETS_DIR, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort()
      : [values.set!];

  const sets: LoadedSet[] = [];
  let failed = 0;
  for (const name of names) {
    try {
      sets.push(await loadSet(name));
    } catch (e) {
      failed++;
      console.error(e instanceof SetError ? e.message : `${name}: 읽기 실패 (${e instanceof Error ? e.name : typeof e})`);
    }
  }
  if (sets.length === 0) return 1;
  if (values.tune) await runTune(sets, target);
  else await runEval(sets);
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
