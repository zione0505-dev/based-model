// POST /api/check 요청 형식 검사. 명세: docs/specs/check-route.md 5.2 (R-RT-20~27)
// 순수 함수. Next에 의존하지 않는다. 문자열은 다듬지 않고 그대로 옮긴다(프롬프트 캐싱).
// 오류 메시지에는 필드 이름만 넣고 입력 텍스트·파일 이름은 넣지 않는다 (R-RT-23).
import type { CheckRequest, LecturePage, NoteFormat, NoteParagraph } from "../../shared/types";
import { CheckInputError, CheckPayloadTooLargeError } from "./errors";
import { MAX_IMAGE_BYTES, MAX_IMAGES, MAX_IMAGES_BASE64_TOTAL } from "./limits";
import type { CheckSectionInput, LecturePageImage } from "./types";

const NOTE_FORMATS: readonly NoteFormat[] = ["docx", "pdf", "txt"];

type Obj = Record<string, unknown>;

function isObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function fail(field: string): never {
  throw new CheckInputError(`${field} 형식이 올바르지 않습니다.`);
}

function obj(v: unknown, field: string): Obj {
  if (!isObject(v)) fail(field);
  return v;
}

function str(v: unknown, field: string): string {
  if (typeof v !== "string") fail(field);
  return v;
}

function nonEmptyStr(v: unknown, field: string): string {
  const s = str(v, field);
  if (s === "") fail(field);
  return s;
}

function arr(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) fail(field);
  return v;
}

function idTitle(v: unknown, field: string): { id: string; title: string } {
  const o = obj(v, field);
  return { id: nonEmptyStr(o.id, `${field}.id`), title: str(o.title, `${field}.title`) };
}

/** R-RT-24 ⑦: 표준 base64(패딩 포함, 접두사·공백·줄바꿈 없음) */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** base64 문자열의 디코딩 크기 */
function decodedBytes(data: string): number {
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - pad;
}

/** R-RT-24 ⑧: 디코딩한 첫 두 바이트가 FF D8 (첫 4글자만 디코딩) */
function startsWithJpegSoi(data: string): boolean {
  const head = Buffer.from(data.slice(0, 4), "base64");
  return head.length >= 2 && head[0] === 0xff && head[1] === 0xd8;
}

/**
 * R-RT-24~27: lecture.images. 형식(400)을 모두 본 뒤 크기(413)를 본다.
 * 메시지에는 필드 이름만 넣는다 (R-RT-27).
 */
function parseImages(v: unknown, pageNumbers: ReadonlySet<number>): LecturePageImage[] {
  const list = arr(v, "lecture.images"); // ①
  if (list.length > MAX_IMAGES) fail("lecture.images(개수)"); // ②
  const seen = new Set<number>();
  const images = list.map((item, i): LecturePageImage => {
    const field = `lecture.images[${i}]`;
    const o = obj(item, field); // ③
    const page = o.page;
    if (typeof page !== "number" || !Number.isInteger(page) || !pageNumbers.has(page)) fail(`${field}.page`); // ④
    if (seen.has(page)) fail(`${field}.page(중복)`); // ⑤
    seen.add(page);
    if (o.mediaType !== "image/jpeg") fail(`${field}.mediaType`); // ⑥
    const data = o.data;
    if (typeof data !== "string" || data === "" || data.length % 4 !== 0 || !BASE64.test(data)) {
      fail(`${field}.data`); // ⑦
    }
    if (!startsWithJpegSoi(data)) fail(`${field}.data(JPEG 아님)`); // ⑧
    return { page, mediaType: "image/jpeg", data };
  });

  // R-RT-25: 형식을 모두 통과한 뒤 크기
  let total = 0;
  images.forEach((img, i) => {
    if (decodedBytes(img.data) > MAX_IMAGE_BYTES) {
      throw new CheckPayloadTooLargeError(`lecture.images[${i}].data 크기가 한도를 넘습니다.`);
    }
    total += img.data.length;
  });
  if (total > MAX_IMAGES_BASE64_TOTAL) throw new CheckPayloadTooLargeError("lecture.images 합계 크기가 한도를 넘습니다.");
  return images;
}

/**
 * 계약 형식이 아니면 CheckInputError, 이미지 크기 한도를 넘으면 CheckPayloadTooLargeError를 throw한다.
 * 반환값은 계약 필드(+ 1-a 내부 확장 lecture.images)만 담은 새 객체다 (R-RT-21, 26).
 * 반환 타입은 CheckSectionInput이며, route 검사를 거쳤으므로 outline은 항상 있다.
 */
export function parseCheckRequest(body: unknown): CheckSectionInput & Pick<CheckRequest, "outline"> {
  const b = obj(body, "body");

  // ① checkId
  const checkId = nonEmptyStr(b.checkId, "checkId");

  // ② section
  const section = idTitle(b.section, "section");

  // ③ outline, ④ id 중복, ⑤ section.id 포함
  const outline = arr(b.outline, "outline").map((o, i) => idTitle(o, `outline[${i}]`));
  if (outline.length === 0) fail("outline");
  const outlineIds = new Set(outline.map((o) => o.id));
  if (outlineIds.size !== outline.length) fail("outline.id(중복)");
  if (!outlineIds.has(section.id)) fail("section.id(outline에 없음)");

  // ⑥ note. 빈 배열·문단 ID 중복은 엔진이 처리한다 (R-RT-22)
  const n = obj(b.note, "note");
  const fileName = str(n.fileName, "note.fileName");
  if (!(NOTE_FORMATS as readonly unknown[]).includes(n.format)) fail("note.format");
  const format = n.format as NoteFormat;
  const paragraphs: NoteParagraph[] = arr(n.paragraphs, "note.paragraphs").map((p, i) => {
    const o = obj(p, `note.paragraphs[${i}]`);
    return { id: str(o.id, `note.paragraphs[${i}].id`), text: str(o.text, `note.paragraphs[${i}].text`) };
  });

  // ⑦ lecture. 빈 배열·쪽 번호 중복은 엔진이 처리한다 (R-RT-22)
  const l = obj(b.lecture, "lecture");
  const lectureFileName = str(l.fileName, "lecture.fileName");
  const pages: LecturePage[] = arr(l.pages, "lecture.pages").map((p, i) => {
    const o = obj(p, `lecture.pages[${i}]`);
    if (typeof o.page !== "number" || !Number.isInteger(o.page) || o.page < 1) fail(`lecture.pages[${i}].page`);
    return { page: o.page, text: str(o.text, `lecture.pages[${i}].text`) };
  });

  // R-RT-24~26: images 키가 없으면 반환값에도 넣지 않는다
  const lecture: CheckSectionInput["lecture"] = { fileName: lectureFileName, pages };
  if ("images" in l) lecture.images = parseImages(l.images, new Set(pages.map((p) => p.page)));

  return {
    checkId,
    section,
    outline,
    note: { fileName, format, paragraphs },
    lecture,
  };
}
