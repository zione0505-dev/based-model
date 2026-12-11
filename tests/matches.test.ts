// 명세: docs/specs/matches.md 4절 (R-MT-xx)
// 합성 문장만 쓴다. 영어 낱말은 지어낸 단어(zorbin, quaxite …)이고, 실제 강의록·정리본 글자는 쓰지 않는다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  B,
  computeMatches,
  CONTEXT_WINDOW,
  DEFAULT_CONFIDENCE,
  DEFAULT_SECTION_CONFIDENCE,
  DF_CUT_MIN_PAGES,
  DF_CUT_RATIO,
  EN_STOPWORDS,
  HEADER_MIN_PAGES,
  HEADER_RATIO,
  isUsable,
  JOSA,
  K1,
  KO_STOPWORDS,
  LINK_MIN_SCORE,
  LINK_REL_MIN,
  MatchInputError,
  MATCHES_VERSION,
  MIN_TOKENS,
  RANGE_MASS,
  SECTION_TOP_PAGES,
  stripRepeatedLines,
  tokenize,
  TOP_PAGES,
  TOP_PARAGRAPHS,
  UNITS,
  type MatchPage,
  type MatchResult,
  type MatchSection,
  type PageLink,
} from "../shared/matches";

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/** 단원 하나. 문단 id는 `${단원id}-${순번}` */
function sec(id: string, ...texts: string[]): MatchSection {
  return { id, paragraphs: texts.map((text, i) => ({ id: `${id}-${i + 1}`, text })) };
}

const pg = (page: number, text: string): MatchPage => ({ page, text });

/** 쪽마다 서로 다른 지어낸 단어 3개. 모든 쪽의 토큰 수가 같아(평균 길이 = 쪽 길이) BM25 tf 항이 정확히 1이 된다 */
const WORDS: Record<number, string> = {
  1: "zorbin quaxite trelium",
  2: "melkase drovan pultic",
  3: "fexol trumide valnoid",
  4: "gorlit hasben ompra",
  5: "kintor lufen sabrid",
  6: "wexil yandor cupril",
};
const SIX: MatchPage[] = [1, 2, 3, 4, 5, 6].map((p) => pg(p, WORDS[p]));

/** 강의록에 없는 지어낸 단어만 있는 문단 (쓸 수 있는 문단이지만 단독 점수 0) */
const ABSENT = "plonk vardle";

/** 쪽 1 단어를 모두 가진 문단의 단독 점수: Σidf·1 / (Σidf·(K1+1)) = 1/(K1+1) */
const FULL = 1 / (1.2 + 1);

const pagesOf = (links: PageLink[]) => links.map((l) => l.page);

/** confident를 뺀 결과 (R-MT-54 비교용) */
function withoutConfident(r: MatchResult) {
  const strip = (ls: PageLink[]) => ls.map(({ page, score }) => ({ page, score }));
  return {
    ...r,
    byParagraph: Object.fromEntries(Object.entries(r.byParagraph).map(([k, v]) => [k, strip(v)])),
    bySection: r.bySection.map((s) => ({ ...s, pages: strip(s.pages) })),
  };
}

/** 단어가 겹치는 여러 쪽·단원 (성질 검사용) */
const MIXED_PAGES: MatchPage[] = [
  pg(1, "zorbin quaxite trelium 단백질 효소가 zorbin"),
  pg(2, "zorbin melkase drovan 세포막을 통과한다"),
  pg(3, "melkase drovan pultic fexol 5 mM 농도"),
  pg(4, "fexol trumide valnoid 단백질 구조와 기능"),
  pg(5, "gorlit hasben ompra kintor"),
  pg(6, "kintor lufen sabrid wexil yandor"),
  pg(7, "wexil yandor cupril 세포막 수용체"),
  pg(8, "cupril trelium hasben 37°C 온도"),
];
const MIXED_SECTIONS: MatchSection[] = [
  sec("s01", "zorbin quaxite 단백질", "-", "melkase drovan 세포막", "zorbin trelium"),
  sec("s02", "fexol trumide 구조", "pultic fexol 5 mM", "", "gorlit hasben"),
  sec("s03", "kintor lufen wexil", "yandor cupril 수용체", "cupril 37°C 온도", ABSENT),
];

// ---------------------------------------------------------------------------
// 4.1 공통
// ---------------------------------------------------------------------------

describe("R-MT-01 export", () => {
  it("함수·클래스·버전", () => {
    expect(typeof computeMatches).toBe("function");
    expect(typeof tokenize).toBe("function");
    expect(typeof stripRepeatedLines).toBe("function");
    expect(typeof isUsable).toBe("function");
    expect(new MatchInputError("x")).toBeInstanceOf(Error);
    expect(MATCHES_VERSION).toMatch(/^matches\//);
  });

  it("고정 상수 (2.1절)", () => {
    expect(K1).toBe(1.2);
    expect(B).toBe(0.75);
    expect(TOP_PAGES).toBe(3);
    expect(TOP_PARAGRAPHS).toBe(5);
    expect(SECTION_TOP_PAGES).toBe(5);
    expect(MIN_TOKENS).toBe(2);
    expect(HEADER_RATIO).toBe(0.5);
    expect(HEADER_MIN_PAGES).toBe(3);
    expect(DF_CUT_RATIO).toBe(0.5);
    expect(DF_CUT_MIN_PAGES).toBe(4);
  });

  it("평가로 정하는 상수는 범위만 확인", () => {
    expect(Number.isInteger(CONTEXT_WINDOW) && CONTEXT_WINDOW >= 1).toBe(true);
    for (const v of [LINK_MIN_SCORE, LINK_REL_MIN, RANGE_MASS]) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    for (const t of [DEFAULT_CONFIDENCE, DEFAULT_SECTION_CONFIDENCE]) {
      expect(Object.keys(t).sort()).toEqual(["minMargin", "minScore"]);
    }
  });
});

describe("R-MT-02 브라우저·Node 공용", () => {
  const src = readFileSync(join(__dirname, "..", "shared", "matches.ts"), "utf8");

  it("node 모듈·fs·DOM·Buffer를 쓰지 않는다", () => {
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const m of imports) expect(m.startsWith("./") || m.startsWith("../shared/")).toBe(true);
    expect(src).not.toMatch(/\bnode:/);
    expect(src).not.toMatch(/\bBuffer\b/);
    expect(src).not.toMatch(/\b(document|window|DOMParser)\b/);
    expect(src).not.toMatch(/\bfetch\s*\(/);
  });
});

describe("R-MT-03·04 결정적, 입력 불변", () => {
  it("두 번 호출 결과가 같고 입력을 바꾸지 않는다", () => {
    const s = structuredClone(MIXED_SECTIONS);
    const p = structuredClone(MIXED_PAGES);
    const a = computeMatches(s, p);
    const b = computeMatches(s, p);
    expect(a).toEqual(b);
    expect(s).toEqual(MIXED_SECTIONS);
    expect(p).toEqual(MIXED_PAGES);
  });
});

describe("R-MT-05 입력 오류", () => {
  it("단원 사이에서 문단 id가 겹치면 MatchInputError", () => {
    const a: MatchSection = { id: "s01", paragraphs: [{ id: "p001", text: WORDS[1] }] };
    const b: MatchSection = { id: "s02", paragraphs: [{ id: "p001", text: WORDS[2] }] };
    expect(() => computeMatches([a, b], SIX)).toThrow(MatchInputError);
  });

  it("쪽 번호가 겹치면 MatchInputError", () => {
    expect(() => computeMatches([sec("s01", WORDS[1])], [pg(1, WORDS[1]), pg(1, WORDS[2])])).toThrow(MatchInputError);
  });
});

describe("R-MT-06 빈 강의록", () => {
  it("모든 연결이 비고 range는 null", () => {
    const r = computeMatches(MIXED_SECTIONS, []);
    for (const s of MIXED_SECTIONS) for (const p of s.paragraphs) expect(r.byParagraph[p.id]).toEqual([]);
    expect(r.bySection).toEqual(MIXED_SECTIONS.map((s) => ({ sectionId: s.id, pages: [], range: null })));
    expect(r.byPage).toEqual({});
    expect(r.weakPages).toEqual([]);
    expect(r.version).toBe(MATCHES_VERSION);
  });
});

describe("R-MT-07 모든 키", () => {
  it("모든 문단·쪽·단원이 들어 있다", () => {
    const r = computeMatches(MIXED_SECTIONS, MIXED_PAGES);
    const ids = MIXED_SECTIONS.flatMap((s) => s.paragraphs.map((p) => p.id));
    expect(Object.keys(r.byParagraph).sort()).toEqual([...ids].sort());
    expect(Object.keys(r.byPage).map(Number).sort((x, y) => x - y)).toEqual(MIXED_PAGES.map((p) => p.page));
    expect(r.bySection.map((s) => s.sectionId)).toEqual(["s01", "s02", "s03"]);
    expect(r.version).toBe(MATCHES_VERSION);
  });
});

describe("R-MT-08 점수 범위", () => {
  it("모든 score가 0~1 유한수", () => {
    const r = computeMatches(MIXED_SECTIONS, MIXED_PAGES);
    const all = [
      ...Object.values(r.byParagraph).flat().map((l) => l.score),
      ...Object.values(r.byPage).flat().map((l) => l.score),
      ...r.bySection.flatMap((s) => s.pages.map((l) => l.score)),
      ...r.weakPages.map((w) => w.coverage),
    ];
    expect(all.length).toBeGreaterThan(0);
    for (const v of all) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe("R-MT-09 동점 정렬", () => {
  it("쪽 점수가 같으면 쪽 번호 오름차순", () => {
    // 쪽 5와 쪽 2가 같은 글자 (입력 순서는 5가 먼저)
    const pages = [pg(5, WORDS[1]), pg(1, WORDS[3]), pg(2, WORDS[1]), pg(3, WORDS[4]), pg(4, WORDS[5]), pg(6, WORDS[6])];
    const r = computeMatches([sec("s01", WORDS[1])], pages);
    const links = r.byParagraph["s01-1"];
    expect(pagesOf(links).slice(0, 2)).toEqual([2, 5]);
    expect(links[0].score).toBeCloseTo(links[1].score, 12);
  });

  it("문단 점수가 같으면 입력 순서 (단원 순서)", () => {
    const r = computeMatches([sec("s01", WORDS[1]), sec("s02", WORDS[1])], SIX);
    expect(r.byPage[1].map((l) => l.paragraphId)).toEqual(["s01-1", "s02-1"]);
  });
});

describe("R-MT-10 성능", () => {
  /** 고정 시드 LCG */
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  }
  const rand = rng(42);
  const SYL = ["ka", "zo", "ri", "mu", "te", "lo", "vi", "pa", "ne", "su", "do", "fy"];
  const KO = ["가", "나", "다", "라", "마", "바", "사", "아", "자", "차", "카", "타"];
  const word = () => {
    if (rand() < 0.3) return Array.from({ length: 2 + Math.floor(rand() * 3) }, () => KO[Math.floor(rand() * KO.length)]).join("");
    return Array.from({ length: 2 + Math.floor(rand() * 3) }, () => SYL[Math.floor(rand() * SYL.length)]).join("");
  };
  const sentence = (n: number) => Array.from({ length: n }, word).join(" ");
  const pages = Array.from({ length: 90 }, (_, i) => pg(i + 1, Array.from({ length: 6 }, () => sentence(8)).join("\n")));
  const sections = Array.from({ length: 20 }, (_, s) => ({
    id: `s${String(s + 1).padStart(2, "0")}`,
    paragraphs: Array.from({ length: 50 }, (_, i) => ({ id: `p${s * 50 + i + 1}`, text: sentence(1 + Math.floor(rand() * 6)) })),
  }));

  it("1,000문단 × 90쪽이 200ms 이하", () => {
    const chars = pages.reduce((a, p) => a + p.text.length, 0) + sections.flatMap((s) => s.paragraphs).reduce((a, p) => a + p.text.length, 0);
    expect(chars).toBeGreaterThan(30_000);
    computeMatches(sections, pages); // 준비 실행
    const t0 = performance.now();
    computeMatches(sections, pages);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

// ---------------------------------------------------------------------------
// 4.2 토큰화
// ---------------------------------------------------------------------------

describe("R-MT-20~22 영어", () => {
  it("R-MT-20 NFKC", () => {
    expect(tokenize("ＡＴＰ")).toEqual(["atp"]);
  });

  it("R-MT-21 그리스 문자·하이픈·화학식·대소문자 섞인 기호", () => {
    expect(tokenize("α-helix")).toEqual(["α-helix"]);
    expect(tokenize("H2O")).toEqual(["h2o"]);
    expect(tokenize("pKa")).toEqual(["pka"]);
    expect(tokenize("Zorbin")).toEqual(["zorbin"]);
  });

  it("R-MT-22 약어는 그대로, 복수형 s 떼기", () => {
    expect(tokenize("NADH")).toEqual(["nadh"]);
    expect(tokenize("ZORBINS")).toEqual(["zorbins"]); // 대문자 약어: 변형하지 않음
    expect(tokenize("zorbins")).toEqual(["zorbin"]);
    expect(tokenize("quaxites")).toEqual(["quaxite"]);
    expect(tokenize("glass")).toEqual(["glass"]); // ss
    expect(tokenize("gas")).toEqual(["gas"]); // 5자 미만
  });

  it("R-MT-22 한 글자 단어와 불용어는 버린다", () => {
    expect(tokenize("x")).toEqual([]);
    expect(tokenize("the zorbin of a quaxite")).toEqual(["zorbin", "quaxite"]);
  });
});

describe("R-MT-23 숫자+단위", () => {
  it("숫자+단위는 토큰 하나를 더한다", () => {
    expect(tokenize("5 mM")).toContain("5mm");
    expect(tokenize("250mg")).toContain("250mg");
    expect(tokenize("37℃")).toContain("37°c"); // NFKC: ℃ → °C
  });

  it("단위 없는 숫자는 토큰이 아니다", () => {
    expect(tokenize("12 345 6.7")).toEqual([]);
    expect(tokenize("zorbin 12")).toEqual(["zorbin"]);
  });
});

describe("R-MT-24·25 한글", () => {
  it("3자 이상 어절의 조사 하나를 뗀다 (가장 긴 것)", () => {
    expect(tokenize("효소가")).toEqual(["효소"]);
    expect(tokenize("경로에서")).toEqual(["경로"]);
    expect(tokenize("세포로")).toEqual(["세포"]);
    expect(tokenize("이온이")).toEqual(["이온"]);
  });

  it("2자 어절은 조사를 떼지 않는다, 2자 미만은 버린다", () => {
    expect(tokenize("효소")).toEqual(["효소"]);
    expect(tokenize("가")).toEqual([]);
  });

  it("조사를 뗀 뒤 불용어면 버린다", () => {
    expect(tokenize("경우에")).toEqual([]);
  });

  it("R-MT-25 3자 이상이면 2-gram을 바로 뒤에 더한다", () => {
    expect(tokenize("단백질은")).toEqual(["단백질", "#단백", "#백질"]);
    expect(tokenize("단백질")).toEqual(["단백질", "#단백", "#백질"]);
  });

  it("영어와 한글이 붙어 있으면 나눈다", () => {
    expect(tokenize("ATP가 zorbin을")).toEqual(["atp", "zorbin"]);
  });
});

describe("R-MT-26 순서와 중복", () => {
  it("원문 순서, 중복 유지", () => {
    expect(tokenize("zorbin 단백질 quaxite zorbin")).toEqual(["zorbin", "단백질", "#단백", "#백질", "quaxite", "zorbin"]);
  });
});

describe("R-MT-27 목록 상수의 최소 구성원", () => {
  it("구성원", () => {
    expect(JOSA).toEqual(expect.arrayContaining(["은", "는", "이", "가", "을", "를", "의", "에", "에서", "으로", "로", "와", "과", "도", "만"]));
    expect(KO_STOPWORDS).toEqual(expect.arrayContaining(["및", "또는", "등", "것", "수", "경우"]));
    expect(EN_STOPWORDS).toEqual(expect.arrayContaining(["the", "a", "an", "of", "and", "or", "to", "in", "is", "are"]));
    expect(UNITS).toEqual(expect.arrayContaining(["mg", "g", "kg", "mL", "L", "mM", "μM", "nm", "kDa", "%", "°C"]));
  });

  it("불용어만 있으면 토큰이 없다", () => {
    for (const w of ["the", "a", "an", "of", "and", "or", "to", "in", "is", "are"]) expect(tokenize(w)).toEqual([]);
    for (const w of ["및", "또는", "등", "것", "수", "경우"]) expect(tokenize(w)).toEqual([]);
  });
});

describe("3절 isUsable", () => {
  it("단어 토큰 2개 이상 (2-gram은 세지 않음)", () => {
    for (const t of ["", "   ", "-", "①", "zorbin", "단백질", "12 34"]) expect(isUsable(t)).toBe(false);
    for (const t of ["zorbin quaxite", "단백질 효소가", "NADH 5 mM"]) expect(isUsable(t)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4.3 쪽 준비와 단독 점수
// ---------------------------------------------------------------------------

describe("R-MT-30 stripRepeatedLines", () => {
  const lines = (p: MatchPage) => p.text.split("\n").map((l) => l.trim()).filter(Boolean);

  it("6쪽: 3쪽 이상에 나온 줄은 지우고 2쪽은 남긴다", () => {
    const pages = [1, 2, 3, 4, 5, 6].map((n) =>
      pg(n, [n % 2 === 0 ? "  Course Xyz  " : "Course Xyz", n <= 3 ? "three line" : "", n <= 2 ? "two line" : "", WORDS[n]].join("\n")),
    );
    const before = structuredClone(pages);
    const out = stripRepeatedLines(pages);
    expect(pages).toEqual(before);
    expect(out.map((p) => p.page)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const p of out) {
      expect(lines(p)).not.toContain("Course Xyz");
      expect(lines(p)).not.toContain("three line");
      expect(lines(p)).toContain(WORDS[p.page]);
    }
    expect(lines(out[0])).toContain("two line");
  });

  it("한 쪽 안의 반복은 한 번만 센다", () => {
    const pages = [pg(1, "dup\ndup\ndup\n" + WORDS[1]), pg(2, "dup\n" + WORDS[2]), ...[3, 4, 5, 6].map((n) => pg(n, WORDS[n]))];
    expect(lines(stripRepeatedLines(pages)[1])).toContain("dup");
  });

  it("쪽이 적어도 최소 3쪽 기준", () => {
    const two = stripRepeatedLines([pg(1, "Course Xyz\n" + WORDS[1]), pg(2, "Course Xyz\n" + WORDS[2])]);
    for (const p of two) expect(lines(p)).toContain("Course Xyz");
    const four = stripRepeatedLines([1, 2, 3, 4].map((n) => pg(n, (n <= 3 ? "Course Xyz\n" : "") + (n <= 2 ? "two line\n" : "") + WORDS[n])));
    for (const p of four) expect(lines(p)).not.toContain("Course Xyz");
    expect(lines(four[0])).toContain("two line");
  });
});

describe("R-MT-31·33 단독 점수", () => {
  it("쪽 하나의 단어를 모두 가진 문단: 점수 1/(K1+1), 다른 쪽은 연결 없음", () => {
    const r = computeMatches([sec("s01", WORDS[1])], SIX);
    const links = r.byParagraph["s01-1"];
    expect(pagesOf(links)).toEqual([1]);
    expect(links[0].score).toBeCloseTo(FULL, 10);
  });

  it("강의록에 없는 단어는 n=0의 idf로 상한에 들어간다", () => {
    const N = 6;
    const idf1 = Math.log(1 + (N - 1 + 0.5) / (1 + 0.5));
    const idf0 = Math.log(1 + (N - 0 + 0.5) / (0 + 0.5));
    const r = computeMatches([sec("s01", "zorbin plonk")], SIX);
    const expected = idf1 / ((idf1 + idf0) * 2.2);
    if (expected >= LINK_MIN_SCORE) {
      expect(pagesOf(r.byParagraph["s01-1"])).toEqual([1]);
      expect(r.byParagraph["s01-1"][0].score).toBeCloseTo(expected, 10);
    } else {
      expect(r.byParagraph["s01-1"]).toEqual([]);
    }
  });

  it("강의록에 없는 단어가 많을수록 점수가 낮다", () => {
    const r = computeMatches([sec("s01", "zorbin quaxite"), sec("s02", "zorbin quaxite plonk vardle")], SIX);
    const a = r.byParagraph["s01-1"][0]?.score ?? 0;
    const b = r.byParagraph["s02-1"][0]?.score ?? 0;
    expect(a).toBeGreaterThan(0);
    expect(b).toBeLessThan(a);
  });
});

describe("R-MT-32 DF 컷", () => {
  it("N ≥ 4에서 절반 넘는 쪽에 나온 단어만 있는 문단은 연결 없음", () => {
    const pages = [pg(1, "zeta omega zorbin"), pg(2, "zeta omega melkase"), pg(3, "zeta omega fexol"), pg(4, "gorlit hasben ompra")];
    const r = computeMatches([sec("s01", "zeta omega")], pages);
    expect(r.byParagraph["s01-1"]).toEqual([]);
  });

  it("N < 4이면 DF 컷을 하지 않는다", () => {
    const pages = [pg(1, "zeta omega zorbin"), pg(2, "zeta omega melkase"), pg(3, "fexol trumide valnoid")];
    const r = computeMatches([sec("s01", "zeta omega")], pages);
    expect(pagesOf(r.byParagraph["s01-1"])).toEqual([1, 2]);
  });
});

describe("R-MT-30 연동: 반복 머리글은 점수에 쓰지 않는다", () => {
  it("머리글 줄만 있는 문단은 연결 없음", () => {
    const pages = [1, 2, 3, 4, 5, 6].map((n) => pg(n, "Xyzcourse Blorptitle\n" + WORDS[n]));
    const r = computeMatches([sec("s01", "Xyzcourse Blorptitle")], pages);
    expect(r.byParagraph["s01-1"]).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 4.4 문단별 연결
// ---------------------------------------------------------------------------

describe("R-MT-40 문맥 점수", () => {
  it("이웃(같은 단원)의 가중 평균: 이웃 덕분에 생긴 연결", () => {
    const r = computeMatches([sec("s01", WORDS[1], ABSENT)], SIX);
    // p1: (1·FULL + 0.5·0) / 1.5,  p2: (1·0 + 0.5·FULL) / 1.5
    expect(r.byParagraph["s01-1"][0].score).toBeCloseTo(FULL / 1.5, 10);
    const ctxOnly = (0.5 * FULL) / 1.5;
    if (ctxOnly >= LINK_MIN_SCORE) {
      expect(pagesOf(r.byParagraph["s01-2"])).toEqual([1]);
      expect(r.byParagraph["s01-2"][0].score).toBeCloseTo(ctxOnly, 10);
    } else {
      expect(r.byParagraph["s01-2"]).toEqual([]);
    }
  });

  it("단원 경계를 넘지 않는다", () => {
    const r = computeMatches([sec("s01", WORDS[1]), sec("s02", ABSENT)], SIX);
    expect(r.byParagraph["s01-1"][0].score).toBeCloseTo(FULL, 10);
    expect(r.byParagraph["s02-1"]).toEqual([]);
  });

  it("쓸 수 없는 문단은 칸 수에 세지 않는다", () => {
    const r = computeMatches([sec("s01", WORDS[1], "-", "", "①", ABSENT)], SIX);
    const ctxOnly = (0.5 * FULL) / 1.5;
    if (ctxOnly >= LINK_MIN_SCORE) expect(pagesOf(r.byParagraph["s01-5"])).toEqual([1]);
    expect(r.byParagraph["s01-1"][0].score).toBeCloseTo(FULL / 1.5, 10);
  });
});

describe("R-MT-41 연결 고르기", () => {
  it("최대 TOP_PAGES개, 점수 내림차순, 하한·상대 하한", () => {
    const r = computeMatches(MIXED_SECTIONS, MIXED_PAGES);
    let nonEmpty = 0;
    for (const links of Object.values(r.byParagraph)) {
      expect(links.length).toBeLessThanOrEqual(TOP_PAGES);
      if (links.length === 0) continue;
      nonEmpty++;
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        expect(l.score).toBeGreaterThan(0);
        expect(l.score).toBeGreaterThanOrEqual(LINK_MIN_SCORE);
        expect(l.score).toBeGreaterThanOrEqual(LINK_REL_MIN * links[0].score - 1e-12);
        if (i > 0) {
          const p = links[i - 1];
          expect(p.score > l.score || (p.score === l.score && p.page < l.page)).toBe(true);
        }
      }
    }
    expect(nonEmpty).toBeGreaterThan(3);
  });
});

describe("R-MT-42 쓸 수 없는 문단", () => {
  it("빈 문단·짧은 문단은 []", () => {
    const r = computeMatches([sec("s01", WORDS[1], "-", "", "zorbin")], SIX);
    expect(r.byParagraph["s01-2"]).toEqual([]);
    expect(r.byParagraph["s01-3"]).toEqual([]);
    expect(r.byParagraph["s01-4"]).toEqual([]);
  });
});

describe("R-MT-43 byPage", () => {
  it("byParagraph를 뒤집어 점수 내림차순(동점은 입력 순서) 최대 TOP_PARAGRAPHS개", () => {
    // 같은 글자의 문단 7개 → 쪽 1에 7개 연결, byPage는 5개
    const many = Array.from({ length: 7 }, (_, i) => sec(`s${i + 1}`, WORDS[1]));
    for (const [sections, pages] of [
      [MIXED_SECTIONS, MIXED_PAGES],
      [many, SIX],
    ] as const) {
      const r = computeMatches(sections, pages);
      const order = sections.flatMap((s) => s.paragraphs.map((p) => p.id));
      for (const p of pages) {
        const expected = order
          .flatMap((id) => r.byParagraph[id].filter((l) => l.page === p.page).map((l) => ({ paragraphId: id, score: l.score })))
          .sort((a, b) => b.score - a.score || order.indexOf(a.paragraphId) - order.indexOf(b.paragraphId))
          .slice(0, TOP_PARAGRAPHS);
        expect(r.byPage[p.page]).toEqual(expected);
      }
    }
    expect(computeMatches(many, SIX).byPage[1]).toHaveLength(TOP_PARAGRAPHS);
  });
});

// ---------------------------------------------------------------------------
// 4.5 confident
// ---------------------------------------------------------------------------

describe("R-MT-50 문단 confident", () => {
  const only = (minScore: number, minMargin: number) => ({ confidence: { minScore, minMargin } });

  it("①②③을 모두 만족하면 true", () => {
    const r = computeMatches([sec("s01", WORDS[1])], SIX, only(0, 0));
    expect(r.byParagraph["s01-1"][0].confident).toBe(true);
  });

  it("① 점수 하한", () => {
    const at = computeMatches([sec("s01", WORDS[1])], SIX, only(FULL - 1e-9, 0));
    const above = computeMatches([sec("s01", WORDS[1])], SIX, only(FULL + 1e-9, 0));
    expect(at.byParagraph["s01-1"][0].confident).toBe(true);
    expect(above.byParagraph["s01-1"][0].confident).toBe(false);
  });

  it("② 여유: 다음 후보가 0점이면 여유 1", () => {
    const r = computeMatches([sec("s01", WORDS[1])], SIX, only(0, 1));
    expect(r.byParagraph["s01-1"][0].confident).toBe(true);
  });

  it("② 여유: 같은 점수의 다음 후보가 있으면 여유 0", () => {
    const pages = [pg(1, WORDS[1]), pg(2, WORDS[1]), pg(3, WORDS[3]), pg(4, WORDS[4]), pg(5, WORDS[5]), pg(6, WORDS[6])];
    const strict = computeMatches([sec("s01", WORDS[1])], pages, only(0, 0.01));
    const loose = computeMatches([sec("s01", WORDS[1])], pages, only(0, 0));
    expect(pagesOf(strict.byParagraph["s01-1"])).toEqual([1, 2]);
    expect(strict.byParagraph["s01-1"].map((l) => l.confident)).toEqual([false, false]);
    expect(loose.byParagraph["s01-1"][0].confident).toBe(true);
  });

  it("③ 이웃 덕분에만 생긴 연결은 confident가 아니다", () => {
    const r = computeMatches([sec("s01", WORDS[1], ABSENT)], SIX, only(0, 0));
    for (const l of r.byParagraph["s01-2"]) expect(l.confident).toBe(false);
    expect(r.byParagraph["s01-1"][0].confident).toBe(true);
  });
});

describe("R-MT-51 단원 confident", () => {
  it("단원 점수와 여유로 판정", () => {
    const s = [sec("s01", WORDS[1])];
    const yes = computeMatches(s, SIX, { sectionConfidence: { minScore: 0, minMargin: 1 } });
    const no = computeMatches(s, SIX, { sectionConfidence: { minScore: FULL + 1e-9, minMargin: 0 } });
    expect(yes.bySection[0].pages[0].confident).toBe(true);
    expect(no.bySection[0].pages[0].confident).toBe(false);
  });
});

describe("R-MT-52~54 기준값과 options", () => {
  it("options 없이 부른 결과 = DEFAULT_*를 넘긴 결과", () => {
    expect(computeMatches(MIXED_SECTIONS, MIXED_PAGES)).toEqual(
      computeMatches(MIXED_SECTIONS, MIXED_PAGES, { confidence: DEFAULT_CONFIDENCE, sectionConfidence: DEFAULT_SECTION_CONFIDENCE }),
    );
  });

  it("options는 confident 말고는 바꾸지 않는다 (순위·점수·연결 수)", () => {
    const base = computeMatches(MIXED_SECTIONS, MIXED_PAGES);
    for (const opt of [
      { confidence: { minScore: 0, minMargin: 0 }, sectionConfidence: { minScore: 0, minMargin: 0 } },
      { confidence: { minScore: 1, minMargin: 1 }, sectionConfidence: { minScore: 1, minMargin: 1 } },
    ]) {
      expect(withoutConfident(computeMatches(MIXED_SECTIONS, MIXED_PAGES, opt))).toEqual(withoutConfident(base));
    }
  });

  it("기준 (1, 1)이면 confident가 하나도 없다 (점수는 1 미만)", () => {
    const r = computeMatches(MIXED_SECTIONS, MIXED_PAGES, {
      confidence: { minScore: 1, minMargin: 1 },
      sectionConfidence: { minScore: 1, minMargin: 1 },
    });
    expect(Object.values(r.byParagraph).flat().some((l) => l.confident)).toBe(false);
    expect(r.bySection.flatMap((s) => s.pages).some((l) => l.confident)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4.6 단원별 연결
// ---------------------------------------------------------------------------

describe("R-MT-55·56 단원 점수", () => {
  it("쓸 수 있는 문단의 단독 점수 평균 (이웃 가중 아님)", () => {
    const r = computeMatches([sec("s01", WORDS[1]), sec("s02", WORDS[1], "-", WORDS[2])], SIX);
    expect(r.bySection[0].pages.map((l) => l.page)).toEqual([1]);
    expect(r.bySection[0].pages[0].score).toBeCloseTo(FULL, 10);
    const b = r.bySection[1].pages;
    expect(b.map((l) => l.page)).toEqual([1, 2]);
    expect(b[0].score).toBeCloseTo(FULL / 2, 10);
    expect(b[1].score).toBeCloseTo(FULL / 2, 10);
  });

  it("최대 SECTION_TOP_PAGES개, 내림차순, 상대 하한", () => {
    const all = sec("s00", WORDS[1], WORDS[2], WORDS[3], WORDS[4], WORDS[5], WORDS[6]);
    const r = computeMatches([all, ...MIXED_SECTIONS], [...SIX.map((p) => pg(p.page + 100, p.text)), ...MIXED_PAGES]);
    for (const s of r.bySection) {
      expect(s.pages.length).toBeLessThanOrEqual(SECTION_TOP_PAGES);
      for (let i = 0; i < s.pages.length; i++) {
        expect(s.pages[i].score).toBeGreaterThan(0);
        expect(s.pages[i].score).toBeGreaterThanOrEqual(LINK_REL_MIN * s.pages[0].score - 1e-12);
        if (i > 0) expect(s.pages[i - 1].score >= s.pages[i].score).toBe(true);
      }
    }
    expect(r.bySection[0].pages).toHaveLength(SECTION_TOP_PAGES);
  });
});

describe("R-MT-57 range", () => {
  it("한 쪽에 몰리면 그 쪽 하나", () => {
    expect(computeMatches([sec("s01", WORDS[1])], SIX).bySection[0].range).toEqual({ from: 1, to: 1 });
  });

  it("이웃한 두 쪽에 반씩이면 RANGE_MASS에 따라", () => {
    const r = computeMatches([sec("s01", WORDS[3], WORDS[4])], SIX);
    expect(r.bySection[0].range).toEqual(RANGE_MASS > 0.5 ? { from: 3, to: 4 } : { from: 3, to: 3 });
  });

  it("쪽 번호에 빈 곳이 있어도 쪽 순서로 연속 구간, 같으면 앞쪽", () => {
    const pages = [pg(1, WORDS[2]), pg(2, WORDS[3]), pg(5, WORDS[1]), pg(7, WORDS[4]), pg(9, WORDS[1]), pg(10, WORDS[5]), pg(11, WORDS[6])];
    const r = computeMatches([sec("s01", WORDS[1])], pages);
    expect(r.bySection[0].range).toEqual(RANGE_MASS > 0.5 ? { from: 5, to: 9 } : { from: 5, to: 5 });
  });
});

describe("R-MT-58 range null", () => {
  it("쓸 수 있는 문단이 없거나 점수 합이 0", () => {
    const r = computeMatches([sec("s01", "-", ""), sec("s02", ABSENT)], SIX);
    for (const s of r.bySection) {
      expect(s.pages).toEqual([]);
      expect(s.range).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// 4.7 연결 약한 쪽
// ---------------------------------------------------------------------------

describe("R-MT-59 weakPages", () => {
  it("연결 없는 쪽을 오름차순으로, coverage는 문맥 점수 최댓값", () => {
    const r = computeMatches([sec("s01", WORDS[1])], [...SIX].reverse());
    expect(r.weakPages).toEqual([2, 3, 4, 5, 6].map((page) => ({ page, coverage: 0 })));
    for (const w of r.weakPages) expect(r.byPage[w.page]).toEqual([]);
  });

  it("byPage가 빈 쪽과 정확히 같다", () => {
    const r = computeMatches(MIXED_SECTIONS, MIXED_PAGES);
    const empty = MIXED_PAGES.map((p) => p.page).filter((p) => r.byPage[p].length === 0);
    expect(r.weakPages.map((w) => w.page)).toEqual(empty);
  });
});
