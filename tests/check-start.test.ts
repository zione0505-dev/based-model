// POST /api/check/start, verifyCheck, 하루 횟수 도우미. Supabase는 가짜로 대신한다 (네트워크 호출 없음).
// SQL(start_check, RLS) 자체는 supabase/migrations 파일을 Supabase에서 실행해 확인한다.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isUnlimitedEmail, isValidSectionCount } from "../lib/db/quota";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "student@korea.ac.kr" };
const CHECK_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

// ---- requireUser 가짜 ----
type Auth = { ok: true; user: typeof USER; supabase: unknown } | { ok: false; response: Response };
const requireUser = vi.fn<() => Promise<Auth>>();
vi.mock("../lib/auth/require-user", () => ({ requireUser: () => requireUser() }));

// ---- secret key 클라이언트 가짜 ----
const rpc = vi.fn();
let adminAvailable = true;
vi.mock("../lib/db/admin", () => ({ createSupabaseAdminClient: () => (adminAvailable ? { rpc } : null) }));

// ---- 사용자 권한 클라이언트 가짜 (checks 조회 체인) ----
const maybeSingle = vi.fn();
const eqCalls: [string, unknown][] = [];
const userSupabase = {
  from: vi.fn(() => {
    const chain = {
      select: () => chain,
      eq: (col: string, v: unknown) => {
        eqCalls.push([col, v]);
        return chain;
      },
      maybeSingle,
    };
    return chain;
  }),
};

const loggedIn = (email = USER.email): Auth => ({ ok: true, user: { ...USER, email }, supabase: userSupabase });
const unauthorized = (): Auth => ({
  ok: false,
  response: Response.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 }),
});

beforeEach(() => {
  requireUser.mockReset();
  rpc.mockReset();
  maybeSingle.mockReset();
  userSupabase.from.mockClear();
  eqCalls.length = 0;
  adminAvailable = true;
  vi.stubEnv("UNLIMITED_EMAILS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("quota 도우미", () => {
  it("sectionCount는 1~30 정수만", () => {
    for (const ok of [1, 15, 30]) expect(isValidSectionCount(ok)).toBe(true);
    for (const bad of [0, 31, -1, 1.5, "3", null, undefined, NaN, Infinity]) expect(isValidSectionCount(bad)).toBe(false);
  });

  it("UNLIMITED_EMAILS: 쉼표 구분, 대소문자·공백 무시, 부분 일치 아님", () => {
    const list = " A@x.com , team@korea.ac.kr,,";
    expect(isUnlimitedEmail("a@x.com", list)).toBe(true);
    expect(isUnlimitedEmail("TEAM@korea.ac.kr ", list)).toBe(true);
    expect(isUnlimitedEmail("x.com", list)).toBe(false);
    expect(isUnlimitedEmail("b@x.com", list)).toBe(false);
    expect(isUnlimitedEmail("", list)).toBe(false);
    expect(isUnlimitedEmail(undefined, list)).toBe(false);
    expect(isUnlimitedEmail("a@x.com", "")).toBe(false);
    expect(isUnlimitedEmail("a@x.com", undefined)).toBe(false);
  });
});

describe("POST /api/check/start", () => {
  const post = async (body: unknown) => {
    const { POST } = await import("../app/api/check/start/route");
    const init = { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) };
    return POST(new Request("http://localhost:3000/api/check/start", init));
  };
  const RESET = "2026-12-10T15:00:00+00:00";

  it("로그인 안 했으면 requireUser의 401을 그대로, DB는 안 부른다", async () => {
    requireUser.mockResolvedValue(unauthorized());
    const res = await post({ sectionCount: 3 });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sectionCount가 1~30이 아니면 400 too_many_sections", async () => {
    requireUser.mockResolvedValue(loggedIn());
    for (const body of [{ sectionCount: 0 }, { sectionCount: 31 }, { sectionCount: 2.5 }, { sectionCount: "3" }, {}, "not json"]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "too_many_sections" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("성공하면 { checkId, remaining, limit: 5 }, user_id는 세션 값", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue({ data: [{ allowed: true, check_id: CHECK_ID, used: 2, reset_at: RESET }], error: null });
    const res = await post({ sectionCount: 12, userId: "someone-else" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkId: CHECK_ID, remaining: 3, limit: 5 });
    expect(rpc).toHaveBeenCalledWith("start_check", { p_user_id: USER.id, p_section_count: 12, p_daily_limit: 5 });
  });

  it("5번째 성공은 remaining 0", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue({ data: [{ allowed: true, check_id: CHECK_ID, used: 5, reset_at: RESET }], error: null });
    expect(await (await post({ sectionCount: 1 })).json()).toEqual({ checkId: CHECK_ID, remaining: 0, limit: 5 });
  });

  it("한도를 넘으면 429 { code: daily_limit, remaining: 0, resetAt }", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue({ data: [{ allowed: false, check_id: null, used: 5, reset_at: RESET }], error: null });
    const res = await post({ sectionCount: 3 });
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toMatchObject({ code: "daily_limit", remaining: 0, resetAt: "2026-12-10T15:00:00.000Z" });
    expect(typeof body.error).toBe("string");
  });

  it("UNLIMITED_EMAILS 사용자는 한도 없이(p_daily_limit null), remaining·limit은 null", async () => {
    vi.stubEnv("UNLIMITED_EMAILS", "teammate@x.com, Student@Korea.ac.kr");
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue({ data: [{ allowed: true, check_id: CHECK_ID, used: 42, reset_at: RESET }], error: null });
    const res = await post({ sectionCount: 3 });
    expect(await res.json()).toEqual({ checkId: CHECK_ID, remaining: null, limit: null });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_daily_limit: null });
  });

  it("secret key가 없으면 500 server_misconfigured", async () => {
    adminAvailable = false;
    requireUser.mockResolvedValue(loggedIn());
    const res = await post({ sectionCount: 3 });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "server_misconfigured" });
  });

  it("DB 오류면 500 db_error", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const res = await post({ sectionCount: 3 });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "db_error" });
  });
});

describe("verifyCheck", () => {
  const verify = async (checkId: unknown, sectionId: unknown, opts: { outlineLength?: number; withAuth?: boolean } = {}) => {
    const { verifyCheck } = await import("../lib/db/checks");
    const auth = opts.withAuth === false ? undefined : (loggedIn() as never);
    return verifyCheck(checkId, sectionId, { auth, outlineLength: opts.outlineLength });
  };
  const found = (sectionCount: number) =>
    maybeSingle.mockResolvedValue({
      data: { id: CHECK_ID, section_count: sectionCount, created_at: "2026-12-10T01:00:00Z" },
      error: null,
    });
  const codeOf = async (r: Awaited<ReturnType<typeof verify>>) => {
    expect(r.ok).toBe(false);
    return r.ok ? null : { status: r.response.status, ...(await r.response.json()) };
  };

  it("내 checkId이고 목차 번호가 sectionCount 이내면 통과", async () => {
    found(3);
    const r = await verify(CHECK_ID, "s03", { outlineLength: 3 });
    expect(r).toEqual({ ok: true, check: { id: CHECK_ID, sectionCount: 3, createdAt: "2026-12-10T01:00:00Z" } });
    expect(eqCalls).toEqual([
      ["id", CHECK_ID],
      ["user_id", USER.id],
    ]);
  });

  it("없거나 남의 checkId면 404 check_not_found", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await codeOf(await verify(CHECK_ID, "s01"))).toMatchObject({ status: 404, code: "check_not_found" });
  });

  it("목차 번호가 범위 밖이면 400 section_out_of_range", async () => {
    found(3);
    for (const s of ["s04", "s00", "s100"]) {
      expect(await codeOf(await verify(CHECK_ID, s))).toMatchObject({ status: 400, code: "section_out_of_range" });
    }
  });

  it("outline 길이가 등록한 목차 수와 다르면 400 outline_mismatch", async () => {
    found(3);
    expect(await codeOf(await verify(CHECK_ID, "s01", { outlineLength: 4 }))).toMatchObject({
      status: 400,
      code: "outline_mismatch",
    });
  });

  it("형식이 틀리면 DB를 부르지 않고 400", async () => {
    expect(await codeOf(await verify("c-20261209-ab12", "s01"))).toMatchObject({ status: 400, code: "invalid_check_id" });
    expect(await codeOf(await verify(undefined, "s01"))).toMatchObject({ code: "invalid_check_id" });
    for (const s of ["1", "s1", "section01", "", null]) {
      expect(await codeOf(await verify(CHECK_ID, s))).toMatchObject({ status: 400, code: "invalid_section" });
    }
    expect(userSupabase.from).not.toHaveBeenCalled();
  });

  it("DB 오류면 500 db_error", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await codeOf(await verify(CHECK_ID, "s01"))).toMatchObject({ status: 500, code: "db_error" });
  });

  it("auth를 안 넘기면 requireUser를 직접 부르고, 로그인 안 했으면 401", async () => {
    requireUser.mockResolvedValue(unauthorized());
    expect(await codeOf(await verify(CHECK_ID, "s01", { withAuth: false }))).toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    requireUser.mockResolvedValue(loggedIn());
    found(2);
    expect((await verify(CHECK_ID, "s02", { withAuth: false })).ok).toBe(true);
  });
});
