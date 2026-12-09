// 화면(B)에서 쓰는 클라이언트 쪽 함수 모음.
// NEXT_PUBLIC_USE_MOCK=1이면 shared/mock-result.json으로 가짜 동작한다.

import type { CheckResult, Issue } from "@/shared/types";
import mockResult from "@/shared/mock-result.json";
import demoResult from "./demoResult.json";

const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === "1";

// ---------------------------------------------------------------------------
// 로그인
// ---------------------------------------------------------------------------

/**
 * 로그인 여부.
 * 로그인 코드(C 담당, Supabase 이메일 OTP)가 아직 없어서 지금은 항상 true를 돌려준다.
 * 로그인 코드가 들어오면 그쪽 함수를 불러다 쓰도록 이 함수만 바꾼다.
 */
export function isLoggedIn(): boolean {
  return true;
}

/** 로그인 화면 경로. C가 로그인 화면을 만들면 그 경로로 바꾼다. */
const LOGIN_BASE = "/login";
/** 로그인 뒤 돌아갈 주소를 기억해 두는 sessionStorage 키 */
const RETURN_KEY = "based-model:return-to";

/** "검사 시작" 버튼이 보낼 주소. 로그인했으면 /check, 아니면 로그인 화면. */
export function getStartHref(): string {
  return isLoggedIn() ? "/check" : loginHref("/check");
}

/** 로그인 화면 주소. 로그인 뒤 돌아갈 곳을 ?next=로 붙인다. */
export function loginHref(returnTo: string): string {
  return `${LOGIN_BASE}?next=${encodeURIComponent(safeReturnPath(returnTo))}`;
}

/** 같은 사이트 안 경로만 허용한다. 다른 사이트(//…)나 로그인 화면 자체는 첫 화면으로 바꾼다. */
function safeReturnPath(path: string | null | undefined): string {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) {
    return "/";
  }
  if (path === LOGIN_BASE || path.startsWith(`${LOGIN_BASE}?`) || path.startsWith(`${LOGIN_BASE}/`)) {
    return "/";
  }
  return path;
}

let redirectingToLogin = false;

/**
 * 현재 주소(또는 returnTo)를 기억해 두고 로그인 화면으로 보낸다.
 * 여러 요청이 한꺼번에 401을 받아도 한 번만 옮겨 간다.
 */
export function goToLogin(returnTo?: string): void {
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  const path = safeReturnPath(
    returnTo ?? window.location.pathname + window.location.search,
  );
  writeStorage(RETURN_KEY, path);
  window.location.assign(loginHref(path));
}

/**
 * 로그인을 마친 뒤 돌아갈 주소. 로그인 화면(C 담당)에서 쓰도록 둔다.
 * ?next= 값을 먼저 쓰고, 없으면 기억해 둔 주소, 둘 다 없으면 "/". 한 번 읽으면 지운다.
 */
export function takeReturnPath(next?: string | null): string {
  const saved = readStorage<string>(RETURN_KEY);
  try {
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // 저장소를 못 쓰는 환경이면 지울 것도 없다.
  }
  return safeReturnPath(next ?? saved);
}

// ---------------------------------------------------------------------------
// 타입
// ---------------------------------------------------------------------------

/** 강의록 한 쪽 (extractPages 결과와 같은 모양) */
export interface ExtractedPage {
  n: number;
  text: string;
}

export interface SectionInfo {
  sectionId: string;
  title: string;
}

export interface StartCheckResult {
  checkId: string;
  sections: SectionInfo[];
}

export type Rating = "correct" | "wrong";

/** 화면에서 안내 문구를 고르기 위한 오류 종류 */
export type CheckErrorKind =
  | "timeout" // 시간 초과
  | "network" // 인터넷 끊김
  | "server" // 서버 500번대
  | "rateLimit" // 사용량 초과 429
  | "unauthorized" // 로그인이 끝남 401
  | "other";

export class CheckError extends Error {
  readonly kind: CheckErrorKind;
  constructor(kind: CheckErrorKind, message: string) {
    super(message);
    this.name = "CheckError";
    this.kind = kind;
  }
}

/** 어떤 오류든 화면용 종류로 바꾼다. */
export function errorKindOf(error: unknown): CheckErrorKind {
  return error instanceof CheckError ? error.kind : "other";
}

// ---------------------------------------------------------------------------
// 공개 함수
// ---------------------------------------------------------------------------

/** 검사를 시작하고 단원 목록을 받는다. 단원 목록은 checkSection에 붙이려고 기억해 둔다. */
export async function startCheck(
  summaryFile: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<StartCheckResult> {
  const result = USE_MOCK
    ? await mockStartCheck()
    : await realStartCheck(summaryFile, pages, lectureName);
  outlines.set(
    result.checkId,
    result.sections.map((s) => ({ id: s.sectionId, title: s.title })),
  );
  return result;
}

async function realStartCheck(
  summaryFile: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<StartCheckResult> {
  // 정리본을 단원·문단으로 나누는 공통 함수(A 담당, shared/)가 나오면 연결한다.
  // 서버를 부르게 되면 postJson(…, { on401: "throw" })로 불러 업로드 화면이 안내를 먼저 보여 주게 한다.
  // 단원 id는 그 결과 순서대로 sectionIdAt(0), sectionIdAt(1) … 로 붙인다.
  void summaryFile;
  void pages;
  void lectureName;
  throw notReady("검사 시작");
}

/** 단원 하나를 검사해 이슈 목록을 받는다. 전체 단원 목록(outline)은 여기서 붙인다. */
export async function checkSection(
  checkId: string,
  sectionId: string,
): Promise<Issue[]> {
  const payload = buildSectionPayload(checkId, sectionId);
  if (USE_MOCK) return mockCheckSection(payload);
  // POST /api/check는 단원 문단·강의록 텍스트도 필요하다. startCheck 연결 때 함께 보낸다.
  // 보낼 때는 payload(checkId, sectionId, outline)를 그대로 본문에 넣고,
  // 진행 화면이 안내를 먼저 보여 주도록 postJson(…, { on401: "throw" })로 부른다.
  void payload;
  throw notReady("단원 검사");
}

// ---------------------------------------------------------------------------
// 단원 목록 (outline)
// ---------------------------------------------------------------------------

/** 단원 목록 한 줄. id는 s01, s02 … */
export interface OutlineItem {
  id: string;
  title: string;
}

/** checkSection 한 번에 보내는 값 */
export interface SectionPayload {
  checkId: string;
  sectionId: string;
  outline: OutlineItem[];
}

/** 0부터 센 순서를 단원 id로: 0 → "s01", 9 → "s10" */
export function sectionIdAt(index: number): string {
  return `s${String(index + 1).padStart(2, "0")}`;
}

/** startCheck에서 받은 단원 목록. checkId별로 이 탭에서만 기억한다. */
const outlines = new Map<string, OutlineItem[]>();

function buildSectionPayload(checkId: string, sectionId: string): SectionPayload {
  const outline = outlines.get(checkId);
  if (!outline) {
    throw new CheckError("other", "검사 정보를 찾지 못했어요. 검사를 처음부터 다시 시작해 주세요.");
  }
  if (!outline.some((item) => item.id === sectionId)) {
    throw new CheckError("other", "목록에 없는 단원이에요.");
  }
  // 호출하는 쪽이 바꿔도 기억해 둔 목록이 흔들리지 않게 복사해서 보낸다.
  return { checkId, sectionId, outline: outline.map((item) => ({ ...item })) };
}

/** 이슈 하나가 맞았는지 평가한다. 계약상 서버 값은 up/down이다. */
export async function rateIssue(
  checkId: string,
  issueId: string,
  rating: Rating,
): Promise<void> {
  if (USE_MOCK) return delay(300);
  await postJson("/api/rating", {
    checkId,
    issueId,
    rating: rating === "correct" ? "up" : "down",
  });
}

/** 메모가 달린 Word 파일을 받는다. */
export async function exportWord(checkId: string): Promise<Blob> {
  if (USE_MOCK) {
    await delay(800);
    return base64ToBlob(MOCK_DOCX_BASE64, DOCX_MIME);
  }
  // Word 출력은 브라우저 쪽 lib/export(C 담당)에서 만든다. 함수가 나오면 연결한다.
  void checkId;
  throw notReady("Word 받기");
}

/** 서비스 전반 피드백을 보낸다. */
export async function sendFeedback(
  checkId: string | null,
  text: string,
): Promise<void> {
  if (USE_MOCK) return delay(300);
  await postJson("/api/feedback", { checkId, message: text });
}

// ---------------------------------------------------------------------------
// 실제 API 호출 도우미
// ---------------------------------------------------------------------------

/** 요청 하나를 기다리는 최대 시간 */
const REQUEST_TIMEOUT_MS = 60_000;

interface PostOptions {
  /**
   * 401(로그인이 끝남)일 때:
   *   "redirect" (기본) 현재 주소를 기억하고 바로 로그인 화면으로 보낸다.
   *   "throw"           보내지 않고 CheckError("unauthorized")만 던진다.
   *                     화면이 안내를 먼저 보여 준 뒤 goToLogin()을 부른다. (검사 시작·단원 검사)
   * 어느 쪽이든 오류는 던지므로 부른 쪽의 다음 코드는 실행되지 않는다.
   */
  on401?: "redirect" | "throw";
}

async function postJson(
  url: string,
  body: unknown,
  { on401 = "redirect" }: PostOptions = {},
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new CheckError("timeout", "요청 시간이 지났어요.");
    }
    // fetch는 연결 자체가 안 되면 TypeError를 던진다.
    throw new CheckError("network", "서버에 연결하지 못했어요.");
  }
  if (res.status === 401) {
    if (on401 === "redirect") goToLogin();
    throw new CheckError("unauthorized", "로그인이 끝나 다시 로그인해야 해요.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `요청이 실패했어요 (${res.status})`;
    throw new CheckError(kindFromStatus(res.status), message);
  }
  return data;
}

function kindFromStatus(status: number): CheckErrorKind {
  if (status === 429) return "rateLimit";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "server";
  return "other";
}

// ---------------------------------------------------------------------------
// 브라우저 저장 (sessionStorage: 탭을 닫으면 사라진다)
// ---------------------------------------------------------------------------

const RESULT_KEY = "based-model:check-result";
const LECTURE_KEY = "based-model:lecture";

/** 강의록에서 읽은 글자. 원본 파일은 저장하지 않는다. */
export interface SavedLecture {
  fileName: string;
  pages: ExtractedPage[];
  numPages: number;
  totalChars: number;
}

function readStorage<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** 저장에 실패해도(용량 초과 등) 화면은 계속 동작하도록 false만 돌려준다. */
function writeStorage(key: string, value: unknown): boolean {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 결과 화면으로 넘기는 값. 실패한 단원 이름을 결과와 한 덩어리로 저장해 서로 어긋나지 않게 한다. */
export interface SavedCheck {
  result: CheckResult;
  /** 검사하지 못해 결과에서 빠진 단원 제목 */
  failedSections: string[];
}

export function saveCheckResult(saved: SavedCheck): boolean {
  return writeStorage(RESULT_KEY, saved);
}

export function loadCheckResult(): SavedCheck | null {
  const saved = readStorage<SavedCheck>(RESULT_KEY);
  // 형식이 다른 예전 저장값은 없는 것으로 본다.
  if (!saved || !saved.result || !Array.isArray(saved.failedSections)) return null;
  return saved;
}

/** 결과 화면 ?demo=1용 예시. 세 중요도·단원 4개가 들어 있다. */
export function loadDemoResult(): SavedCheck {
  const { _note, ...result } = demoResult;
  void _note;
  return { result: result as CheckResult, failedSections: [] };
}

export function saveLecture(lecture: SavedLecture): boolean {
  return writeStorage(LECTURE_KEY, lecture);
}

export function loadLecture(): SavedLecture | null {
  return readStorage<SavedLecture>(LECTURE_KEY);
}

export function clearLecture(): void {
  try {
    sessionStorage.removeItem(LECTURE_KEY);
  } catch {
    // 저장소를 못 쓰는 환경이면 지울 것도 없다.
  }
}

function notReady(what: string): Error {
  return new Error(`${what} 기능은 아직 준비되지 않았어요.`);
}

// ---------------------------------------------------------------------------
// mock
// ---------------------------------------------------------------------------

const MOCK_ISSUES = mockResult.issues as Issue[];

/** mock issues를 section 이름 순서대로 묶어 s01, s02 … 단원을 만든다. */
function buildMockSections(): { info: SectionInfo; issues: Issue[] }[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of MOCK_ISSUES) {
    const list = groups.get(issue.section) ?? [];
    list.push(issue);
    groups.set(issue.section, list);
  }
  return [...groups.entries()].map(([title, issues], index) => ({
    info: { sectionId: sectionIdAt(index), title },
    issues,
  }));
}

async function mockStartCheck(): Promise<StartCheckResult> {
  await delay(500);
  return {
    checkId: `mock-${Date.now()}`,
    sections: buildMockSections().map((s) => s.info),
  };
}

async function mockCheckSection({
  checkId,
  sectionId,
  outline,
}: SectionPayload): Promise<Issue[]> {
  await delay(1000 + Math.random() * 1000);
  // 실제 서버처럼 함께 받은 outline에서 단원 위치를 찾는다.
  const index = outline.findIndex((item) => item.id === sectionId);
  const section = buildMockSections().find((s) => s.info.sectionId === sectionId);
  if (index === -1 || !section) throw new CheckError("other", "없는 단원이에요.");

  // 주소에 ?fail=2가 있으면 2번째 단원을 실패시킨다.
  //   &reason=timeout|network|500|429  오류 종류 (기본 500)
  //   &always=1                        다시 검사해도 계속 실패 (기본은 한 번만 실패)
  const params = new URLSearchParams(window.location.search);
  const fail = params.get("fail");
  const key = `${checkId}:${sectionId}`;
  if (
    fail !== null &&
    Number(fail) === index + 1 &&
    (params.get("always") === "1" || !mockFailedOnce.has(key))
  ) {
    mockFailedOnce.add(key);
    const kind = MOCK_FAIL_REASONS[params.get("reason") ?? "500"] ?? "server";
    throw new CheckError(kind, "이 단원을 검사하지 못했어요. (mock 실패)");
  }
  return section.issues;
}

const mockFailedOnce = new Set<string>();

const MOCK_FAIL_REASONS: Record<string, CheckErrorKind> = {
  timeout: "timeout",
  network: "network",
  "500": "server",
  "429": "rateLimit",
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base64ToBlob(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** "[예시] mock Word 파일입니다. 실제 검사 결과가 아닙니다." 한 문단짜리 docx */
const MOCK_DOCX_BASE64 =
  "UEsDBBQAAAAIACoDil15bjPX7AAAAK0BAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2Qy07DMBBFf8XyFsUOLBBCcbrgsQQW5QMse5JYtWcsjxvSv0dpSxeosL6Pc3W7zZKimKFwIDTyVrVSADryAUcjP7evzYMUXC16GwnByAOw3PTd9pCBxZIispFTrflRa3YTJMuKMuCS4kAl2cqKyqizdTs7gr5r23vtCCtgberaIfvuGQa7j1W8LBXwtKNAZCmeTsaVZaTNOQZnayDUM/pflOZMUAXi0cNTyHyzpCj1VcKq/A04595nKCV4EB+21DebwEj9RcVrT26fAKv6v+bKThqG4OCSX9tyIQfMAccU1UVJNuDPfn28u/8GUEsDBBQAAAAIACoDil2b/TfqsQAAACkBAAALAAAAX3JlbHMvLnJlbHONz8FqwzAQBNBfEXuv5eQQQrDsSwjkWtwPENLaFpV2hVZNnb/PJYc49NDrMLxhumFNUd2wSGAysGtaUEiOfaDZwNd4+TiCkmrJ28iEBu4oMPTdJ0ZbA5MsIYtaUyQxsNSaT1qLWzBZaTgjrSlOXJKt0nCZdbbu286o92170OXVgK2prt5AufodqPGe8T82T1NweGb3k5DqHxNvDVCjLTNWA79cvPbPuFlTBN13enOxfwBQSwMEFAAAAAgAKgOKXWW/MjDqAAAAEgEAABEAAAB3b3JkL2RvY3VtZW50LnhtbEXPMUvEMBgG4L/ykd2mOoiUtrf5CxQHcYhJ7BWTfCWJtrcdonDQWwWFUxxudDjO9X5RG/+D5BRcnnf5eF++fNJpBffSuhpNQQ6TlIA0HEVtqoKcn50enBBwnhnBFBpZkJl0ZFLmbSaQ32lpPHRaGZe1BZl632SUOj6VmrkEG2k6rW7QauZdgraiLVrRWOTSudpUWtGjND2mmtWGxMprFLOYTcRGfHkZXhahX12BRn4LF2gFfC+X4W0X3p/GfjH26wRCvw4fKxi28/DwCcN2M3zths0cwvPj2L/+XeU01kXt3mbv7yT9f6f8AVBLAQIUABQAAAAIACoDil15bjPX7AAAAK0BAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQAFAAAAAgAKgOKXZv9N+qxAAAAKQEAAAsAAAAAAAAAAAAAAIABHQEAAF9yZWxzLy5yZWxzUEsBAhQAFAAAAAgAKgOKXWW/MjDqAAAAEgEAABEAAAAAAAAAAAAAAIAB9wEAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAADAAMAuQAAABADAAAAAA==";
