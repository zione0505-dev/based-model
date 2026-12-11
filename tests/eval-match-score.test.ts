// 명세: docs/specs/matches.md 6절 (R-MV-10~13, R-MV-20~25, R-MV-30·35~37)
// 가짜 문단·정답·키워드·MatchResult만 쓴다. 실제 테스트 세트 파일은 쓰지 않는다.
import { describe, expect, it } from "vitest";
import {
  answerSections,
  confidenceGrid,
  findRemovedParagraphs,
  MIN_CONFIDENT_SAMPLE,
  pairRemoved,
  pickConfidence,
  scoreMatches,
  weakPageScore,
  type MatchEvalInput,
  type NoteText,
  type Pairing,
  type TuneRow,
} from "../scripts/eval/matchScore";
import type { MatchResult, MatchSection, PageLink } from "../shared/matches";

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

const nt = (id: string, text: string): NoteText => ({ id, text });
const link = (page: number, score: number, confident = false): PageLink => ({ page, score, confident });
const pair = (paragraphId: string, answerId: string): Pairing => ({ paragraphId, answerId, via: "removedText" });

// ---------------------------------------------------------------------------
// R-MV-10 지운 문단
// ---------------------------------------------------------------------------

describe("R-MV-10 findRemovedParagraphs", () => {
  it("original에만 있는 빈 문단이 아닌 문단 id를 original 순서로", () => {
    const original = [nt("o1", "alpha"), nt("o2", "beta"), nt("o3", ""), nt("o4", "gamma"), nt("o5", "delta"), nt("o6", "   ")];
    const planted = [nt("q1", "alpha"), nt("q2", " gamma "), nt("q3", "epsilon")];
    expect(findRemovedParagraphs(original, planted)).toEqual(["o2", "o5"]);
  });

  it("같은 글자가 여러 번 나오면 개수만큼 남긴다", () => {
    const original = [nt("o1", "same"), nt("o2", "other"), nt("o3", "same")];
    const planted = [nt("q1", "same"), nt("q2", "other")];
    expect(findRemovedParagraphs(original, planted)).toHaveLength(1);
  });

  it("바뀐 것이 없으면 []", () => {
    const xs = [nt("o1", "alpha"), nt("o2", "beta")];
    expect(findRemovedParagraphs(xs, xs.map((x) => ({ ...x })))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// R-MV-11 짝짓기
// ---------------------------------------------------------------------------

describe("R-MV-11 pairRemoved", () => {
  const answers = [
    { id: "k1", removedText: "Alpha beta\ngamma" },
    { id: "k2", removedText: "zeta eta" },
    { id: "k3", removedText: "gamma" },
  ];

  it("removedText 포함 관계 (공백·대소문자·NFKC 무시, answers 순서로 첫 정답)", () => {
    const { pairs, unpaired } = pairRemoved([nt("r1", "ＢＥＴＡ gamma"), nt("r2", "ZETA  ETA theta")], answers);
    expect(pairs).toEqual([
      { paragraphId: "r1", answerId: "k1", via: "removedText" },
      { paragraphId: "r2", answerId: "k2", via: "removedText" },
    ]);
    expect(unpaired).toEqual([]);
  });

  it("짝이 없으면 키워드가 가장 많이 든 정답, 같으면 answers 순서", () => {
    const keywords = { k3: ["noth", "foo"], k2: ["here", "thing"], k1: ["bar"] };
    const { pairs } = pairRemoved([nt("r3", "nothing here"), nt("r6", "foo bar")], answers, keywords);
    expect(pairs).toEqual([
      { paragraphId: "r3", answerId: "k2", via: "keywords" },
      { paragraphId: "r6", answerId: "k1", via: "keywords" },
    ]);
  });

  it("짝이 없거나 빈 글자면 unpaired (입력 순서)", () => {
    const { pairs, unpaired } = pairRemoved([nt("r4", "xyz"), nt("r5", "   "), nt("r7", "qqq")], answers, { k1: ["nomatch"] });
    expect(pairs).toEqual([]);
    expect(unpaired).toEqual(["r4", "r5", "r7"]);
  });

  it("keywords가 없어도 동작", () => {
    expect(pairRemoved([nt("r4", "xyz")], answers).unpaired).toEqual(["r4"]);
  });
});

// ---------------------------------------------------------------------------
// R-MV-13 정답 단원
// ---------------------------------------------------------------------------

describe("R-MV-13 answerSections", () => {
  const sections: MatchSection[] = [
    { id: "S1", paragraphs: [nt("o1", "a"), nt("o2", "b")] },
    { id: "S2", paragraphs: [nt("o3", "c"), nt("o4", "d"), nt("o5", "e")] },
  ];

  it("짝지은 문단이 가장 많은 단원, 같으면 앞 단원, 짝 없는 정답은 키 없음", () => {
    const pairs = [pair("o2", "k1"), pair("o4", "k1"), pair("o5", "k1"), pair("o1", "k2"), pair("o4", "k2")];
    expect(answerSections(pairs, sections)).toEqual({ k1: "S2", k2: "S1" });
  });
});

// ---------------------------------------------------------------------------
// R-MV-20~23·35·36 scoreMatches
// ---------------------------------------------------------------------------

describe("scoreMatches", () => {
  const sections: MatchSection[] = [
    { id: "S1", paragraphs: [nt("a", "."), nt("b", "."), nt("c", ".")] },
    { id: "S2", paragraphs: [nt("d", "."), nt("e", ".")] },
    { id: "S3", paragraphs: [nt("f", ".")] },
  ];
  const result: MatchResult = {
    version: "matches/test",
    byParagraph: {
      a: [link(12, 0.5, true), link(10, 0.4), link(3, 0.3)], // 1위 틀림, 상위 3 적중, confident 틀림
      b: [link(11, 0.6, true)], //                              1위 적중, confident 적중
      c: [link(1, 0.2, true)], //                               짝 없음 (② 분모·분자에만)
      d: [], //                                                 빈 연결
      e: [link(32, 0.2), link(1, 0.1)], //                      ±1쪽일 때만 적중
      f: [],
    },
    byPage: {},
    bySection: [
      { sectionId: "S1", pages: [link(10, 0.7, true)], range: { from: 9, to: 12 } },
      { sectionId: "S2", pages: [link(20, 0.5), link(30, 0.4, true)], range: { from: 20, to: 30 } },
      { sectionId: "S3", pages: [], range: null },
    ],
    weakPages: [],
  };
  const input: MatchEvalInput = {
    result,
    sections,
    pairs: [pair("a", "k1"), pair("b", "k1"), pair("d", "k2"), pair("e", "k3")],
    ranges: { k1: { from: 10, to: 11 }, k2: { from: 20, to: 20 }, k3: { from: 30, to: 31 } },
    usableParagraphIds: ["a", "b", "c", "e"],
    pageCount: 40,
  };

  it("R-MV-20·36 지표 A (문단)", () => {
    expect(scoreMatches(input).paragraphs).toEqual({ paired: 4, top1: 1, top3: 2, empty: 1, top3Loose: 3 });
  });

  it("R-MV-21 지표 B (정답 단위)", () => {
    expect(scoreMatches(input).answers).toEqual({ withPairs: 3, top3: 1 });
  });

  it("R-MV-22 지표 C (confident)", () => {
    expect(scoreMatches(input).confident).toEqual({
      pairedConfident: 2,
      pairedHit: 1,
      precision: 0.5,
      usable: 4,
      usableConfident: 3,
      sectionAnswers: 3,
      sectionConfident: 1,
      sectionHit: 1,
      sectionPrecision: 1,
    });
  });

  it("R-MV-23·35 지표 D (범위 포함·겹침·폭)", () => {
    const d = scoreMatches(input).ranges;
    expect(d).toMatchObject({ answers: 3, contained: 2, overlapped: 3, nullSections: 1 });
    expect(d.meanWidth).toBeCloseTo((4 / 40 + 11 / 40) / 2, 12);
    expect(d.maxWidth).toBeCloseTo(11 / 40, 12);
  });

  it("R-MV-35 분모가 0이면 null", () => {
    const empty: MatchEvalInput = {
      result: {
        version: "matches/test",
        byParagraph: { a: [link(1, 0.2)], d: [] },
        byPage: {},
        bySection: [{ sectionId: "S1", pages: [], range: null }],
        weakPages: [],
      },
      sections: [{ id: "S1", paragraphs: [nt("a", "."), nt("d", ".")] }],
      pairs: [pair("a", "k1")],
      ranges: { k1: { from: 5, to: 5 } },
      usableParagraphIds: ["a"],
      pageCount: 10,
    };
    const s = scoreMatches(empty);
    expect(s.confident.precision).toBeNull();
    expect(s.confident.sectionPrecision).toBeNull();
    expect(s.ranges.meanWidth).toBeNull();
    expect(s.ranges.maxWidth).toBeNull();
    expect(s.ranges).toMatchObject({ answers: 1, contained: 0, overlapped: 0, nullSections: 1 });
  });
});

// ---------------------------------------------------------------------------
// R-MV-24 weakPageScore
// ---------------------------------------------------------------------------

describe("R-MV-24 weakPageScore", () => {
  it("weak 쪽 수와 정답 범위에 weak 쪽이 든 정답 수", () => {
    const result: MatchResult = {
      version: "matches/test",
      byParagraph: {},
      byPage: {},
      bySection: [],
      weakPages: [
        { page: 5, coverage: 0 },
        { page: 11, coverage: 0.1 },
      ],
    };
    expect(weakPageScore(result, { k1: { from: 10, to: 11 }, k2: { from: 20, to: 20 } })).toEqual({ weakPages: 2, answersHit: 1 });
  });
});

// ---------------------------------------------------------------------------
// R-MV-30·37 기준 고르기
// ---------------------------------------------------------------------------

describe("R-MV-30 confidenceGrid", () => {
  it("12 × 11 조합, minScore 오름차순 → minMargin 오름차순, 소수 둘째 자리", () => {
    const g = confidenceGrid();
    expect(g).toHaveLength(132);
    expect(g[0]).toEqual({ minScore: 0.05, minMargin: 0 });
    expect(g[1]).toEqual({ minScore: 0.05, minMargin: 0.05 });
    expect(g[11]).toEqual({ minScore: 0.1, minMargin: 0 });
    expect(g[131]).toEqual({ minScore: 0.6, minMargin: 0.5 });
    for (const t of g) {
      expect(Number(t.minScore.toFixed(2))).toBe(t.minScore);
      expect(Number(t.minMargin.toFixed(2))).toBe(t.minMargin);
    }
  });
});

describe("R-MV-37 pickConfidence", () => {
  const row = (minScore: number, minMargin: number, confident: number, hits: number): TuneRow => ({
    thresholds: { minScore, minMargin },
    confident,
    hits,
  });
  const rows = [row(0.1, 0, 20, 15), row(0.2, 0, 12, 10), row(0.3, 0.1, 12, 11), row(0.3, 0.2, 12, 10), row(0.5, 0, 0, 0)];

  it("정밀도 ≥ 목표 중 confident 최대, 같으면 minScore 큰 것, 그다음 minMargin 큰 것", () => {
    expect(pickConfidence(rows, 0.8)).toEqual({
      thresholds: { minScore: 0.3, minMargin: 0.2 },
      confident: 12,
      hits: 10,
      precision: 10 / 12,
      sampleShort: false,
    });
  });

  it("목표와 같은 정밀도도 포함", () => {
    expect(pickConfidence([row(0.1, 0, 10, 8)], 0.8).thresholds).toEqual({ minScore: 0.1, minMargin: 0 });
  });

  it("고를 행이 없으면 null", () => {
    expect(pickConfidence(rows, 0.95)).toEqual({ thresholds: null, confident: 0, hits: 0, precision: null, sampleShort: true });
  });

  it(`confident < MIN_CONFIDENT_SAMPLE(${MIN_CONFIDENT_SAMPLE})이면 표본 부족`, () => {
    expect(MIN_CONFIDENT_SAMPLE).toBe(10);
    expect(pickConfidence([row(0.1, 0, 5, 5)], 0.8).sampleShort).toBe(true);
  });
});
