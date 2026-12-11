// 명세: docs/specs/sections.md
// 입력 문단은 대부분 OutlinedParagraph 배열을 직접 만들어 쓴다. 연동 테스트만 docx/txt를 코드로 만든다.
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { splitDocxOutline, splitTextOutline, type OutlinedParagraph } from "../shared/paragraphs";
import {
  isHeadingLine,
  MAX_SECTIONS,
  splitSections,
  type Section,
  type SplitSectionsResult,
} from "../shared/sections";

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/** 문자열이면 본문(outlineLevel null), [text, level]이면 제목 수준을 준 문단, T(text)면 Word 표 셀 안 문단 */
type Item = string | [string, number | null] | { text: string; inTable: true };

/** 제목 문단 (기본 수준 0) */
const H = (text: string, level = 0): Item => [text, level];

/** Word 표 셀 안 본문 문단 (inTable: true) */
const T = (text: string): Item => ({ text, inTable: true });

const rep = (ch: string, n: number): string => ch.repeat(n);
const pad2 = (n: number): string => String(n).padStart(2, "0");

function paras(...items: Item[]): OutlinedParagraph[] {
  return items.map((it, i) => {
    const [text, level, inTable] =
      typeof it === "string" ? [it, null, false] : Array.isArray(it) ? [it[0], it[1], false] : [it.text, null, true];
    return {
      id: "p" + String(i + 1).padStart(3, "0"),
      text,
      isEmpty: /^\s*$/.test(text),
      outlineLevel: level,
      inTable,
    };
  });
}

/** 명세 3절 "제목 문자열 정리"의 100자 제한 (코드 포인트 기준) */
function cap(s: string): string {
  const cps = [...s];
  return cps.length > 100 ? cps.slice(0, 99).join("") + "…" : s;
}

/** R-S-02·03·04·05·06 공통 불변식을 함께 확인하면서 splitSections를 부른다 */
function run(input: OutlinedParagraph[]): SplitSectionsResult {
  const result = splitSections(input);
  // R-S-02: 이어 붙이면 입력과 같다
  expect(result.sections.flatMap((s) => s.paragraphs)).toEqual(input);
  // R-S-03: 빈 목차 없음
  for (const s of result.sections) expect(s.paragraphs.length).toBeGreaterThan(0);
  // R-S-04: s01부터 순서대로
  expect(result.sections.map((s) => s.id)).toEqual(result.sections.map((_, i) => "s" + pad2(i + 1)));
  // R-S-05: outline 일치
  expect(result.outline).toEqual(result.sections.map((s) => ({ id: s.id, title: s.title })));
  // R-S-06: 30개 이하
  expect(result.sections.length).toBeLessThanOrEqual(MAX_SECTIONS);
  return result;
}

const titles = (r: SplitSectionsResult): string[] => r.sections.map((s) => s.title);
const members = (r: SplitSectionsResult): string[][] =>
  r.sections.map((s) => s.paragraphs.map((p) => p.id));
const pid = (n: number): string => "p" + String(n).padStart(3, "0");
/** pid(from)…pid(to) */
const range = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => pid(from + i));

/** 제목(수준 0) + 본문 한 개짜리 짧은 목차 n개 */
function shortSections(n: number, prefix = "T"): Item[] {
  return Array.from({ length: n }, (_, i) => [H(`${prefix}${pad2(i + 1)}`), "x"]).flat();
}

// 연동 테스트용 최소 docx
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function makeDocx(body: string, styles: string): ArrayBuffer {
  const u8 = zipSync({
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ),
    "word/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>${styles}</w:styles>`),
  });
  const ab = new ArrayBuffer(u8.byteLength);
  new Uint8Array(ab).set(u8);
  return ab;
}
const sp = (text: string, styleId?: string): string =>
  `<w:p>${styleId ? `<w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const styleDef = (id: string, lvl?: number, isDefault = false): string =>
  `<w:style w:type="paragraph" w:styleId="${id}"${isDefault ? ' w:default="1"' : ""}><w:name w:val="${id}"/>` +
  `<w:pPr>${lvl === undefined ? "" : `<w:outlineLvl w:val="${lvl}"/>`}</w:pPr></w:style>`;

// ---------------------------------------------------------------------------
// 4절 공통
// ---------------------------------------------------------------------------

describe("R-S-01 공개 인터페이스", () => {
  it("R-S-34: isHeadingLine을 export한다", () => {
    expect(typeof isHeadingLine).toBe("function");
  });

  it("splitSections와 MAX_SECTIONS(30)를 export한다", () => {
    expect(typeof splitSections).toBe("function");
    expect(MAX_SECTIONS).toBe(30);
    const r: SplitSectionsResult = run(paras(H("A"), "x", H("B"), "y"));
    const s: Section = r.sections[0];
    expect(Object.keys(s).sort()).toEqual(["id", "paragraphs", "title"]);
  });
});

describe("R-S-02·03·05 모든 문단이 정확히 한 목차에", () => {
  it("제목 사이 문단(빈 문단 포함)이 순서대로 각 목차에 들어간다", () => {
    const r = run(paras(H("A"), "가", "", H("B"), "", "나", H("C")));
    expect(members(r)).toEqual([range(1, 3), range(4, 6), [pid(7)]]);
  });
});

describe("R-S-04 목차 id", () => {
  it("2개 → s01, s02", () => {
    const r = run(paras(H("A"), "x", H("B"), "y"));
    expect(r.sections.map((s) => s.id)).toEqual(["s01", "s02"]);
  });

  it("30개 → s01 … s30 (합치기 뒤에 매김)", () => {
    const r = run(paras(...shortSections(35)));
    expect(r.sections.map((s) => s.id)).toEqual(Array.from({ length: 30 }, (_, i) => "s" + pad2(i + 1)));
  });
});

describe("R-S-07·08 같은 결과, 입력을 바꾸지 않음", () => {
  it("두 번 호출해도 결과가 완전히 같고 입력은 그대로다", () => {
    const input = paras(rep("머", 250), H("A"), "x", H("a", 1), "y", H("B"), "1. 가", "2. 나");
    const copy = structuredClone(input);
    const first = run(input);
    const second = run(input);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(input).toEqual(copy);
  });
});

describe("R-S-10 빈 입력", () => {
  it("[] → 빈 결과", () => {
    expect(splitSections([])).toEqual({ outline: [], sections: [] });
  });
});

describe("R-S-11·12 제목 문단과 제목 문자열", () => {
  it("제목 문단이 목차의 첫 문단이다", () => {
    const r = run(paras(H("A"), "x", H("B"), "y"));
    expect(r.sections.map((s) => s.paragraphs[0].text)).toEqual(["A", "B"]);
  });

  it("공백을 하나로 줄이고 앞뒤를 지운다", () => {
    const r = run(paras(H("  심장\t　 생리  "), "x", H("혈압"), "y"));
    expect(titles(r)[0]).toBe("심장 생리");
  });

  it("첫 줄만 제목으로 쓴다 (앞쪽 줄바꿈은 무시)", () => {
    const r = run(paras(H("심장\n부제목"), "x", H("\n혈압\n둘째"), "y"));
    expect(titles(r)).toEqual(["심장", "혈압"]);
  });

  it("100자는 그대로, 101자는 99자 + …", () => {
    const r = run(paras(H(rep("가", 100)), "x", H(rep("나", 101)), "y"));
    expect(titles(r)).toEqual([rep("가", 100), rep("나", 99) + "…"]);
  });

  it("글자 수는 코드 포인트로 센다", () => {
    const r = run(paras(H(rep("😀", 100)), "x", H("B"), "y"));
    expect(titles(r)[0]).toBe(rep("😀", 100));
  });
});

// ---------------------------------------------------------------------------
// 5절 제목 방식
// ---------------------------------------------------------------------------

describe("R-S-20 방식 고르기", () => {
  it("outlineLevel이 있으면 번호 패턴 문단이 있어도 제목 방식", () => {
    const r = run(paras(H("A"), "1. 가", "2. 나", H("B"), "3. 다"));
    expect(titles(r)).toEqual(["A", "B"]);
  });

  it("빈 문단에만 outlineLevel이 있으면 번호 패턴 방식", () => {
    const r = run(paras(["", 0], "1. 심장", "본문", ["  ", 0], "2. 혈압", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });
});

describe("R-S-21 기준 수준", () => {
  it("수준 0·1이 있으면 0에서 나누고 수준 1 문단은 그 안에 남는다", () => {
    const r = run(paras(H("심장"), "본문1", H("심박출량", 1), "본문2", H("혈압"), "본문3"));
    expect(titles(r)).toEqual(["심장", "혈압"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("수준 1·2만 있으면 1에서 나눈다", () => {
    const r = run(paras(H("A", 1), H("a", 2), "x", H("B", 1), H("b", 2), "y"));
    expect(titles(r)).toEqual(["A", "B"]);
  });
});

describe("R-S-21·29 제목이 1개뿐인 수준은 건너뜀", () => {
  it("문서 제목만 수준 0 → 수준 1에서 나누고, 문서 제목은 200자 미만 머리말로 첫 목차에 붙는다", () => {
    const r = run(paras(H("심장 생리 정리"), "작성: 홍길동", H("심장", 1), "본문", H("혈압", 1), "본문"));
    expect(titles(r)).toEqual(["심장", "혈압"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("건너뛴 문서 제목 + 본문이 200자 이상이면 머리말 목차", () => {
    const r = run(paras(H("문서 제목"), rep("가", 200), H("A", 1), "x", H("B", 1), "y"));
    expect(titles(r)).toEqual(["머리말", "A", "B"]);
    expect(members(r)[0]).toEqual(range(1, 2));
  });

  it("수준 0·1이 각 1개, 수준 2가 여러 개 → 수준 2에서 나눈다", () => {
    const r = run(paras(H("문서"), H("장", 1), H("a", 2), "x", H("b", 2), "y"));
    expect(titles(r)).toEqual(["a", "b"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("건너뛴 수준의 제목이 첫 제목 뒤에 있으면 그 위치의 목차에 속한다", () => {
    const r = run(paras(H("A", 1), "x", H("문서", 0), "y", H("B", 1)));
    expect(titles(r)).toEqual(["A", "B"]);
    expect(members(r)).toEqual([range(1, 4), [pid(5)]]);
  });
});

describe("R-S-22 빈 제목 문단", () => {
  it("빈 제목 문단으로는 나누지 않는다", () => {
    const r = run(paras(H("A"), "x", ["", 0], "y", H("B"), "z"));
    expect(titles(r)).toEqual(["A", "B"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("빈 제목 문단은 R-S-21의 개수에 세지 않는다 (수준 0: 내용 1개 + 빈 1개 → 건너뜀)", () => {
    const r = run(paras(H("문서"), ["   ", 0], H("A", 1), "x", H("B", 1), "y"));
    expect(titles(r)).toEqual(["A", "B"]);
  });
});

describe("R-S-28 기준 수준이 없으면 번호 패턴 방식", () => {
  it("수준 0 제목 1개 + 번호 패턴 문단 → 번호 패턴으로 나눈다", () => {
    const r = run(paras(H("정리"), "1. 심장", "본문", "2. 혈압", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 3), range(4, 5)]);
  });

  it("제목 문단도 패턴 후보가 된다", () => {
    const r = run(paras(H("1. 심장"), "본문", "2. 혈압", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
  });

  it("수준 0 제목 1개뿐, 패턴 없음 → 목차 1개, 제목은 그 제목 문단", () => {
    const r = run(paras(H("정리"), "본문", "더 본문"));
    expect(titles(r)).toEqual(["정리"]);
    expect(members(r)).toEqual([range(1, 3)]);
  });
});

// ---------------------------------------------------------------------------
// 6절 번호 패턴 방식
// ---------------------------------------------------------------------------

/** 제목 후보 줄 사이에 "본문"을 끼워 넣은 txt 형태 입력 */
function withBody(...headings: string[]): OutlinedParagraph[] {
  return paras(...headings.flatMap((h) => [h, "본문"]));
}

describe("R-S-23 패턴 군", () => {
  const cases: [string, string[]][] = [
    ["장: 제1장 / 제 2 편", ["제1장 심장", "제 2 편 혈관"]],
    ["장: 제N부", ["제1부 개론", "제2부 각론"]],
    ["로마 숫자(유니코드)", ["Ⅰ. 서론", "Ⅱ. 본론", "Ⅲ. 결론"]],
    ["로마 숫자(ASCII), . 과 )", ["I. 서론", "II) 본론", "III. 고찰", "IV) 결론"]],
    ["아라비아 숫자 .", ["1. 심장", "2. 혈압"]],
    ["아라비아 숫자 )", ["1) 구조", "2) 기능"]],
    ["한글 . 과 )", ["가. 구조", "나) 기능"]],
    // 구분 기호 뒤 공백이 없어도 후보 (2026-12-10 변경)
    ["공백 없음: 아라비아 숫자 .", ["1.심장 생리", "2.호흡"]],
    ["공백 없음: 아라비아 숫자 )", ["1)구조", "2)기능"]],
    ["공백 없음: 한글", ["가.정의", "나.분류"]],
    ["공백 없음: 로마 숫자(유니코드)", ["Ⅰ.순환", "Ⅱ.호흡"]],
    ["공백 없음: 로마 숫자(ASCII)", ["I.서론", "II)본론"]],
    // 2026-12-10: 1.과 1)이 다른 군이 되어 3)을 3.으로 바꿈. ) 섞임은 "R-S-23 군 분리"로 옮김
    ["공백 있음·없음 섞임", ["1. 심장", "2.혈압", "3. 신장"]],
  ];
  for (const [label, heads] of cases) {
    it(`${label} → 제목으로 나눈다`, () => {
      expect(titles(run(withBody(...heads)))).toEqual(heads);
    });
  }

  it("공백 없는 제목의 제목 문자열에 공백을 끼워 넣지 않는다", () => {
    expect(titles(run(withBody("1.심장 생리", "2.호흡")))).toEqual(["1.심장 생리", "2.호흡"]);
  });

  it("공백 없는 제목 사이의 소수 본문(1.5배, 2.3 mmHg)은 제목이 아니다", () => {
    const r = run(paras("1.심장", "1.5배 증가했다", "2.혈압", "2.3 mmHg 상승"));
    expect(titles(r)).toEqual(["1.심장", "2.혈압"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 4)]);
  });

  it("소수로 시작하는 본문은 R-S-24 번호 순서에도 끼어들지 않는다", () => {
    // 1.5배가 '1.' 후보로 잘못 잡히면 R-S-24 ③(본문 목록 시작)이 되어 뒤의 '2.분류'를 목록으로 먹어 버린다
    const r = run(paras("1.정의", "본문", "1.5배", "2.분류", "본문", "2.3 mmHg", "3.조절"));
    expect(titles(r)).toEqual(["1.정의", "2.분류", "3.조절"]);
  });

  it("앞 공백이 있어도 첫 줄 맨 앞으로 본다", () => {
    expect(titles(run(withBody("  1. 심장", "\t2. 혈압")))).toEqual(["1. 심장", "2. 혈압"]);
  });

  const nonMatches: [string, string[]][] = [
    ["소수 1.5배", ["1.5배 증가", "2.5배 증가"]],
    ["1.1 형식", ["1.1 개요", "1.2 세부"]],
    ["소수 2.3 mmHg", ["2.3 mmHg 상승", "3.1 mmHg 하강"]],
    ["구분 기호 바로 뒤 숫자 )", ["1)2단계", "2)3단계"]],
    ["한글 구분 기호 바로 뒤 숫자", ["가.1 항목", "나.2 항목"]],
    ["로마 숫자 구분 기호 바로 뒤 숫자", ["Ⅰ.5배", "Ⅱ.5배"]],
    ["장: 장·편·부 뒤 공백 없음", ["제1부터 시작", "제2부터 끝"]],
    ["한글 뒤 구분 기호 없음", ["가나다 라마", "나다라 마바"]],
    ["번호 표지만 있음", ["1.", "2."]],
  ];
  for (const [label, heads] of nonMatches) {
    it(`${label} → 후보 아님, 목차 1개`, () => {
      const r = run(withBody(...heads));
      expect(r.sections).toHaveLength(1);
    });
  }

  it("(a) 첫 줄 40자는 후보, 41자는 후보 아님", () => {
    expect(run(withBody("1. 심장", "2. " + rep("가", 37))).sections).toHaveLength(2);
    expect(run(withBody("1. 심장", "2. " + rep("가", 38))).sections).toHaveLength(1);
  });

  it("(b) 마침표·물음표·느낌표·。·…로 끝나면 후보 아님", () => {
    for (const end of [".", "?", "!", "。", "…"]) {
      const r = run(withBody(`1. 심박수가 증가한다${end}`, `2. 혈압이 오른다${end}`));
      expect(r.sections, end).toHaveLength(1);
    }
  });

  it("첫 줄만 본다: 둘째 줄의 번호는 후보 아님", () => {
    expect(run(paras("본문\n1. 심장", "본문\n2. 혈압")).sections).toHaveLength(1);
  });

  it("제목과 본문이 한 문단에 있어도 첫 줄이 맞으면 제목", () => {
    const r = run(paras("1. 심장\n심장은 펌프다.", "2. 혈압\n혈압은 압력이다."));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
  });
});

// 2026-12-10 추가: 아라비아 숫자 군을 1.(순위 2)과 1)(순위 4)로 나눔, 한글은 순위 3
/** 한 줄에 용어와 설명을 함께 쓴 41자 넘는 소제목 첫 줄 (R-S-23 (a)로 후보 아님) */
const LONG_SUB = "1) " + rep("가", 45);

describe("R-S-23 군 분리 (1.과 1))", () => {
  it("1.과 1)은 다른 군: 긴 1) 줄 때문에 2)가 중제목 2번 자리를 차지하지 않는다", () => {
    const r = run(paras("1. A", LONG_SUB, "본문", "2) b", "본문", "2. B", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)).toEqual([range(1, 5), range(6, 7)]);
  });

  it("1)은 1.이 2개 이상이면 본문으로 남는다", () => {
    const r = run(paras("1. A", "1) a", "본문", "2) b", "본문", "2. B", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)).toEqual([range(1, 5), range(6, 7)]);
  });

  it("1.이 1개뿐이고 1)이 2개 이상이면 1)로 나눈다", () => {
    const r = run(paras("1. 개요", "1) 가", "본문", "2) 나", "본문"));
    expect(titles(r)).toEqual(["1) 가", "2) 나"]);
    expect(members(r)).toEqual([range(1, 3), range(4, 5)]);
  });

  it("한글 군(순위 3)이 1)(순위 4)보다 먼저: 가.·나. 2개 + 1)·2) 2개 → 가.로 나눈다", () => {
    const r = run(paras("1) a", "본문", "가. A", "본문", "2) b", "나. B", "본문"));
    expect(titles(r)).toEqual(["가. A", "나. B"]);
    expect(members(r)).toEqual([range(1, 5), range(6, 7)]);
  });

  it("괄호 앞 공백(1 ))도 1) 군이다", () => {
    const r = run(paras("1. A", "1 ) a", "본문", "2 ) b", "2. B", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
  });

  it("마침표 군과 괄호 군을 섞어 번호를 이어 가지 않는다 (1. 2. 3))", () => {
    const r = run(withBody("1. 심장", "2.혈압", "3) 신장"));
    expect(titles(r)).toEqual(["1. 심장", "2.혈압"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 6)]);
  });

  it("R-S-41: 로마 숫자 아래 1.·1)이 섞인 긴 목차 → 하위 제목은 1.만", () => {
    const r = run(
      paras("I. 가", "1. A", LONG_SUB, rep("가", 4000), "2) b", rep("가", 4000), "2. B", "본문", "II. 나", "본문"),
    );
    expect(titles(r)).toEqual(["I. 가 > 1. A", "I. 가 > 2. B", "II. 나"]);
    expect(members(r)).toEqual([range(1, 6), range(7, 8), range(9, 10)]);
  });
});

describe("R-S-24 번호 순서로 제목 고르기", () => {
  it("제목 1 / 본문 목록 1·2·3 / 제목 2 / 제목 3 → 제목 3개", () => {
    const r = run(paras("1. 심장", "1. 가나", "2. 다라", "3. 마바", "2. 혈압", "본문", "3. 신장", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압", "3. 신장"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6), range(7, 8)]);
  });

  it("번호를 건너뛴 후보(1 다음 3)는 제목이 아니다", () => {
    const r = run(paras("1. A", "본문", "3. C", "본문", "2. B", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });
});

describe("R-S-39 Word 표 셀 안 후보", () => {
  it("표 밖에 후보가 있으면 표 안 후보는 빠진다 (표 안 문단은 머리말로 첫 목차에)", () => {
    const r = run(
      paras(T("1. 표 제목"), T("설명"), T("2. 표 제목"), T("설명"), "1. 심장", "본문", "2. 혈압", "본문"),
    );
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 6), range(7, 8)]);
  });

  it("모든 후보가 표 안이면 표 안 후보로 나눈다", () => {
    const r = run(paras(T("1. 심장"), T("본문"), T("2. 혈압"), T("본문")));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 4)]);
  });

  it("모든 후보가 표 안이고 8,000자를 넘어도 분량 나누기가 아니라 표 안 후보로 나눈다", () => {
    const r = run(paras(T("1. 심장"), T(rep("가", 4500)), T("2. 혈압"), T(rep("가", 4500))));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 4)]);
  });

  it("표 밖 후보가 다른 군(가. 1개)뿐이면 기준 군이 없으므로 표 안 후보까지 넣어 나눈다", () => {
    const r = run(paras(T("1. 표 제목"), T("설명"), T("2. 표 제목"), T("설명"), "가. 서론", "본문"));
    expect(titles(r)).toEqual(["1. 표 제목", "2. 표 제목"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 6)]);
  });

  it("R-S-41: 긴 목차 안에 표 안 후보만 있으면 그 목차 안에서는 표 안 후보로 나눈다", () => {
    const r = run(
      paras("Ⅰ. 심장", rep("가", 300), T("1. 구조"), T(rep("가", 4000)), T("2. 기능"), T(rep("가", 4000)), "Ⅱ. 혈압", "본문"),
    );
    expect(titles(r)).toEqual(["Ⅰ. 심장", "Ⅰ. 심장 > 1. 구조", "Ⅰ. 심장 > 2. 기능", "Ⅱ. 혈압"]);
  });
});

// 2026-12-10 추가: 테스트 세트에서 개요 표(| 줄)와 목차 나열이 번호 1·2·3을 차지한 문제
describe("R-S-23 (c)·R-S-33 표 줄과 목차·나열 묶음", () => {
  it("R-S-23 (c): | 또는 ｜가 든 첫 줄은 후보가 아니다", () => {
    // 모두 그런 줄이면 기준 군이 없어 목차 1개
    expect(run(withBody("1. 당 | 2. 지질", "2. 지질 ｜ 9")).sections).toHaveLength(1);
    // 섞여 있으면 나머지 후보로 나눈다 (표 줄이 번호 1을 차지하지 않음)
    const r = run(paras("1. 개요 | 표", "본문", "1. 당", "본문", "2. 지질", "본문"));
    expect(titles(r)).toEqual(["1. 당", "2. 지질"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("R-S-33: 첫 제목 앞에 붙어 있는 1·2·3 목차는 빼고, 뒤의 1·2·3을 제목으로 고른다", () => {
    const r = run(
      paras("이번 주 내용", "1. 당", "2. 지질", "3. 응용", "1. 당 — 구조", "본문", "2. 지질 — 사슬", "본문", "3. 응용 — 약", "본문"),
    );
    expect(titles(r)).toEqual(["1. 당 — 구조", "2. 지질 — 사슬", "3. 응용 — 약"]);
    expect(members(r)).toEqual([range(1, 6), range(7, 8), range(9, 10)]);
  });

  it("R-S-33: 제목 뒤 본문을 둔 1·2·3 본문 목록은 기존과 같은 결과", () => {
    const r = run(paras("1. 심장", "본문", "1. 가나", "2. 다라", "3. 마바", "2. 혈압", "본문", "3. 신장", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압", "3. 신장"]);
    expect(members(r)).toEqual([range(1, 5), range(6, 7), range(8, 9)]);
  });

  it("R-S-33 되돌리기: 내용 없는 단원 제목이 붙어 있어도(1·2) 제목 3개를 유지한다", () => {
    // 묶음(1·2)을 빼면 3만 남아 제목이 2개 미만 → 빼기 전 후보로 다시 고른다
    const r = run(paras("1. 서론", "2. 심장", "본문", "3. 혈압", "본문"));
    expect(titles(r)).toEqual(["1. 서론", "2. 심장", "3. 혈압"]);
    expect(members(r)).toEqual([[pid(1)], range(2, 3), range(4, 5)]);
  });

  it("R-S-33: 붙어 있어도 번호가 1씩 늘지 않으면 빼지 않는다", () => {
    // 2. B와 1. Z가 붙어 있지만 2 → 1이라 묶음이 아니다. 잘못 빼면 1. A, 2. Y, 3. C가 제목이 된다
    const r = run(paras("1. A", "본문", "2. B", "1. Z", "본문", "2. Y", "본문", "3. C", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 9)]);
  });

  it("R-S-33: 사이에 1자라도 있으면(다른 문단 또는 같은 문단 둘째 줄) 붙어 있지 않다", () => {
    // 앞의 목차 1·2는 붙어 있어 빠지고, 뒤의 제목들은 1자 본문 때문에 남는다
    const r1 = run(paras("1. 목차a", "2. 목차b", "1. 심장", "x", "2. 혈압", "x", "3. 신장", "x"));
    expect(titles(r1)).toEqual(["1. 심장", "2. 혈압", "3. 신장"]);
    const r2 = run(paras("1. 목차a", "2. 목차b", "1. 심장\n펌프", "2. 혈압\n압력", "3. 신장\n여과"));
    expect(titles(r2)).toEqual(["1. 심장", "2. 혈압", "3. 신장"]);
  });

  it("R-S-33·R-S-41: 긴 목차 나누기에도 같은 규칙을 적용한다", () => {
    const r = run(
      paras("1. 심장", rep("가", 300), "가. 목차", "나. 목차2", "가. 구조", rep("가", 4000), "나. 기능", rep("가", 4000), "2. 혈압", "본문"),
    );
    expect(titles(r)).toEqual(["1. 심장", "1. 심장 > 가. 구조", "1. 심장 > 나. 기능", "2. 혈압"]);
  });
});

describe("R-S-25 기준 군", () => {
  it("장과 아라비아 숫자가 모두 2개 이상이면 장으로 나눈다", () => {
    const r = run(paras("제1장 심장", "1. 구조", "2. 기능", "제2장 혈관", "1. 동맥", "2. 정맥"));
    expect(titles(r)).toEqual(["제1장 심장", "제2장 혈관"]);
  });

  it("장이 1개뿐이면 아라비아 숫자로 나눈다", () => {
    const r = run(paras("제1장 심장", "1. 구조", "본문", "2. 기능", "본문", "3. 조절", "본문"));
    expect(titles(r)).toEqual(["1. 구조", "2. 기능", "3. 조절"]);
    expect(members(r)[0]).toEqual(range(1, 3));
  });

  it("1.이 2개 이상이면 1)이 여러 개여도 1.로 나눈다", () => {
    const r = run(paras("1) x", "본문", "2) y", "본문", "1. A", "1) a", "2) b", "3) c", "2. B", "1) d", "2) e"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
  });

  it("한글이 먼저 나와도 순위가 작은 아라비아 숫자로 나눈다", () => {
    const r = run(paras("가. 머리", "1. A", "본문", "2. B", "나. 끝"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)).toEqual([range(1, 3), range(4, 5)]);
  });
});

describe("R-S-26 기준 군이 없음", () => {
  it("패턴 없음 → 목차 1개, 제목은 첫 내용 있는 문단의 첫 줄", () => {
    const r = run(paras("그냥 본문\n둘째 줄", "또 본문"));
    expect(titles(r)).toEqual(["그냥 본문"]);
  });

  it("빈 문단뿐 → 목차 1개, 제목은 (제목 없음)", () => {
    const r = run(paras(["", null], ["  ", null]));
    expect(titles(r)).toEqual(["(제목 없음)"]);
    expect(members(r)).toEqual([range(1, 2)]);
  });

  it("빈 문단 뒤 첫 내용 있는 문단을 제목으로", () => {
    const r = run(paras("", "  정리 노트  ", "본문"));
    expect(titles(r)).toEqual(["정리 노트"]);
  });
});

// ---------------------------------------------------------------------------
// 6.1절 분량 나누기 (2026-12-10 추가)
// ---------------------------------------------------------------------------

/** 첫 줄이 label이고 전체 글자 수가 len인 본문 문단 (번호 패턴 없음) */
const blk = (label: string, len: number): string => `${label}\n${rep("가", len - [...label].length - 1)}`;

describe("R-S-26·35 분량 나누기 기준", () => {
  it("패턴 없음 8,000자 → 목차 1개 (분량 나누기 안 함)", () => {
    const r = run(paras(blk("첫", 4000), blk("둘", 4000)));
    expect(titles(r)).toEqual(["첫"]);
  });

  it("8,001자 → n=2, t=4000.5: 누적이 t 이상이 된 문단 뒤에서 끊는다", () => {
    // 2667 + 2667 = 5334 ≥ 4000.5 → [p1, p2], [p3]
    const r = run(paras(blk("일", 2667), blk("이", 2667), blk("삼", 2667)));
    expect(members(r)).toEqual([range(1, 2), [pid(3)]]);
    expect(titles(r)).toEqual(["부분 1/2 · 일", "부분 2/2 · 삼"]);
  });

  it("12,001자 → n=3", () => {
    // 1000자 11개 + 1001자 1개, t≈4000.33 → 5개, 5개, 2개
    const items = [...Array.from({ length: 11 }, (_, i) => blk(`b${i + 1}`, 1000)), blk("b12", 1001)];
    const r = run(paras(...items));
    expect(members(r)).toEqual([range(1, 5), range(6, 10), range(11, 12)]);
    expect(titles(r)).toEqual(["부분 1/3 · b1", "부분 2/3 · b6", "부분 3/3 · b11"]);
  });

  it("목표 개수는 30개 상한: 6,000자 35개 → n=30, t=7,000 → 2개씩 18개", () => {
    const items = Array.from({ length: 35 }, (_, i) => blk(`b${i + 1}`, 6000));
    const r = run(paras(...items));
    expect(r.sections).toHaveLength(18);
    expect(members(r)[0]).toEqual(range(1, 2));
    expect(members(r)[17]).toEqual([pid(35)]);
    expect(titles(r)[17]).toBe("부분 18/18 · b35");
  });
});

describe("R-S-36 문단은 쪼개지 않는다", () => {
  it("t보다 긴 문단이 가운데 있으면 그 문단이 든 목차만 길어진다", () => {
    // T=10,000, n=2, t=5,000: 1000 + 7000 → 끊음, 나머지 1000 + 1000
    const r = run(paras(blk("a", 1000), blk("b", 7000), blk("c", 1000), blk("d", 1000)));
    expect(members(r)).toEqual([range(1, 2), range(3, 4)]);
  });

  it("문단 하나가 전체를 차지하면(9,000자) 목차 1개, 제목은 R-S-26 규칙", () => {
    const r = run(paras(blk("큰 문단", 9000)));
    expect(titles(r)).toEqual(["큰 문단"]);
  });

  it("빈 문단도 순서대로 들어간다", () => {
    const r = run(paras(blk("a", 3000), "", blk("b", 3000), "", blk("c", 3000)));
    // T=9,000, n=2, t=4,500: a(3000) + ""(0) + b → 6000 ≥ t → [p1..p3], [p4, p5]
    expect(members(r)).toEqual([range(1, 3), range(4, 5)]);
    expect(titles(r)).toEqual(["부분 1/2 · a", "부분 2/2 · c"]);
  });
});

describe("R-S-37 분량 나누기 제목", () => {
  it("'부분 i/m · 첫 줄'에도 100자 제한", () => {
    const long = rep("나", 120);
    const r = run(paras(blk(long, 5000), blk("둘", 5000)));
    expect(titles(r)[0]).toBe(cap("부분 1/2 · " + long));
    expect([...titles(r)[0]].length).toBe(100);
  });

  it("첫 줄의 공백을 정리한다", () => {
    const r = run(paras(blk("  첫   줄  ", 5000), blk("둘", 5000)));
    expect(titles(r)[0]).toBe("부분 1/2 · 첫 줄");
  });

  it("내용 있는 문단이 없는 목차 → '부분 i/m'", () => {
    // 공백 5,000자 빈 문단 + 5,000자 → T=10,000, t=5,000: 첫 문단만으로 끊김
    const r = run(paras(rep(" ", 5000), blk("이", 5000)));
    expect(titles(r)).toEqual(["부분 1/2", "부분 2/2 · 이"]);
  });
});

describe("R-S-38 분량 나누기에는 머리말·긴 목차 나누기·합치기를 적용하지 않는다", () => {
  it("8,000자 넘는 목차도 더 나누지 않고, 첫 목차를 머리말로 떼지 않는다", () => {
    // 번호 제목이 군마다 1개뿐이라 기준 군이 없음. T=18,008, n=4(⌈3.0013⌉), t=4,502
    const r = run(paras("I. 가", blk("a", 9000), "1. 나", blk("b", 9000)));
    expect(members(r)).toEqual([range(1, 2), range(3, 4)]);
    expect(titles(r)).toEqual(["부분 1/2 · I. 가", "부분 2/2 · 1. 나"]);
  });
});

describe("R-S-34 isHeadingLine", () => {
  const yes = ["I. 가", "Ⅱ.호흡", "1. 가", "1.심장 생리", "1) 가", "2)기능", "가. 가", "나) 가", "제1장 가", "  1. 앞 공백", "2. " + rep("가", 37)];
  const no = [
    "",
    "   ",
    "1.5배 증가",
    "2.3 mmHg 상승",
    "1.1 개요",
    "1)2단계",
    "2. " + rep("가", 38), // 41자
    "1. 심박수가 증가한다.",
    "1.",
    "1. 가 | 나",
    "① 가",
    "- 가",
    "> 가",
    "가나다 라마",
    "제1부터 시작",
    "본문 줄",
  ];
  for (const l of yes) it(`true: ${JSON.stringify(l)}`, () => expect(isHeadingLine(l)).toBe(true));
  for (const l of no) it(`false: ${JSON.stringify(l)}`, () => expect(isHeadingLine(l)).toBe(false));

  it("splitSections 후보 판정과 같다: 첫 줄로 두면 같은 결과", () => {
    expect(isHeadingLine("1) 가") && isHeadingLine("2) 나")).toBe(true);
    expect(run(withBody("1) 가", "2) 나")).sections).toHaveLength(2);
    expect(isHeadingLine("1)2단계") || isHeadingLine("2)3단계")).toBe(false);
    expect(run(withBody("1)2단계", "2)3단계")).sections).toHaveLength(1);
  });
});

describe("R-S-27 번호 표지 포함 제목", () => {
  it("제목에 번호 표지가 들어간다", () => {
    expect(titles(run(withBody("Ⅰ.  서론", "Ⅱ. 본론")))).toEqual(["Ⅰ. 서론", "Ⅱ. 본론"]);
  });
});

// ---------------------------------------------------------------------------
// 7절 머리말
// ---------------------------------------------------------------------------

describe("R-S-31·32 머리말", () => {
  it("199자 → 첫 목차 앞에 붙는다", () => {
    const r = run(paras(rep("가", 199), H("A"), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["A", "B"]);
    expect(members(r)[0]).toEqual(range(1, 3));
  });

  it("200자 → 머리말 목차", () => {
    const r = run(paras(rep("가", 200), H("A"), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["머리말", "A", "B"]);
    expect(members(r)[0]).toEqual([pid(1)]);
  });

  it("여러 문단의 합(100 + 100)으로 센다", () => {
    const r = run(paras(rep("가", 100), rep("나", 100), H("A"), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["머리말", "A", "B"]);
  });

  it("코드 포인트로 센다 (이모지 199개 → 붙음)", () => {
    const r = run(paras(rep("😀", 199), H("A"), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["A", "B"]);
  });

  it("빈 문단뿐인 머리말 → 붙음", () => {
    const r = run(paras(["", null], ["  ", null], H("A"), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["A", "B"]);
    expect(members(r)[0]).toEqual(range(1, 4));
  });

  it("번호 패턴 방식에도 같은 규칙", () => {
    const r = run(paras("메모", "1. A", "본문", "2. B", "본문"));
    expect(titles(r)).toEqual(["1. A", "2. B"]);
    expect(members(r)[0]).toEqual(range(1, 3));
  });
});

// ---------------------------------------------------------------------------
// 8절 긴 목차 더 나누기
// ---------------------------------------------------------------------------

/** 수준 0 제목 A 아래 본문(lead자) + 수준 1 하위 제목 a1·a2(각 본문 m자). 뒤에 짧은 목차 B */
function longA(lead: number, m: number): Item[] {
  return [H("A"), rep("가", lead), H("a1", 1), rep("가", m), H("a2", 1), rep("가", m)];
}

describe("R-S-40 8,000자 기준", () => {
  it("정확히 8,000자 → 나누지 않는다", () => {
    // 1 + 301 + 2 + 3847 + 2 + 3847 = 8000
    const r = run(paras(...longA(301, 3847), H("B"), "x"));
    expect(titles(r)).toEqual(["A", "B"]);
  });

  it("8,001자 + 하위 제목 2개 → 나눈다", () => {
    const r = run(paras(...longA(302, 3847), H("B"), "x"));
    expect(titles(r)).toEqual(["A", "A > a1", "A > a2", "B"]);
    expect(members(r)).toEqual([range(1, 2), range(3, 4), range(5, 6), range(7, 8)]);
  });

  it("하위 제목이 없으면 나누지 않는다", () => {
    const r = run(paras(H("A"), rep("가", 9000), H("B"), "x"));
    expect(titles(r)).toEqual(["A", "B"]);
  });

  it("나눈 하위 목차는 8,000자를 넘어도 다시 나누지 않는다", () => {
    const r = run(paras(H("A"), rep("가", 300), H("a1", 1), rep("가", 9000), H("x1", 2), rep("가", 10), H("x2", 2), "y", H("a2", 1), "z", H("B"), "w"));
    expect(titles(r)).toEqual(["A", "A > a1", "A > a2", "B"]);
  });
});

describe("R-S-41 한 단계 아래 제목", () => {
  it("제목 방식: 기준보다 큰 수준 중 가장 작은 수준에서 나눈다", () => {
    const r = run(paras(H("A"), rep("가", 300), H("a", 2), rep("가", 4000), H("b", 1), rep("가", 4000), H("c", 1), "x", H("B"), "y"));
    expect(titles(r)).toEqual(["A", "A > b", "A > c", "B"]);
    expect(members(r)[0]).toEqual(range(1, 4));
  });

  it("번호 패턴 방식: 기준 군보다 순위가 큰 군에서 나눈다", () => {
    const r = run(paras("1. 심장", rep("가", 300), "가. 구조", rep("가", 4000), "나. 기능", rep("가", 4000), "2. 혈압", "본문"));
    expect(titles(r)).toEqual(["1. 심장", "1. 심장 > 가. 구조", "1. 심장 > 나. 기능", "2. 혈압"]);
  });
});

describe("R-S-42 하위 목차 제목", () => {
  it("'상위 > 하위'에도 100자 제한", () => {
    const top = rep("가", 60);
    const sub1 = rep("다", 60);
    const r = run(paras(H(top), rep("나", 8000), H(sub1, 1), "x", H("라", 1), "y", H("B"), "z"));
    expect(titles(r)).toEqual([top, cap(`${top} > ${sub1}`), `${top} > 라`, "B"]);
    expect([...titles(r)[1]]).toHaveLength(100);
  });
});

describe("R-S-43 첫 하위 제목 앞부분", () => {
  it("앞부분 11자(200자 미만) → 첫 하위 목차에 붙는다", () => {
    const r = run(paras(...longA(10, 4000), H("B"), "x"));
    expect(titles(r)).toEqual(["A > a1", "A > a2", "B"]);
    expect(members(r)[0]).toEqual(range(1, 4));
  });

  it("앞부분 199자 → 붙는다, 200자 → 상위 제목 목차로 남는다", () => {
    expect(titles(run(paras(...longA(198, 4000), H("B"), "x")))).toEqual(["A > a1", "A > a2", "B"]);
    expect(titles(run(paras(...longA(199, 4000), H("B"), "x")))).toEqual(["A", "A > a1", "A > a2", "B"]);
  });
});

describe("R-S-44 30개 안에서만 나눔, 긴 것부터", () => {
  it("29개 + 나누면 3개가 되는 긴 목차 → 31개가 되므로 나누지 않는다", () => {
    const r = run(paras(...longA(300, 4000), ...shortSections(28)));
    expect(r.sections).toHaveLength(29);
    expect(titles(r)[0]).toBe("A");
  });

  it("28개 + 나누면 3개가 되는 긴 목차 → 30개로 나눈다", () => {
    const r = run(paras(...longA(300, 4000), ...shortSections(27)));
    expect(r.sections).toHaveLength(30);
    expect(titles(r).slice(0, 3)).toEqual(["A", "A > a1", "A > a2"]);
  });

  it("29개 + 앞부분이 붙어 2개가 되는 긴 목차 → 30개로 나눈다", () => {
    const r = run(paras(...longA(10, 4000), ...shortSections(28)));
    expect(r.sections).toHaveLength(30);
    expect(titles(r).slice(0, 2)).toEqual(["A > a1", "A > a2"]);
  });

  it("하나만 나눌 수 있으면 글자 수가 큰 목차를 나눈다", () => {
    const x: Item[] = [H("X"), rep("가", 300), H("x1", 1), rep("가", 4300), H("x2", 1), rep("가", 4400)]; // 9005자
    const y: Item[] = [H("Y"), rep("가", 300), H("y1", 1), rep("가", 4800), H("y2", 1), rep("가", 4900)]; // 10005자
    const r = run(paras(...x, ...y, ...shortSections(26)));
    expect(r.sections).toHaveLength(30);
    expect(titles(r)).toContain("Y > y1");
    expect(titles(r)).not.toContain("X > x1");
  });

  it("글자 수가 같으면 문서 앞쪽을 나눈다", () => {
    const x: Item[] = [H("X"), rep("가", 300), H("x1", 1), rep("가", 4000), H("x2", 1), rep("가", 4000)];
    const y: Item[] = [H("Y"), rep("가", 300), H("y1", 1), rep("가", 4000), H("y2", 1), rep("가", 4000)];
    const r = run(paras(...x, ...y, ...shortSections(26)));
    expect(titles(r)).toContain("X > x1");
    expect(titles(r)).not.toContain("Y > y1");
  });
});

describe("R-S-45 합치기 뒤에 나누기", () => {
  it("31개(긴 목차 포함) → 합쳐서 30개, 긴 목차는 나누지 않는다", () => {
    const r = run(paras(...longA(300, 4000), ...Array.from({ length: 30 }, (_, i) => H(`T${pad2(i + 1)}`))));
    expect(r.sections).toHaveLength(30);
    expect(titles(r)[0]).toBe("A");
    expect(titles(r)).not.toContain("A > a1");
  });
});

// ---------------------------------------------------------------------------
// 9절 30개 초과 합치기
// ---------------------------------------------------------------------------

const headingsOnly = (n: number): Item[] => Array.from({ length: n }, (_, i) => H(`T${pad2(i + 1)}`));

describe("R-S-50·51·52 30개 초과 합치기", () => {
  it("같은 크기 35개 → 앞쪽부터 짝지어 30개", () => {
    const r = run(paras(...headingsOnly(35)));
    expect(r.sections).toHaveLength(30);
    expect(titles(r).slice(0, 6)).toEqual(["T01 / T02", "T03 / T04", "T05 / T06", "T07 / T08", "T09 / T10", "T11"]);
    expect(titles(r)[29]).toBe("T35");
  });

  it("글자 수 합이 가장 작은 이웃 쌍을 합친다", () => {
    const items: Item[] = [];
    for (let i = 1; i <= 31; i++) {
      items.push(H(`T${pad2(i)}`));
      if (i !== 20 && i !== 21) items.push(rep("가", 100));
    }
    const r = run(paras(...items));
    expect(r.sections).toHaveLength(30);
    expect(titles(r)).toContain("T20 / T21");
    expect(titles(r).filter((t) => t.includes(" / "))).toEqual(["T20 / T21"]);
  });

  it("여러 번 합치면 'A / B / C'", () => {
    const items: Item[] = [];
    for (let i = 1; i <= 32; i++) {
      items.push(H(`T${pad2(i)}`));
      if (i < 10 || i > 12) items.push(rep("가", 100));
    }
    const r = run(paras(...items));
    expect(r.sections).toHaveLength(30);
    expect(titles(r).filter((t) => t.includes(" / "))).toEqual(["T10 / T11 / T12"]);
  });

  it("합친 제목에도 100자 제한", () => {
    const heads = Array.from({ length: 31 }, (_, i) => H(rep("가", 58) + pad2(i + 1)));
    const r = run(paras(...heads));
    expect(titles(r)[0]).toBe(cap(`${rep("가", 58)}01 / ${rep("가", 58)}02`));
  });

  it("머리말 목차도 30개에 포함된다", () => {
    const items: Item[] = [rep("머", 300)];
    for (let i = 1; i <= 30; i++) items.push(H(`T${pad2(i)}`), rep("가", 100));
    const r = run(paras(...items));
    expect(r.sections).toHaveLength(30);
    expect(titles(r)[0]).toBe("머리말");
    expect(titles(r)[1]).toBe("T01 / T02");
  });
});

// ---------------------------------------------------------------------------
// 연동: paragraphs 모듈과 함께
// ---------------------------------------------------------------------------

describe("연동", () => {
  it("docx(스타일 제목, 문서 제목은 Title 1개) → splitDocxOutline → splitSections", async () => {
    const styles = styleDef("Normal", undefined, true) + styleDef("Title", 0) + styleDef("H1", 1);
    const body =
      sp("심장 생리 정리", "Title") +
      sp("심장", "H1") + sp("심장은 펌프다.") + "<w:p/>" +
      sp("혈압", "H1") + sp("혈압은 압력이다.");
    const ps = await splitDocxOutline(makeDocx(body, styles));
    const r = run(ps);
    expect(titles(r)).toEqual(["심장", "혈압"]);
    expect(members(r)).toEqual([range(1, 4), range(5, 6)]);
  });

  it("docx 표 셀의 1.·2. + 표 밖 1.·2. → splitDocxOutline → 표 밖 것으로 나눔 (R-S-39)", async () => {
    const styles = styleDef("Normal", undefined, true);
    const body =
      "<w:tbl><w:tblPr/><w:tblGrid/><w:tr><w:tc><w:tcPr/>" +
      sp("1. 표 제목") + sp("설명") + sp("2. 표 제목") + sp("설명") +
      "</w:tc></w:tr></w:tbl>" +
      sp("1. 심장") + sp("본문") + sp("2. 혈압") + sp("본문");
    const ps = await splitDocxOutline(makeDocx(body, styles));
    const r = run(ps);
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 6), range(7, 8)]);
  });

  it("txt → splitTextOutline → splitSections", () => {
    const ps = splitTextOutline("심장 정리\n\n1. 심장\n심장은 펌프\n\n본문\n\n2. 혈압\n\n본문");
    const r = run(ps);
    expect(titles(r)).toEqual(["1. 심장", "2. 혈압"]);
    expect(members(r)).toEqual([range(1, 3), range(4, 5)]);
  });
});
