// 명세: docs/specs/check-claude.md
// 판단 품질은 여기서 검사하지 않는다. 프롬프트 조립·검증·근거 검증·재시도·ID/요약 부여만 확인한다.
// 강의록·정리본은 실제 학습자료가 아닌 [예시] 문장을 쓴다.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkSection } from "../lib/checker/checkSection";
import type {
  ClaudeCallOptions,
  ClaudeClient,
  ClaudeRequest,
  ClaudeResponse,
  ClaudeUsage,
  ContextBlock,
} from "../lib/checker/claudeClient";
import { CheckInputError, ClaudeOutputParseError, ClaudeTimeoutError } from "../lib/checker/errors";
import {
  MAX_RETRIES,
  PARSE_MAX_ATTEMPTS,
  PARSE_RETRY_MIN_REMAINING_MS,
  REQUEST_TIMEOUT_MS,
  SECTION_DEADLINE_MS,
} from "../lib/checker/limits";
import {
  buildPrompt,
  PROMPT_VERSION,
  promptVersionFor,
  SYSTEM_PROMPT,
  VISION_PREAMBLE,
  VISION_VERSION_SUFFIX,
} from "../lib/checker/prompt";
import type { CheckSectionInput, DropReason, LecturePageImage } from "../lib/checker/types";
import { normalizeForQuote, verifyQuote } from "../lib/checker/verifyQuote";
import type { LecturePage, NoteParagraph } from "../shared/types";

// ---------------------------------------------------------------------------
// 테스트 데이터
// ---------------------------------------------------------------------------

const T12 = "[예시] 이완기말 용적이 증가하면\n1회 박출량이 증가한다. 이를 Frank-Starling 법칙이라 한다.";
const T13 = "[예시] 후부하는 심실이 혈액을 내보낼 때 이겨야 하는 저항이다.";
const T15 = "[예시] 심박출량은 심박수와 1회 박출량의 곱이다.";

/** 쪽 번호가 12, 13, 15로 14가 비어 있다 (R-C1-33) */
const LECTURE_PAGES: LecturePage[] = [
  { page: 12, text: T12 },
  { page: 13, text: T13 },
  { page: 15, text: T15 },
];

const P005_TEXT = "전부하는 이완기말 심실 용적을 의미한다.\n(둘째 줄)";

const PARAGRAPHS: NoteParagraph[] = [
  { id: "p001", text: "심장 생리" },
  { id: "p002", text: "" },
  { id: "p003", text: "심박출량은 심박수와 1회 박출량의 곱이다." },
  { id: "p004", text: "  \n" },
  { id: "p005", text: P005_TEXT },
  { id: "p006", text: " 　" },
];

const OUTLINE = [
  { id: "s01", title: "심장 생리" },
  { id: "s02", title: "혈압 조절" },
];

function makeInput(over: Partial<CheckSectionInput> = {}): CheckSectionInput {
  return {
    checkId: "c-test-0001",
    section: { id: "s01", title: "심장 생리" },
    outline: OUTLINE,
    note: { fileName: "예시_정리.docx", format: "docx", paragraphs: PARAGRAPHS },
    lecture: { fileName: "예시_강의록.pdf", pages: LECTURE_PAGES },
    ...over,
  };
}

/** 이미지가 없을 때 cachedContext는 text 블록 하나다 (R-C1-18 ①). 그 text를 꺼낸다 */
function soleText(blocks: ContextBlock[]): string {
  expect(blocks).toHaveLength(1);
  const [b] = blocks;
  if (b.type !== "text") throw new Error("text 블록이 아님");
  return b.text;
}

function withoutOutline(input: CheckSectionInput): CheckSectionInput {
  const copy = { ...input };
  delete copy.outline;
  return copy;
}

/** 지정 쪽(12)에 그대로 있는 정상 항목 */
function item(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    concept: "Frank-Starling 법칙",
    category: "essential",
    reason: "[예시] 핵심 개념이 정리본에 없음",
    sourcePage: 12,
    sourceQuote: "1회 박출량이 증가한다.",
    suggestedText: "Frank-Starling 법칙: 이완기말 용적이 증가하면 1회 박출량이 증가한다.",
    targetParagraphId: "p003",
    ...over,
  };
}

function without(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

function reply(items: unknown[]): string {
  return JSON.stringify({ issues: items });
}

/** 정해 둔 응답을 차례로 돌려주고, 받은 요청과 옵션을 기록한다 */
class FakeClient implements ClaudeClient {
  readonly calls: ClaudeRequest[] = [];
  readonly options: (ClaudeCallOptions | undefined)[] = [];
  constructor(private readonly responses: (string | Error | ClaudeResponse)[]) {}
  async complete(req: ClaudeRequest, options?: ClaudeCallOptions): Promise<ClaudeResponse> {
    this.calls.push(req);
    this.options.push(options);
    const r = this.responses[this.calls.length - 1];
    if (r === undefined) throw new Error("FakeClient: 준비된 응답이 없습니다");
    if (r instanceof Error) throw r;
    if (typeof r === "string") return { text: r };
    return r;
  }
}

async function run(items: unknown[], input: CheckSectionInput = makeInput()) {
  const client = new FakeClient([reply(items)]);
  const out = await checkSection(input, client);
  return { ...out, client };
}

function droppedTotal(dropped: Record<DropReason, number>): number {
  return Object.values(dropped).reduce((a, b) => a + b, 0);
}

const ISSUE_KEYS = [
  "category",
  "concept",
  "id",
  "reason",
  "section",
  "sourcePage",
  "sourceQuote",
  "suggestedText",
  "targetParagraphId",
  "targetText",
].sort();

// ---------------------------------------------------------------------------
// 5.1 입력
// ---------------------------------------------------------------------------

describe("5.1 입력", () => {
  it("R-C1-01 강의록이 빈 배열이면 CheckInputError, 호출 0회", async () => {
    const client = new FakeClient([reply([])]);
    const input = makeInput({ lecture: { fileName: "x.pdf", pages: [] } });
    const err = await checkSection(input, client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CheckInputError);
    expect((err as CheckInputError).code).toBe("CHECK_INPUT_INVALID");
    expect(client.calls).toHaveLength(0);
  });

  it("R-C1-02 쪽 번호가 중복되면 CheckInputError, 호출 0회", async () => {
    const client = new FakeClient([reply([])]);
    const pages = [...LECTURE_PAGES, { page: 12, text: "[예시] 중복 쪽" }];
    const input = makeInput({ lecture: { fileName: "x.pdf", pages } });
    await expect(checkSection(input, client)).rejects.toBeInstanceOf(CheckInputError);
    expect(client.calls).toHaveLength(0);
  });

  it("R-C1-03 문단 ID가 중복되면 CheckInputError, 호출 0회", async () => {
    const client = new FakeClient([reply([])]);
    const paragraphs = [...PARAGRAPHS, { id: "p003", text: "[예시] 중복 문단" }];
    const input = makeInput({ note: { fileName: "x.docx", format: "docx", paragraphs } });
    await expect(checkSection(input, client)).rejects.toBeInstanceOf(CheckInputError);
    expect(client.calls).toHaveLength(0);
  });

  it("R-C1-04 빈 문단만 있으면 호출하지 않고 빈 결과, skipped=no_paragraphs", async () => {
    const client = new FakeClient([reply([item()])]);
    const paragraphs = [
      { id: "p001", text: "" },
      { id: "p002", text: " \t\n" },
      { id: "p003", text: " 　﻿" },
    ];
    const input = makeInput({ note: { fileName: "x.docx", format: "docx", paragraphs } });
    const { result, log } = await checkSection(input, client);
    expect(client.calls).toHaveLength(0);
    expect(result).toEqual({
      checkId: "c-test-0001",
      sectionId: "s01",
      status: "done",
      summary: { essential: 0, supplement: 0, optional: 0 },
      issues: [],
    });
    expect(log.attempts).toBe(0);
    expect(log.skipped).toBe("no_paragraphs");
    expect(log.received).toBe(0);
    expect(log.kept).toBe(0);
  });

  it("R-C1-05 outline이 없으면 오류 없이 검사하고 outlineMissing=true", async () => {
    const { result, log, client } = await run([item()], withoutOutline(makeInput()));
    expect(client.calls).toHaveLength(1);
    expect(result.issues).toHaveLength(1);
    expect(log.outlineMissing).toBe(true);
    expect(log.skipped).toBeNull();
  });

  it("R-C1-05 outline이 빈 배열이어도 outlineMissing=true", async () => {
    const { log, client } = await run([item()], makeInput({ outline: [] }));
    expect(client.calls).toHaveLength(1);
    expect(log.outlineMissing).toBe(true);
  });

  it("R-C1-05 outline이 있으면 outlineMissing=false", async () => {
    const { log } = await run([item()]);
    expect(log.outlineMissing).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5.2 프롬프트 조립
// ---------------------------------------------------------------------------

describe("5.2 프롬프트 조립", () => {
  it("R-C1-10 같은 입력이면 세 값이 모두 같다", () => {
    const a = buildPrompt(makeInput());
    const b = buildPrompt(structuredClone(makeInput()));
    expect(b).toEqual(a);
  });

  it("R-C1-11 system은 입력과 상관없이 SYSTEM_PROMPT와 같다", () => {
    const a = buildPrompt(makeInput());
    const b = buildPrompt(
      makeInput({
        section: { id: "s02", title: "혈압 조절" },
        lecture: { fileName: "y.pdf", pages: [{ page: 1, text: "[예시] 다른 강의록" }] },
      }),
    );
    expect(SYSTEM_PROMPT.length).toBeGreaterThan(0);
    expect(a.system).toBe(SYSTEM_PROMPT);
    expect(b.system).toBe(SYSTEM_PROMPT);
  });

  it("R-C1-12 cachedContext는 강의록·outline 외의 입력과 무관하다", () => {
    const a = buildPrompt(makeInput());
    const b = buildPrompt(
      makeInput({
        checkId: "c-other-9999",
        section: { id: "s02", title: "혈압 조절" },
        note: {
          fileName: "다른파일.txt",
          format: "txt",
          paragraphs: [{ id: "p001", text: "[예시] 다른 목차 문단" }],
        },
        lecture: { fileName: "다른이름.pdf", pages: LECTURE_PAGES },
      }),
    );
    expect(b.cachedContext).toEqual(a.cachedContext);
    expect(b.userContent).not.toBe(a.userContent);
  });

  it("R-C1-12 강의록 본문이 바뀌면 cachedContext도 바뀐다", () => {
    const a = buildPrompt(makeInput());
    const pages = [...LECTURE_PAGES.slice(0, 2), { page: 15, text: T15 + " 추가" }];
    const b = buildPrompt(makeInput({ lecture: { fileName: "예시_강의록.pdf", pages } }));
    expect(b.cachedContext).not.toEqual(a.cachedContext);
  });

  it("R-C1-13 강의록은 <lecture> 안에 [page N] 오름차순, 쪽 사이는 빈 줄 하나", () => {
    const cachedContext = soleText(buildPrompt(withoutOutline(makeInput())).cachedContext);
    expect(cachedContext.startsWith("<lecture>")).toBe(true);
    expect(cachedContext.trimEnd().endsWith("</lecture>")).toBe(true);
    expect(cachedContext).toContain(
      `[page 12]\n${T12}\n\n[page 13]\n${T13}\n\n[page 15]\n${T15}`,
    );
  });

  it("R-C1-13 입력 쪽 순서가 달라도 결과가 같다", () => {
    const shuffled = [LECTURE_PAGES[2], LECTURE_PAGES[0], LECTURE_PAGES[1]];
    const a = buildPrompt(makeInput());
    const b = buildPrompt(makeInput({ lecture: { fileName: "예시_강의록.pdf", pages: shuffled } }));
    expect(b.cachedContext).toEqual(a.cachedContext);
  });

  it("R-C1-14 outline이 있으면 </lecture> 뒤에 <outline> 블록, 입력 순서 유지", () => {
    const cachedContext = soleText(buildPrompt(makeInput()).cachedContext);
    const lectureEnd = cachedContext.indexOf("</lecture>");
    const outlineStart = cachedContext.indexOf("<outline>");
    expect(lectureEnd).toBeGreaterThan(-1);
    expect(outlineStart).toBeGreaterThan(lectureEnd);
    expect(cachedContext).toContain("[s01] 심장 생리\n[s02] 혈압 조절");
    expect(cachedContext).toContain("</outline>");

    const reversed = buildPrompt(makeInput({ outline: [OUTLINE[1], OUTLINE[0]] }));
    expect(soleText(reversed.cachedContext)).toContain("[s02] 혈압 조절\n[s01] 심장 생리");
  });

  it("R-C1-14 outline이 없거나 비었으면 <outline> 블록이 없다", () => {
    expect(soleText(buildPrompt(withoutOutline(makeInput())).cachedContext)).not.toContain("<outline>");
    expect(soleText(buildPrompt(makeInput({ outline: [] })).cachedContext)).not.toContain("<outline>");
  });

  it("R-C1-15 userContent 형식: <section id>, 제목 줄, 빈 줄, [pNNN] 문단, </section>", () => {
    const { userContent } = buildPrompt(makeInput());
    expect(userContent.startsWith('<section id="s01">\n제목: 심장 생리\n\n')).toBe(true);
    expect(userContent.trimEnd().endsWith("</section>")).toBe(true);
    const i1 = userContent.indexOf("[p001] 심장 생리");
    const i3 = userContent.indexOf("[p003] 심박출량은 심박수와 1회 박출량의 곱이다.");
    const i5 = userContent.indexOf(`[p005] ${P005_TEXT}`);
    expect(i1).toBeGreaterThan(-1);
    expect(i3).toBeGreaterThan(i1);
    expect(i5).toBeGreaterThan(i3);
  });

  it("R-C1-16 빈 문단(빈 문자열·공백·NBSP·전각 공백)은 userContent에 없다", () => {
    const { userContent } = buildPrompt(makeInput());
    expect(userContent).not.toContain("[p002]");
    expect(userContent).not.toContain("[p004]");
    expect(userContent).not.toContain("[p006]");
  });

  it("R-C1-17 PROMPT_VERSION은 비어 있지 않은 문자열이다", () => {
    expect(typeof PROMPT_VERSION).toBe("string");
    expect(PROMPT_VERSION.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 비전 입력 1-a: 쪽 이미지 (R-C1-06, 18, 19, 62, 66)
// ---------------------------------------------------------------------------

/** JPEG 시작 바이트(FF D8 FF)로 시작하는 가짜 base64. 표식 IMG-DATA를 포함한다 */
const IMG12: LecturePageImage = { page: 12, mediaType: "image/jpeg", data: "/9j/IMG-DATA-12" };
const IMG13: LecturePageImage = { page: 13, mediaType: "image/jpeg", data: "/9j/IMG-DATA-13" };
const IMG15: LecturePageImage = { page: 15, mediaType: "image/jpeg", data: "/9j/IMG-DATA-15" };

function withImages(images: LecturePageImage[], base: CheckSectionInput = makeInput()): CheckSectionInput {
  return { ...base, lecture: { ...base.lecture, images } };
}

/** v.5에서 makeInput()으로 만든 cachedContext (이미지 없음) */
const V5_CONTEXT =
  `<lecture>\n[page 12]\n${T12}\n\n[page 13]\n${T13}\n\n[page 15]\n${T15}\n</lecture>` +
  "\n\n<outline>\n[s01] 심장 생리\n[s02] 혈압 조절\n</outline>";
const OUTLINE_TAIL = "\n</lecture>\n\n<outline>\n[s01] 심장 생리\n[s02] 혈압 조절\n</outline>";
const PRE = () => VISION_PREAMBLE + "\n\n";

const text = (t: string): ContextBlock => ({ type: "text", text: t });
const image = (img: LecturePageImage): ContextBlock => ({ type: "image", mediaType: "image/jpeg", data: img.data });

function joinedText(blocks: ContextBlock[]): string {
  return blocks.map((b) => (b.type === "text" ? b.text : "")).join("");
}

/** R-C1-18 ④: 처음·끝이 text, 빈 text 없음, text 연속 없음 */
function expectWellFormed(blocks: ContextBlock[]): void {
  expect(blocks[0].type).toBe("text");
  expect(blocks[blocks.length - 1].type).toBe("text");
  blocks.forEach((b, i) => {
    if (b.type === "text") expect(b.text.length, `빈 text 블록 ${i}`).toBeGreaterThan(0);
    if (i > 0) expect(b.type === "text" && blocks[i - 1].type === "text", `연속 text ${i}`).toBe(false);
  });
}

describe("비전 입력: 입력 검사 (R-C1-06)", () => {
  it("R-C1-06 쪽 집합에 없는 page의 이미지 → CheckInputError, 호출 0회", async () => {
    const client = new FakeClient([reply([])]);
    const input = withImages([{ ...IMG12, page: 14 }]);
    await expect(checkSection(input, client)).rejects.toBeInstanceOf(CheckInputError);
    expect(client.calls).toHaveLength(0);
  });

  it("R-C1-06 같은 page 이미지가 두 번 → CheckInputError, 호출 0회", async () => {
    const client = new FakeClient([reply([])]);
    const input = withImages([IMG12, { ...IMG12, data: "/9j/IMG-DATA-12b" }]);
    await expect(checkSection(input, client)).rejects.toBeInstanceOf(CheckInputError);
    expect(client.calls).toHaveLength(0);
  });

  it("R-C1-06 images: []는 이미지 없는 입력과 같은 요청", () => {
    expect(buildPrompt(withImages([]))).toEqual(buildPrompt(makeInput()));
  });
});

describe("비전 입력: v.5 유지 (R-C1-18 ①, R-C1-19)", () => {
  it("R-C1-19 PROMPT_VERSION은 v.5 그대로", () => {
    expect(PROMPT_VERSION).toBe("check-claude/2026-12-10.5");
  });

  it("R-C1-19 SYSTEM_PROMPT는 비전 작업 전과 한 글자도 같다(해시 고정), 이미지 설명이 없다", () => {
    expect(createHash("sha256").update(SYSTEM_PROMPT).digest("hex")).toBe(
      "8c074f01fee7a5aa10b11f2169505894d42d6448604363558e90e68ba89c4335",
    );
    expect(SYSTEM_PROMPT).not.toContain("이미지");
  });

  it("R-C1-18 ① 이미지가 없으면 cachedContext는 v.5 문자열 하나뿐, VISION_PREAMBLE 없음", () => {
    const { cachedContext } = buildPrompt(makeInput());
    expect(cachedContext).toEqual([text(V5_CONTEXT)]);
    expect(V5_CONTEXT).not.toContain(VISION_PREAMBLE);
  });

  it("R-C1-19 VISION_PREAMBLE은 비어 있지 않고 <lecture>·[page를 포함하지 않는다", () => {
    expect(VISION_PREAMBLE.trim().length).toBeGreaterThan(0);
    expect(VISION_PREAMBLE).not.toContain("<lecture>");
    expect(VISION_PREAMBLE).not.toContain("[page");
  });

  it("R-C1-62 promptVersionFor: 0 → PROMPT_VERSION, 1 이상 → +vision", () => {
    expect(VISION_VERSION_SUFFIX).toBe("+vision");
    expect(promptVersionFor(0)).toBe(PROMPT_VERSION);
    expect(promptVersionFor(2)).toBe(`${PROMPT_VERSION}+vision`);
  });
});

describe("비전 입력: 블록 배치 (R-C1-18)", () => {
  it("R-C1-18 ② 가운데 쪽(13)에 이미지 → [PRE+…13쪽 text, image13, 15쪽…outline]", () => {
    const { cachedContext } = buildPrompt(withImages([IMG13]));
    expect(cachedContext).toEqual([
      text(`${PRE()}<lecture>\n[page 12]\n${T12}\n\n[page 13]\n${T13}`),
      image(IMG13),
      text(`\n\n[page 15]\n${T15}${OUTLINE_TAIL}`),
    ]);
  });

  it("R-C1-18 ② 마지막 쪽(15)에 이미지 → 뒤 text 블록이 \\n</lecture>로 시작, outline은 맨 뒤 블록", () => {
    const { cachedContext } = buildPrompt(withImages([IMG15]));
    expect(cachedContext).toEqual([
      text(`${PRE()}<lecture>\n[page 12]\n${T12}\n\n[page 13]\n${T13}\n\n[page 15]\n${T15}`),
      image(IMG15),
      text(OUTLINE_TAIL),
    ]);
  });

  it("R-C1-18 ② outline이 없고 마지막 쪽에 이미지 → 마지막 블록은 \\n</lecture>", () => {
    const { cachedContext } = buildPrompt(withImages([IMG15], withoutOutline(makeInput())));
    expect(cachedContext[cachedContext.length - 1]).toEqual(text("\n</lecture>"));
  });

  it("R-C1-18 ② 첫 쪽(12)과 마지막 쪽(15) → [text, image12, text, image15, text]", () => {
    const { cachedContext } = buildPrompt(withImages([IMG12, IMG15]));
    expect(cachedContext).toEqual([
      text(`${PRE()}<lecture>\n[page 12]\n${T12}`),
      image(IMG12),
      text(`\n\n[page 13]\n${T13}\n\n[page 15]\n${T15}`),
      image(IMG15),
      text(OUTLINE_TAIL),
    ]);
  });

  it("R-C1-18 ③ text 블록을 이으면 VISION_PREAMBLE + 빈 줄 + v.5 문자열", () => {
    for (const imgs of [[IMG13], [IMG15], [IMG12, IMG15], [IMG12, IMG13, IMG15]]) {
      expect(joinedText(buildPrompt(withImages(imgs)).cachedContext)).toBe(PRE() + V5_CONTEXT);
    }
  });

  it("R-C1-18 ④ 처음·끝이 text, 빈 text·연속 text 없음", () => {
    for (const imgs of [[IMG12], [IMG13], [IMG15], [IMG12, IMG13, IMG15]]) {
      expectWellFormed(buildPrompt(withImages(imgs)).cachedContext);
      expectWellFormed(buildPrompt(withImages(imgs, withoutOutline(makeInput()))).cachedContext);
    }
  });

  it("R-C1-18 ⑤ images 순서를 섞어도 같고, image 블록은 page 오름차순", () => {
    const a = buildPrompt(withImages([IMG12, IMG13, IMG15])).cachedContext;
    const b = buildPrompt(withImages([IMG15, IMG12, IMG13])).cachedContext;
    expect(b).toEqual(a);
    const pages = a.filter((x) => x.type === "image").map((x) => (x.type === "image" ? x.data : ""));
    expect(pages).toEqual([IMG12.data, IMG13.data, IMG15.data]);
  });

  it("R-C1-18 ⑥ image 블록의 data는 입력 문자열 그대로", () => {
    const blocks = buildPrompt(withImages([IMG13])).cachedContext;
    const img = blocks.find((b) => b.type === "image");
    expect(img && img.type === "image" ? img.data : null).toBe(IMG13.data);
    expect(img && img.type === "image" ? img.mediaType : null).toBe("image/jpeg");
  });

  it("R-C1-18 VISION_PREAMBLE 머리는 이미지 쪽·개수와 상관없이 같다 (캐시)", () => {
    for (const imgs of [[IMG12], [IMG15], [IMG12, IMG13, IMG15]]) {
      const first = buildPrompt(withImages(imgs)).cachedContext[0];
      expect(first.type === "text" && first.text.startsWith(`${PRE()}<lecture>\n[page 12]\n`)).toBe(true);
    }
  });

  it("R-C1-12 이미지가 있어도 cachedContext는 강의록·이미지·outline 외의 입력과 무관", () => {
    const a = buildPrompt(withImages([IMG13]));
    const b = buildPrompt(
      withImages([IMG13], makeInput({ checkId: "c-other", section: { id: "s02", title: "혈압 조절" } })),
    );
    expect(b.cachedContext).toEqual(a.cachedContext);
  });

  it("R-C1-20 이미지가 있어도 가짜 클라이언트가 받은 요청 = buildPrompt(input)", async () => {
    const input = withImages([IMG12, IMG15]);
    const { client } = await run([item()], input);
    expect(client.calls[0]).toEqual(buildPrompt(input));
  });
});

describe("비전 입력: 기록 (R-C1-62, 63, 66)", () => {
  it("R-C1-62·66 이미지 2장 → promptVersion +vision, images 2", async () => {
    const { log } = await run([item()], withImages([IMG12, IMG15]));
    expect(log.promptVersion).toBe(`${PROMPT_VERSION}+vision`);
    expect(log.images).toBe(2);
  });

  it("R-C1-62·66 이미지 없음 → PROMPT_VERSION, images 0", async () => {
    const { log } = await run([item()]);
    expect(log.promptVersion).toBe(PROMPT_VERSION);
    expect(log.images).toBe(0);
  });

  it("R-C1-62·66 이미지가 있어도 호출하지 않으면(빈 문단) PROMPT_VERSION, images 0", async () => {
    const base = makeInput({
      note: { fileName: "예시.docx", format: "docx", paragraphs: [{ id: "p001", text: "  " }] },
    });
    const { log } = await checkSection(withImages([IMG12], base), new FakeClient([]));
    expect(log.attempts).toBe(0);
    expect(log.promptVersion).toBe(PROMPT_VERSION);
    expect(log.images).toBe(0);
  });

  it("R-C1-63 이미지가 있어도 log에 이미지 data가 없다", async () => {
    const { log } = await run([item()], withImages([IMG12, IMG13]));
    expect(JSON.stringify(log)).not.toContain("IMG-DATA");
  });
});

// ---------------------------------------------------------------------------
// 5.3 호출, 파싱, 재시도
// ---------------------------------------------------------------------------

describe("5.3 호출, 파싱, 재시도", () => {
  it("R-C1-20 buildPrompt 결과를 그대로 client에 넘긴다", async () => {
    const input = makeInput();
    const { client } = await run([item()], input);
    expect(client.calls).toEqual([buildPrompt(input)]);
  });

  it.each([
    ["```json 코드 블록", "```json\n" + reply([item()]) + "\n```"],
    ["``` 코드 블록", "```\n" + reply([item()]) + "\n```"],
    ["앞뒤 공백 + 코드 블록", "  \n```json\n" + reply([item()]) + "\n```\n  "],
    ["앞뒤 공백만", "\n  " + reply([item()]) + "  \n"],
  ])("R-C1-21 %s → 정상 파싱, 호출 1회", async (_label, text) => {
    const client = new FakeClient([text]);
    const { result, log } = await checkSection(makeInput(), client);
    expect(client.calls).toHaveLength(1);
    expect(log.attempts).toBe(1);
    expect(result.issues).toHaveLength(1);
  });

  it("R-C1-22 issues: [] 는 정상 응답이다", async () => {
    const { result, log, client } = await run([]);
    expect(client.calls).toHaveLength(1);
    expect(log.attempts).toBe(1);
    expect(result.issues).toEqual([]);
    expect(result.summary).toEqual({ essential: 0, supplement: 0, optional: 0 });
  });

  it.each([
    ["JSON 아님", "누락이 없습니다."],
    ["잘린 JSON", '{"issues": [{"concept": '],
    ["최상위 배열", JSON.stringify([item()])],
    ["최상위 문자열", '"issues"'],
    ["최상위 null", "null"],
    ["issues 키 없음", JSON.stringify({ result: [item()] })],
    ["issues가 객체", JSON.stringify({ issues: item() })],
  ])("R-C1-22·23 첫 응답이 %s → 같은 요청으로 한 번 더, 두 번째로 성공", async (_label, bad) => {
    const client = new FakeClient([bad, reply([item()])]);
    const { result, log } = await checkSection(makeInput(), client);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]).toEqual(client.calls[0]);
    expect(log.attempts).toBe(2);
    expect(result.issues).toHaveLength(1);
  });

  it("R-C1-24 두 번 모두 파싱 실패 → ClaudeOutputParseError, 호출 2회", async () => {
    const client = new FakeClient(["not json", "still not json", reply([item()])]);
    const err = await checkSection(makeInput(), client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeOutputParseError);
    expect((err as ClaudeOutputParseError).code).toBe("CLAUDE_OUTPUT_INVALID");
    expect((err as ClaudeOutputParseError).attempts).toBe(2);
    expect(client.calls).toHaveLength(2);
  });

  it("R-C1-25 client가 throw하면 재시도 없이 같은 오류를 전달한다", async () => {
    const networkError = new Error("[예시] network down");
    const client = new FakeClient([networkError, reply([item()])]);
    const err = await checkSection(makeInput(), client).catch((e: unknown) => e);
    expect(err).toBe(networkError);
    expect(client.calls).toHaveLength(1);
  });

  it("R-C1-28 client.complete에 { timeoutMs, signal }을 넘긴다", async () => {
    const { client } = await run([item()]);
    expect(client.options).toHaveLength(1);
    const opts = client.options[0];
    expect(opts?.timeoutMs).toBe(REQUEST_TIMEOUT_MS);
    expect(opts?.signal).toBeInstanceOf(AbortSignal);
    expect(opts?.signal.aborted).toBe(false);
  });

  it("R-C1-26 파싱 실패 오류 메시지에 응답 원문·강의록·정리본 텍스트가 없다", async () => {
    const raw = "SECRET-RAW-OUTPUT 이완기말 용적";
    const client = new FakeClient([raw, raw]);
    const err = (await checkSection(makeInput(), client).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(ClaudeOutputParseError);
    expect(err.message).not.toContain("SECRET-RAW-OUTPUT");
    expect(err.message).not.toContain("이완기말");
    expect(err.message).not.toContain("심박출량");
    expect(err.message).not.toContain("[예시]");
  });
});

// ---------------------------------------------------------------------------
// 5.3 시간 예산 (가짜 시계)
// ---------------------------------------------------------------------------

/** 각 호출이 끝나는 방식: afterMs 뒤 응답/오류, 또는 끝나지 않음(abort되면 reject) */
type Step = { afterMs: number; text?: string; error?: Error } | "hang";

/**
 * 가짜 시계 위에서 도는 클라이언트. 실제 SDK처럼 signal이 abort되면 자기 타이머를 지우고 reject한다.
 * checkSection은 예산 계산에 Date.now()를 쓴다고 가정한다(vi.useFakeTimers가 Date를 대신한다).
 */
class ScriptedClient implements ClaudeClient {
  readonly calls: ClaudeRequest[] = [];
  readonly options: (ClaudeCallOptions | undefined)[] = [];
  constructor(private readonly steps: Step[]) {}
  complete(req: ClaudeRequest, options?: ClaudeCallOptions): Promise<ClaudeResponse> {
    this.calls.push(req);
    this.options.push(options);
    const step = this.steps[this.calls.length - 1];
    return new Promise<ClaudeResponse>((resolve, reject) => {
      if (step === undefined) {
        reject(new Error("ScriptedClient: 준비된 단계가 없습니다"));
        return;
      }
      if (step === "hang") {
        options?.signal.addEventListener("abort", () => reject(new Error("[예시] aborted")));
        return;
      }
      const timer = setTimeout(() => {
        if (step.error) reject(step.error);
        else resolve({ text: step.text ?? reply([item()]) });
      }, step.afterMs);
      options?.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new Error("[예시] aborted"));
      });
    });
  }
}

/** 프로미스가 끝났는지 기록한다. 바로 catch를 달아 처리되지 않은 rejection을 막는다 */
function track<T>(p: Promise<T>) {
  const state: { done: boolean; value?: T; error?: unknown } = { done: false };
  p.then(
    (v) => {
      state.done = true;
      state.value = v;
    },
    (e: unknown) => {
      state.done = true;
      state.error = e;
    },
  );
  return state;
}

/** 진짜 setImmediate로 한 바퀴 돌려 unhandledRejection 이벤트가 나올 기회를 준다 */
async function flushRealTicks() {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
}

describe("5.3 시간 예산 (가짜 시계)", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);

  function useClock() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
  }

  afterEach(() => {
    process.off("unhandledRejection", onUnhandled);
    vi.useRealTimers();
  });

  it("R-C1-27 시간·재시도 상수는 limits.ts에 명세 값으로 있다", () => {
    expect(REQUEST_TIMEOUT_MS).toBe(60_000);
    expect(MAX_RETRIES).toBe(1);
    expect(SECTION_DEADLINE_MS).toBe(240_000);
    expect(PARSE_MAX_ATTEMPTS).toBe(2);
    expect(PARSE_RETRY_MIN_REMAINING_MS).toBe(30_000);
  });

  it("R-C1-28 둘째 호출의 timeoutMs는 남은 예산(40초)으로 줄어든다", async () => {
    useClock();
    const client = new ScriptedClient([
      { afterMs: 200_000, text: "not json" },
      { afterMs: 10_000 },
    ]);
    const state = track(checkSection(makeInput(), client));
    await vi.advanceTimersByTimeAsync(210_000);

    expect(state.error).toBeUndefined();
    expect(state.done).toBe(true);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]).toEqual(client.calls[0]);
    expect(client.options[0]?.timeoutMs).toBe(60_000);
    expect(client.options[1]?.timeoutMs).toBe(40_000);
    expect(client.options[1]?.signal.aborted).toBe(false);
  });

  it("R-C1-23 (예산) 첫 응답이 215초 뒤 파싱 실패 → 재시도 없이 ClaudeOutputParseError(attempts 1)", async () => {
    useClock();
    const client = new ScriptedClient([{ afterMs: 215_000, text: "not json" }, { afterMs: 1_000 }]);
    const state = track(checkSection(makeInput(), client));
    await vi.advanceTimersByTimeAsync(215_000);

    expect(state.done).toBe(true);
    expect(state.error).toBeInstanceOf(ClaudeOutputParseError);
    expect((state.error as ClaudeOutputParseError).attempts).toBe(1);
    expect(client.calls).toHaveLength(1);
  });

  it("R-C1-23 (예산) 첫 응답이 210초 뒤 파싱 실패 → 남은 30초로 재시도한다(경계 포함)", async () => {
    useClock();
    const client = new ScriptedClient([{ afterMs: 210_000, text: "not json" }, { afterMs: 5_000 }]);
    const state = track(checkSection(makeInput(), client));
    await vi.advanceTimersByTimeAsync(215_000);

    expect(state.error).toBeUndefined();
    expect(state.done).toBe(true);
    expect(client.calls).toHaveLength(2);
    expect(client.options[1]?.timeoutMs).toBe(30_000);
  });

  it("R-C1-29 client가 끝나지 않으면 240초에 ClaudeTimeoutError(attempts 1), signal abort", async () => {
    useClock();
    const client = new ScriptedClient(["hang"]);
    const state = track(checkSection(makeInput(), client));

    await vi.advanceTimersByTimeAsync(239_999);
    expect(state.done).toBe(false);
    expect(client.options[0]?.signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(true);
    expect(state.error).toBeInstanceOf(ClaudeTimeoutError);
    const err = state.error as ClaudeTimeoutError;
    expect(err.code).toBe("CLAUDE_TIMEOUT");
    expect(err.attempts).toBe(1);
    expect(err.deadlineMs).toBe(SECTION_DEADLINE_MS);
    expect(client.options[0]?.signal.aborted).toBe(true);

    await flushRealTicks();
    expect(unhandled).toEqual([]);
  });

  it("R-C1-29 첫 응답 100초 뒤 파싱 실패, 둘째가 끝나지 않음 → 240초에 attempts 2", async () => {
    useClock();
    const client = new ScriptedClient([{ afterMs: 100_000, text: "not json" }, "hang"]);
    const state = track(checkSection(makeInput(), client));

    await vi.advanceTimersByTimeAsync(239_999);
    expect(state.done).toBe(false);
    expect(client.calls).toHaveLength(2);
    expect(client.options[1]?.timeoutMs).toBe(60_000);

    await vi.advanceTimersByTimeAsync(1);
    expect(state.error).toBeInstanceOf(ClaudeTimeoutError);
    expect((state.error as ClaudeTimeoutError).attempts).toBe(2);
    expect(client.options[1]?.signal.aborted).toBe(true);

    await flushRealTicks();
    expect(unhandled).toEqual([]);
  });

  it("R-C1-29 예산이 끝난 뒤 client가 응답해도 결과는 시간 초과 그대로다", async () => {
    useClock();
    // signal을 무시하고 250초 뒤에 응답하는 클라이언트
    const late: ClaudeClient & { calls: number } = {
      calls: 0,
      complete() {
        this.calls++;
        return new Promise((resolve) => setTimeout(() => resolve({ text: reply([item()]) }), 250_000));
      },
    };
    const state = track(checkSection(makeInput(), late));
    await vi.advanceTimersByTimeAsync(240_000);
    expect(state.error).toBeInstanceOf(ClaudeTimeoutError);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.error).toBeInstanceOf(ClaudeTimeoutError);
    expect(late.calls).toBe(1);
  });

  it("R-C1-25 예산 안에서 client가 throw하면 그 오류를 그대로 전달한다", async () => {
    useClock();
    const boom = new Error("[예시] 529 overloaded");
    const client = new ScriptedClient([{ afterMs: 50_000, error: boom }]);
    const state = track(checkSection(makeInput(), client));
    await vi.advanceTimersByTimeAsync(50_000);
    expect(state.error).toBe(boom);
    expect(client.calls).toHaveLength(1);
  });

  it.each<[string, Step[], number]>([
    ["성공", [{ afterMs: 10_000 }], 10_000],
    ["두 번 파싱 실패", [{ afterMs: 10_000, text: "x" }, { afterMs: 10_000, text: "y" }], 20_000],
    ["client 오류", [{ afterMs: 10_000, error: new Error("[예시] 500") }], 10_000],
    ["시간 초과", ["hang"], 240_000],
  ])("R-C1-27 (타이머) %s 뒤 남은 타이머가 없다", async (_label, steps, ms) => {
    useClock();
    const client = new ScriptedClient(steps);
    const state = track(checkSection(makeInput(), client));
    await vi.advanceTimersByTimeAsync(ms);
    expect(state.done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 5.4 항목 검증
// ---------------------------------------------------------------------------

async function expectDropped(raw: unknown, reason: DropReason) {
  const { result, log } = await run([raw]);
  expect(result.issues).toEqual([]);
  expect(log.received).toBe(1);
  expect(log.kept).toBe(0);
  expect(log.dropped[reason]).toBe(1);
  expect(droppedTotal(log.dropped)).toBe(1);
}

describe("5.4 항목 검증", () => {
  it("기준: 정상 항목은 그대로 남고 코드가 id·section·targetText를 채운다", async () => {
    const { result, log } = await run([item()]);
    expect(result.issues).toEqual([
      {
        id: "s01-1",
        section: "심장 생리",
        concept: "Frank-Starling 법칙",
        category: "essential",
        reason: "[예시] 핵심 개념이 정리본에 없음",
        sourcePage: 12,
        sourceQuote: "1회 박출량이 증가한다.",
        suggestedText: "Frank-Starling 법칙: 이완기말 용적이 증가하면 1회 박출량이 증가한다.",
        targetParagraphId: "p003",
        targetText: "심박출량은 심박수와 1회 박출량의 곱이다.",
      },
    ]);
    expect(log.kept).toBe(1);
    expect(droppedTotal(log.dropped)).toBe(0);
  });

  it.each<[string, unknown]>([
    ["항목이 문자열", "Frank-Starling 법칙"],
    ["항목이 숫자", 42],
    ["항목이 null", null],
    ["항목이 배열", [item()]],
    ["concept 없음", without(item(), "concept")],
    ["concept이 숫자", item({ concept: 123 })],
    ["concept이 공백뿐", item({ concept: "  \n " })],
    ["reason 없음", without(item(), "reason")],
    ["reason이 빈 문자열", item({ reason: "" })],
    ["sourceQuote 없음", without(item(), "sourceQuote")],
    ["sourceQuote가 공백뿐", item({ sourceQuote: "   " })],
    ["category 없음", without(item(), "category")],
    ["category가 숫자", item({ category: 1 })],
    ["targetParagraphId 없음", without(item(), "targetParagraphId")],
    ["targetParagraphId가 숫자", item({ targetParagraphId: 3 })],
    ["sourcePage 없음", without(item(), "sourcePage")],
    ["sourcePage가 문자열", item({ sourcePage: "12" })],
    ["sourcePage가 소수", item({ sourcePage: 12.5 })],
    ["suggestedText 키 없음", without(item(), "suggestedText")],
    ["suggestedText가 숫자", item({ suggestedText: 5 })],
  ])("R-C1-30 %s → missing_field", async (_label, raw) => {
    await expectDropped(raw, "missing_field");
  });

  it.each([["critical"], ["Essential"], [""]])(
    "R-C1-31 category %j → invalid_category",
    async (category) => {
      await expectDropped(item({ category }), "invalid_category");
    },
  );

  it.each([
    ["없는 ID", "p999"],
    ["다른 목차의 문단 ID", "p100"],
    ["빈 문단 ID", "p002"],
    ["공백뿐인 문단 ID", "p004"],
    ["NBSP·전각 공백 문단 ID", "p006"],
    ["형식이 다른 ID", "p-003"],
  ])("R-C1-32 %s(%s) → unknown_paragraph", async (_label, id) => {
    await expectDropped(item({ targetParagraphId: id }), "unknown_paragraph");
  });

  it.each([
    ["쪽 번호 사이 빈 번호", 14],
    ["범위 밖 큰 수", 99],
    ["0", 0],
    ["음수", -1],
  ])("R-C1-33 sourcePage %s(%d) → page_out_of_range", async (_label, page) => {
    await expectDropped(item({ sourcePage: page }), "page_out_of_range");
  });

  it("R-C1-34·44 [R-A-01 잘못된 페이지] 다른 쪽에만 있는 인용 → quote_not_found, 결과에서 빠짐", async () => {
    await expectDropped(
      item({
        sourcePage: 12,
        sourceQuote: "후부하는 심실이 혈액을 내보낼 때 이겨야 하는 저항이다.",
      }),
      "quote_not_found",
    );
  });

  it("R-C1-34 [R-A-01 정상 인용] 지정 쪽에 그대로 있는 인용 → 남음", async () => {
    const { result, log } = await run([
      item({
        concept: "후부하의 정의",
        sourcePage: 13,
        sourceQuote: "후부하는 심실이 혈액을 내보낼 때 이겨야 하는 저항이다.",
      }),
    ]);
    expect(result.issues).toHaveLength(1);
    expect(log.dropped.quote_not_found).toBe(0);
  });

  it("R-C1-34 [R-A-01 줄바꿈 차이] 쪽 원문은 줄바꿈, 인용은 스페이스 → 남음", async () => {
    const { result, log } = await run([
      item({ sourceQuote: "이완기말 용적이 증가하면 1회 박출량이 증가한다." }),
    ]);
    expect(result.issues).toHaveLength(1);
    expect(log.dropped.quote_not_found).toBe(0);
  });

  it("R-C1-34 강의록 어디에도 없는 인용 → quote_not_found", async () => {
    await expectDropped(
      item({ sourceQuote: "[예시] 강의록에 없는 지어낸 문장이다." }),
      "quote_not_found",
    );
  });

  it.each<[string, Record<string, unknown>, DropReason]>([
    [
      "필드 누락 + category 오류 + 쪽 범위 밖",
      { ...without(item(), "concept"), category: "critical", sourcePage: 99 },
      "missing_field",
    ],
    ["category 오류 + 없는 문단", item({ category: "critical", targetParagraphId: "p999" }), "invalid_category"],
    ["없는 문단 + 쪽 범위 밖", item({ targetParagraphId: "p999", sourcePage: 99 }), "unknown_paragraph"],
    ["쪽 범위 밖 + 인용 없음", item({ sourcePage: 99, sourceQuote: "[예시] 없음" }), "page_out_of_range"],
  ])("R-C1-30~34 순서: %s → 첫 이유 하나(%s)로만 센다", async (_label, raw, reason) => {
    await expectDropped(raw, reason);
  });

  it("R-C1-35 optional에 suggestedText가 있으면 null로 바꾸고 기록, 항목은 남는다", async () => {
    const { result, log } = await run([
      item({ category: "optional", suggestedText: "(참고) 예시 문장" }),
      item({ category: "optional", suggestedText: null }),
    ]);
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0].suggestedText).toBeNull();
    expect(result.issues[1].suggestedText).toBeNull();
    expect(log.optionalSuggestedNulled).toBe(1);
  });

  it("R-C1-36 essential·supplement의 suggestedText null은 그대로 남는다", async () => {
    const { result, log } = await run([
      item({ category: "essential", suggestedText: null }),
      item({ category: "supplement", suggestedText: null }),
    ]);
    expect(result.issues).toHaveLength(2);
    expect(result.issues.map((i) => i.suggestedText)).toEqual([null, null]);
    expect(droppedTotal(log.dropped)).toBe(0);
    expect(log.optionalSuggestedNulled).toBe(0);
  });

  it("R-C1-37 공백뿐인 suggestedText는 null로 바꾼다", async () => {
    const { result, log } = await run([
      item({ category: "essential", suggestedText: "  \n\t" }),
      item({ category: "supplement", suggestedText: "" }),
    ]);
    expect(result.issues.map((i) => i.suggestedText)).toEqual([null, null]);
    expect(log.optionalSuggestedNulled).toBe(0);
  });

  describe("R-C1-38 200자 초과 인용", () => {
    const LONG_PAGE = { page: 20, text: "[예시] " + "가".repeat(300) + " " + "😀".repeat(250) };
    const input = makeInput({
      lecture: { fileName: "예시_강의록.pdf", pages: [...LECTURE_PAGES, LONG_PAGE] },
    });

    it("201자 → 버리지도 자르지도 않고 quoteOver200 1", async () => {
      const quote = "가".repeat(201);
      const { result, log } = await run([item({ sourcePage: 20, sourceQuote: quote })], input);
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].sourceQuote).toBe(quote);
      expect(log.quoteOver200).toBe(1);
    });

    it("200자 → quoteOver200 0", async () => {
      const { result, log } = await run(
        [item({ sourcePage: 20, sourceQuote: "가".repeat(200) })],
        input,
      );
      expect(result.issues).toHaveLength(1);
      expect(log.quoteOver200).toBe(0);
    });

    it("글자 수는 코드 포인트로 센다: 이모지 200개(UTF-16 400) → 0, 201개 → 1", async () => {
      const r200 = await run([item({ sourcePage: 20, sourceQuote: "😀".repeat(200) })], input);
      expect(r200.log.quoteOver200).toBe(0);
      const r201 = await run([item({ sourcePage: 20, sourceQuote: "😀".repeat(201) })], input);
      expect(r201.log.quoteOver200).toBe(1);
    });
  });

  it("R-C1-39 정해지지 않은 키는 결과에 없고, 모델의 id·section·targetText는 무시한다", async () => {
    const { result, log } = await run([
      item({ id: "x-99", section: "다른 목차", targetText: "모델이 보낸 엉뚱한 문장", confidence: 0.9 }),
      item({ category: "critical", note: "extra" }),
      item(),
    ]);
    expect(result.issues).toHaveLength(2);
    for (const issue of result.issues) {
      expect(Object.keys(issue).sort()).toEqual(ISSUE_KEYS);
    }
    expect(result.issues[0].id).toBe("s01-1");
    expect(result.issues[0].section).toBe("심장 생리");
    expect(result.issues[0].targetText).toBe("심박출량은 심박수와 1회 박출량의 곱이다.");
    expect(log.extraFieldsIgnored).toBe(2);
    expect(log.dropped.invalid_category).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 5.5 근거 검증 (R-A-01, 팀 가이드 16절)
// ---------------------------------------------------------------------------

describe("5.5 근거 검증 verifyQuote (R-A-01)", () => {
  it("R-C1-40 NFD → NFC", () => {
    expect(normalizeForQuote("é")).toBe("é");
    expect(normalizeForQuote("가")).toBe("가");
  });

  it("R-C1-40 연속 공백(탭·줄바꿈·NBSP·전각 공백·BOM)은 스페이스 1개, 앞뒤 제거", () => {
    expect(normalizeForQuote("  a\t\n 　b﻿  ")).toBe("a b");
    expect(normalizeForQuote("a\r\n\r\nb")).toBe("a b");
    expect(normalizeForQuote("a b")).toBe("a b");
  });

  it("R-C1-41 [R-A-01 정상 인용] 지정 쪽에 그대로 있으면 true", () => {
    expect(verifyQuote("1회 박출량이 증가한다.", T12)).toBe(true);
  });

  it("R-C1-41 [R-A-01 줄바꿈 차이] 원문 줄바꿈 vs 인용 스페이스 → true", () => {
    expect(verifyQuote("이완기말 용적이 증가하면 1회 박출량이 증가한다.", T12)).toBe(true);
  });

  it("R-C1-41 [R-A-01 줄바꿈 차이] 원문 스페이스 vs 인용 줄바꿈·여러 공백 → true", () => {
    expect(verifyQuote("심박수와\n1회   박출량의 곱이다.", T15)).toBe(true);
  });

  it("R-C1-41·44 [R-A-01 잘못된 페이지] 다른 쪽 텍스트에서는 false", () => {
    expect(verifyQuote("후부하는 심실이 혈액을 내보낼 때 이겨야 하는 저항이다.", T12)).toBe(false);
  });

  it("R-C1-42 빈 인용·공백뿐인 인용 → false", () => {
    expect(verifyQuote("", T12)).toBe(false);
    expect(verifyQuote(" \n　 ", T12)).toBe(false);
  });

  it("R-C1-43 대소문자·문장 부호·하이픈 차이는 일치로 보지 않는다", () => {
    expect(verifyQuote("frank-starling 법칙", T12)).toBe(false);
    expect(verifyQuote("Frank Starling 법칙", T12)).toBe(false);
    expect(verifyQuote("1회 박출량이 증가한다!", T12)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5.6 결과 조립
// ---------------------------------------------------------------------------

describe("5.6 결과 조립", () => {
  it("R-C1-50 버린 항목은 번호를 받지 않고, 남은 항목은 응답 순서대로 빈틈없이", async () => {
    const { result } = await run([
      item({ concept: "A" }),
      item({ concept: "B", category: "critical" }),
      item({ concept: "C" }),
      item({ concept: "D", targetParagraphId: "p999" }),
      item({ concept: "E" }),
    ]);
    expect(result.issues.map((i) => [i.id, i.concept])).toEqual([
      ["s01-1", "A"],
      ["s01-2", "C"],
      ["s01-3", "E"],
    ]);
  });

  it("R-C1-50 0을 채우지 않는다 (s01-12), 목차 id를 접두로 쓴다 (s12-1)", async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => item({ concept: `C${i + 1}` }));
    const { result } = await run(twelve);
    expect(result.issues[11].id).toBe("s01-12");

    const other = await run([item()], makeInput({ section: { id: "s12", title: "심장 생리" } }));
    expect(other.result.issues[0].id).toBe("s12-1");
  });

  it("R-C1-51·52 section은 title, targetText는 입력 문단 원문(줄바꿈 포함, trim 없음)", async () => {
    const { result } = await run([item({ targetParagraphId: "p005" })]);
    expect(result.issues[0].section).toBe("심장 생리");
    expect(result.issues[0].targetText).toBe(P005_TEXT);
  });

  it("R-C1-53 summary는 남은 이슈의 category별 개수, 0인 키도 있다", async () => {
    const { result } = await run([
      item({ category: "essential" }),
      item({ category: "optional", suggestedText: null }),
      item({ category: "essential" }),
      item({ category: "supplement", targetParagraphId: "p999" }),
    ]);
    expect(result.summary).toEqual({ essential: 2, supplement: 0, optional: 1 });
  });

  it("R-C1-54 checkId, sectionId, status=done", async () => {
    const { result } = await run([item()]);
    expect(result.checkId).toBe("c-test-0001");
    expect(result.sectionId).toBe("s01");
    expect(result.status).toBe("done");
  });

  it("R-C1-55 같은 sourcePage+concept 항목도 목차 안에서는 둘 다 남는다", async () => {
    const { result } = await run([item(), item()]);
    expect(result.issues.map((i) => i.id)).toEqual(["s01-1", "s01-2"]);
  });
});

// ---------------------------------------------------------------------------
// 5.7 기록
// ---------------------------------------------------------------------------

describe("5.7 기록", () => {
  const mixed = [
    item(),
    item({ category: "critical" }),
    item({ targetParagraphId: "p999" }),
    item({ targetParagraphId: "p999" }),
    item({ sourcePage: 99 }),
    item({ sourceQuote: "[예시] 없음" }),
    "문자열 항목",
    item({ category: "optional" }),
  ];

  it("R-C1-60 dropped는 다섯 키를 항상 가진다", async () => {
    const { log } = await run([item()]);
    expect(Object.keys(log.dropped).sort()).toEqual(
      ["invalid_category", "missing_field", "page_out_of_range", "quote_not_found", "unknown_paragraph"],
    );
    expect(droppedTotal(log.dropped)).toBe(0);
  });

  it("R-C1-61 received = kept + dropped 합, kept = issues 길이", async () => {
    const { result, log } = await run(mixed);
    expect(log.received).toBe(8);
    expect(log.kept).toBe(2);
    expect(log.kept).toBe(result.issues.length);
    expect(log.dropped).toEqual({
      missing_field: 1,
      invalid_category: 1,
      unknown_paragraph: 2,
      page_out_of_range: 1,
      quote_not_found: 1,
    });
    expect(log.received).toBe(log.kept + droppedTotal(log.dropped));
  });

  it("R-C1-62 attempts는 실제 호출 횟수, promptVersion은 PROMPT_VERSION", async () => {
    const one = await run([item()]);
    expect(one.log.attempts).toBe(1);
    expect(one.log.promptVersion).toBe(PROMPT_VERSION);

    const client = new FakeClient(["bad", reply([item()])]);
    const two = await checkSection(makeInput(), client);
    expect(two.log.attempts).toBe(2);
  });

  it("R-C1-63 log에는 숫자·불리언·null·PROMPT_VERSION·skipped 값·응답 모델만, 텍스트 조각 없음", async () => {
    const client = new FakeClient([{ text: reply(mixed), model: "claude-sonnet-5-5", usage: usage(1, 2, 3, 4) }]);
    const { log } = await checkSection(makeInput(), client);
    const values: unknown[] = [];
    const walk = (v: unknown) => {
      if (v !== null && typeof v === "object") Object.values(v).forEach(walk);
      else values.push(v);
    };
    walk(log);
    for (const v of values) {
      const ok =
        typeof v === "number" ||
        typeof v === "boolean" ||
        v === null ||
        v === PROMPT_VERSION ||
        v === "no_paragraphs" ||
        v === "claude-sonnet-5-5";
      expect(ok, `허용되지 않는 log 값: ${String(v)}`).toBe(true);
    }
    const dump = JSON.stringify(log);
    for (const fragment of ["[예시]", "박출량", "심장 생리", "p003", "Frank-Starling"]) {
      expect(dump).not.toContain(fragment);
    }
  });

  it("R-C1-64 usage는 모든 시도의 필드별 합", async () => {
    const client = new FakeClient([
      { text: "not json", usage: usage(1, 2, 3, 4) },
      { text: reply([item()]), usage: usage(10, 20, 30, 40) },
    ]);
    const { log } = await checkSection(makeInput(), client);
    expect(log.usage).toEqual(usage(11, 22, 33, 44));
    expect(log.usage.cacheReadInputTokens > 0).toBe(true);
  });

  it("R-C1-64 응답에 usage가 없으면 0으로 더한다", async () => {
    const { log } = await run([item()]);
    expect(log.usage).toEqual(usage(0, 0, 0, 0));
  });

  it("R-C1-64·65 호출하지 않으면 usage 모두 0, model null", async () => {
    const input = makeInput({
      note: { fileName: "예시.docx", format: "docx", paragraphs: [{ id: "p001", text: "  " }] },
    });
    const client = new FakeClient([]);
    const { log } = await checkSection(input, client);
    expect(log.attempts).toBe(0);
    expect(log.usage).toEqual(usage(0, 0, 0, 0));
    expect(log.model).toBeNull();
  });

  it("R-C1-65 model은 마지막 응답의 값", async () => {
    const client = new FakeClient([
      { text: "not json", model: "claude-sonnet-5-5" },
      { text: reply([item()]), model: "claude-sonnet-5" },
    ]);
    const { log } = await checkSection(makeInput(), client);
    expect(log.model).toBe("claude-sonnet-5");
  });

  it("R-C1-65 응답에 model이 없으면 null", async () => {
    const { log } = await run([item()]);
    expect(log.model).toBeNull();
  });
});

function usage(input: number, output: number, creation: number, read: number): ClaudeUsage {
  return {
    inputTokens: input,
    outputTokens: output,
    cacheCreationInputTokens: creation,
    cacheReadInputTokens: read,
  };
}
