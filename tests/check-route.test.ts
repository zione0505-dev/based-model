// 명세: docs/specs/check-route.md (POST /api/check, R-RT-01~42)
// requireUser·verifyCheck·검사 엔진(server.ts)은 가짜로 대체한다. Supabase·Anthropic API·네트워크를 쓰지 않는다.
// 강의록·정리본은 실제 학습자료가 아닌 [예시] 문장을 쓴다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CheckInputError,
  ClaudeConfigError,
  ClaudeOutputParseError,
  ClaudeRefusalError,
  ClaudeTimeoutError,
  ClaudeTruncatedError,
  ClaudeUnavailableError,
} from "../lib/checker/errors";

// ---------------------------------------------------------------------------
// 가짜 의존성
// ---------------------------------------------------------------------------

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "student@example.com" };
const CHECK_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

type Auth = { ok: true; user: typeof USER; supabase: unknown } | { ok: false; response: Response };
type Verify = { ok: true; check: { id: string; sectionCount: number; calls: number } } | { ok: false; response: Response };

/** 호출 순서 기록 (R-RT-04 순서) */
const order: string[] = [];

const requireUser = vi.fn<() => Promise<Auth>>();
const verifyCheck = vi.fn<(checkId: unknown, sectionId: unknown, options?: unknown) => Promise<Verify>>();
const checkSection = vi.fn<(input: unknown, client: unknown) => Promise<{ result: unknown; log: unknown }>>();
const createAnthropicClaudeClient = vi.fn<() => unknown>();

/** 테스트용 SDK 오류. 가짜 isClaudeApiError는 이 클래스에만 참이다 */
class FakeSdkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FakeSdkError";
  }
}

vi.mock("../lib/auth/require-user", () => ({
  requireUser: () => {
    order.push("requireUser");
    return requireUser();
  },
}));
vi.mock("../lib/db/checks", () => ({
  verifyCheck: (...args: [unknown, unknown, unknown?]) => {
    order.push("verifyCheck");
    return verifyCheck(...args);
  },
}));
vi.mock("../lib/checker/server", async () => ({
  // route가 오류 클래스를 server.ts로 가져와도, errors.ts로 가져와도 같은 클래스가 되게 한다
  ...(await vi.importActual<object>("../lib/checker/errors")),
  checkSection: (...args: [unknown, unknown]) => {
    order.push("checkSection");
    return checkSection(...args);
  },
  createAnthropicClaudeClient: () => {
    order.push("createAnthropicClaudeClient");
    return createAnthropicClaudeClient();
  },
  isClaudeApiError: (e: unknown) => e instanceof FakeSdkError,
}));

// ---------------------------------------------------------------------------
// 테스트 데이터
// ---------------------------------------------------------------------------

const AUTH_OK: Auth = { ok: true, user: USER, supabase: { rpc: vi.fn() } };
const CLIENT = { complete: vi.fn() };

/** 텍스트·파일 이름에는 응답·로그 누출 확인용 표식을 넣는다 */
function requestBody(): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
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
        { id: "p001", text: "NOTE-TEXT [예시] 심박출량은 심박수와 1회 박출량의 곱이다.", isEmpty: false, outlineLevel: null },
      ],
    },
    lecture: {
      fileName: "FILENAME-LECTURE.pdf",
      pages: [{ page: 1, text: "LECTURE-TEXT [예시] 이완기말 용적" }],
    },
  };
}

/** requestBody()에서 계약에 없는 필드(isEmpty, outlineLevel)를 뺀 값 */
function strippedBody() {
  const b = requestBody();
  b.note.paragraphs = b.note.paragraphs.map(({ id, text }: { id: string; text: string }) => ({ id, text }));
  return b;
}

const RESULT = {
  checkId: CHECK_ID,
  sectionId: "s01",
  status: "done",
  summary: { essential: 1, supplement: 0, optional: 0 },
  issues: [
    {
      id: "s01-1",
      section: "[예시] 심장 생리",
      concept: "[예시] 이완기말 용적",
      category: "essential",
      reason: "[예시] 강의에서 강조",
      sourcePage: 1,
      sourceQuote: "[예시] 이완기말 용적",
      suggestedText: "[예시] 이완기말 용적을 추가",
      targetParagraphId: "p001",
      targetText: "[예시] 심박출량은 심박수와 1회 박출량의 곱이다.",
    },
  ],
};
const LOG = { promptVersion: "test", attempts: 1, skipped: null, kept: 1 };

const SECRET = "SECRET-MSG";
const LEAK_MARKERS = ["NOTE-TEXT", "LECTURE-TEXT", "FILENAME-", SECRET];

function errorResponse(status: number, code: string) {
  return Response.json({ error: `[C] ${code}`, code }, { status });
}

async function post(body: unknown) {
  const { POST } = await import("../app/api/check/route");
  const init = { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) };
  const request = new Request("http://localhost:3000/api/check", init);
  const response = await POST(request);
  return { response, request };
}

let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

function logged(spy: ReturnType<typeof vi.spyOn>): string {
  return JSON.stringify(spy.mock.calls);
}

beforeEach(() => {
  order.length = 0;
  requireUser.mockReset().mockResolvedValue(AUTH_OK);
  verifyCheck.mockReset().mockResolvedValue({ ok: true, check: { id: CHECK_ID, sectionCount: 2, calls: 1 } });
  checkSection.mockReset().mockResolvedValue({ result: RESULT, log: LOG });
  createAnthropicClaudeClient.mockReset().mockReturnValue(CLIENT);
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  // 기본은 이미지 입력 꺼짐(변수 없음). 켜짐이 필요한 테스트만 "true"로 바꾼다 (R-RT-12)
  vi.stubEnv("CHECK_VISION_ENABLED", undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// 5.1 처리 순서
// ---------------------------------------------------------------------------

describe("5.1 처리 순서", () => {
  it("R-RT-01, 02 로그인 안 했으면 requireUser의 401을 그대로, body를 읽지 않고 다른 함수는 부르지 않는다", async () => {
    requireUser.mockResolvedValue({ ok: false, response: errorResponse(401, "unauthorized") });
    const { response, request } = await post("{ 깨진 JSON");
    expect(response.status).toBe(401);
    expect(await response.json()).toStrictEqual({ error: "[C] unauthorized", code: "unauthorized" });
    expect(request.bodyUsed).toBe(false);
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(verifyCheck).not.toHaveBeenCalled();
    expect(createAnthropicClaudeClient).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-02 requireUser의 500 auth_not_configured도 그대로", async () => {
    requireUser.mockResolvedValue({ ok: false, response: errorResponse(500, "auth_not_configured") });
    const { response } = await post(requestBody());
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "auth_not_configured" });
    expect(verifyCheck).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it.each([
    ["깨진 JSON", "{ 깨진 JSON"],
    ["빈 body", ""],
    ["null", "null"],
    ["배열", "[]"],
    ["문자열", '"x"'],
    ["숫자", "3"],
  ])("R-RT-03 %s → 400 invalid_request, verifyCheck 0회", async (_name, raw) => {
    const { response } = await post(raw);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "요청 형식이 올바르지 않습니다.", code: "invalid_request" });
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(verifyCheck).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-04 verifyCheck를 (checkId, section.id, { auth, outlineLength })로 정확히 1번 부른다", async () => {
    await post(requestBody());
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    const [checkId, sectionId, options] = verifyCheck.mock.calls[0];
    expect(checkId).toBe(CHECK_ID);
    expect(sectionId).toBe("s01");
    expect(options).toMatchObject({ outlineLength: 2 });
    expect((options as { auth: unknown }).auth).toMatchObject({ ok: true, user: USER });
    expect((options as { auth: { supabase: unknown } }).auth.supabase).toBe((AUTH_OK as { supabase: unknown }).supabase);
  });

  it("R-RT-04 outline이 배열이 아니면 outlineLength는 undefined", async () => {
    const body = requestBody();
    body.outline = "s01";
    await post(body);
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect((verifyCheck.mock.calls[0][2] as { outlineLength?: unknown }).outlineLength).toBeUndefined();
  });

  it.each([
    ["section 없음", (b: Record<string, unknown>) => delete b.section],
    ["section 문자열", (b: Record<string, unknown>) => (b.section = "s01")],
  ])("R-RT-04 %s → sectionId는 undefined (예외 없이 verifyCheck를 부른다)", async (_name, fn) => {
    const body = requestBody();
    fn(body);
    await post(body);
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(verifyCheck.mock.calls[0][1]).toBeUndefined();
  });

  it("R-RT-04 호출 순서는 requireUser → verifyCheck → createAnthropicClaudeClient → checkSection", async () => {
    await post(requestBody());
    expect(order).toStrictEqual(["requireUser", "verifyCheck", "createAnthropicClaudeClient", "checkSection"]);
  });

  it.each([
    [404, "check_not_found"],
    [409, "check_expired"],
    [429, "section_retry_limit"],
    [400, "outline_mismatch"],
    [500, "db_error"],
  ])("R-RT-05 verifyCheck가 %i %s → 그대로 돌려주고 엔진은 부르지 않는다", async (status, code) => {
    verifyCheck.mockResolvedValue({ ok: false, response: errorResponse(status, code) });
    const { response } = await post(requestBody());
    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({ error: `[C] ${code}`, code });
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(createAnthropicClaudeClient).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-06 verifyCheck 통과 뒤 형식 오류 → 400 invalid_request, checkSection 0회", async () => {
    const body = requestBody();
    body.note.format = "hwp";
    const { response } = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "요청 형식이 올바르지 않습니다.", code: "invalid_request" });
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-07 checkSection에 계약 필드만 담은 요청과 만든 client를 넘긴다", async () => {
    await post(requestBody());
    expect(createAnthropicClaudeClient).toHaveBeenCalledTimes(1);
    expect(checkSection).toHaveBeenCalledTimes(1);
    const [input, client] = checkSection.mock.calls[0];
    expect(input).toStrictEqual(strippedBody());
    expect(client).toBe(CLIENT);
  });

  it("R-RT-08 성공 → 200, body는 result, log는 넣지 않는다", async () => {
    const { response } = await post(requestBody());
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toStrictEqual(RESULT);
    expect(json).not.toHaveProperty("log");
  });

  it("R-RT-09 maxDuration은 300", async () => {
    const mod = await import("../app/api/check/route");
    expect((mod as { maxDuration?: unknown }).maxDuration).toBe(300);
  });
});

// ---------------------------------------------------------------------------
// 5.3 오류 매핑 (6절 표 4~12행), R-RT-10
// ---------------------------------------------------------------------------

const UNAVAILABLE_TEXT = "검사 서비스를 지금 사용할 수 없습니다.";

// [이름, checkSection이 throw할 값, 상태, code, error]
const ENGINE_ERRORS: [string, () => unknown, number, string, string][] = [
  ["CheckInputError", () => new CheckInputError(`${SECRET} 강의록 쪽 번호 중복`), 400, "invalid_request", "요청 형식이 올바르지 않습니다."],
  ["ClaudeRefusalError", () => new ClaudeRefusalError("bio"), 422, "claude_refused", "이 단원은 검사할 수 없습니다."],
  ["ClaudeOutputParseError", () => new ClaudeOutputParseError(2), 502, "claude_output_invalid", "검사 결과를 읽지 못했습니다."],
  ["ClaudeTruncatedError", () => new ClaudeTruncatedError(), 502, "claude_truncated", "검사 결과가 너무 길어 잘렸습니다."],
  ["ClaudeTimeoutError", () => new ClaudeTimeoutError(2, 240_000), 504, "claude_timeout", "검사 시간이 초과되었습니다."],
  ["ClaudeConfigError (checkSection에서)", () => new ClaudeConfigError(SECRET), 503, "service_unavailable", UNAVAILABLE_TEXT],
  ["ClaudeUnavailableError billing", () => new ClaudeUnavailableError("billing", 400), 503, "service_unavailable", UNAVAILABLE_TEXT],
  ["ClaudeUnavailableError auth", () => new ClaudeUnavailableError("auth", 401), 503, "service_unavailable", UNAVAILABLE_TEXT],
  ["그 밖의 SDK 오류", () => new FakeSdkError(`${SECRET} 529 overloaded`), 502, "claude_upstream_error", "검사 서버와 통신하지 못했습니다."],
  ["알 수 없는 Error", () => new Error(SECRET), 500, "internal_error", "서버 오류가 발생했습니다."],
  ["문자열 throw", () => SECRET, 500, "internal_error", "서버 오류가 발생했습니다."],
];

describe("5.3 오류 매핑", () => {
  it.each(ENGINE_ERRORS)("R-RT-30 %s → 6절 표의 상태·code·error", async (_name, make, status, code, text) => {
    checkSection.mockRejectedValue(make());
    const { response } = await post(requestBody());
    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({ error: text, code });
  });

  it.each(ENGINE_ERRORS)("R-RT-10 %s → checkSection·verifyCheck·requireUser 각 1번 (route 안에서 재시도 없음)", async (_name, make) => {
    checkSection.mockRejectedValue(make());
    await post(requestBody());
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(checkSection).toHaveBeenCalledTimes(1);
  });

  it.each(ENGINE_ERRORS)("R-RT-31, 32 %s → code는 소문자, 오류 message가 응답에 없다", async (_name, make) => {
    checkSection.mockRejectedValue(make());
    const { response } = await post(requestBody());
    expect(checkSection).toHaveBeenCalledTimes(1); // 오류 경로를 실제로 지났는지
    const text = await response.text();
    expect((JSON.parse(text) as { code: string }).code).toMatch(/^[a-z_]+$/);
    for (const marker of LEAK_MARKERS) expect(text).not.toContain(marker);
  });

  it("R-RT-33 createAnthropicClaudeClient가 ClaudeConfigError → 503 service_unavailable, checkSection 0회", async () => {
    createAnthropicClaudeClient.mockImplementation(() => {
      throw new ClaudeConfigError(`${SECRET} ANTHROPIC_API_KEY 환경변수가 없습니다.`);
    });
    const { response } = await post(requestBody());
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toStrictEqual({ error: UNAVAILABLE_TEXT, code: "service_unavailable" });
    expect(text).not.toContain(SECRET);
    expect(checkSection).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 비전 입력 1-a: 이미지 크기 초과 (R-RT-26, 27, 36, 6절 6행). 이미지 입력 켜짐("true")에서 본다
// ---------------------------------------------------------------------------

/** 디코딩 크기가 n바이트이고 FF D8 FF로 시작하는 JPEG 모양 base64. 끝에 표식 바이트를 넣지 않고 길이만 맞춘다 */
function jpegBase64(n: number): string {
  const bytes = Buffer.alloc(n, 0x41);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes.toString("base64");
}

describe("비전 입력: 413과 이미지 회귀", () => {
  beforeEach(() => {
    vi.stubEnv("CHECK_VISION_ENABLED", "true");
  });

  it("R-RT-36 이미지 한 장이 300,001바이트 → 413 payload_too_large, verifyCheck 1회, client·checkSection 0회", async () => {
    const body = requestBody();
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data: jpegBase64(300_001) }];
    const { response } = await post(body);
    expect(response.status).toBe(413);
    expect(await response.json()).toStrictEqual({ error: "요청 크기가 너무 큽니다.", code: "payload_too_large" });
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(createAnthropicClaudeClient).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-41 413도 console.error 1회, code가 들어 있다", async () => {
    const body = requestBody();
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data: jpegBase64(300_001) }];
    await post(body);
    expect(error).toHaveBeenCalledTimes(1);
    expect(logged(error)).toContain("payload_too_large");
  });

  it("R-RT-26 이미지가 없는 정상 요청 → checkSection 입력에 images 키가 없다", async () => {
    await post(requestBody());
    const [input] = checkSection.mock.calls[0] as [{ lecture: Record<string, unknown> }, unknown];
    expect("images" in input.lecture).toBe(false);
  });

  it("R-RT-26 이미지가 있는 정상 요청 → checkSection 입력에 같은 images (여분 키 제거)", async () => {
    const body = requestBody();
    const data = jpegBase64(1000);
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data, extra: "x" }];
    await post(body);
    expect(checkSection).toHaveBeenCalledTimes(1);
    const [input] = checkSection.mock.calls[0] as [{ lecture: { images: unknown } }, unknown];
    expect(input.lecture.images).toStrictEqual([{ page: 1, mediaType: "image/jpeg", data }]);
  });

  it("R-RT-27·42 이미지 형식 오류(400)·크기 초과(413) 로그에 data가 없다", async () => {
    const marker = "IMGMARKER";
    const bad = requestBody();
    bad.lecture.images = [{ page: 1, mediaType: "image/png", data: `/9j/${marker}` }];
    expect((await post(bad)).response.status).toBe(400);
    const big = requestBody();
    const data = jpegBase64(300_001);
    big.lecture.images = [{ page: 1, mediaType: "image/jpeg", data }];
    expect((await post(big)).response.status).toBe(413);
    const text = logged(info) + logged(error);
    expect(text).not.toContain(marker);
    expect(text).not.toContain(data.slice(0, 40));
  });
});

// ---------------------------------------------------------------------------
// 이미지 입력 스위치 (R-RT-11, 12, 6절 4행)
// ---------------------------------------------------------------------------

const IMAGES_NOT_ALLOWED = { error: "이미지 입력은 사용할 수 없습니다.", code: "images_not_allowed" };

describe("이미지 입력 스위치: CHECK_VISION_ENABLED", () => {
  it("R-RT-11 꺼짐(변수 없음) + 정상 이미지 1장 → 400 images_not_allowed, verifyCheck 1회, client·checkSection 0회", async () => {
    const body = requestBody();
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data: jpegBase64(1000) }];
    const { response } = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual(IMAGES_NOT_ALLOWED);
    expect(verifyCheck).toHaveBeenCalledTimes(1);
    expect(createAnthropicClaudeClient).not.toHaveBeenCalled();
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-11 꺼짐 + 크기 한도를 넘는 이미지 → 413이 아니라 400 images_not_allowed", async () => {
    const body = requestBody();
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data: jpegBase64(300_001) }];
    const { response } = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual(IMAGES_NOT_ALLOWED);
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-11 꺼짐 + images: [] → 지금과 같다 (200, checkSection 1회)", async () => {
    const body = requestBody();
    body.lecture.images = [];
    const { response } = await post(body);
    expect(response.status).toBe(200);
    expect(checkSection).toHaveBeenCalledTimes(1);
  });

  it("R-RT-11 꺼짐 + images 없음 → 지금과 같다 (200, checkSection 1회)", async () => {
    const { response } = await post(requestBody());
    expect(response.status).toBe(200);
    expect(checkSection).toHaveBeenCalledTimes(1);
  });

  it("R-RT-11 꺼짐 + images가 배열이 아님 → 400 invalid_request (이 행에 해당하지 않음)", async () => {
    const body = requestBody();
    body.lecture.images = { page: 1 };
    const { response } = await post(body);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("invalid_request");
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-11·27·42 거절 응답·로그에 이미지 data가 없고, console.error 1회에 code가 있다", async () => {
    const body = requestBody();
    const data = jpegBase64(1000);
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data }];
    const { response } = await post(body);
    const text = await response.text();
    expect(error).toHaveBeenCalledTimes(1);
    expect(logged(error)).toContain("images_not_allowed");
    const all = text + logged(info) + logged(error);
    expect(all).not.toContain(data.slice(0, 40));
    for (const marker of LEAK_MARKERS) expect(all).not.toContain(marker);
  });

  it.each(["false", "TRUE", "1", "", " true"])("R-RT-12 변수 값 %j → 꺼짐 (400 images_not_allowed)", async (value) => {
    vi.stubEnv("CHECK_VISION_ENABLED", value);
    const body = requestBody();
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data: jpegBase64(1000) }];
    const { response } = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual(IMAGES_NOT_ALLOWED);
    expect(checkSection).not.toHaveBeenCalled();
  });

  it("R-RT-12 변수 값 \"true\" → 켜짐 (200, checkSection 첫 인자에 같은 images)", async () => {
    vi.stubEnv("CHECK_VISION_ENABLED", "true");
    const body = requestBody();
    const data = jpegBase64(1000);
    body.lecture.images = [{ page: 1, mediaType: "image/jpeg", data }];
    const { response } = await post(body);
    expect(response.status).toBe(200);
    expect(checkSection).toHaveBeenCalledTimes(1);
    const [input] = checkSection.mock.calls[0] as [{ lecture: { images: unknown } }, unknown];
    expect(input.lecture.images).toStrictEqual([{ page: 1, mediaType: "image/jpeg", data }]);
  });

  it("R-RT-31 images_not_allowed는 소문자 snake_case", () => {
    expect(IMAGES_NOT_ALLOWED.code).toMatch(/^[a-z_]+$/);
  });
});

// ---------------------------------------------------------------------------
// 5.4 로그
// ---------------------------------------------------------------------------

describe("5.4 로그", () => {
  it("R-RT-40 성공 → console.info 1회, checkId·sectionId·log", async () => {
    await post(requestBody());
    expect(info).toHaveBeenCalledTimes(1);
    const text = logged(info);
    expect(text).toContain(CHECK_ID);
    expect(text).toContain("s01");
    expect(text).toContain(JSON.stringify(LOG).slice(1, -1));
    expect(error).not.toHaveBeenCalled();
  });

  it("R-RT-41 ClaudeUnavailableError → console.error 1회, 상태·code·클래스 이름·reason", async () => {
    checkSection.mockRejectedValue(new ClaudeUnavailableError("billing", 400));
    await post(requestBody());
    expect(error).toHaveBeenCalledTimes(1);
    const text = logged(error);
    for (const s of [CHECK_ID, "s01", "503", "service_unavailable", "ClaudeUnavailableError", "billing"]) {
      expect(text).toContain(s);
    }
  });

  it("R-RT-41 ClaudeConfigError → console.error에 클래스 이름으로 원인을 구분", async () => {
    createAnthropicClaudeClient.mockImplementation(() => {
      throw new ClaudeConfigError(SECRET);
    });
    await post(requestBody());
    expect(error).toHaveBeenCalledTimes(1);
    const text = logged(error);
    for (const s of ["503", "service_unavailable", "ClaudeConfigError"]) expect(text).toContain(s);
  });

  it("R-RT-41 형식 오류(400 invalid_request)도 console.error 1회", async () => {
    const body = requestBody();
    body.note.format = "hwp";
    await post(body);
    expect(error).toHaveBeenCalledTimes(1);
    expect(logged(error)).toContain("invalid_request");
  });

  it("R-RT-42 성공 로그에 입력 텍스트·파일 이름이 없다", async () => {
    await post(requestBody());
    expect(info).toHaveBeenCalledTimes(1); // 성공 로그를 실제로 남겼는지
    const text = logged(info) + logged(error);
    for (const marker of LEAK_MARKERS) expect(text).not.toContain(marker);
  });

  it.each(ENGINE_ERRORS)("R-RT-42 %s → 오류 로그에 입력 텍스트·파일 이름·오류 message가 없다", async (_name, make) => {
    checkSection.mockRejectedValue(make());
    await post(requestBody());
    expect(error).toHaveBeenCalledTimes(1);
    const text = logged(info) + logged(error);
    for (const marker of LEAK_MARKERS) expect(text).not.toContain(marker);
  });

  it("R-RT-42 requireUser·verifyCheck 실패를 그대로 돌려줄 때는 route가 로그를 남기지 않는다", async () => {
    requireUser.mockResolvedValueOnce({ ok: false, response: errorResponse(401, "unauthorized") });
    expect((await post(requestBody())).response.status).toBe(401);
    verifyCheck.mockResolvedValueOnce({ ok: false, response: errorResponse(404, "check_not_found") });
    expect((await post(requestBody())).response.status).toBe(404);
    expect(error).not.toHaveBeenCalled();
  });
});
