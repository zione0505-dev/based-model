import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  isProtectedPath,
  isValidEmail,
  isValidOtp,
  loginRedirectPath,
  normalizeOtp,
  safeNextPath,
} from "../lib/auth/paths";

// ---- Supabase 가짜 클라이언트 (실제 네트워크 호출 없음) ----
const getUser = vi.fn();
const getClaims = vi.fn();

vi.mock("../lib/auth/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser } }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims } }),
}));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_USE_MOCK", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  getUser.mockReset();
  getClaims.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("paths", () => {
  it("보호 경로는 /check와 /results(하위 포함)만", () => {
    for (const p of ["/check", "/check/abc", "/results", "/results/c-1"]) expect(isProtectedPath(p)).toBe(true);
    for (const p of ["/", "/login", "/checker", "/api/check", "/resultsx"]) expect(isProtectedPath(p)).toBe(false);
  });

  it("next는 내부 경로만 허용하고 외부 주소·/login은 기본값으로", () => {
    expect(safeNextPath("/results/c-1?tab=2")).toBe("/results/c-1?tab=2");
    expect(safeNextPath(null)).toBe("/check");
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "evil", "/login", "/login?next=/x", ""]) {
      expect(safeNextPath(bad)).toBe("/check");
    }
  });

  it("로그인 리다이렉트 경로는 next를 인코딩한다", () => {
    expect(loginRedirectPath("/check?a=1&b=2")).toBe("/login?next=%2Fcheck%3Fa%3D1%26b%3D2");
  });

  it("6자리 코드: 숫자만 남기고 6자리만 통과", () => {
    expect(normalizeOtp("123 456")).toBe("123456");
    expect(normalizeOtp("1234567")).toBe("123456");
    expect(isValidOtp("123456")).toBe(true);
    for (const bad of ["12345", "1234567", "12a456", ""]) expect(isValidOtp(bad)).toBe(false);
  });

  it("이메일 형식", () => {
    expect(isValidEmail(" student@korea.ac.kr ")).toBe(true);
    for (const bad of ["", "a@b", "no-at.com", "a b@c.com"]) expect(isValidEmail(bad)).toBe(false);
  });
});

describe("requireUser (API용)", () => {
  it("로그인하지 않았으면 401과 { error }", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: "Auth session missing!" } });
    const { requireUser } = await import("../lib/auth/require-user");
    const auth = await requireUser();
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.response.status).toBe(401);
      expect(await auth.response.json()).toEqual({ error: "로그인이 필요합니다.", code: "unauthorized" });
    }
  });

  it("로그인했으면 user와 supabase를 돌려준다", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u-1", email: "a@b.co" } }, error: null });
    const { requireUser } = await import("../lib/auth/require-user");
    const auth = await requireUser();
    expect(auth.ok).toBe(true);
    if (auth.ok) expect(auth.user.id).toBe("u-1");
  });

  it("환경변수가 없으면 500", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const { requireUser } = await import("../lib/auth/require-user");
    const auth = await requireUser();
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(500);
  });
});

describe("updateSession (proxy)", () => {
  const run = async (url: string) => {
    const { updateSession } = await import("../lib/auth/proxy");
    return updateSession(new NextRequest(url));
  };

  it("로그인 안 한 사용자가 /check에 오면 /login?next=/check로", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    const res = await run("http://localhost:3000/check?x=1");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fcheck%3Fx%3D1");
  });

  it("/results도 막는다", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    const res = await run("http://localhost:3000/results/c-1");
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fresults%2Fc-1");
  });

  it("로그인했으면 통과", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u-1" } }, error: null });
    const res = await run("http://localhost:3000/check");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("보호하지 않는 경로(/login, /)는 로그인 없이 통과", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    for (const u of ["http://localhost:3000/login", "http://localhost:3000/"]) {
      const res = await run(u);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("환경변수가 없으면 보호 경로는 /login으로 (Supabase를 부르지 않음)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    const res = await run("http://localhost:3000/check");
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fcheck");
    expect(getClaims).not.toHaveBeenCalled();
  });

  describe("NEXT_PUBLIC_USE_MOCK=1 (개발용 로그인 건너뛰기)", () => {
    it("개발(NODE_ENV=development)이고 mock이면 /check를 로그인 없이 통과", async () => {
      vi.stubEnv("NEXT_PUBLIC_USE_MOCK", "1");
      const res = await run("http://localhost:3000/check");
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expect(getClaims).not.toHaveBeenCalled();
    });

    it("테스트(NODE_ENV=test)도 production이 아니므로 건너뛴다", async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("NEXT_PUBLIC_USE_MOCK", "1");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", ""); // 환경변수가 없어도 통과
      const res = await run("http://localhost:3000/results/c-1");
      expect(res.headers.get("location")).toBeNull();
    });

    it("production이면 mock=1이어도 로그인 검사를 한다", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("NEXT_PUBLIC_USE_MOCK", "1");
      getClaims.mockResolvedValue({ data: null, error: null });
      const res = await run("http://localhost:3000/check");
      expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fcheck");
      expect(getClaims).toHaveBeenCalled();
    });

    it("mock 값이 1이 아니면(\"true\", \"0\", 없음) 건너뛰지 않는다", async () => {
      getClaims.mockResolvedValue({ data: null, error: null });
      for (const v of ["true", "0", ""]) {
        vi.stubEnv("NEXT_PUBLIC_USE_MOCK", v);
        const res = await run("http://localhost:3000/check");
        expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fcheck");
      }
    });
  });
});
