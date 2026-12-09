// POST /api/check/start, verifyCheck. Supabase는 가짜로 대신한다 (네트워크 호출 없음).
// SQL 함수(start_check, use_check_section)와 RLS 자체는 supabase/migrations 파일을 Supabase에서 실행해 확인한다.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidSectionCount } from "../lib/db/quota";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "student@korea.ac.kr" };
const CHECK_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const RESET = "2026-12-10T15:00:00+00:00";

// 로그인 사용자 권한(publishable key) 클라이언트 가짜. rpc만 쓴다.
const rpc = vi.fn();
const userSupabase = { rpc };

type Auth = { ok: true; user: typeof USER; supabase: unknown } | { ok: false; response: Response };
const requireUser = vi.fn<() => Promise<Auth>>();
vi.mock("../lib/auth/require-user", () => ({ requireUser: () => requireUser() }));

const loggedIn = (): Auth => ({ ok: true, user: USER, supabase: userSupabase });
const unauthorized = (): Auth => ({
  ok: false,
  response: Response.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 }),
});

beforeEach(() => {
  requireUser.mockReset();
  rpc.mockReset();
});

it("sectionCount는 1~30 정수만", () => {
  for (const ok of [1, 15, 30]) expect(isValidSectionCount(ok)).toBe(true);
  for (const bad of [0, 31, -1, 1.5, "3", null, undefined, NaN, Infinity]) expect(isValidSectionCount(bad)).toBe(false);
});

describe("POST /api/check/start", () => {
  const post = async (body: unknown) => {
    const { POST } = await import("../app/api/check/start/route");
    const init = { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) };
    return POST(new Request("http://localhost:3000/api/check/start", init));
  };
  const row = (over: object) => ({ data: [{ allowed: true, check_id: CHECK_ID, used: 1, daily_limit: 5, reset_at: RESET, ...over }], error: null });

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

  it("로그인 세션 클라이언트로 start_check를 부르고 user_id는 넘기지 않는다", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue(row({ used: 2 }));
    const res = await post({ sectionCount: 12, userId: "someone-else", dailyLimit: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkId: CHECK_ID, remaining: 3, limit: 5 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("start_check", { p_section_count: 12 });
  });

  it("5번째 성공은 remaining 0", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue(row({ used: 5 }));
    expect(await (await post({ sectionCount: 1 })).json()).toEqual({ checkId: CHECK_ID, remaining: 0, limit: 5 });
  });

  it("한도를 넘으면 429 { code: daily_limit, remaining: 0, resetAt }", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue(row({ allowed: false, check_id: null, used: 5 }));
    const res = await post({ sectionCount: 3 });
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toMatchObject({ code: "daily_limit", remaining: 0, resetAt: "2026-12-10T15:00:00.000Z" });
    expect(body.error).toContain("5회");
  });

  it("unlimited_users 사용자(daily_limit null)는 remaining·limit이 null", async () => {
    requireUser.mockResolvedValue(loggedIn());
    rpc.mockResolvedValue(row({ used: 42, daily_limit: null }));
    expect(await (await post({ sectionCount: 3 })).json()).toEqual({ checkId: CHECK_ID, remaining: null, limit: null });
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
  const db = (status: string, section_count: number | null = 3, calls: number | null = null) =>
    rpc.mockResolvedValue({ data: [{ status, section_count, calls }], error: null });
  const failure = async (r: Awaited<ReturnType<typeof verify>>) => {
    expect(r.ok).toBe(false);
    return r.ok ? null : { status: r.response.status, ...(await r.response.json()) };
  };

  it("통과하면 sectionCount와 이번 호출 수를 돌려주고, use_check_section을 한 번 부른다", async () => {
    db("ok", 3, 2);
    expect(await verify(CHECK_ID, "s03", { outlineLength: 3 })).toEqual({
      ok: true,
      check: { id: CHECK_ID, sectionCount: 3, calls: 2 },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("use_check_section", {
      p_check_id: CHECK_ID,
      p_section_id: "s03",
      p_outline_length: 3,
    });
  });

  it("outlineLength를 안 넘기면 null로 보낸다", async () => {
    db("ok", 3, 1);
    await verify(CHECK_ID, "s01");
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_outline_length: null });
  });

  it.each([
    ["not_found", 404, "check_not_found"],
    ["expired", 409, "check_expired"],
    ["out_of_range", 400, "section_out_of_range"],
    ["outline_mismatch", 400, "outline_mismatch"],
    ["retry_limit", 429, "section_retry_limit"],
    ["뭔가 이상한 값", 500, "db_error"],
  ])("DB 결과 %s → %i %s", async (dbStatus, status, code) => {
    db(dbStatus);
    expect(await failure(await verify(CHECK_ID, "s01"))).toMatchObject({ status, code });
  });

  it("형식이 틀리면 DB를 부르지 않고(횟수도 안 올리고) 400", async () => {
    expect(await failure(await verify("c-20261209-ab12", "s01"))).toMatchObject({ status: 400, code: "invalid_check_id" });
    expect(await failure(await verify(undefined, "s01"))).toMatchObject({ code: "invalid_check_id" });
    for (const s of ["1", "s1", "section01", "", null]) {
      expect(await failure(await verify(CHECK_ID, s))).toMatchObject({ status: 400, code: "invalid_section" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("DB 오류면 500 db_error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await failure(await verify(CHECK_ID, "s01"))).toMatchObject({ status: 500, code: "db_error" });
  });

  it("auth를 안 넘기면 requireUser를 직접 부르고, 로그인 안 했으면 401 (DB 안 부름)", async () => {
    requireUser.mockResolvedValue(unauthorized());
    expect(await failure(await verify(CHECK_ID, "s01", { withAuth: false }))).toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(rpc).not.toHaveBeenCalled();
    requireUser.mockResolvedValue(loggedIn());
    db("ok", 2, 1);
    expect((await verify(CHECK_ID, "s02", { withAuth: false })).ok).toBe(true);
  });
});
