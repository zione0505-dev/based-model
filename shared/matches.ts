// 정리본 문단 ↔ 강의록 쪽 연결 (명세: docs/specs/matches.md)
// 브라우저·서버 공용 순수 함수. API를 부르지 않고 용어 겹침(BM25)으로만 계산한다.
// 연결은 추정이다. 근거(sourceQuote·sourcePage)가 아니다.

// ---------------------------------------------------------------------------
// 타입 (2절)
// ---------------------------------------------------------------------------

export type MatchSection = { id: string; paragraphs: { id: string; text: string }[] };
export type MatchPage = { page: number; text: string };

export type PageLink = {
  page: number;
  /** 0~1. 4.4절(문단) 또는 4.6절(단원) 점수 */
  score: number;
  /** 4.5절 기준을 넘는 믿을 만한 연결인지 */
  confident: boolean;
};
export type ParagraphLink = { paragraphId: string; score: number };
export type SectionMatch = {
  sectionId: string;
  pages: PageLink[];
  range: { from: number; to: number } | null;
};
export type MatchResult = {
  version: string;
  byParagraph: Record<string, PageLink[]>;
  byPage: Record<number, ParagraphLink[]>;
  bySection: SectionMatch[];
  /** v0 화면에서는 쓰지 않는다 (R-MT-60) */
  weakPages: { page: number; coverage: number }[];
};

export type ConfidenceThresholds = { minScore: number; minMargin: number };
export type MatchOptions = { confidence?: ConfidenceThresholds; sectionConfidence?: ConfidenceThresholds };

export class MatchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MatchInputError";
  }
}

// ---------------------------------------------------------------------------
// 상수 (2.1절)
// ---------------------------------------------------------------------------

export const MATCHES_VERSION = "matches/2026-12-11.1";

export const K1 = 1.2;
export const B = 0.75;
export const TOP_PAGES = 3;
export const TOP_PARAGRAPHS = 5;
export const SECTION_TOP_PAGES = 5;
export const CONTEXT_WINDOW = 2;
export const MIN_TOKENS = 2;
export const HEADER_RATIO = 0.5;
export const HEADER_MIN_PAGES = 3;
export const DF_CUT_RATIO = 0.5;
export const DF_CUT_MIN_PAGES = 4;
export const LINK_MIN_SCORE = 0.05;
export const LINK_REL_MIN = 0.5;
/** 평가 전 기본값 (1, 1): 아무 연결도 confident가 아니다 (R-MT-52) */
export const CONF_MIN_SCORE = 1;
export const CONF_MIN_MARGIN = 1;
export const SEC_CONF_MIN_SCORE = 1;
export const SEC_CONF_MIN_MARGIN = 1;
export const RANGE_MASS = 0.6;

export const DEFAULT_CONFIDENCE: ConfidenceThresholds = { minScore: CONF_MIN_SCORE, minMargin: CONF_MIN_MARGIN };
export const DEFAULT_SECTION_CONFIDENCE: ConfidenceThresholds = { minScore: SEC_CONF_MIN_SCORE, minMargin: SEC_CONF_MIN_MARGIN };

/** 조사 (R-MT-24·27). 끝에 맞는 가장 긴 것 하나를 뗀다 */
export const JOSA: readonly string[] = [
  "은", "는", "이", "가", "을", "를", "의", "에", "에서", "으로", "로", "와", "과", "도", "만",
  "에게", "에는", "에서는", "으로는", "으로서", "으로써", "부터", "까지", "처럼", "보다", "이며", "이고", "이나", "라는", "이라는", "란",
];
export const KO_STOPWORDS: readonly string[] = [
  "및", "또는", "등", "것", "수", "경우", "그", "이런", "그런", "있다", "없다", "한다", "된다", "하는", "되는", "위한", "통해", "대한", "때문",
];
export const EN_STOPWORDS: readonly string[] = [
  "the", "a", "an", "of", "and", "or", "to", "in", "is", "are", "be", "by", "for", "with", "as", "at", "on", "it", "this", "that", "from",
];
/** 단위 (R-MT-23). μ는 NFKC 뒤의 그리스 문자 μ(U+03BC) */
export const UNITS: readonly string[] = ["mg", "g", "kg", "mL", "L", "mM", "μM", "nM", "nm", "μm", "kDa", "Da", "%", "°C", "mmHg", "mV", "ms"];

// ---------------------------------------------------------------------------
// 토큰화 (4.2절)
// ---------------------------------------------------------------------------

const JOSA_BY_LENGTH = [...JOSA].sort((a, b) => b.length - a.length);
const KO_STOP = new Set(KO_STOPWORDS);
const EN_STOP = new Set(EN_STOPWORDS);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const UNIT_ALT = [...UNITS].sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const LETTER = "A-Za-z\\u0370-\\u03FF";
/** 1: 숫자+단위, 2: 단위 없는 숫자(버림), 3: 영어·그리스 문자 단어, 4: 한글 어절 */
const TOKEN_RE = new RegExp(
  `(\\d+(?:\\.\\d+)?\\s?(?:${UNIT_ALT}))(?![A-Za-z0-9])` +
    `|(\\d+(?:\\.\\d+)?)` +
    `|([${LETTER}][${LETTER}0-9]*(?:['-][${LETTER}0-9]+)*)` +
    `|([가-힣]+)`,
  "gu",
);

function englishToken(word: string): string | null {
  if ([...word].length < 2) return null;
  const isAbbr = /^[A-Z0-9'-]+$/.test(word) && /[A-Z]/.test(word);
  let w = word.toLowerCase();
  if (EN_STOP.has(w)) return null;
  if (!isAbbr && w.length >= 5 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

function koreanTokens(word: string, out: string[]): void {
  let base = word;
  if (base.length >= 3) {
    const j = JOSA_BY_LENGTH.find((s) => base.endsWith(s));
    if (j) base = base.slice(0, base.length - j.length);
  }
  if (base.length < 2 || KO_STOP.has(base)) return;
  out.push(base);
  if (base.length >= 3) for (let i = 0; i + 2 <= base.length; i++) out.push("#" + base.slice(i, i + 2));
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(TOKEN_RE)) {
    if (m[1] !== undefined) out.push(m[1].replace(/\s/g, "").toLowerCase());
    else if (m[3] !== undefined) {
      const w = englishToken(m[3]);
      if (w) out.push(w);
    } else if (m[4] !== undefined) koreanTokens(m[4], out);
    // m[2]: 단위 없는 숫자는 토큰이 아니다
  }
  return out;
}

const wordTokenCount = (tokens: readonly string[]) => tokens.reduce((n, t) => (t.startsWith("#") ? n : n + 1), 0);

export function isUsable(text: string): boolean {
  return wordTokenCount(tokenize(text)) >= MIN_TOKENS;
}

// ---------------------------------------------------------------------------
// 쪽 준비 (4.3절)
// ---------------------------------------------------------------------------

export function stripRepeatedLines(pages: MatchPage[]): MatchPage[] {
  const n = pages.length;
  const threshold = Math.max(HEADER_MIN_PAGES, Math.ceil(n * HEADER_RATIO));
  const count = new Map<string, number>();
  for (const p of pages) {
    const seen = new Set<string>();
    for (const line of p.text.split("\n")) {
      const l = line.trim();
      if (l && !seen.has(l)) {
        seen.add(l);
        count.set(l, (count.get(l) ?? 0) + 1);
      }
    }
  }
  const repeated = new Set([...count].filter(([, c]) => c >= threshold).map(([l]) => l));
  return pages.map((p) => ({
    page: p.page,
    text: repeated.size === 0 ? p.text : p.text.split("\n").filter((line) => !repeated.has(line.trim())).join("\n"),
  }));
}

const idfOf = (N: number, n: number) => Math.log(1 + (N - n + 0.5) / (n + 0.5));

type Index = {
  N: number;
  /** 점수에 쓰는 토큰 → [쪽 위치, tf] 목록. DF 컷으로 빠진 토큰은 없다 */
  postings: Map<string, [number, number][]>;
  /** 점수에 쓰는 토큰의 idf */
  idf: Map<string, number>;
  /** DF 컷으로 빠진 토큰 */
  cut: Set<string>;
  /** 쪽 위치별 길이 정규화 항 k1·(1 − b + b·len/avg) */
  norm: Float64Array;
};

function buildIndex(pages: MatchPage[]): Index {
  const N = pages.length;
  const docs = stripRepeatedLines(pages).map((p) => {
    const m = new Map<string, number>();
    const ts = tokenize(p.text);
    for (const t of ts) m.set(t, (m.get(t) ?? 0) + 1);
    return { tf: m, len: ts.length };
  });
  const avg = docs.reduce((a, d) => a + d.len, 0) / N || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const cut = new Set<string>();
  const idf = new Map<string, number>();
  for (const [t, n] of df) {
    if (N >= DF_CUT_MIN_PAGES && n / N > DF_CUT_RATIO) cut.add(t);
    else idf.set(t, idfOf(N, n));
  }
  const postings = new Map<string, [number, number][]>();
  docs.forEach((d, i) => {
    for (const [t, c] of d.tf) {
      if (cut.has(t)) continue;
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push([i, c]);
    }
  });
  const norm = Float64Array.from(docs, (d) => K1 * (1 - B + (B * d.len) / avg));
  return { N, postings, idf, cut, norm };
}

/** 단독 점수 n_p (R-MT-33·34). 쓸 수 없는 문단이거나 UB가 0이면 null(모두 0) */
function soloScores(tokens: readonly string[], ix: Index): Float64Array | null {
  const terms = new Set(tokens);
  let ub = 0;
  for (const t of terms) {
    if (ix.cut.has(t)) continue;
    ub += (ix.idf.get(t) ?? idfOf(ix.N, 0)) * (K1 + 1);
  }
  if (ub <= 0) return null;
  const s = new Float64Array(ix.N);
  for (const t of terms) {
    const list = ix.postings.get(t);
    if (!list) continue;
    const w = ix.idf.get(t)!;
    for (const [i, c] of list) s[i] += (w * c * (K1 + 1)) / (c + ix.norm[i]);
  }
  for (let i = 0; i < s.length; i++) s[i] /= ub;
  return s;
}

// ---------------------------------------------------------------------------
// 연결 고르기와 confident (4.4~4.6절)
// ---------------------------------------------------------------------------

/** 점수 배열에서 1위·2위(다른 쪽 중 최고) 값. 여유 계산용 */
function topTwo(s: Float64Array): { i1: number; v1: number; v2: number } {
  let i1 = -1, v1 = -Infinity, v2 = -Infinity;
  for (let i = 0; i < s.length; i++) {
    if (s[i] > v1) {
      v2 = v1;
      v1 = s[i];
      i1 = i;
    } else if (s[i] > v2) v2 = s[i];
  }
  return { i1, v1, v2: v2 === -Infinity ? 0 : v2 };
}

/** 여유 ≥ 기준 (3절 여유 정의). 다른 쪽 중 최고 점수와 비교한다 */
function marginOk(s: Float64Array, i: number, top: ReturnType<typeof topTwo>, minMargin: number): boolean {
  const a = s[i];
  if (!(a > 0)) return false;
  const b = i === top.i1 ? top.v2 : top.v1;
  return (a - b) / a >= minMargin;
}

/**
 * 조건을 만족하는 쪽 위치를 점수 내림차순(같으면 쪽 순서 = 쪽 번호 오름차순)으로 최대 limit개.
 * minAbs는 절대 하한 (단원은 0)
 */
function pickPages(s: Float64Array, limit: number, minAbs: number): number[] {
  let max = 0;
  for (let i = 0; i < s.length; i++) if (s[i] > max) max = s[i];
  if (!(max > 0)) return [];
  const rel = LINK_REL_MIN * max;
  const idx: number[] = [];
  for (let i = 0; i < s.length; i++) if (s[i] > 0 && s[i] >= minAbs && s[i] >= rel) idx.push(i);
  idx.sort((a, b) => s[b] - s[a] || a - b);
  return idx.slice(0, limit);
}

/** R-MT-57: 합이 RANGE_MASS 이상인 가장 짧은 연속 구간 (같으면 앞쪽) */
function shortestRange(s: Float64Array): [number, number] | null {
  let total = 0;
  for (const v of s) total += v;
  if (!(total > 0)) return null;
  const target = RANGE_MASS * total * (1 - 1e-12);
  let best: [number, number] | null = null;
  for (let a = 0; a < s.length; a++) {
    let sum = 0;
    for (let b = a; b < s.length; b++) {
      sum += s[b];
      if (best && b - a >= best[1] - best[0]) break;
      if (sum >= target) {
        best = [a, b];
        break;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// computeMatches
// ---------------------------------------------------------------------------

export function computeMatches(sections: MatchSection[], pages: MatchPage[], options: MatchOptions = {}): MatchResult {
  const conf = options.confidence ?? DEFAULT_CONFIDENCE;
  const secConf = options.sectionConfidence ?? DEFAULT_SECTION_CONFIDENCE;

  // R-MT-05
  const ids = new Set<string>();
  for (const s of sections)
    for (const p of s.paragraphs) {
      if (ids.has(p.id)) throw new MatchInputError(`문단 id가 겹칩니다: ${p.id}`);
      ids.add(p.id);
    }
  const pageNums = new Set<number>();
  for (const p of pages) {
    if (pageNums.has(p.page)) throw new MatchInputError(`쪽 번호가 겹칩니다: ${p.page}`);
    pageNums.add(p.page);
  }

  const byParagraph: Record<string, PageLink[]> = {};
  for (const s of sections) for (const p of s.paragraphs) byParagraph[p.id] = [];

  // R-MT-06
  if (pages.length === 0) {
    return {
      version: MATCHES_VERSION,
      byParagraph,
      byPage: {},
      bySection: sections.map((s) => ({ sectionId: s.id, pages: [], range: null })),
      weakPages: [],
    };
  }

  // 쪽 순서 (번호 오름차순)
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  const ix = buildIndex(sorted);
  const N = ix.N;
  const coverage = new Float64Array(N);
  const bySection: SectionMatch[] = [];

  for (const s of sections) {
    // 쓸 수 있는 문단과 단독 점수
    const usable: { id: string; solo: Float64Array | null }[] = [];
    for (const p of s.paragraphs) {
      const tokens = tokenize(p.text);
      if (wordTokenCount(tokens) < MIN_TOKENS) continue;
      usable.push({ id: p.id, solo: soloScores(tokens, ix) });
    }

    // 문맥 점수와 문단 연결 (R-MT-40·41·50)
    for (let k = 0; k < usable.length; k++) {
      const c = new Float64Array(N);
      let den = 0;
      for (let d = -CONTEXT_WINDOW; d <= CONTEXT_WINDOW; d++) {
        const q = usable[k + d];
        if (!q) continue;
        const w = d === 0 ? 1 : 0.5 / Math.abs(d);
        den += w;
        if (q.solo) for (let x = 0; x < N; x++) c[x] += w * q.solo[x];
      }
      for (let x = 0; x < N; x++) {
        c[x] /= den;
        if (c[x] > coverage[x]) coverage[x] = c[x];
      }
      const own = usable[k].solo;
      const top = topTwo(c);
      byParagraph[usable[k].id] = pickPages(c, TOP_PAGES, LINK_MIN_SCORE).map((x) => ({
        page: sorted[x].page,
        score: c[x],
        confident: c[x] >= conf.minScore && marginOk(c, x, top, conf.minMargin) && own !== null && own[x] > 0,
      }));
    }

    // 단원 점수 (R-MT-55~58)
    if (usable.length === 0) {
      bySection.push({ sectionId: s.id, pages: [], range: null });
      continue;
    }
    const S = new Float64Array(N);
    for (const u of usable) if (u.solo) for (let x = 0; x < N; x++) S[x] += u.solo[x];
    for (let x = 0; x < N; x++) S[x] /= usable.length;
    const r = shortestRange(S);
    const top = topTwo(S);
    bySection.push({
      sectionId: s.id,
      pages: r
        ? pickPages(S, SECTION_TOP_PAGES, 0).map((x) => ({
            page: sorted[x].page,
            score: S[x],
            confident: S[x] >= secConf.minScore && marginOk(S, x, top, secConf.minMargin),
          }))
        : [],
      range: r ? { from: sorted[r[0]].page, to: sorted[r[1]].page } : null,
    });
  }

  // byPage (R-MT-43): 입력 순서로 모은 뒤 안정 정렬
  const collect = new Map<number, ParagraphLink[]>(sorted.map((p) => [p.page, []]));
  for (const s of sections)
    for (const p of s.paragraphs) for (const l of byParagraph[p.id]) collect.get(l.page)!.push({ paragraphId: p.id, score: l.score });
  const byPage: Record<number, ParagraphLink[]> = {};
  for (const p of sorted) byPage[p.page] = collect.get(p.page)!.sort((a, b) => b.score - a.score).slice(0, TOP_PARAGRAPHS);

  // weakPages (R-MT-59)
  const weakPages = sorted
    .map((p, x) => ({ page: p.page, coverage: Math.min(1, coverage[x]) }))
    .filter((w) => byPage[w.page].length === 0);

  return { version: MATCHES_VERSION, byParagraph, byPage, bySection, weakPages };
}
