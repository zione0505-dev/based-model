// 명세: docs/specs/eval-testsets.md 3·4절
// 가짜 정답·키워드·지적만 쓴다. 실제 테스트 세트 파일과 API는 쓰지 않는다.
import { describe, expect, it } from "vitest";
import {
  categoryFlips,
  estimateCost,
  EvalInputError,
  normalizeText,
  parsePageRange,
  scoreRun,
  sumUsage,
  validateEvalInput,
  type KeyFile,
  type Keywords,
  type LectureInfo,
  type RunScore,
} from "../scripts/eval/score";
import type { Category, Issue } from "../shared/types";

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

const KEY: KeyFile = {
  set: "가짜 세트",
  answers: [
    { id: "k1", concept: "알파 개념", heading: "알파", sourcePage: "p.10–11", category: "essential" },
    { id: "k2", concept: "베타 개념", heading: "베타", sourcePage: "p.20", category: "supplement" },
    { id: "k3", concept: "감마 개념", heading: "감마", sourcePage: "p.30–32", category: "essential" },
  ],
};

const KW: Keywords = {
  k1: ["알파", "alpha"],
  k2: ["베타 결합", "β(1→4)"],
  k3: ["Gamma"],
};

const LECTURE: LectureInfo = { pageCount: 40, unreadablePages: [5, 31] };

let seq = 0;
function iss(p: {
  concept: string;
  sourcePage: number;
  category?: Category;
  suggestedText?: string | null;
  reason?: string;
}): Issue {
  seq++;
  return {
    id: `s01-${seq}`,
    section: "s01",
    concept: p.concept,
    category: p.category ?? "essential",
    reason: p.reason ?? "가짜 이유",
    sourcePage: p.sourcePage,
    sourceQuote: "가짜 인용",
    suggestedText: p.suggestedText === undefined ? null : p.suggestedText,
    targetParagraphId: "p001",
    targetText: "가짜 문단",
  };
}

function score(issues: Issue[], key = KEY, kw = KW, lecture = LECTURE): RunScore {
  return scoreRun(key, kw, issues, lecture);
}

function kindOf(r: RunScore, i: number) {
  const c = r.issues[i];
  return { kind: c.kind, answerId: c.answerId };
}

function answer(r: RunScore, id: string) {
  const a = r.answers.find((x) => x.id === id);
  if (!a) throw new Error(`no answer ${id}`);
  return a;
}

function keyWith(patch: Partial<KeyFile["answers"][number]>, index = 0): KeyFile {
  return { ...KEY, answers: KEY.answers.map((a, i) => (i === index ? { ...a, ...patch } : a)) };
}

const USAGE0 = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };

// ---------------------------------------------------------------------------
// 3절 텍스트 정규화
// ---------------------------------------------------------------------------

describe("normalizeText (3절)", () => {
  it("공백과 문장부호를 지우고 소문자로 바꾼다", () => {
    expect(normalizeText("Si–Si 결합")).toBe("sisi결합");
    expect(normalizeText("베타 1,4")).toBe("베타14");
  });
  it("기호는 남긴다: β(1→4) → β1→4", () => {
    expect(normalizeText("β(1→4)")).toBe("β1→4");
  });
  it("NFKC를 적용한다 (전각 → 반각)", () => {
    expect(normalizeText("ＡＢＣ")).toBe("abc");
  });
});

// ---------------------------------------------------------------------------
// 3절 쪽 범위, R-E-02
// ---------------------------------------------------------------------------

describe("parsePageRange (3절, R-E-02)", () => {
  it("한 쪽: p.20 → [20, 20]", () => {
    expect(parsePageRange("p.20")).toEqual({ from: 20, to: 20 });
  });
  it("en dash 범위: p.12–13 → [12, 13]", () => {
    expect(parsePageRange("p.12–13")).toEqual({ from: 12, to: 13 });
  });
  it.each(["p.12-13", "p.12~13", "p.12—13", "12–13", "p 12 – 13", "p12-13"])(
    "다른 구분자·표기도 인정한다: %s",
    (s) => {
      expect(parsePageRange(s)).toEqual({ from: 12, to: 13 });
    },
  );
  it.each(["", "p.", "abc", "p.13–12", "p.0", "p.0–3", "p.1–2–3", "p.1.5"])(
    "해석할 수 없거나 범위가 잘못되면 EvalInputError: %j",
    (s) => {
      expect(() => parsePageRange(s)).toThrow(EvalInputError);
    },
  );
});

// ---------------------------------------------------------------------------
// R-E-01~03 입력 검사
// ---------------------------------------------------------------------------

describe("validateEvalInput (R-E-01~03)", () => {
  it("올바른 입력은 통과한다", () => {
    expect(() => validateEvalInput(KEY, KW)).not.toThrow();
  });
  it("R-E-01: answers가 비면 오류", () => {
    expect(() => validateEvalInput({ ...KEY, answers: [] }, {})).toThrow(EvalInputError);
  });
  it("R-E-01: 같은 id가 두 번이면 오류", () => {
    expect(() => validateEvalInput(keyWith({ id: "k2" }, 0), KW)).toThrow(EvalInputError);
  });
  it("R-E-01: category가 잘못되면 오류", () => {
    expect(() => validateEvalInput(keyWith({ category: "important" as Category }), KW)).toThrow(EvalInputError);
  });
  it("R-E-02: sourcePage를 해석할 수 없으면 오류", () => {
    expect(() => validateEvalInput(keyWith({ sourcePage: "p.?" }), KW)).toThrow(EvalInputError);
  });
  it("R-E-03: 키워드에 정답 id가 빠지면 오류", () => {
    const { k3: _drop, ...rest } = KW; // eslint-disable-line @typescript-eslint/no-unused-vars
    expect(() => validateEvalInput(KEY, rest)).toThrow(EvalInputError);
  });
  it("R-E-03: 정답에 없는 키워드 id가 있으면 오류", () => {
    expect(() => validateEvalInput(KEY, { ...KW, k9: ["x"] })).toThrow(EvalInputError);
  });
  it("R-E-03: 키워드 배열이 비면 오류", () => {
    expect(() => validateEvalInput(KEY, { ...KW, k2: [] })).toThrow(EvalInputError);
  });
  it("R-E-03: 정규화 결과가 빈 키워드가 있으면 오류", () => {
    expect(() => validateEvalInput(KEY, { ...KW, k2: ["베타", " - "] })).toThrow(EvalInputError);
  });
  it("scoreRun도 입력이 잘못되면 EvalInputError", () => {
    expect(() => score([], KEY, { ...KW, k1: [] })).toThrow(EvalInputError);
  });
});

// ---------------------------------------------------------------------------
// 4.2절 지적 분류
// ---------------------------------------------------------------------------

describe("지적 분류 (R-E-10~15)", () => {
  it("R-E-10: 쪽과 concept 키워드가 맞으면 정답 일치", () => {
    const r = score([iss({ concept: "알파 결합의 안정성", sourcePage: 10 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "matched", answerId: "k1" });
  });
  it("R-E-10: suggestedText에만 키워드가 있어도 정답 일치", () => {
    const r = score([iss({ concept: "결합 비교", sourcePage: 11, suggestedText: "Alpha 결합은 …" })]);
    expect(kindOf(r, 0)).toEqual({ kind: "matched", answerId: "k1" });
  });
  it("3절: 정규화 후 부분 일치 (대소문자·괄호·공백)", () => {
    const r = score([
      iss({ concept: "ALPHA", sourcePage: 10 }),
      iss({ concept: "β1→4 결합", sourcePage: 20 }),
      iss({ concept: "베타결합 구조", sourcePage: 20 }),
    ]);
    expect(r.issues.map((c) => c.kind)).toEqual(["matched", "matched", "matched"]);
  });
  it("3절: reason에만 키워드가 있으면 키워드 맞음이 아니다", () => {
    const r = score([iss({ concept: "결합 비교", sourcePage: 10, reason: "알파가 빠짐" })]);
    expect(kindOf(r, 0)).toEqual({ kind: "candidate", answerId: "k1" });
  });
  it("3절: suggestedText가 null이어도 동작한다", () => {
    const r = score([iss({ concept: "결합 비교", sourcePage: 33, suggestedText: null })]);
    expect(kindOf(r, 0)).toEqual({ kind: "falsePositive", answerId: null });
  });
  it("R-E-11: 쪽만 맞으면 찾음 후보", () => {
    const r = score([iss({ concept: "다른 개념", sourcePage: 31 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "candidate", answerId: "k3" });
  });
  it("R-E-12: 키워드만 맞고 쪽이 범위 밖이면 쪽 불일치", () => {
    const r = score([iss({ concept: "알파 결합", sourcePage: 25 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "pageMismatch", answerId: "k1" });
  });
  it("R-E-12: 여러 정답의 키워드가 맞으면 answers 순서로 첫 정답", () => {
    const r = score([iss({ concept: "gamma와 alpha 비교", sourcePage: 25 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "pageMismatch", answerId: "k1" });
  });
  it("R-E-13: 쪽도 키워드도 안 맞으면 틀린 지적 후보", () => {
    const r = score([iss({ concept: "전혀 다른 개념", sourcePage: 25 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "falsePositive", answerId: null });
  });
  it("3절: 범위 경계는 포함하고 ±1쪽은 허용하지 않는다", () => {
    const r = score([
      iss({ concept: "알파", sourcePage: 9 }),
      iss({ concept: "알파", sourcePage: 10 }),
      iss({ concept: "알파", sourcePage: 11 }),
      iss({ concept: "알파", sourcePage: 12 }),
    ]);
    expect(r.issues.map((c) => c.kind)).toEqual(["pageMismatch", "matched", "matched", "pageMismatch"]);
  });
  it("R-E-15: 쪽 맞음이 키워드 맞음보다 앞선다 (k1 쪽 + k3 키워드 → k1 찾음 후보)", () => {
    const r = score([iss({ concept: "Gamma 개념", sourcePage: 10 })]);
    expect(kindOf(r, 0)).toEqual({ kind: "candidate", answerId: "k1" });
  });
  it("R-E-15: 쪽 범위가 겹치면 answers 순서로 첫 정답", () => {
    const key: KeyFile = {
      set: "겹침",
      answers: [
        { id: "a", concept: "", heading: "", sourcePage: "p.5–8", category: "essential" },
        { id: "b", concept: "", heading: "", sourcePage: "p.7–9", category: "essential" },
      ],
    };
    const kw = { a: ["에이"], b: ["비이"] };
    const r = score(
      [
        iss({ concept: "에이 비이", sourcePage: 7 }),
        iss({ concept: "비이", sourcePage: 7 }),
        iss({ concept: "무관", sourcePage: 7 }),
      ],
      key,
      kw,
    );
    expect(kindOf(r, 0)).toEqual({ kind: "matched", answerId: "a" });
    expect(kindOf(r, 1)).toEqual({ kind: "matched", answerId: "b" });
    expect(kindOf(r, 2)).toEqual({ kind: "candidate", answerId: "a" });
  });
  it("분류 결과는 issues 순서와 위치(index)를 지킨다", () => {
    const issues = [iss({ concept: "x", sourcePage: 1 }), iss({ concept: "알파", sourcePage: 10 })];
    const r = score(issues);
    expect(r.issues.map((c) => c.index)).toEqual([0, 1]);
    expect(r.issues[1].issue).toEqual(issues[1]);
  });
});

// ---------------------------------------------------------------------------
// 4.3절 정답별 판정
// ---------------------------------------------------------------------------

describe("정답별 판정 (R-E-20~25)", () => {
  it("R-E-20: 정답 일치 지적이 여러 개여도 찾음은 1번", () => {
    const r = score([
      iss({ concept: "알파 1", sourcePage: 10 }),
      iss({ concept: "알파 2", sourcePage: 11 }),
    ]);
    expect(answer(r, "k1").found).toBe(true);
    expect(answer(r, "k1").matchedIndices).toEqual([0, 1]);
    expect(r.totals.found).toBe(1);
  });
  it("R-E-21: 정답 일치 지적 중 하나라도 category가 같으면 중요도 일치", () => {
    const r = score([
      iss({ concept: "알파 1", sourcePage: 10, category: "optional" }),
      iss({ concept: "알파 2", sourcePage: 10, category: "essential" }),
    ]);
    expect(answer(r, "k1").categoryMatch).toBe(true);
  });
  it("R-E-21: 모두 다르면 중요도 불일치", () => {
    const r = score([iss({ concept: "베타 결합", sourcePage: 20, category: "essential" })]);
    expect(answer(r, "k2").found).toBe(true);
    expect(answer(r, "k2").categoryMatch).toBe(false);
  });
  it("R-E-22: 중복 지적 수 = 일치 지적 수 − 1, 합계에 더하고 틀린 지적 후보에 넣지 않는다", () => {
    const r = score([
      iss({ concept: "알파 1", sourcePage: 10 }),
      iss({ concept: "알파 2", sourcePage: 10 }),
      iss({ concept: "알파 3", sourcePage: 11 }),
      iss({ concept: "Gamma 1", sourcePage: 30 }),
      iss({ concept: "Gamma 2", sourcePage: 32 }),
    ]);
    expect(answer(r, "k1").duplicates).toBe(2);
    expect(answer(r, "k3").duplicates).toBe(1);
    expect(answer(r, "k2").duplicates).toBe(0);
    expect(r.totals.duplicates).toBe(3);
    expect(r.totals.falsePositives).toBe(0);
  });
  it("R-E-23: 대표 category는 배열에서 가장 앞의 일치 지적의 category", () => {
    const r = score([
      iss({ concept: "무관", sourcePage: 1, category: "essential" }),
      iss({ concept: "알파 1", sourcePage: 10, category: "supplement" }),
      iss({ concept: "알파 2", sourcePage: 10, category: "essential" }),
    ]);
    expect(answer(r, "k1").representativeCategory).toBe("supplement");
  });
  it("찾지 못한 정답: found false, 중요도 false, 중복 0, 대표 category null", () => {
    const r = score([]);
    expect(answer(r, "k2")).toMatchObject({
      found: false,
      categoryMatch: false,
      matchedIndices: [],
      duplicates: 0,
      representativeCategory: null,
    });
  });
  it("정답에 쪽 범위를 붙인다", () => {
    const r = score([]);
    expect(answer(r, "k1").range).toEqual({ from: 10, to: 11 });
    expect(answer(r, "k2").range).toEqual({ from: 20, to: 20 });
  });
  it("R-E-24: 범위 안의 글자 못 읽는 쪽만 오름차순으로 붙인다 (판정에는 영향 없음)", () => {
    const r = score([iss({ concept: "Gamma", sourcePage: 31 })], KEY, KW, {
      pageCount: 40,
      unreadablePages: [32, 5, 30],
    });
    expect(answer(r, "k3").unreadablePages).toEqual([30, 32]);
    expect(answer(r, "k1").unreadablePages).toEqual([]);
    expect(answer(r, "k3").found).toBe(true);
  });
  it("R-E-25: 강의록에 없는 쪽을 붙인다", () => {
    const r = score([], KEY, KW, { pageCount: 30, unreadablePages: [] });
    expect(answer(r, "k3").pagesOutOfLecture).toEqual([31, 32]);
    expect(answer(r, "k2").pagesOutOfLecture).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 4.4절 실행 지표
// ---------------------------------------------------------------------------

describe("실행 지표 (4.4절, R-E-30)", () => {
  const issues = [
    iss({ concept: "알파", sourcePage: 10, category: "essential" }), // k1 일치, 중요도 맞음
    iss({ concept: "알파 다시", sourcePage: 11, category: "optional" }), // k1 중복
    iss({ concept: "베타 결합", sourcePage: 20, category: "essential" }), // k2 일치, 중요도 틀림
    iss({ concept: "다른 것", sourcePage: 31 }), // k3 찾음 후보
    iss({ concept: "Gamma", sourcePage: 2 }), // k3 쪽 불일치
    iss({ concept: "무관 1", sourcePage: 3 }), // 틀린 후보
    iss({ concept: "무관 2", sourcePage: 4 }), // 틀린 후보
  ];

  it("각 지표를 센다", () => {
    expect(score(issues).totals).toEqual({
      answers: 3,
      found: 2,
      categoryMatched: 1,
      categoryAgreement: 0.5,
      matched: 3,
      candidates: 1,
      pageMismatches: 1,
      falsePositives: 2,
      duplicates: 1,
    });
  });
  it("R-E-30: 분류 합 = 지적 수, 정답 일치 = 찾은 수 + 중복", () => {
    const t = score(issues).totals;
    expect(t.matched + t.candidates + t.pageMismatches + t.falsePositives).toBe(issues.length);
    expect(t.matched).toBe(t.found + t.duplicates);
  });
  it("찾은 수가 0이면 중요도 일치는 null", () => {
    const t = score([iss({ concept: "무관", sourcePage: 1 })]).totals;
    expect(t.found).toBe(0);
    expect(t.categoryAgreement).toBeNull();
  });
  it("R-E-04: 인자를 바꾸지 않는다", () => {
    const key = structuredClone(KEY);
    const kw = structuredClone(KW);
    const is = structuredClone(issues);
    const lec = { pageCount: 40, unreadablePages: [31, 5] };
    scoreRun(key, kw, is, lec);
    expect(key).toEqual(KEY);
    expect(kw).toEqual(KW);
    expect(is).toEqual(issues);
    expect(lec).toEqual({ pageCount: 40, unreadablePages: [31, 5] });
  });
});

// ---------------------------------------------------------------------------
// 4.5절 실행 간 category 변동
// ---------------------------------------------------------------------------

describe("categoryFlips (R-E-40~43)", () => {
  it("R-E-43: 실행이 2번 미만이면 null", () => {
    expect(categoryFlips([])).toBeNull();
    expect(categoryFlips([score([])])).toBeNull();
  });
  it("R-E-40: 정답 단위 — 대표 category가 같으면 안 바뀜, 다르면 바뀜", () => {
    const r1 = score([
      iss({ concept: "알파", sourcePage: 10, category: "essential" }),
      iss({ concept: "베타 결합", sourcePage: 20, category: "supplement" }),
    ]);
    const r2 = score([
      iss({ concept: "알파", sourcePage: 10, category: "essential" }),
      iss({ concept: "베타 결합", sourcePage: 20, category: "optional" }),
    ]);
    expect(categoryFlips([r1, r2])?.answers).toEqual({ compared: 2, changed: 1, rate: 0.5 });
  });
  it("R-E-40: 한 실행에서만 찾은 정답은 비교하지 않는다", () => {
    const r1 = score([iss({ concept: "알파", sourcePage: 10 })]);
    const r2 = score([]);
    expect(categoryFlips([r1, r2])?.answers).toEqual({ compared: 0, changed: 0, rate: null });
  });
  it("R-E-40: 대표 category(배열 첫 일치 지적)로 비교한다", () => {
    const r1 = score([
      iss({ concept: "알파", sourcePage: 10, category: "essential" }),
      iss({ concept: "알파 2", sourcePage: 10, category: "optional" }),
    ]);
    const r2 = score([
      iss({ concept: "알파 2", sourcePage: 10, category: "optional" }),
      iss({ concept: "알파", sourcePage: 10, category: "essential" }),
    ]);
    expect(categoryFlips([r1, r2])?.answers).toEqual({ compared: 1, changed: 1, rate: 1 });
  });
  it("R-E-40: 세 실행 중 하나만 달라도 바뀜", () => {
    const mk = (c: Category) => score([iss({ concept: "알파", sourcePage: 10, category: c })]);
    expect(categoryFlips([mk("essential"), mk("essential"), mk("supplement")])?.answers).toEqual({
      compared: 1,
      changed: 1,
      rate: 1,
    });
  });
  it("R-E-41: 그 밖의 지적은 (sourcePage, 정규화 concept)로 묶는다", () => {
    const r1 = score([
      iss({ concept: "무관 개념", sourcePage: 3, category: "essential" }), // 틀린 후보
      iss({ concept: "다른 것", sourcePage: 31, category: "optional" }), // 찾음 후보
      iss({ concept: "Gamma", sourcePage: 2, category: "essential" }), // 쪽 불일치
    ]);
    const r2 = score([
      iss({ concept: "무관-개념", sourcePage: 3, category: "supplement" }),
      iss({ concept: "다른 것", sourcePage: 31, category: "optional" }),
      iss({ concept: "gamma", sourcePage: 2, category: "essential" }),
    ]);
    expect(categoryFlips([r1, r2])?.others).toEqual({ compared: 3, changed: 1, rate: 1 / 3 });
  });
  it("R-E-41: 쪽이 다르면 다른 지적, 한 실행에만 나오면 비교하지 않는다", () => {
    const r1 = score([iss({ concept: "무관", sourcePage: 3 })]);
    const r2 = score([iss({ concept: "무관", sourcePage: 4 })]);
    expect(categoryFlips([r1, r2])?.others).toEqual({ compared: 0, changed: 0, rate: null });
  });
  it("R-E-41: 정규화 concept가 빈 지적은 묶지 않는다", () => {
    const r1 = score([iss({ concept: "…", sourcePage: 3, category: "essential" })]);
    const r2 = score([iss({ concept: "!!", sourcePage: 3, category: "optional" })]);
    expect(categoryFlips([r1, r2])?.others).toEqual({ compared: 0, changed: 0, rate: null });
  });
  it("R-E-41: 한 실행 안에 같은 키가 둘이면 앞의 것을 쓴다", () => {
    const r1 = score([
      iss({ concept: "무관", sourcePage: 3, category: "essential" }),
      iss({ concept: "무관", sourcePage: 3, category: "optional" }),
    ]);
    const r2 = score([iss({ concept: "무관", sourcePage: 3, category: "essential" })]);
    expect(categoryFlips([r1, r2])?.others).toEqual({ compared: 1, changed: 0, rate: 0 });
  });
  it("R-E-41: 정답 일치 지적은 그 밖의 지적에 넣지 않는다", () => {
    const r1 = score([iss({ concept: "알파", sourcePage: 10, category: "essential" })]);
    const r2 = score([iss({ concept: "알파", sourcePage: 10, category: "optional" })]);
    const f = categoryFlips([r1, r2]);
    expect(f?.others.compared).toBe(0);
    expect(f?.answers).toEqual({ compared: 1, changed: 1, rate: 1 });
  });
  it("R-E-42: 전체 = 정답 단위 + 그 밖의 지적 단위", () => {
    const r1 = score([
      iss({ concept: "알파", sourcePage: 10, category: "essential" }),
      iss({ concept: "무관", sourcePage: 3, category: "essential" }),
      iss({ concept: "무관2", sourcePage: 4, category: "essential" }),
    ]);
    const r2 = score([
      iss({ concept: "알파", sourcePage: 10, category: "optional" }),
      iss({ concept: "무관", sourcePage: 3, category: "essential" }),
      iss({ concept: "무관2", sourcePage: 4, category: "essential" }),
    ]);
    expect(categoryFlips([r1, r2])?.total).toEqual({ compared: 3, changed: 1, rate: 1 / 3 });
  });
});

// ---------------------------------------------------------------------------
// 4.6절 토큰과 비용
// ---------------------------------------------------------------------------

describe("토큰과 비용 (R-E-50~52)", () => {
  it("R-E-50: usage 4종을 더한다", () => {
    expect(
      sumUsage([
        { inputTokens: 1, outputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4 },
        { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 30, cacheReadInputTokens: 40 },
      ]),
    ).toEqual({ inputTokens: 11, outputTokens: 22, cacheCreationInputTokens: 33, cacheReadInputTokens: 44 });
    expect(sumUsage([])).toEqual(USAGE0);
  });
  it("R-E-51: Sonnet 5.5 단가", () => {
    const M = 1_000_000;
    const c = estimateCost([
      {
        model: "claude-sonnet-5-5",
        usage: { inputTokens: M, outputTokens: M, cacheCreationInputTokens: M, cacheReadInputTokens: M },
      },
    ]);
    expect(c).toBeCloseTo(2 + 10 + 2.5 + 0.1, 10);
  });
  it("R-E-51: Opus 5.5 단가", () => {
    const c = estimateCost([
      {
        model: "claude-opus-5-5",
        usage: { inputTokens: 500_000, outputTokens: 100_000, cacheCreationInputTokens: 200_000, cacheReadInputTokens: 1_000_000 },
      },
    ]);
    expect(c).toBeCloseTo(0.5 * 4 + 0.1 * 20 + 0.2 * 5 + 1 * 0.2, 10);
  });
  it("R-E-52: 단원마다 그 모델의 단가로 계산해 더한다", () => {
    const u = { ...USAGE0, inputTokens: 1_000_000 };
    expect(
      estimateCost([
        { model: "claude-sonnet-5-5", usage: u },
        { model: "claude-opus-5-5", usage: u },
      ]),
    ).toBeCloseTo(6, 10);
  });
  it("R-E-52: 단가표에 없는 모델이 하나라도 있으면 null", () => {
    const u = { ...USAGE0, inputTokens: 1000 };
    expect(
      estimateCost([
        { model: "claude-sonnet-5-5", usage: u },
        { model: "claude-haiku-5-5", usage: u },
      ]),
    ).toBeNull();
  });
  it("항목이 없으면 0", () => {
    expect(estimateCost([])).toBe(0);
  });
});
