// 정리본 목차 나누기. 명세: docs/specs/sections.md
// isHeadingLine은 정리본 PDF 줄 나누기(shared/extractPages.ts R-E-48)도 쓴다.
// 브라우저(app/check)가 목차마다 /api/check를 호출할 때 쓴다. 브라우저·Node 공용 순수 함수. (R-S-09)

import type { OutlinedParagraph } from "./paragraphs";

/** 서버 제한: 한 검사에서 목차는 최대 30개 (R-S-06) */
export const MAX_SECTIONS = 30;

export type Section = { id: string; title: string; paragraphs: OutlinedParagraph[] };

export type SplitSectionsResult = {
  outline: { id: string; title: string }[];
  sections: Section[];
};

/** 머리말·하위 목차 앞부분을 따로 둘지 정하는 기준 (R-S-31, R-S-43) */
const PREFACE_MIN = 200;
/** 이보다 긴 목차는 한 단계 더 나눈다 (R-S-40). 제목이 없을 때 분량 나누기 기준도 같다 (R-S-26·35) */
const LONG_SECTION = 8000;
/** 분량 나누기 목표 글자 수 (R-S-35) */
const LENGTH_SPLIT_TARGET = 6000;
/** 번호 패턴 후보 첫 줄 최대 길이 (R-S-23 (a)) */
const CANDIDATE_MAX = 40;
const TITLE_MAX = 100;
const PREFACE_TITLE = "머리말";
const NO_TITLE = "(제목 없음)";

// ---------------------------------------------------------------------------
// 글자 수와 제목 문자열
// ---------------------------------------------------------------------------

/** 코드 포인트 수 */
function cpLength(s: string): number {
  let n = 0;
  for (const _ of s) n++; // eslint-disable-line @typescript-eslint/no-unused-vars
  return n;
}

function totalLength(ps: readonly OutlinedParagraph[]): number {
  let n = 0;
  for (const p of ps) n += cpLength(p.text);
  return n;
}

/** 앞 공백을 지운 뒤 첫 \n 앞까지 */
function firstLine(text: string): string {
  const t = text.replace(/^\s+/, "");
  const i = t.indexOf("\n");
  return i < 0 ? t : t.slice(0, i);
}

/** 100자 제한: 넘으면 앞 99자 + … */
function capTitle(s: string): string {
  const cps = [...s];
  return cps.length > TITLE_MAX ? cps.slice(0, TITLE_MAX - 1).join("") + "…" : s;
}

/** 제목 문자열 정리 (3절) */
function cleanTitle(s: string): string {
  return capTitle(s.replace(/\s+/g, " ").trim());
}

function headingTitle(p: OutlinedParagraph): string {
  return cleanTitle(firstLine(p.text));
}

// ---------------------------------------------------------------------------
// 번호 패턴 (6절)
// ---------------------------------------------------------------------------

const UNICODE_ROMAN = "ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ";
const HANGUL_ORDER = "가나다라마바사아자차카타파하";

function romanValue(s: string): number | null {
  const u = UNICODE_ROMAN.indexOf(s);
  if (u >= 0 && s.length === 1) return u + 1;
  // 1~39의 표준 표기만 인정
  if (!/^X{0,3}(IX|IV|V?I{0,3})$/.test(s) || s === "") return null;
  const vals: Record<string, number> = { I: 1, V: 5, X: 10 };
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const v = vals[s[i]];
    const next = i + 1 < s.length ? vals[s[i + 1]] : 0;
    n += v < next ? -v : v;
  }
  return n;
}

type Family = { rank: number; re: RegExp; value: (m: RegExpExecArray) => number | null };

// 구분 기호가 있는 군은 기호 바로 뒤가 숫자가 아니어야 한다 (공백은 없어도 됨)
// 아라비아 숫자는 구분 기호로 두 군을 나눈다: 1.(중제목) 순위 2, 1)(소제목) 순위 4. 배열은 순위 순서 (R-S-23)
const FAMILIES: Family[] = [
  { rank: 0, re: /^제\s*(\d+)\s*(장|편|부)(?=\s|$)/, value: (m) => Number(m[1]) },
  { rank: 1, re: /^([Ⅰ-Ⅻ]|[IVX]+)\s*[.)](?![0-9])/, value: (m) => romanValue(m[1]) },
  { rank: 2, re: /^(\d{1,3})\s*\.(?![0-9])/, value: (m) => Number(m[1]) },
  { rank: 3, re: /^([가나다라마바사아자차카타파하])\s*[.)](?![0-9])/, value: (m) => HANGUL_ORDER.indexOf(m[1]) + 1 },
  { rank: 4, re: /^(\d{1,3})\s*\)(?![0-9])/, value: (m) => Number(m[1]) },
];

const SENTENCE_END = new Set([".", "?", "!", "。", "…"]);
/** R-S-23 (c): 표를 글자로 옮긴 줄 */
const TABLE_BAR = /[|｜]/;

type Candidate = { index: number; rank: number; n: number };

/** R-S-23: 후보 판정. 아니면 null */
function candidateOf(p: OutlinedParagraph, index: number): Candidate | null {
  if (p.isEmpty) return null;
  const line = firstLine(p.text);
  if (TABLE_BAR.test(line)) return null; // (c)
  for (const f of FAMILIES) {
    const m = f.re.exec(line);
    if (!m) continue;
    // 표에서 가장 먼저 맞는 군 하나만 본다
    const n = f.value(m);
    if (n === null) return null;
    const trimmed = line.trim();
    if (cpLength(trimmed) > CANDIDATE_MAX) return null; // (a)
    const rest = line.slice(m[0].length).trim();
    if (rest === "") return null; // (b) 번호 표지만
    const last = [...trimmed].pop() ?? "";
    if (SENTENCE_END.has(last)) return null; // (b) 문장 끝
    return { index, rank: f.rank, n };
  }
  return null;
}

/** R-S-34: 한 줄이 번호 패턴 후보인지. splitSections와 같은 candidateOf를 쓴다 */
export function isHeadingLine(line: string): boolean {
  const p: OutlinedParagraph = { id: "", text: line, isEmpty: /^\s*$/.test(line), outlineLevel: null, inTable: false };
  return candidateOf(p, 0) !== null;
}

/** R-S-33: c 문단의 첫 줄 뒤와 c·d 사이에 내용이 하나도 없으면 붙어 있음 */
function adjacent(ps: readonly OutlinedParagraph[], c: Candidate, d: Candidate): boolean {
  const t = ps[c.index].text.replace(/^\s+/, "");
  const nl = t.indexOf("\n");
  if (nl >= 0 && t.slice(nl + 1).trim() !== "") return false;
  for (let i = c.index + 1; i < d.index; i++) {
    if (!ps[i].isEmpty) return false;
  }
  return true;
}

/** R-S-33: 붙어 있고 번호가 1씩 늘어나는 이웃 후보(목차·나열 묶음)를 뺀다 */
function dropRuns(ps: readonly OutlinedParagraph[], cands: Candidate[]): Candidate[] {
  const drop = new Set<number>();
  for (let i = 0; i + 1 < cands.length; i++) {
    const c = cands[i];
    const d = cands[i + 1];
    if (d.n === c.n + 1 && adjacent(ps, c, d)) {
      drop.add(i);
      drop.add(i + 1);
    }
  }
  return drop.size === 0 ? cands : cands.filter((_, i) => !drop.has(i));
}

/** R-S-24: 한 군의 후보에서 제목 고르기 */
function pickHeadings(cands: Candidate[]): number[] {
  const picked: number[] = [];
  let e = 1;
  let k: number | null = null;
  for (const c of cands) {
    if (k !== null && c.n === k) {
      k++; // ① 본문 목록 이어짐
    } else if (c.n === e) {
      picked.push(c.index); // ② 제목
      e++;
      k = null;
    } else if (c.n === 1) {
      k = 2; // ③ 본문 목록 시작
    }
    // ④ 그 밖: 그대로
  }
  return picked;
}

/**
 * R-S-23~25·R-S-33·R-S-39: ps[from..to) 중 exclude를 뺀 문단에서, 순위가 minRank보다 큰 군 중 기준 군을 골라
 * 그 제목 문단 위치(절대 인덱스)와 순위를 돌려준다. 없으면 null.
 * R-S-39: 먼저 Word 표 셀 안 문단을 빼고 고르고, 기준 군이 없을 때만 표 안 후보까지 넣어 다시 고른다.
 */
function patternHeadings(
  ps: readonly OutlinedParagraph[],
  from: number,
  to: number,
  minRank: number,
  exclude: number,
): { rank: number; indices: number[] } | null {
  return (
    familyHeadings(ps, from, to, minRank, exclude, false) ?? familyHeadings(ps, from, to, minRank, exclude, true)
  );
}

function familyHeadings(
  ps: readonly OutlinedParagraph[],
  from: number,
  to: number,
  minRank: number,
  exclude: number,
  includeTable: boolean,
): { rank: number; indices: number[] } | null {
  const byRank = new Map<number, Candidate[]>();
  for (let i = from; i < to; i++) {
    if (i === exclude) continue;
    if (!includeTable && ps[i].inTable) continue;
    const c = candidateOf(ps[i], i);
    if (!c || c.rank <= minRank) continue;
    const list = byRank.get(c.rank) ?? [];
    list.push(c);
    byRank.set(c.rank, list);
  }
  for (const f of FAMILIES) {
    const cands = byRank.get(f.rank);
    if (!cands) continue;
    // R-S-33: 묶음을 R-S-24보다 먼저 빼고, 제목이 2개 미만이면 빼기 전 후보로 되돌린다
    let picked = pickHeadings(dropRuns(ps, cands));
    if (picked.length < 2) picked = pickHeadings(cands);
    if (picked.length >= 2) return { rank: f.rank, indices: picked };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 목차 만들기
// ---------------------------------------------------------------------------

/** 작업용 목차. start/end는 입력 배열의 절대 인덱스, heading은 제목 문단 위치(없으면 -1) */
type Draft = { start: number; end: number; heading: number; titles: string[]; length: number };

type Mode = { kind: "heading"; base: number } | { kind: "pattern"; rank: number };

function draftOf(ps: readonly OutlinedParagraph[], start: number, end: number, heading: number, title: string): Draft {
  return { start, end, heading, titles: [title], length: totalLength(ps.slice(start, end)) };
}

function titleOf(d: Draft): string {
  return capTitle(d.titles.join(" / "));
}

/**
 * 제목 위치들로 [start, end) 구간을 나눈다. 첫 제목 앞부분은 PREFACE_MIN 기준으로
 * 따로 두거나(leadTitle) 첫 목차에 붙인다. (R-S-31·32, R-S-43)
 */
function splitAt(
  ps: readonly OutlinedParagraph[],
  start: number,
  end: number,
  headings: number[],
  titleFor: (i: number) => string,
  leadTitle: string,
): Draft[] {
  const drafts: Draft[] = [];
  const first = headings[0];
  const leadLength = totalLength(ps.slice(start, first));
  const leadSeparate = first > start && leadLength >= PREFACE_MIN;
  if (leadSeparate) drafts.push(draftOf(ps, start, first, -1, leadTitle));
  headings.forEach((h, j) => {
    const s = j === 0 && !leadSeparate ? start : h;
    const e = j + 1 < headings.length ? headings[j + 1] : end;
    drafts.push(draftOf(ps, s, e, h, titleFor(h)));
  });
  return drafts;
}

/** R-S-40·41·42: 긴 목차를 한 단계 아래 제목으로 나눈 결과. 나눌 수 없으면 null */
function splitLong(ps: readonly OutlinedParagraph[], d: Draft, mode: Mode): Draft[] | null {
  let subs: number[] = [];
  if (mode.kind === "heading") {
    let sub: number | null = null;
    for (let i = d.start; i < d.end; i++) {
      const p = ps[i];
      if (p.isEmpty || p.outlineLevel === null || p.outlineLevel <= mode.base) continue;
      if (sub === null || p.outlineLevel < sub) sub = p.outlineLevel;
    }
    if (sub === null) return null;
    for (let i = d.start; i < d.end; i++) {
      if (!ps[i].isEmpty && ps[i].outlineLevel === sub) subs.push(i);
    }
  } else {
    const found = patternHeadings(ps, d.start, d.end, mode.rank, d.heading);
    if (!found) return null;
    subs = found.indices;
  }
  if (subs.length === 0) return null;

  const parent = titleOf(d);
  const parts = splitAt(ps, d.start, d.end, subs, (i) => capTitle(`${parent} > ${headingTitle(ps[i])}`), parent);
  // 앞부분을 따로 둔 경우 그 목차는 상위 제목 문단을 그대로 가진다
  if (parts[0].heading === -1) parts[0].heading = d.heading;
  return parts;
}

/** R-S-20·21·28: 나누는 방식과 기준 제목 위치 */
function chooseHeadings(ps: readonly OutlinedParagraph[]): { mode: Mode; headings: number[] } | null {
  const counts = new Map<number, number>();
  for (const p of ps) {
    if (!p.isEmpty && p.outlineLevel !== null) counts.set(p.outlineLevel, (counts.get(p.outlineLevel) ?? 0) + 1);
  }
  const levels = [...counts.keys()].filter((l) => (counts.get(l) ?? 0) >= 2).sort((a, b) => a - b);
  if (levels.length > 0) {
    const base = levels[0];
    const headings: number[] = [];
    ps.forEach((p, i) => {
      if (!p.isEmpty && p.outlineLevel === base) headings.push(i);
    });
    return { mode: { kind: "heading", base }, headings };
  }
  const found = patternHeadings(ps, 0, ps.length, -1, -1);
  if (!found) return null;
  return { mode: { kind: "pattern", rank: found.rank }, headings: found.indices };
}

/** R-S-35·36·37: 제목이 없는 긴 정리본을 분량으로 나눈다. 문단은 쪼개지 않는다 */
function splitByLength(ps: readonly OutlinedParagraph[], total: number): Draft[] {
  const n = Math.min(Math.ceil(total / LENGTH_SPLIT_TARGET), MAX_SECTIONS);
  const t = total / n;
  const bounds: [number, number][] = [];
  let start = 0;
  let acc = 0;
  for (let i = 0; i < ps.length; i++) {
    acc += cpLength(ps[i].text);
    if (acc >= t && bounds.length < n - 1 && i < ps.length - 1) {
      bounds.push([start, i + 1]);
      start = i + 1;
      acc = 0;
    }
  }
  bounds.push([start, ps.length]);

  const m = bounds.length;
  return bounds.map(([s, e], i) => {
    const first = ps.slice(s, e).find((p) => !p.isEmpty);
    let title: string;
    if (m === 1) title = first ? headingTitle(first) : NO_TITLE; // R-S-37: m=1이면 R-S-26 제목
    else {
      const label = `부분 ${i + 1}/${m}`;
      title = first ? capTitle(`${label} · ${headingTitle(first)}`) : label;
    }
    return draftOf(ps, s, e, -1, title);
  });
}

/** R-S-50·51·52: 이웃한 두 목차 중 글자 수 합이 가장 작은 쌍부터 합친다 */
function mergeToLimit(drafts: Draft[]): Draft[] {
  const out = drafts.slice();
  while (out.length > MAX_SECTIONS) {
    let best = 0;
    for (let i = 1; i + 1 < out.length; i++) {
      if (out[i].length + out[i + 1].length < out[best].length + out[best + 1].length) best = i;
    }
    const a = out[best];
    const b = out[best + 1];
    out.splice(best, 2, {
      start: a.start,
      end: b.end,
      heading: a.heading,
      titles: [...a.titles, ...b.titles],
      length: a.length + b.length,
    });
  }
  return out;
}

/** R-S-44: 긴 목차를 큰 것부터, 30개를 넘지 않을 때만 나눈다 */
function splitLongSections(ps: readonly OutlinedParagraph[], drafts: Draft[], mode: Mode): Draft[] {
  let out = drafts.slice();
  const order = drafts
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.length > LONG_SECTION)
    .sort((x, y) => y.d.length - x.d.length || x.i - y.i);
  for (const { d } of order) {
    const parts = splitLong(ps, d, mode);
    if (!parts || out.length - 1 + parts.length > MAX_SECTIONS) continue;
    const at = out.indexOf(d);
    out = [...out.slice(0, at), ...parts, ...out.slice(at + 1)];
  }
  return out;
}

export function splitSections(paragraphs: OutlinedParagraph[]): SplitSectionsResult {
  const ps = paragraphs;
  if (ps.length === 0) return { outline: [], sections: [] }; // R-S-10

  let drafts: Draft[];
  const chosen = chooseHeadings(ps);
  if (!chosen) {
    const total = totalLength(ps);
    if (total > LONG_SECTION) {
      // R-S-35~38: 분량 나누기. 머리말·긴 목차 나누기·합치기는 적용하지 않는다
      drafts = splitByLength(ps, total);
    } else {
      // R-S-26: 전체를 목차 하나로
      const firstContent = ps.find((p) => !p.isEmpty);
      drafts = [draftOf(ps, 0, ps.length, -1, firstContent ? headingTitle(firstContent) : NO_TITLE)];
    }
  } else {
    const { mode, headings } = chosen;
    drafts = splitAt(ps, 0, ps.length, headings, (i) => headingTitle(ps[i]), PREFACE_TITLE); // 7절
    drafts = mergeToLimit(drafts); // 9절
    drafts = splitLongSections(ps, drafts, mode); // 8절
  }

  // R-S-04·05: id는 마지막에 매긴다
  const sections: Section[] = drafts.map((d, i) => ({
    id: "s" + String(i + 1).padStart(2, "0"),
    title: titleOf(d),
    paragraphs: ps.slice(d.start, d.end),
  }));
  return { outline: sections.map(({ id, title }) => ({ id, title })), sections };
}
