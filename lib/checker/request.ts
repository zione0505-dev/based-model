// POST /api/check 요청 형식 검사. 명세: docs/specs/check-route.md 5.2 (R-RT-20~23)
// 순수 함수. Next에 의존하지 않는다. 문자열은 다듬지 않고 그대로 옮긴다(프롬프트 캐싱).
// 오류 메시지에는 필드 이름만 넣고 입력 텍스트·파일 이름은 넣지 않는다 (R-RT-23).
import type { CheckRequest, LecturePage, NoteFormat, NoteParagraph } from "../../shared/types";
import { CheckInputError } from "./errors";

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

/** 계약 형식이 아니면 CheckInputError를 throw한다. 반환값은 계약 필드만 담은 새 객체다 (R-RT-21) */
export function parseCheckRequest(body: unknown): CheckRequest {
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

  return {
    checkId,
    section,
    outline,
    note: { fileName, format, paragraphs },
    lecture: { fileName: lectureFileName, pages },
  };
}
