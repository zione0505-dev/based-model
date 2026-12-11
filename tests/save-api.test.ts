// POST /api/save, /api/rating, /api/feedback. Supabase는 tests/helpers/fake-supabase.ts(메모리, RLS·FK·200자 제약 흉내)로 대신한다.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue, SaveRequest } from "../shared/types";
import { FakeSupabase } from "./helpers/fake-supabase";
import { MAX_BODY_BYTES, truncateChars } from "../lib/db/request";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const MY_CHECK = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_CHECK = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let db: FakeSupabase;
type Auth = { ok: true; user: { id: string }; supabase: unknown } | { ok: false; response: Response };
const requireUser = vi.fn<() => Promise<Auth>>();
vi.mock("../lib/auth/require-user", () => ({ requireUser: () => requireUser() }));

beforeEach(() => {
  db = new FakeSupabase(ME);
  db.tables.checks.push(
    { id: MY_CHECK, user_id: ME, section_count: 2, summary: null, saved_at: null },
    { id: OTHER_CHECK, user_id: OTHER, section_count: 1, summary: null, saved_at: null },
  );
  requireUser.mockReset();
  requireUser.mockResolvedValue({ ok: true, user: { id: ME }, supabase: db });
});

const req = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const ROUTES = {
  save: () => import("../app/api/save/route"),
  rating: () => import("../app/api/rating/route"),
  feedback: () => import("../app/api/feedback/route"),
};

async function call(path: keyof typeof ROUTES, body: unknown, headers?: Record<string, string>) {
  const mod = await ROUTES[path]();
  const res: Response = await mod.POST(req(`/api/${path}`, body, headers));
  return { status: res.status, body: await res.json() };
}

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: "s01-1",
  section: "[예시] 심장 생리",
  concept: "[예시] 개념",
  category: "essential",
  reason: "[예시] 이유",
  sourcePage: 3,
  sourceQuote: "[예시] 인용",
  suggestedText: "[예시] 제안",
  targetParagraphId: "p003",
  targetText: "[예시] 정리본 문단",
  ...over,
});

const save = (over: Partial<SaveRequest> = {}) =>
  call("save", { checkId: MY_CHECK, issues: [issue()], acceptedIssueIds: ["s01-1"], ...over });

const myIssues = () => db.tables.issues.filter((r) => r.check_id === MY_CHECK);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("공통", () => {
  it("로그인 안 하면 requireUser의 401을 그대로", async () => {
    for (const path of ["save", "rating", "feedback"] as const) {
      requireUser.mockResolvedValueOnce({
        ok: false,
        response: Response.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 }),
      });
      const r = await call(path, {});
      expect(r).toEqual({ status: 401, body: { error: "로그인이 필요합니다.", code: "unauthorized" } });
    }
    expect(db.calls).toEqual([]);
  });

  it("4MB 넘으면 413 payload_too_large (Content-Length로 먼저, 헤더 없이 스트림으로도)", async () => {
    const big = JSON.stringify({ checkId: MY_CHECK, message: "가".repeat(MAX_BODY_BYTES) });
    for (const path of ["save", "rating", "feedback"] as const) {
      const byHeader = await call(path, big, { "content-length": String(new TextEncoder().encode(big).byteLength) });
      expect(byHeader.status).toBe(413);
      expect(byHeader.body.code).toBe("payload_too_large");
      const byStream = await call(path, big);
      expect(byStream.status).toBe(413);
      expect(byStream.body.code).toBe("payload_too_large");
    }
    expect(db.calls).toEqual([]);
  });

  it("JSON이 아니면 400 invalid_request", async () => {
    for (const path of ["save", "rating", "feedback"] as const) {
      const r = await call(path, "{not json");
      expect(r.status).toBe(400);
      expect(r.body.code).toBe("invalid_request");
    }
  });

  it("오류 body는 { error, code } (code는 소문자 snake_case)", async () => {
    const r = await save({ checkId: "nope" });
    expect(Object.keys(r.body).sort()).toEqual(["code", "error"]);
    expect(r.body.code).toMatch(/^[a-z_]+$/);
  });
});

describe("POST /api/save", () => {
  it("성공: issues 저장, accepted 반영, checks.summary·saved_at 갱신", async () => {
    const r = await save({
      issues: [issue(), issue({ id: "s02-1", category: "optional", suggestedText: null })],
      acceptedIssueIds: ["s01-1", "unknown-id"],
    });
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(myIssues()).toHaveLength(2);
    expect(myIssues().find((x) => x.issue_id === "s01-1")).toMatchObject({ user_id: ME, accepted: true, source_page: 3 });
    expect(myIssues().find((x) => x.issue_id === "s02-1")).toMatchObject({ accepted: false, suggested_text: null });
    const check = db.tables.checks.find((c) => c.id === MY_CHECK)!;
    expect(check.summary).toEqual({ essential: 1, supplement: 0, optional: 1 });
    expect(typeof check.saved_at).toBe("string");
  });

  it("정해진 칸만 저장한다 (요청에 원문·파일이 끼어 와도 저장 안 함)", async () => {
    const r = await call("save", {
      checkId: MY_CHECK,
      issues: [{ ...issue(), lectureFullText: "강의록 전문", file: "base64..." }],
      acceptedIssueIds: [],
      lecture: { pages: [{ page: 1, text: "강의록 전문" }] },
      note: { paragraphs: [{ id: "p001", text: "정리본 전문" }] },
    });
    expect(r.status).toBe(200);
    expect(Object.keys(myIssues()[0]).sort()).toEqual(
      [
        "accepted",
        "category",
        "check_id",
        "concept",
        "issue_id",
        "reason",
        "section",
        "source_page",
        "source_quote",
        "suggested_text",
        "target_paragraph_id",
        "target_text",
        "user_id",
      ].sort(),
    );
    expect(JSON.stringify(db.tables)).not.toContain("전문");
  });

  it("남의 checkId는 404 check_not_found, 아무것도 쓰지 않는다", async () => {
    const r = await save({ checkId: OTHER_CHECK });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("check_not_found");
    expect(db.tables.issues).toHaveLength(0);
    expect(db.tables.checks.find((c) => c.id === OTHER_CHECK)!.saved_at).toBeNull();
  });

  it("없는 checkId도 404, 형식이 틀리면 400 invalid_check_id", async () => {
    expect((await save({ checkId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" })).body.code).toBe("check_not_found");
    const bad = await save({ checkId: "c-20261209-ab12" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_check_id");
  });

  it("sourceQuote·targetText는 글자 단위 200자까지만 저장", async () => {
    await save({ issues: [issue({ sourceQuote: "가".repeat(300), targetText: "a".repeat(201) })] });
    const row = myIssues()[0];
    expect(row.source_quote).toBe("가".repeat(200));
    expect(row.target_text).toBe("a".repeat(200));
  });

  it("이모지가 반으로 잘리지 않는다 (코드 포인트 단위 = DB char_length)", async () => {
    const emoji = "😀".repeat(250); // UTF-16 길이 500
    const mixed = "a" + "🩺".repeat(250); // 200번째 글자가 이모지
    await save({ issues: [issue({ sourceQuote: emoji, targetText: mixed })] });
    const row = myIssues()[0];
    const q = row.source_quote as string;
    const t = row.target_text as string;
    expect([...q]).toHaveLength(200);
    expect(q.length).toBe(400);
    expect(q).toBe("😀".repeat(200));
    expect([...t]).toHaveLength(200);
    expect(t.endsWith("🩺")).toBe(true);
    expect(LONE_SURROGATE.test(q) || LONE_SURROGATE.test(t)).toBe(false);
    // 비교: UTF-16 slice는 반쪽을 남긴다
    expect(LONE_SURROGATE.test(mixed.slice(0, 200))).toBe(true);
    expect(truncateChars(mixed)).toBe(t);
  });

  it("같은 checkId로 다시 저장하면 이전 issues가 바뀌고 중복이 없다", async () => {
    await save({ issues: [issue({ id: "s01-1" }), issue({ id: "s01-2" }), issue({ id: "s02-1" })], acceptedIssueIds: [] });
    expect(myIssues()).toHaveLength(3);

    await save({
      issues: [issue({ id: "s01-1", reason: "바뀐 이유" }), issue({ id: "s03-1" })],
      acceptedIssueIds: ["s03-1"],
    });
    const ids = myIssues().map((r) => r.issue_id).sort();
    expect(ids).toEqual(["s01-1", "s03-1"]);
    expect(myIssues().find((r) => r.issue_id === "s01-1")).toMatchObject({ reason: "바뀐 이유", accepted: false });

    await save({ issues: [issue({ id: "s01-1", reason: "바뀐 이유" }), issue({ id: "s03-1" })], acceptedIssueIds: ["s03-1"] });
    expect(myIssues()).toHaveLength(2);

    await save({ issues: [], acceptedIssueIds: [] });
    expect(myIssues()).toHaveLength(0);
    expect(db.tables.checks.find((c) => c.id === MY_CHECK)!.summary).toEqual({ essential: 0, supplement: 0, optional: 0 });
  });

  it("다시 저장하다 DB가 실패해도 이전 issues를 먼저 지우지 않는다", async () => {
    await save({ issues: [issue({ id: "s01-1" }), issue({ id: "s01-2" })], acceptedIssueIds: [] });
    db.failOn.add("issues:upsert");
    const r = await save({ issues: [issue({ id: "s09-1" })], acceptedIssueIds: [] });
    expect(r.status).toBe(500);
    expect(r.body.code).toBe("db_error");
    expect(myIssues().map((x) => x.issue_id).sort()).toEqual(["s01-1", "s01-2"]);
  });

  it("형식 오류는 400 invalid_request", async () => {
    const cases: unknown[] = [
      [],
      { checkId: MY_CHECK, issues: "x", acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [], acceptedIssueIds: [1] },
      { checkId: MY_CHECK, issues: [issue(), issue()], acceptedIssueIds: [] }, // id 중복
      { checkId: MY_CHECK, issues: [issue({ category: "major" as never })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [issue({ sourcePage: 0 })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [issue({ sourcePage: 1.5 })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [issue({ sourceQuote: "  " })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [issue({ reason: "가".repeat(2001) })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [issue({ suggestedText: 3 as never })], acceptedIssueIds: [] },
      { checkId: MY_CHECK, issues: [{ ...issue(), targetText: undefined }], acceptedIssueIds: [] },
    ];
    for (const body of cases) {
      const r = await call("save", body);
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(r.body.code).toBe("invalid_request");
    }
    expect(db.tables.issues).toHaveLength(0);
  });
});

describe("POST /api/rating", () => {
  const rate = (over: Record<string, unknown> = {}) => call("rating", { checkId: MY_CHECK, issueId: "s01-1", rating: "up", ...over });

  it("성공, 같은 이슈를 다시 보내면 덮어쓴다 (이슈당 1개)", async () => {
    expect(await rate()).toEqual({ status: 200, body: { ok: true } });
    expect(await rate({ rating: "down" })).toEqual({ status: 200, body: { ok: true } });
    await rate({ issueId: "s01-2" });
    expect(db.tables.ratings).toHaveLength(2);
    expect(db.tables.ratings.find((r) => r.issue_id === "s01-1")).toMatchObject({ rating: "down", user_id: ME, check_id: MY_CHECK });
  });

  it("남의 checkId는 404 check_not_found", async () => {
    const r = await rate({ checkId: OTHER_CHECK });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("check_not_found");
    expect(db.tables.ratings).toHaveLength(0);
  });

  it("형식 오류는 400", async () => {
    for (const over of [{ rating: "correct" }, { rating: 5 }, { issueId: "" }, { issueId: 1 }]) {
      const r = await rate(over);
      expect(r.status).toBe(400);
      expect(r.body.code).toBe("invalid_request");
    }
    expect((await rate({ checkId: "x" })).body.code).toBe("invalid_check_id");
  });
});

describe("POST /api/feedback", () => {
  it("checkId 없이(null) 저장, 내 checkId로 저장", async () => {
    expect(await call("feedback", { checkId: null, message: "좋아요" })).toEqual({ status: 200, body: { ok: true } });
    expect(await call("feedback", { checkId: MY_CHECK, message: "단원 2가 이상해요" })).toEqual({ status: 200, body: { ok: true } });
    expect(db.tables.feedback).toEqual([
      { user_id: ME, check_id: null, message: "좋아요" },
      { user_id: ME, check_id: MY_CHECK, message: "단원 2가 이상해요" },
    ]);
  });

  it("남의 checkId는 404 check_not_found", async () => {
    const r = await call("feedback", { checkId: OTHER_CHECK, message: "x" });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("check_not_found");
    expect(db.tables.feedback).toHaveLength(0);
  });

  it("message는 1~2000자 (글자 단위)", async () => {
    for (const message of ["", "   ", "가".repeat(2001), 3]) {
      const r = await call("feedback", { checkId: null, message });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe("invalid_request");
    }
    expect((await call("feedback", { checkId: null, message: "😀".repeat(2000) })).status).toBe(200);
  });
});
