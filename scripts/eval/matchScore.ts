// matches 평가 채점 (명세: docs/specs/matches.md 6절). 순수 함수만 둔다. 파일·네트워크를 쓰지 않는다.
import type { ConfidenceThresholds, MatchResult, MatchSection } from "../../shared/matches";
import type { PageRange } from "./score";

export type NoteText = { id: string; text: string };
export type MatchAnswer = { id: string; removedText: string };
export type Pairing = { paragraphId: string; answerId: string; via: "removedText" | "keywords" };

/** R-MV-11 비교 글자: NFKC → 소문자 → 공백 제거 */
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s/g, "");

// ---------------------------------------------------------------------------
// R-MV-10 지운 문단 (LCS)
// ---------------------------------------------------------------------------

export function findRemovedParagraphs(original: NoteText[], planted: NoteText[]): string[] {
  const a = original.map((p) => p.text.trim());
  const b = planted.map((p) => p.text.trim());
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const removed: number[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) removed.push(i++);
    else j++;
  }
  while (i < n) removed.push(i++);
  return removed.filter((k) => a[k].length > 0).map((k) => original[k].id);
}

// ---------------------------------------------------------------------------
// R-MV-11 짝짓기
// ---------------------------------------------------------------------------

export function pairRemoved(
  removed: NoteText[],
  answers: MatchAnswer[],
  keywords?: Record<string, string[]>,
): { pairs: Pairing[]; unpaired: string[] } {
  const ans = answers.map((a) => ({ id: a.id, text: norm(a.removedText) }));
  const kws = answers.map((a) => (keywords?.[a.id] ?? []).map(norm).filter((k) => k.length > 0));
  const pairs: Pairing[] = [];
  const unpaired: string[] = [];
  for (const r of removed) {
    const t = norm(r.text);
    if (!t) {
      unpaired.push(r.id);
      continue;
    }
    const byText = ans.find((a) => a.text.length > 0 && (a.text.includes(t) || t.includes(a.text)));
    if (byText) {
      pairs.push({ paragraphId: r.id, answerId: byText.id, via: "removedText" });
      continue;
    }
    let best = -1;
    let bestCount = 0;
    kws.forEach((list, k) => {
      const c = list.filter((w) => t.includes(w)).length;
      if (c > bestCount) {
        bestCount = c;
        best = k;
      }
    });
    if (best >= 0) pairs.push({ paragraphId: r.id, answerId: ans[best].id, via: "keywords" });
    else unpaired.push(r.id);
  }
  return { pairs, unpaired };
}

// ---------------------------------------------------------------------------
// R-MV-13 정답 단원
// ---------------------------------------------------------------------------

export function answerSections(pairs: Pairing[], sections: MatchSection[]): Record<string, string> {
  const where = new Map<string, number>();
  sections.forEach((s, k) => s.paragraphs.forEach((p) => where.set(p.id, k)));
  const counts = new Map<string, number[]>();
  for (const p of pairs) {
    const k = where.get(p.paragraphId);
    if (k === undefined) continue;
    let c = counts.get(p.answerId);
    if (!c) counts.set(p.answerId, (c = new Array<number>(sections.length).fill(0)));
    c[k]++;
  }
  const out: Record<string, string> = {};
  for (const [id, c] of counts) {
    let best = 0;
    for (let k = 1; k < c.length; k++) if (c[k] > c[best]) best = k;
    out[id] = sections[best].id;
  }
  return out;
}

// ---------------------------------------------------------------------------
// R-MV-20~23·35·36 지표
// ---------------------------------------------------------------------------

export type MatchEvalInput = {
  result: MatchResult;
  sections: MatchSection[];
  pairs: Pairing[];
  ranges: Record<string, PageRange>;
  usableParagraphIds: string[];
  pageCount: number;
};
export type MatchScore = {
  paragraphs: { paired: number; top1: number; top3: number; empty: number; top3Loose: number };
  answers: { withPairs: number; top3: number };
  confident: {
    pairedConfident: number;
    pairedHit: number;
    precision: number | null;
    usable: number;
    usableConfident: number;
    sectionAnswers: number;
    sectionConfident: number;
    sectionHit: number;
    sectionPrecision: number | null;
  };
  ranges: { answers: number; contained: number; overlapped: number; meanWidth: number | null; maxWidth: number | null; nullSections: number };
};

const inRange = (page: number, r: PageRange, slack = 0) => page >= r.from - slack && page <= r.to + slack;
const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

export function scoreMatches(input: MatchEvalInput): MatchScore {
  const { result, sections, pairs, ranges, usableParagraphIds, pageCount } = input;
  const linksOf = (id: string) => result.byParagraph[id] ?? [];

  // 지표 A·B·C①
  let top1 = 0, top3 = 0, empty = 0, top3Loose = 0, pairedConfident = 0, pairedHit = 0;
  const answerHit = new Map<string, boolean>();
  for (const p of pairs) {
    const r = ranges[p.answerId];
    const links = linksOf(p.paragraphId);
    if (!answerHit.has(p.answerId)) answerHit.set(p.answerId, false);
    if (links.length === 0) empty++;
    if (!r) continue;
    const first = links[0];
    if (first && inRange(first.page, r)) top1++;
    const hit3 = links.slice(0, 3).some((l) => inRange(l.page, r));
    if (hit3) {
      top3++;
      answerHit.set(p.answerId, true);
    }
    if (links.slice(0, 3).some((l) => inRange(l.page, r, 1))) top3Loose++;
    if (first?.confident) {
      pairedConfident++;
      if (inRange(first.page, r)) pairedHit++;
    }
  }

  // 지표 C②
  const usableConfident = usableParagraphIds.filter((id) => linksOf(id)[0]?.confident === true).length;

  // 지표 C③·D
  const secOf = answerSections(pairs, sections);
  const sectionById = new Map(result.bySection.map((s) => [s.sectionId, s]));
  let sectionAnswers = 0, sectionConfident = 0, sectionHit = 0, contained = 0, overlapped = 0;
  for (const [answerId, sectionId] of Object.entries(secOf)) {
    const r = ranges[answerId];
    const sm = sectionById.get(sectionId);
    sectionAnswers++;
    if (!r) continue;
    const first = sm?.pages[0];
    if (first?.confident) {
      sectionConfident++;
      if (inRange(first.page, r)) sectionHit++;
    }
    const range = sm?.range;
    if (range && r.from >= range.from && r.to <= range.to) contained++;
    if (range && r.from <= range.to && r.to >= range.from) overlapped++;
  }
  const widths = result.bySection.filter((s) => s.range).map((s) => (s.range!.to - s.range!.from + 1) / pageCount);

  return {
    paragraphs: { paired: pairs.length, top1, top3, empty, top3Loose },
    answers: { withPairs: answerHit.size, top3: [...answerHit.values()].filter(Boolean).length },
    confident: {
      pairedConfident,
      pairedHit,
      precision: ratio(pairedHit, pairedConfident),
      usable: usableParagraphIds.length,
      usableConfident,
      sectionAnswers,
      sectionConfident,
      sectionHit,
      sectionPrecision: ratio(sectionHit, sectionConfident),
    },
    ranges: {
      answers: sectionAnswers,
      contained,
      overlapped,
      meanWidth: widths.length ? widths.reduce((a, b) => a + b, 0) / widths.length : null,
      maxWidth: widths.length ? Math.max(...widths) : null,
      nullSections: result.bySection.filter((s) => s.range === null).length,
    },
  };
}

/** R-MV-24 */
export function weakPageScore(result: MatchResult, ranges: Record<string, PageRange>): { weakPages: number; answersHit: number } {
  const weak = result.weakPages.map((w) => w.page);
  const answersHit = Object.values(ranges).filter((r) => weak.some((p) => inRange(p, r))).length;
  return { weakPages: weak.length, answersHit };
}

// ---------------------------------------------------------------------------
// R-MV-30·37 기준 고르기
// ---------------------------------------------------------------------------

export const MIN_CONFIDENT_SAMPLE = 10;

const round2 = (x: number) => Math.round(x * 100) / 100;

export function confidenceGrid(): ConfidenceThresholds[] {
  const out: ConfidenceThresholds[] = [];
  for (let i = 1; i <= 12; i++) for (let j = 0; j <= 10; j++) out.push({ minScore: round2(i * 0.05), minMargin: round2(j * 0.05) });
  return out;
}

export type TuneRow = { thresholds: ConfidenceThresholds; confident: number; hits: number };
export type TuneChoice = {
  thresholds: ConfidenceThresholds | null;
  confident: number;
  hits: number;
  precision: number | null;
  sampleShort: boolean;
};

export function pickConfidence(rows: TuneRow[], targetPrecision: number): TuneChoice {
  const ok = rows.filter((r) => r.confident > 0 && r.hits / r.confident >= targetPrecision);
  ok.sort(
    (a, b) =>
      b.confident - a.confident ||
      b.thresholds.minScore - a.thresholds.minScore ||
      b.thresholds.minMargin - a.thresholds.minMargin,
  );
  const best = ok[0];
  if (!best) return { thresholds: null, confident: 0, hits: 0, precision: null, sampleShort: true };
  return {
    thresholds: { ...best.thresholds },
    confident: best.confident,
    hits: best.hits,
    precision: best.hits / best.confident,
    sampleShort: best.confident < MIN_CONFIDENT_SAMPLE,
  };
}
