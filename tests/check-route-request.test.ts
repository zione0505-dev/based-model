// 명세: docs/specs/check-route.md 5.2 (parseCheckRequest, R-RT-20~23)
// 순수 함수 테스트. 네트워크·API를 쓰지 않는다. 강의록·정리본은 실제 학습자료가 아닌 [예시] 문장을 쓴다.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckInputError, CheckPayloadTooLargeError } from "../lib/checker/errors";
import { MAX_IMAGE_BYTES, MAX_IMAGES, MAX_IMAGES_BASE64_TOTAL } from "../lib/checker/limits";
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

// ---------------------------------------------------------------------------
// 비전 입력 1-a: lecture.images (R-RT-24~27)
// ---------------------------------------------------------------------------

/** 디코딩 크기가 n바이트이고 FF D8 FF로 시작하는 base64 */
function jpegBase64(n: number): string {
  const bytes = Buffer.alloc(n, 0x41);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes.toString("base64");
}

const SMALL = jpegBase64(30); // "/9j/QUFB…", 길이 40
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64"); // "iVBOR…"

function withImages(images: unknown, pages?: unknown[]): Record<string, unknown> {
  return mutated((b) => {
    if (pages) b.lecture.pages = pages;
    b.lecture.images = images;
  });
}

const img = (page: unknown, data: unknown = SMALL, mediaType: unknown = "image/jpeg") => ({ page, mediaType, data });

describe("R-RT-24~27 limits.ts 값", () => {
  it("MAX_IMAGES 40, MAX_IMAGE_BYTES 300,000, MAX_IMAGES_BASE64_TOTAL 3,500,000", () => {
    expect(MAX_IMAGES).toBe(40);
    expect(MAX_IMAGE_BYTES).toBe(300_000);
    expect(MAX_IMAGES_BASE64_TOTAL).toBe(3_500_000);
  });
});

describe("R-RT-24 이미지 형식 (400)", () => {
  it("정상 이미지 두 장은 통과한다", () => {
    expect(SMALL.startsWith("/9j/")).toBe(true);
    expect(() => parseCheckRequest(withImages([img(1), img(2)]))).not.toThrow();
  });

  const pages41 = Array.from({ length: 41 }, (_, i) => ({ page: i + 1, text: "LECTURE-TEXT [예시]" }));
  const pages40 = pages41.slice(0, 40);

  it("40장은 통과한다", () => {
    expect(() => parseCheckRequest(withImages(pages40.map((p) => img(p.page)), pages40))).not.toThrow();
  });

  it.each<[string, () => Record<string, unknown>]>([
    ["① images가 객체", () => withImages({ 0: img(1) })],
    ["① images가 문자열", () => withImages(SMALL)],
    ["② 41장", () => withImages(pages41.map((p) => img(p.page)), pages41)],
    ["③ 항목이 문자열", () => withImages([SMALL])],
    ["③ 항목이 null", () => withImages([null])],
    ["④ page 1.5", () => withImages([img(1.5)])],
    ["④ page \"1\"", () => withImages([img("1")])],
    ["④ page가 pages에 없음", () => withImages([img(3)])],
    ["④ page 없음", () => withImages([{ mediaType: "image/jpeg", data: SMALL }])],
    ["⑤ page 중복", () => withImages([img(1), img(1)])],
    ["⑥ mediaType image/png", () => withImages([img(1, SMALL, "image/png")])],
    ["⑥ mediaType 없음", () => withImages([{ page: 1, data: SMALL }])],
    ["⑦ data 빈 문자열", () => withImages([img(1, "")])],
    ["⑦ data 숫자", () => withImages([img(1, 3)])],
    ["⑦ data: 접두사", () => withImages([img(1, `data:image/jpeg;base64,${SMALL}`)])],
    ["⑦ 줄바꿈 포함", () => withImages([img(1, `${SMALL.slice(0, 20)}\n${SMALL.slice(20)}`)])],
    ["⑦ 공백 포함", () => withImages([img(1, `${SMALL.slice(0, 20)} ${SMALL.slice(20)}`)])],
    ["⑦ 길이가 4의 배수 아님", () => withImages([img(1, SMALL.slice(0, -1))])],
    ["⑦ URL-safe 문자 -", () => withImages([img(1, `/9j-${SMALL.slice(4)}`)])],
    ["⑦ URL-safe 문자 _", () => withImages([img(1, `/9j_${SMALL.slice(4)}`)])],
    ["⑧ PNG 바이트", () => withImages([img(1, PNG)])],
  ])("%s → CheckInputError", (_name, make) => {
    const err = errorOf(() => parseCheckRequest(make()));
    expect(err).toBeInstanceOf(CheckInputError);
  });
});

describe("R-RT-25 이미지 크기 (413)", () => {
  it("디코딩 300,000바이트는 통과, 300,001바이트는 CheckPayloadTooLargeError", () => {
    expect(() => parseCheckRequest(withImages([img(1, jpegBase64(300_000))]))).not.toThrow();
    const err = errorOf(() => parseCheckRequest(withImages([img(1, jpegBase64(300_001))])));
    expect(err).toBeInstanceOf(CheckPayloadTooLargeError);
    expect((err as CheckPayloadTooLargeError).code).toBe("CHECK_PAYLOAD_TOO_LARGE");
  });

  it("CheckPayloadTooLargeError는 CheckInputError가 아니다", () => {
    const err = errorOf(() => parseCheckRequest(withImages([img(1, jpegBase64(300_001))])));
    expect(err).not.toBeInstanceOf(CheckInputError);
  });

  // 합계: 한 장 250,000바이트(base64 333,336자)씩. 10장 = 3,333,360자 통과, 11장 = 3,666,696자 초과
  const pages = Array.from({ length: 11 }, (_, i) => ({ page: i + 1, text: "LECTURE-TEXT [예시]" }));
  const big = jpegBase64(250_000);

  it("합계 3,500,000자 이하는 통과", () => {
    const ten = pages.slice(0, 10);
    expect(ten.length * big.length).toBeLessThanOrEqual(3_500_000);
    expect(() => parseCheckRequest(withImages(ten.map((p) => img(p.page, big)), ten))).not.toThrow();
  });

  it("합계 정확히 3,500,000자는 통과, 3,500,004자는 CheckPayloadTooLargeError", () => {
    // 3,500,000 = 333,336 × 10 + 166,640. 마지막 장은 base64 166,640자(디코딩 124,980바이트)
    const ten = pages.slice(0, 10).map((p) => img(p.page, big));
    const exact = [...ten, img(11, jpegBase64(124_980))];
    const total = (exact as { data: string }[]).reduce((n, x) => n + x.data.length, 0);
    expect(total).toBe(3_500_000);
    expect(() => parseCheckRequest(withImages(exact, pages))).not.toThrow();
    const over = [...ten, img(11, jpegBase64(124_983))];
    expect((over as { data: string }[]).reduce((n, x) => n + x.data.length, 0)).toBe(3_500_004);
    expect(errorOf(() => parseCheckRequest(withImages(over, pages)))).toBeInstanceOf(CheckPayloadTooLargeError);
  });

  it("형식도 틀리고 크기도 넘으면 CheckInputError (형식 검사가 먼저)", () => {
    const err = errorOf(() =>
      parseCheckRequest(withImages([img(1, jpegBase64(300_001)), img(2, SMALL, "image/png")])),
    );
    expect(err).toBeInstanceOf(CheckInputError);
  });
});

describe("R-RT-26 이미지 반환값", () => {
  it("images 키가 없으면 반환값에도 없다", () => {
    const out = parseCheckRequest(valid());
    expect("images" in out.lecture).toBe(false);
  });

  it("여분 키를 버리고, 순서와 data 문자열을 그대로 옮긴 새 배열", () => {
    const a = jpegBase64(31);
    const b = jpegBase64(32);
    const input = withImages([{ ...img(2, a), extra: 1 }, img(1, b)]);
    const out = parseCheckRequest(input);
    expect(out.lecture.images).toStrictEqual([img(2, a), img(1, b)]);
    expect(out.lecture.images?.[0].data).toBe(a);
    expect(out.lecture.images).not.toBe((input.lecture as { images: unknown }).images);
  });

  it("images: []는 통과하고 []로 옮긴다", () => {
    expect(parseCheckRequest(withImages([])).lecture.images).toStrictEqual([]);
  });
});

describe("R-RT-27 이미지 오류 메시지", () => {
  it("형식·크기 오류 메시지에 data 내용이 없다", () => {
    const marker = "IMGMARKER";
    const bad = `/9j/${marker}AA`; // 길이 4의 배수 아님 → 형식 오류
    const e1 = errorOf(() => parseCheckRequest(withImages([img(1, bad)]))) as Error;
    expect(e1).toBeInstanceOf(CheckInputError);
    expect(e1.message).not.toContain(marker);
    const data = jpegBase64(300_001);
    const e2 = errorOf(() => parseCheckRequest(withImages([img(1, data)]))) as Error;
    expect(e2).toBeInstanceOf(CheckPayloadTooLargeError);
    expect(e2.message).not.toContain(data.slice(0, 40));
    expect(e2.message).not.toContain("300001");
    expect(e2.message).not.toContain("300,001");
  });
});

describe("R-RT-12 parseCheckRequest는 스위치를 읽지 않는다", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, "false"])("CHECK_VISION_ENABLED가 %j여도 정상 이미지를 통과시킨다", (value) => {
    vi.stubEnv("CHECK_VISION_ENABLED", value);
    const out = parseCheckRequest(withImages([img(1)]));
    expect(out.lecture.images).toStrictEqual([img(1)]);
  });
});
