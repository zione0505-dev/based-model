// 명세: docs/specs/check-route.md 5.2 (parseCheckRequest, R-RT-20~23)
// 순수 함수 테스트. 네트워크·API를 쓰지 않는다. 강의록·정리본은 실제 학습자료가 아닌 [예시] 문장을 쓴다.
import { describe, expect, it } from "vitest";
import { CheckInputError } from "../lib/checker/errors";
import { parseCheckRequest } from "../lib/checker/request";

const CHECK_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

/** 계약 형식을 지킨 요청. 텍스트·파일 이름에는 로그·메시지 누출 확인용 표식을 넣는다 */
function valid(): Record<string, unknown> {
  return {
    checkId: CHECK_ID,
    section: { id: "s01", title: "[예시] 심장 생리" },
    outline: [
      { id: "s01", title: "[예시] 심장 생리" },
      { id: "s02", title: "[예시] 혈압 조절" },
    ],
    note: {
      fileName: "FILENAME-NOTE.docx",
      format: "docx",
      paragraphs: [
        { id: "p001", text: "NOTE-TEXT [예시] 심박출량은 심박수와 1회 박출량의 곱이다." },
        { id: "p002", text: "" },
      ],
    },
    lecture: {
      fileName: "FILENAME-LECTURE.pdf",
      pages: [
        { page: 1, text: "LECTURE-TEXT [예시] 이완기말 용적" },
        { page: 2, text: "LECTURE-TEXT [예시] 수축기말 용적" },
      ],
    },
  };
}

type Mutate = (b: Record<string, any>) => void; // eslint-disable-line @typescript-eslint/no-explicit-any

function mutated(fn: Mutate): Record<string, unknown> {
  const b = structuredClone(valid());
  fn(b);
  return b;
}

function errorOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

// R-RT-20 ①~⑦ 각각을 어긴 요청
const INVALID: [string, Mutate][] = [
  // ① checkId
  ["① checkId 없음", (b) => delete b.checkId],
  ["① checkId 빈 문자열", (b) => (b.checkId = "")],
  ["① checkId 숫자", (b) => (b.checkId = 3)],
  // ② section
  ["② section 없음", (b) => delete b.section],
  ["② section 문자열", (b) => (b.section = "s01")],
  ["② section.id 빈 문자열", (b) => (b.section.id = "")],
  ["② section.id 숫자", (b) => (b.section.id = 1)],
  ["② section.title 없음", (b) => delete b.section.title],
  // ③ outline
  ["③ outline 없음", (b) => delete b.outline],
  ["③ outline 빈 배열", (b) => (b.outline = [])],
  ["③ outline 문자열", (b) => (b.outline = "s01")],
  ["③ outline 항목 title 없음", (b) => delete b.outline[1].title],
  ["③ outline 항목 null", (b) => (b.outline[1] = null)],
  ["③ outline 항목 id 숫자", (b) => (b.outline[1].id = 2)],
  // ④ outline id 중복
  ["④ outline id 중복", (b) => (b.outline[1].id = "s01")],
  // ⑤ section.id가 outline에 없음
  ["⑤ section.id가 outline에 없음", (b) => (b.section.id = "s09")],
  // ⑥ note
  ["⑥ note 없음", (b) => delete b.note],
  ["⑥ note.format hwp", (b) => (b.note.format = "hwp")],
  ["⑥ note.format 대문자 DOCX", (b) => (b.note.format = "DOCX")],
  ["⑥ note.fileName 숫자", (b) => (b.note.fileName = 3)],
  ["⑥ note.paragraphs 배열 아님", (b) => (b.note.paragraphs = "p001")],
  ["⑥ 문단 id 숫자", (b) => (b.note.paragraphs[0].id = 1)],
  ["⑥ 문단 text 없음", (b) => delete b.note.paragraphs[0].text],
  ["⑥ 문단 null", (b) => (b.note.paragraphs[0] = null)],
  // ⑦ lecture
  ["⑦ lecture 없음", (b) => delete b.lecture],
  ["⑦ lecture.fileName 없음", (b) => delete b.lecture.fileName],
  ["⑦ lecture.pages 배열 아님", (b) => (b.lecture.pages = {})],
  ["⑦ page 0", (b) => (b.lecture.pages[0].page = 0)],
  ["⑦ page -1", (b) => (b.lecture.pages[0].page = -1)],
  ["⑦ page 1.5", (b) => (b.lecture.pages[0].page = 1.5)],
  ["⑦ page 문자열 \"1\"", (b) => (b.lecture.pages[0].page = "1")],
  ["⑦ page NaN", (b) => (b.lecture.pages[0].page = NaN)],
  ["⑦ 쪽 text 없음", (b) => delete b.lecture.pages[0].text],
];

describe("R-RT-20 형식 검사", () => {
  it("계약 형식을 지킨 요청은 통과한다", () => {
    expect(() => parseCheckRequest(valid())).not.toThrow();
  });

  it.each(INVALID)("%s → CheckInputError", (_name, fn) => {
    expect(errorOf(() => parseCheckRequest(mutated(fn)))).toBeInstanceOf(CheckInputError);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["배열", []],
    ["문자열", "x"],
    ["숫자", 3],
  ])("body가 객체가 아님(%s) → CheckInputError", (_name, body) => {
    expect(errorOf(() => parseCheckRequest(body))).toBeInstanceOf(CheckInputError);
  });
});

describe("R-RT-21 반환값", () => {
  it("계약에 없는 필드를 버린다", () => {
    const input = mutated((b) => {
      b.extra = "x";
      b.section.extra = "x";
      b.outline[0].extra = "x";
      b.note.extra = "x";
      b.note.paragraphs[0].isEmpty = false;
      b.note.paragraphs[0].outlineLevel = 1;
      b.lecture.extra = "x";
      b.lecture.pages[0].extra = "x";
    });
    expect(parseCheckRequest(input)).toStrictEqual(valid());
  });

  it("문자열을 다듬지 않고, 배열 순서를 바꾸지 않는다", () => {
    const input = mutated((b) => {
      b.section.title = "  [예시] 심장 생리 \n";
      b.outline[0].title = "  [예시] 심장 생리 \n";
      b.note.paragraphs[0].text = "  NOTE-TEXT [예시]\t공백  ";
      b.lecture.pages = [
        { page: 3, text: " LECTURE-TEXT 셋 " },
        { page: 1, text: "LECTURE-TEXT 하나\n\n" },
      ];
      b.outline = [b.outline[1], b.outline[0]];
    });
    const out = parseCheckRequest(input);
    expect(out.section.title).toBe("  [예시] 심장 생리 \n");
    expect(out.note.paragraphs[0].text).toBe("  NOTE-TEXT [예시]\t공백  ");
    expect(out.lecture.pages).toStrictEqual([
      { page: 3, text: " LECTURE-TEXT 셋 " },
      { page: 1, text: "LECTURE-TEXT 하나\n\n" },
    ]);
    expect(out.outline.map((o) => o.id)).toStrictEqual(["s02", "s01"]);
  });

  it("입력과 다른 새 객체를 돌려준다", () => {
    const input = valid();
    const out = parseCheckRequest(input);
    expect(out).not.toBe(input);
    expect(out.note.paragraphs).not.toBe((input.note as { paragraphs: unknown }).paragraphs);
    expect(out.lecture.pages).not.toBe((input.lecture as { pages: unknown }).pages);
  });
});

describe("R-RT-22 엔진에 맡기는 경우는 막지 않는다", () => {
  it.each<[string, Mutate]>([
    ["note.paragraphs 빈 배열", (b) => (b.note.paragraphs = [])],
    ["lecture.pages 빈 배열", (b) => (b.lecture.pages = [])],
    ["쪽 번호 중복", (b) => (b.lecture.pages[1].page = 1)],
    ["문단 ID 중복", (b) => (b.note.paragraphs[1].id = "p001")],
  ])("%s → throw하지 않음", (_name, fn) => {
    expect(() => parseCheckRequest(mutated(fn))).not.toThrow();
  });
});

describe("R-RT-23 오류 메시지", () => {
  it.each(INVALID)("%s → 메시지에 입력 텍스트·파일 이름이 없다", (_name, fn) => {
    const err = errorOf(() => parseCheckRequest(mutated(fn)));
    expect(err).toBeInstanceOf(CheckInputError);
    const msg = (err as Error).message;
    for (const marker of ["NOTE-TEXT", "LECTURE-TEXT", "FILENAME-", "[예시]"]) {
      expect(msg).not.toContain(marker);
    }
  });
});
