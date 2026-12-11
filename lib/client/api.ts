// 화면(B)에서 쓰는 클라이언트 쪽 함수 모음. 화면은 API를 직접 부르지 않고 이 파일의 함수만 쓴다.
// NEXT_PUBLIC_USE_MOCK=1이면 shared/mock-result.json으로 가짜 동작한다.

import type {
  CheckRequest,
  CheckResult,
  CheckStartRequest,
  CheckStartResponse,
  Issue,
  LecturePage,
  NoteFormat,
  NoteParagraph,
  SaveRequest,
} from "@/shared/types";
import type { OutlinedParagraph } from "@/shared/paragraphs";
import { MAX_SECTIONS, splitSections } from "@/shared/sections";
import { hasSupabaseEnv, LOGIN_PATH, loginRedirectPath, safeNextPath } from "@/lib/auth";
import { createSupabaseBrowserClient } from "@/lib/auth/client";
import mockResult from "@/shared/mock-result.json";
import demoResult from "./demoResult.json";
import type { ExtractPagesResult } from "./extractPages.mock";

export type { ExtractPagesResult };

const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === "1";


// ---------------------------------------------------------------------------
// 텍스트 추출 (A의 shared/extractPages.browser. PDF 라이브러리가 서버·첫 화면 번들에 들어가지 않게 동적 import)
// ---------------------------------------------------------------------------

/** 계약 문서의 ExtractError.code별 안내 문구 */
const EXTRACT_ERROR_MSG: Record<string, string> = {
  UNSUPPORTED_FORMAT: "읽을 수 없는 형식이에요. 강의록은 PDF로, 정리본은 Word(docx)·PDF·TXT로 올려 주세요.",
  SCANNED_PDF: "글자를 읽을 수 없는 스캔본이에요. 글자가 선택되는 PDF(글자 인식을 거친 PDF)로 올려 주세요.",
  ENCRYPTED_PDF: "암호가 걸린 PDF예요. 암호를 해제한 뒤 다시 올려 주세요.",
  CORRUPT_FILE: "문서를 열지 못했어요. 손상되지 않았는지 살펴본 뒤 다시 올려 주세요.",
};

function loadExtractor() {
  return import("@/shared/extractPages.browser");
}

/** 추출 오류를 화면용 CheckError로. err.message(개발자용)는 화면에 쓰지 않는다. */
async function extractFailure(error: unknown, fallback: string): Promise<CheckError> {
  if (error instanceof CheckError) return error;
  const { ExtractError } = await loadExtractor();
  const message = error instanceof ExtractError ? EXTRACT_ERROR_MSG[error.code] : undefined;
  return new CheckError("other", message ?? fallback);
}

/**
 * 강의록 PDF에서 쪽별 글자를 뽑는다. 화면은 이 함수만 쓴다.
 * 실제: shared/extractPages.browser의 extractLecturePages. mock: extractPages.mock(파일 이름으로 결과를 정함).
 * 스캔본(SCANNED_PDF)은 isScanned: true로, 나머지 추출 오류는 안내 문구가 담긴 CheckError로 돌려준다.
 */
export async function extractPages(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<ExtractPagesResult> {
  if (USE_MOCK) {
    const { extractPages: extract } = await import("./extractPages.mock");
    return extract(file, onProgress);
  }
  const { extractLecturePages, ExtractError } = await loadExtractor();
  try {
    const { pages, unreadablePages } = await extractLecturePages(file, { onProgress });
    return {
      // 글자는 다듬지 않고 그대로 둔다(같은 검사의 모든 /api/check 호출에서 똑같아야 캐시가 맞는다).
      pages: pages.map((p) => ({ n: p.page, text: p.text })),
      numPages: pages.length,
      emptyPages: unreadablePages,
      isScanned: false,
      totalChars: pages.reduce((sum, p) => sum + p.text.length, 0),
    };
  } catch (error) {
    if (error instanceof ExtractError && error.code === "SCANNED_PDF") {
      return { pages: [], numPages: 0, emptyPages: [], isScanned: true, totalChars: 0 };
    }
    throw await extractFailure(error, "이 강의록을 읽어 오지 못했어요. 다른 강의록 PDF로 다시 올려 주세요.");
  }
}

// ---------------------------------------------------------------------------
// 로그인 (C의 lib/auth를 쓴다)
// ---------------------------------------------------------------------------

/**
 * 로그인 여부. 화면은 로그인 여부를 이 함수로만 확인한다.
 * mock이면 로그인된 것으로 본다. Supabase 설정 값이 없으면 로그인할 수 없으므로 false.
 * (화면 이동용 확인이다. 실제로 막는 일은 proxy.ts와 API의 401이 한다.)
 */
export async function isLoggedIn(): Promise<boolean> {
  if (USE_MOCK) return true;
  if (!hasSupabaseEnv()) return false;
  try {
    const { data } = await createSupabaseBrowserClient().auth.getSession();
    return data.session !== null;
  } catch {
    return false;
  }
}

export interface LoginAccount {
  /** 로그인한 이메일. mock 가짜 사용자는 null */
  email: string | null;
  /** 화면에 보일 이름: 이메일 앞부분(minseo@… → minseo). mock 가짜 사용자는 "테스트 사용자" */
  name: string;
  /** 아바타 이니셜: 이메일 첫 글자(대문자). mock 가짜 사용자는 "T" */
  initial: string;
  /** 로그아웃 버튼을 보여 줄지 */
  canLogout: boolean;
  /**
   * mock 가짜 사용자인지. true면 로그아웃은 실제 signOut 없이 /login으로만 옮겨 간다(mockLogout).
   * false면 lib/auth의 LogoutButton(signOut + 전체 새로고침으로 /login)을 쓴다.
   */
  mock: boolean;
}

/** mock 모드에서 실제 세션이 없을 때 보여 줄 가짜 사용자 */
const MOCK_ACCOUNT: LoginAccount = {
  email: null,
  name: "테스트 사용자",
  initial: "T",
  canLogout: true,
  mock: true,
};

function realAccount(email: string | null): LoginAccount {
  const at = email ? email.indexOf("@") : -1;
  const first = email?.trim()[0];
  return {
    email,
    name: email ? (at > 0 ? email.slice(0, at) : email) : "로그인됨",
    initial: first ? first.toUpperCase() : "나",
    canLogout: true,
    mock: false,
  };
}

/**
 * 로그인한 사람의 표시용 정보. 로그인 여부 자체는 isLoggedIn()으로 확인하고,
 * 로그인했을 때 화면에 보여 줄 이름·이니셜과 로그아웃 방식을 여기서 받는다.
 * 실제 Supabase 세션이 있으면 그 사용자. mock인데 세션이 없으면 가짜 사용자("테스트 사용자", T).
 */
export async function getLoginAccount(): Promise<LoginAccount> {
  const noSession: LoginAccount = USE_MOCK
    ? MOCK_ACCOUNT
    : { email: null, name: "로그인됨", initial: "나", canLogout: false, mock: false };
  if (!hasSupabaseEnv()) return noSession;
  try {
    const { data } = await createSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user;
    return user ? realAccount(user.email ?? null) : noSession;
  } catch {
    return noSession;
  }
}

/** mock 가짜 사용자의 로그아웃: 실제 로그아웃 없이 /login을 전체 페이지로 연다(실제와 같은 이동). */
export function mockLogout(): void {
  window.location.assign(LOGIN_PATH);
}

/** "검사 시작"이 보낼 주소. 로그인했으면 /check, 아니면 로그인 화면(돌아올 곳 /check). */
export async function getStartHref(): Promise<string> {
  return (await isLoggedIn()) ? "/check" : loginHref("/check");
}

/** 로그인 화면 주소. 로그인 뒤 돌아갈 곳을 ?next=로 붙인다. */
export function loginHref(returnTo: string): string {
  return loginRedirectPath(safeNextPath(returnTo, "/"));
}

let redirectingToLogin = false;

// 뒤로 가기로 이 페이지가 캐시에서 되살아나면(bfcache) 다시 로그인 화면으로 보낼 수 있게 푼다.
if (typeof window !== "undefined") {
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) redirectingToLogin = false;
  });
}

/** 로그인 화면 주소인지. 이런 링크는 <Link> 대신 <a>로 전체 페이지를 새로 연다. */
export function isLoginHref(href: string): boolean {
  return href === "/login" || href.startsWith("/login?") || href.startsWith("/login/");
}

/**
 * 현재 주소(또는 returnTo)로 돌아오도록 로그인 화면으로 보낸다.
 * router 이동은 이전 로그인 폼 상태(6자리 코드 단계)가 남으므로(cacheComponents) 늘 전체 페이지를 새로 연다.
 * next에는 "/"로 시작하는 내부 경로만 들어간다(safeNextPath). 여러 요청이 한꺼번에 401을 받아도 한 번만 옮겨 간다.
 */
export function goToLogin(returnTo?: string): void {
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  window.location.assign(
    loginHref(returnTo ?? window.location.pathname + window.location.search),
  );
}

// ---------------------------------------------------------------------------
// 하루 검사 횟수 · 목차 수 제한 (화면 자리만. 실제 연결은 C 답을 받은 뒤 작업 6)
// ---------------------------------------------------------------------------

/** 하루 검사 횟수. C의 POST /api/check/start 기준 (팀 대화). 계약 문서 반영 전 */
export const DAILY_CHECK_LIMIT = 5;
/** 한 번에 검사할 수 있는 목차 수 (shared/sections의 값) */
export { MAX_SECTIONS };

export interface CheckQuota {
  remaining: number;
  limit: number;
}

/** 검사 시작 전에 띄우는 제한 안내 */
export type QuotaNoticeKind = "dailyLimit" | "tooManySections";

const QUOTA_KEY = "based-model:quota";

/**
 * 오늘 남은 검사 횟수.
 * 서버는 검사 시작(/api/check/start) 응답으로만 알려 주므로, 마지막으로 받은 값을 이 탭에 기억해 둔다.
 * 아직 시작한 적이 없거나 무제한 사용자면 null(자리를 숨긴다).
 * mock은 처음에 주소의 ?quota=n (0~limit, 기본 3)을 쓰고, 검사를 시작할 때마다 1씩 줄인다.
 */
export async function getCheckQuota(): Promise<CheckQuota | null> {
  const saved = readStorage<CheckQuota & { mockSeed?: string | null }>(QUOTA_KEY);
  const valid =
    saved !== null && typeof saved.remaining === "number" && typeof saved.limit === "number";
  if (!USE_MOCK) return valid ? { remaining: saved.remaining, limit: saved.limit } : null;
  // mock: 같은 ?quota= 주소에서 줄여 둔 값이 있으면 그것을, 주소를 바꿨으면 새 값을 쓴다.
  if (valid && saved.mockSeed === mockQuotaSeed()) {
    return { remaining: saved.remaining, limit: saved.limit };
  }
  const n = Number(mockQuotaSeed() ?? "3");
  const remaining = Number.isInteger(n) ? Math.min(Math.max(n, 0), DAILY_CHECK_LIMIT) : 3;
  return { remaining, limit: DAILY_CHECK_LIMIT };
}

function mockQuotaSeed(): string | null {
  return new URLSearchParams(window.location.search).get("quota");
}

/** 서버가 알려 준 남은 횟수를 기억한다. null(무제한)이면 지운다. */
function rememberQuota(quota: CheckQuota | null): void {
  if (quota) {
    writeStorage(QUOTA_KEY, USE_MOCK ? { ...quota, mockSeed: mockQuotaSeed() } : quota);
  } else {
    try {
      sessionStorage.removeItem(QUOTA_KEY);
    } catch {
      // 저장소를 못 쓰는 환경이면 지울 것도 없다.
    }
  }
  // 헤더의 "오늘 남은 검사" 칩 등 같은 탭의 다른 자리도 새 값을 읽게 알린다.
  window.dispatchEvent(new Event(QUOTA_CHANGED_EVENT));
}

/** 남은 검사 횟수가 바뀌었을 때 window에 보내는 이벤트 이름 (useCheckQuota가 듣는다) */
export const QUOTA_CHANGED_EVENT = "based-model:quota-changed";

/**
 * mock에서 안내 문구 자리를 미리 보기 위한 값: ?quotaNotice=daily|sections.
 * 실제 모드는 늘 null. (작업 6에서 검사 시작 오류로 바꾼다)
 */
export function previewQuotaNotice(): QuotaNoticeKind | null {
  if (!USE_MOCK) return null;
  const raw = new URLSearchParams(window.location.search).get("quotaNotice");
  if (raw === "daily") return "dailyLimit";
  if (raw === "sections") return "tooManySections";
  return null;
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
  /** 이번 시작까지 반영한 오늘 남은 횟수. 무제한 사용자는 null */
  quota: CheckQuota | null;
}

export type Rating = "correct" | "wrong";

/** 화면에서 안내 문구를 고르기 위한 오류 종류 */
export type CheckErrorKind =
  | "timeout" // 시간 초과
  | "network" // 인터넷 끊김
  | "server" // 서버 500번대
  | "rateLimit" // 사용량 초과 429
  | "unauthorized" // 로그인이 끝남 401
  | "dailyLimit" // 오늘 검사 횟수를 다 씀 429 daily_limit (검사 시작)
  | "tooManySections" // 목차가 30개 넘음 400 too_many_sections (검사 시작)
  | "tooLarge" // 단원이 너무 김 413 payload_too_large (그 단원만 실패)
  | "unavailable" // 서비스를 쓸 수 없음 503 service_unavailable (모두 멈춤)
  | "retryLimit" // 이 단원 호출 횟수(재시도 포함 3번)를 다 씀 429 section_retry_limit (그 단원만 검사 불가)
  | "upstream" // 검사 서버와 잠시 통신 못 함 502 claude_upstream_error (그 단원만 실패, 다시 검사 가능)
  | "refused" // 검사 엔진이 이 단원 검사를 거절함 422 claude_refused (그 단원만, 다시 검사 없음)
  | "badRequest" // 요청 형식 문제 400 invalid_section 등 (그 단원만, 다시 보내도 같아서 다시 검사 없음)
  | "checkGone" // 이 checkId를 더 쓸 수 없음 404 check_not_found · 409 check_expired · 400 invalid_check_id (처음부터 다시)
  | "notConfigured" // 서버 설정 문제 500 auth_not_configured (재시도 없음, 모두 멈춤)
  | "other";

export class CheckError extends Error {
  readonly kind: CheckErrorKind;
  /** 서버가 준 code (소문자). 없으면 undefined */
  readonly code?: string;
  /** daily_limit일 때 다시 열리는 시각(ISO) */
  readonly resetAt?: string;
  constructor(
    kind: CheckErrorKind,
    message: string,
    extra: { code?: string; resetAt?: string } = {},
  ) {
    super(message);
    this.name = "CheckError";
    this.kind = kind;
    this.code = extra.code;
    this.resetAt = extra.resetAt;
  }
}

/** 어떤 오류든 화면용 종류로 바꾼다. */
export function errorKindOf(error: unknown): CheckErrorKind {
  return error instanceof CheckError ? error.kind : "other";
}

/** 잠깐 뒤 다시 하면 될 수도 있는 오류인지 (자동 재시도 대상) */
export function isRetryable(kind: CheckErrorKind): boolean {
  return kind === "timeout" || kind === "network" || kind === "server" || kind === "upstream";
}

/** "이 단원 다시 검사" 버튼을 보여 줄 오류인지. 다시 보내도 안 되는 오류는 숨긴다. */
export function canRetryManually(kind: CheckErrorKind): boolean {
  return !NO_MANUAL_RETRY.has(kind);
}

/** 다시 보내도 결과가 같아 "다시 검사" 버튼을 숨기는 오류 */
const NO_MANUAL_RETRY = new Set<CheckErrorKind>([
  "notConfigured",
  "tooLarge",
  "unavailable",
  "retryLimit",
  "refused",
  "badRequest",
  "checkGone",
]);

/** daily_limit의 resetAt을 한국 시간으로: "12월 11일 0시". 읽을 수 없으면 null */
export function formatResetAt(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const minute = Number(get("minute"));
  return `${get("month")}월 ${get("day")}일 ${Number(get("hour"))}시${minute ? ` ${minute}분` : ""}`;
}

/**
 * 서버 오류 응답(상태 코드 + body)을 CheckError로. body의 code를 소문자로 바꿔 먼저 보고,
 * 모르는 code면 상태 코드로 나눈다. 실제 요청과 mock 오류가 모두 여기를 지난다.
 */
function errorFromResponse(status: number, data: unknown): CheckError {
  const body = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const code = typeof body.code === "string" ? body.code.toLowerCase() : undefined;
  const resetAt = typeof body.resetAt === "string" ? body.resetAt : undefined;
  const extra = { code, resetAt };
  // 계약(#15 재시도 규칙): 5xx 자동 1번의 예외. 서버 설정 문제라 다시 보내도 같다.
  if (code === "auth_not_configured") {
    return new CheckError("notConfigured", NOT_CONFIGURED_MSG, extra);
  }
  if (status === 401 || code === "unauthorized") {
    return new CheckError("unauthorized", "로그인이 끝나 다시 로그인해야 해요.", extra);
  }
  if (code === "daily_limit") {
    return new CheckError(
      "dailyLimit",
      "오늘 검사 횟수를 다 썼어요. 자정(한국 시간)에 다시 열려요.",
      extra,
    );
  }
  if (code === "too_many_sections") {
    return new CheckError(
      "tooManySections",
      `단원이 너무 많아요(최대 ${MAX_SECTIONS}개). 정리본을 나눠서 올려 주세요.`,
      extra,
    );
  }
  if (code === "section_retry_limit") {
    return new CheckError(
      "retryLimit",
      "이 단원은 다시 검사할 수 있는 횟수를 다 썼어요. 나머지 단원 결과는 그대로 볼 수 있어요.",
      extra,
    );
  }
  if (code === "claude_upstream_error") {
    return new CheckError("upstream", "잠시 문제가 생겼어요. 다시 검사해 주세요.", extra);
  }
  // 계약: 이 checkId로는 더 검사할 수 없다 → 검사를 처음부터 다시 시작(하루 횟수 1 차감)
  if (code === "check_expired") {
    return new CheckError("checkGone", CHECK_EXPIRED_MSG, extra);
  }
  if (code === "check_not_found" || code === "invalid_check_id") {
    return new CheckError("checkGone", CHECK_NOT_FOUND_MSG, extra);
  }
  if (code === "claude_refused" || status === 422) {
    return new CheckError("refused", "이 단원은 검사할 수 없었어요.", extra);
  }
  // /api/check의 413은 #15부터 이미지 입력(화면은 보내지 않음)에서만 난다. 다시 보내도 같으므로 그 단원만 실패.
  if (code === "payload_too_large" || status === 413) {
    return new CheckError("tooLarge", "이 단원이 너무 길어서 검사할 수 없어요.", extra);
  }
  // code 없는 503(배포 환경의 일시 오류 등)은 지금처럼 server로 두어 재시도한다.
  if (code === "service_unavailable") {
    return new CheckError("unavailable", SERVICE_UNAVAILABLE_MSG, extra);
  }
  // 계약: 4xx(401 제외)는 재시도하지 않는다. 남은 400(invalid_section·section_out_of_range·outline_mismatch·
  // invalid_request 등)은 요청을 만든 코드 문제라 다시 보내도 같다.
  if (status === 400) {
    return new CheckError("badRequest", "이 단원을 검사하지 못했어요.", extra);
  }
  // 계약(R-RT-32): body.error는 고정 문장이라 화면 문구로 쓰지 않는다.
  return new CheckError(kindFromStatus(status), REQUEST_FAILED_MSG, extra);
}

/** 500 auth_not_configured */
export const NOT_CONFIGURED_MSG =
  "서비스 설정에 문제가 있어요. 저희가 고치는 중이니 나중에 다시 들어와 주세요.";

/** code로 알 수 없는 오류 (5xx 등). 서버의 error 문장 대신 쓴다. */
const REQUEST_FAILED_MSG = "잠시 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";

export const SERVICE_UNAVAILABLE_MSG =
  "서비스를 잠시 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요.";

/** 404 check_not_found · 400 invalid_check_id */
export const CHECK_NOT_FOUND_MSG = "검사를 다시 시작해 주세요.";
/** 409 check_expired */
export const CHECK_EXPIRED_MSG = "검사 시간이 지났어요(24시간). 새로 시작해 주세요.";

// ---------------------------------------------------------------------------
// 단원 목록 (outline)
// ---------------------------------------------------------------------------

/** 단원 목록 한 줄. id는 s01, s02 … */
export interface OutlineItem {
  id: string;
  title: string;
}

/** 0부터 센 순서를 단원 id로: 0 → "s01", 9 → "s10" */
export function sectionIdAt(index: number): string {
  return `s${String(index + 1).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// 검사 한 번의 정보 (이 탭의 메모리에만 둔다. 원본 파일은 서버·저장소에 보내지 않는다)
// ---------------------------------------------------------------------------

interface CheckSession {
  checkId: string;
  outline: OutlineItem[];
  /** 단원 id → 그 단원의 문단 { id, text } (splitSections 결과) */
  members: Map<string, NoteParagraph[]>;
  /** paragraphs는 정리본 전체 문단(p001부터). PDF/TXT를 Word로 받을 때 쓴다. */
  note: { fileName: string; format: NoteFormat; paragraphs: NoteParagraph[] };
  lecture: { fileName: string; pages: LecturePage[] };
  /** 업로드 때 받은 정리본 원본. Word 메모를 만들 때 넘긴다. 이 탭 메모리에만 있고 서버로 보내지 않는다. */
  summaryFile: File;
}

/** 마지막 검사 하나만 기억한다. 새 검사를 시작하면 앞 것은 버린다. */
let current: CheckSession | null = null;

function sessionFor(checkId: string): CheckSession {
  if (!current || current.checkId !== checkId) {
    throw new CheckError("other", "검사 정보를 찾지 못했어요. 검사를 처음부터 다시 시작해 주세요.");
  }
  return current;
}

// ---------------------------------------------------------------------------
// 검사
// ---------------------------------------------------------------------------

/** 정리본을 문단으로 나누고 검사를 시작한다. 단원 목록을 돌려준다. */
export async function startCheck(
  summaryFile: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<StartCheckResult> {
  current = null;
  try {
    const { session, quota } = USE_MOCK
      ? await mockStartSession(summaryFile, pages, lectureName)
      : await realStartSession(summaryFile, pages, lectureName);
    current = session;
    rememberQuota(quota);
    return {
      checkId: session.checkId,
      sections: session.outline.map((s) => ({ sectionId: s.id, title: s.title })),
      quota,
    };
  } catch (error) {
    if (error instanceof CheckError && error.kind === "dailyLimit") {
      const known = await getCheckQuota();
      rememberQuota({ remaining: 0, limit: known?.limit ?? DAILY_CHECK_LIMIT });
    }
    throw error;
  }
}

/** POST /api/check/start { sectionCount } → { checkId, remaining, limit } (담당 C) */
async function requestCheckStart(
  sectionCount: number,
): Promise<{ checkId: string; quota: CheckQuota | null }> {
  const body: CheckStartRequest = { sectionCount };
  // 화면이 안내를 먼저 보여 주도록 401에서 바로 옮겨 가지 않는다.
  const data = (await postJson("/api/check/start", body, { on401: "throw" })) as
    | Partial<CheckStartResponse>
    | null;
  if (!data || typeof data.checkId !== "string" || data.checkId === "") {
    throw new CheckError("server", "검사를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }
  const quota =
    typeof data.remaining === "number" && typeof data.limit === "number"
      ? { remaining: data.remaining, limit: data.limit }
      : null;
  return { checkId: data.checkId, quota };
}

async function realStartSession(
  file: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<{ session: CheckSession; quota: CheckQuota | null }> {
  const { format, paragraphs } = await readNote(file);
  // 계약: 문단이 없으면 splitSections가 빈 목록을 주고, 검사를 시작하지 않고 안내한다.
  const { outline, sections } = splitSections(paragraphs);
  if (sections.length === 0 || !paragraphs.some((p) => p.text.trim() !== "")) {
    throw new CheckError(
      "other",
      "정리본에서 글자를 찾지 못했어요. 글자가 들어 있는 정리본으로 다시 올려 주세요.",
    );
  }
  // checkId는 서버가 발급한 값만 쓴다. 하루 횟수도 여기서 1 줄어든다.
  const { checkId, quota } = await requestCheckStart(sections.length);
  return {
    session: {
      checkId,
      outline,
      members: new Map(
        sections.map((s) => [s.id, s.paragraphs.map(({ id, text }) => ({ id, text }))]),
      ),
      note: {
        fileName: file.name,
        format,
        paragraphs: paragraphs.map(({ id, text }) => ({ id, text })),
      },
      // 한 번 만들어 둔 이 객체를 모든 단원 요청에 그대로 쓴다(프롬프트 캐싱). images는 넣지 않는다.
      lecture: { fileName: lectureName, pages: toLecturePages(pages) },
      summaryFile: file,
    },
    quota,
  };
}

/**
 * 정리본 → 문단 (shared/extractPages.browser의 extractNoteParagraphs, docx·pdf·txt 모두 이 함수 하나).
 * 문단 ID는 이 함수가 매긴 그대로 쓴다.
 */
async function readNote(
  file: File,
): Promise<{ format: NoteFormat; paragraphs: OutlinedParagraph[] }> {
  try {
    const { detectNoteFormat, extractNoteParagraphs } = await loadExtractor();
    const format = detectNoteFormat(file.name);
    return { format, paragraphs: await extractNoteParagraphs(file) };
  } catch (error) {
    throw await extractFailure(
      error,
      "정리본을 읽어 오지 못했어요. 다른 정리본으로 다시 올려 주세요.",
    );
  }
}

/** mock·Word 출력용 형식 판정 (실제 검사 요청의 format은 detectNoteFormat 값을 쓴다) */
function noteFormatOf(fileName: string): NoteFormat {
  const name = fileName.toLowerCase();
  if (name.endsWith(".docx")) return "docx";
  if (name.endsWith(".pdf")) return "pdf";
  return "txt";
}

function toLecturePages(pages: ExtractedPage[]): LecturePage[] {
  return pages.map((p) => ({ page: p.n, text: p.text }));
}

function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const name = dot > 0 ? fileName.slice(0, dot) : fileName;
  return name.trim() || "정리본";
}

/** 단원 하나를 검사해 이슈 목록을 받는다. 전체 단원 목록(outline)은 여기서 붙인다. */
export async function checkSection(checkId: string, sectionId: string): Promise<Issue[]> {
  const session = sessionFor(checkId);
  const section = session.outline.find((s) => s.id === sectionId);
  if (!section) throw new CheckError("other", "목록에 없는 단원이에요.");

  if (USE_MOCK) return mockCheckSection(session, sectionId);

  // 계약 문서 "4. 단원 검사"의 body 그대로. outline·lecture는 검사마다 한 번 만든 같은 객체를 쓴다(프롬프트 캐싱).
  // lecture에는 fileName·pages만 있다. images는 절대 보내지 않는다.
  const body: CheckRequest = {
    checkId,
    section: { id: section.id, title: section.title },
    outline: session.outline,
    note: {
      fileName: session.note.fileName,
      format: session.note.format,
      paragraphs: session.members.get(sectionId) ?? [], // 그 단원 문단만 (빈 문단은 서버가 건너뜀)
    },
    lecture: { fileName: session.lecture.fileName, pages: session.lecture.pages },
  };
  // 진행 화면이 안내를 먼저 보여 주도록 401에서 바로 옮겨 가지 않는다.
  const data = await postJson("/api/check", body, {
    on401: "throw",
    timeoutMs: CHECK_TIMEOUT_MS,
  });
  if (
    !data ||
    typeof data !== "object" ||
    !Array.isArray((data as { issues?: unknown }).issues) ||
    (data as { sectionId?: unknown }).sectionId !== sectionId ||
    (data as { checkId?: unknown }).checkId !== checkId
  ) {
    throw new CheckError("server", "검사 결과를 알아보지 못했어요.");
  }
  return (data as { issues: Issue[] }).issues;
}

// ---------------------------------------------------------------------------
// 평가 · 저장 · 피드백 · Word
// ---------------------------------------------------------------------------

/**
 * 사용자가 직접 누른 "메모에 넣기"(correct) / "안 넣기"(wrong)를 보낸다. 계약상 서버 값은 up/down이다.
 * 기본값(아무것도 안 누름)은 보내지 않는다.
 */
export async function rateIssue(checkId: string, issueId: string, rating: Rating): Promise<void> {
  if (USE_MOCK) return delay(300);
  await postJson("/api/rating", {
    checkId,
    issueId,
    rating: rating === "correct" ? "up" : "down",
  });
}

/**
 * Word에 넣을 이슈 ID: 전체 이슈 중 "안 넣기"(wrong)를 누른 것만 뺀 나머지.
 * 아무것도 누르지 않은 이슈는 기본값 "메모에 넣기"라 들어간다.
 * 저장(acceptedIssueIds)과 Word 메모에 같은 값을 쓴다.
 */
export function acceptedIssueIds(issues: Issue[], ratings: Record<string, Rating>): string[] {
  return issues.filter((i) => ratings[i.id] !== "wrong").map((i) => i.id);
}

/** 이 탭에서 진행 중인 저장. 같은 checkId 저장이 겹치면(개발 모드의 effect 두 번 등) 요청을 하나만 보낸다. */
const savesInFlight = new Map<string, Promise<void>>();

/** 이 검사 결과를 이미 서버에 저장했는지 (새로고침해도 남는다) */
export function isCheckSaved(checkId: string): boolean {
  return readStorage<string>(SAVED_KEY) === checkId;
}

/**
 * 합친 검사 결과와 받아들인 이슈를 저장한다. 결과 화면이 열릴 때 한 번 부른다.
 * 이미 저장한 checkId면 다시 보내지 않고, 저장 중이면 그 요청을 같이 기다린다.
 */
export function saveCheck(checkId: string, issues: Issue[], accepted: string[]): Promise<void> {
  if (isCheckSaved(checkId)) return Promise.resolve();
  const running = savesInFlight.get(checkId);
  if (running) return running;
  const promise = (async () => {
    if (USE_MOCK) {
      await delay(600);
      if (mockSaveShouldFail()) throw new CheckError("server", "(mock) 저장 실패");
    } else {
      const body: SaveRequest = { checkId, issues, acceptedIssueIds: accepted };
      // 결과를 보는 중이므로 로그인 화면으로 옮겨 가지 않고 오류만 던진다(화면이 알림 띠로 알린다).
      await postJson("/api/save", body, { on401: "throw" });
    }
    writeStorage(SAVED_KEY, checkId);
  })().finally(() => savesInFlight.delete(checkId));
  savesInFlight.set(checkId, promise);
  return promise;
}

/**
 * 업로드 때 받은 원본 정리본. 이 탭 메모리에만 있어서 새로고침하면 사라진다(null).
 * mock은 결과 화면 ?demo=1 등에서도 시험할 수 있게 가짜 파일을 돌려준다.
 */
export function getSummaryFile(checkId: string): File | null {
  if (current && current.checkId === checkId) return current.summaryFile;
  if (USE_MOCK) return new File([], "예시.docx", { type: DOCX_MIME });
  return null;
}

/** 이 탭에 원본 정리본이 남아 있어 Word를 만들 수 있는지 */
export function canExportWord(checkId: string): boolean {
  return getSummaryFile(checkId) !== null;
}

export interface WordExport {
  blob: Blob;
  fileName: string;
  /** 문단 위치를 찾지 못해 첫 문단 메모에 모은 이슈 수 */
  notFoundCount: number;
}

/**
 * 메모가 달린 Word 파일을 브라우저에서 만든다. 서버(/api/export)는 부르지 않는다.
 * acceptedIssueIds에 든 이슈만 메모로 단다(= "안 넣기"를 누르지 않은 이슈 전부).
 * 기존 정리본 문장은 고치지 않고 메모만 단다.
 */
export async function exportWord(
  summaryFile: File,
  issues: Issue[],
  acceptedIssueIds: string[],
): Promise<WordExport> {
  const accepted = new Set(acceptedIssueIds);
  const picked = issues.filter((i) => accepted.has(i.id));
  const fileName = `${baseName(summaryFile.name)}_메모.docx`;
  if (USE_MOCK) {
    // 실제 PDF/TXT 정리본과 같은 C의 함수로 만든다(메모가 달린 제대로 된 docx). 문단은 이슈에서 만든 예시다.
    const { buildAnnotatedDocxWithReport } = await import("@/lib/export");
    const { blob, report } = await buildAnnotatedDocxWithReport(mockNoteParagraphs(issues), picked);
    return { blob, fileName, notFoundCount: report.notFound.length };
  }
  try {
    return { ...(await buildWordInBrowser(summaryFile, picked)), fileName };
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError("other", "메모 달린 Word를 만들지 못했어요. 잠시 뒤 Word 받기를 다시 눌러 주세요.");
  }
}

/**
 * C의 브라우저 Word 함수(계약 문서 "브라우저에서 부르기" 예시대로 lib/export를 동적 import).
 * jszip이 커서 누를 때만 불러온다.
 * docx는 원본에 메모만 달고, PDF/TXT는 정리본 전체 문단으로 새 docx를 만들어 메모를 단다.
 */
async function buildWordInBrowser(
  summaryFile: File,
  issues: Issue[],
): Promise<{ blob: Blob; notFoundCount: number }> {
  const { annotateDocxWithReport, buildAnnotatedDocxWithReport } = await import("@/lib/export");
  const format = noteFormatOf(summaryFile.name);
  if (format === "docx") {
    const { blob, report } = await annotateDocxWithReport(await summaryFile.arrayBuffer(), issues);
    return { blob, notFoundCount: report.notFound.length };
  }
  // 검사할 때 받은 정리본 전체 문단을 그대로 쓴다(문단 ID가 검사 때와 같다). 없으면 같은 함수로 다시 읽는다.
  const paragraphs =
    current && current.summaryFile === summaryFile
      ? current.note.paragraphs
      : (await readNote(summaryFile)).paragraphs;
  const { blob, report } = await buildAnnotatedDocxWithReport(paragraphs, issues);
  return { blob, notFoundCount: report.notFound.length };
}

/** 서비스 전반 피드백을 보낸다. */
export async function sendFeedback(checkId: string | null, text: string): Promise<void> {
  if (USE_MOCK) return delay(300);
  await postJson("/api/feedback", { checkId, message: text });
}

// ---------------------------------------------------------------------------
// 실제 API 호출 도우미
// ---------------------------------------------------------------------------

/** 요청 하나를 기다리는 최대 시간 */
const REQUEST_TIMEOUT_MS = 60_000;
/**
 * /api/check는 단원 하나에 서버에서 최대 240초(SECTION_DEADLINE_MS)까지 걸린다.
 * 계약: 브라우저에서 240초보다 짧게 끊지 않는다 → 서버 maxDuration(300초)과 같게 둔다.
 */
const CHECK_TIMEOUT_MS = 300_000;

interface PostOptions {
  /**
   * 401(로그인이 끝남)일 때:
   *   "redirect" (기본) 현재 주소로 돌아오도록 바로 로그인 화면으로 보낸다.
   *   "throw"           보내지 않고 CheckError("unauthorized")만 던진다.
   *                     화면이 안내를 먼저 보여 준 뒤 goToLogin()을 부른다. (검사 시작·단원 검사)
   * 어느 쪽이든 오류는 던지므로 부른 쪽의 다음 코드는 실행되지 않는다.
   */
  on401?: "redirect" | "throw";
  timeoutMs?: number;
}

async function postJson(
  url: string,
  body: unknown,
  { on401 = "redirect", timeoutMs = REQUEST_TIMEOUT_MS }: PostOptions = {},
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new CheckError("timeout", "요청 시간이 지났어요.");
    }
    // fetch는 연결 자체가 안 되면 TypeError를 던진다.
    throw new CheckError("network", "서버에 연결하지 못했어요.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throwApiError(errorFromResponse(res.status, data), on401);
  return data;
}

/** 오류를 던진다. 401이면 on401에 따라 먼저 로그인 화면으로 보낸다. */
function throwApiError(error: CheckError, on401: "redirect" | "throw" = "redirect"): never {
  if (error.kind === "unauthorized" && on401 === "redirect") goToLogin();
  throw error;
}

/** code로 알 수 없는 오류만 상태 코드로 나눈다. 429는 code로만 구분하므로 여기서는 other. */
function kindFromStatus(status: number): CheckErrorKind {
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "server";
  return "other";
}

// ---------------------------------------------------------------------------
// 브라우저 저장 (sessionStorage: 탭을 닫으면 사라진다)
// ---------------------------------------------------------------------------

const RESULT_KEY = "based-model:check-result";
const LECTURE_KEY = "based-model:lecture";
const RATINGS_KEY = "based-model:ratings";
/** 서버에 저장을 마친 checkId */
const SAVED_KEY = "based-model:saved";

/** 강의록에서 읽은 글자. 원본 파일은 저장하지 않는다. */
export interface SavedLecture {
  fileName: string;
  pages: ExtractedPage[];
  numPages: number;
  totalChars: number;
}

const RESET_KEY = "based-model:reset";

/**
 * "다른 정리본 검사하기"·"정리본·강의록 다시 올리기": 이전 검사 정보를 모두 지운다.
 * 이 탭 메모리의 검사(checkId·원본 정리본)와 sessionStorage의 결과·강의록 글자·평가를 지우고,
 * 초기화 번호(getResetMarker)를 새로 적는다. 화면은 이 번호가 바뀐 것을 보고 이미 그려 둔 이전 상태를 비운다
 * (뒤로 가기 캐시나 router가 보존한 화면도). 오늘 남은 검사 횟수는 이전 검사 정보가 아니므로 남긴다.
 */
export function resetCheckSession(): void {
  current = null;
  for (const key of [RESULT_KEY, LECTURE_KEY, RATINGS_KEY, SAVED_KEY]) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // 저장소를 못 쓰는 환경이면 지울 것도 없다.
    }
  }
  writeStorage(RESET_KEY, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
}

/** 마지막 초기화 번호. 한 번도 초기화하지 않았으면 null */
export function getResetMarker(): string | null {
  return readStorage<string>(RESET_KEY);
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
  /** 이 검사의 전체 단원 수 (요약 카드 "검사한 단원 n/n"). 예전 저장값·예시에는 없을 수 있다 */
  totalSections?: number;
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

/**
 * 이슈별 평가. 새로고침해도 "안 넣기" 선택이 남도록 검사별로 둔다.
 * sent: 서버(/api/rating)에 보낸 값. ratings와 다른 이슈는 아직 못 보낸 것이라 저장이 끝난 뒤 다시 보낸다.
 */
export interface StoredRatings {
  ratings: Record<string, Rating>;
  sent: Record<string, Rating>;
}

export function loadRatings(checkId: string): StoredRatings {
  const saved = readStorage<{ checkId: string; ratings: Record<string, Rating>; sent?: Record<string, Rating> }>(
    RATINGS_KEY,
  );
  if (!saved || saved.checkId !== checkId || !saved.ratings) return { ratings: {}, sent: {} };
  return { ratings: saved.ratings, sent: saved.sent ?? {} };
}

export function saveRatings(checkId: string, stored: StoredRatings): boolean {
  return writeStorage(RATINGS_KEY, { checkId, ...stored });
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

// ---------------------------------------------------------------------------
// mock
// ---------------------------------------------------------------------------

const MOCK_ISSUES = mockResult.issues as Issue[];

/** mock issues를 section 이름 순서대로 묶어 s01, s02 … 단원을 만든다. */
function buildMockSections(): { id: string; title: string; issues: Issue[] }[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of MOCK_ISSUES) {
    const list = groups.get(issue.section) ?? [];
    list.push(issue);
    groups.set(issue.section, list);
  }
  return [...groups.entries()].map(([title, issues], index) => ({
    id: sectionIdAt(index),
    title,
    issues,
  }));
}

// 주소의 ?error=… 로 서버 오류를 흉내 낸다. 실제와 같은 상태 코드·body를 errorFromResponse에 넣는다.
//   daily_limit        검사 시작에서 429 (resetAt = 다음 한국 자정)
//   too_many_sections  검사 시작에서 400
//   unauthorized       첫 단원 검사에서 401
//   payload_too_large  2번째 단원(&fail=n이면 n번째)에서 413. 그 단원만 실패
//   service_unavailable 2번째 단원(&fail=n이면 n번째)에서 503. 모두 멈춤.
//                      검사 하나에 &times=N번(기본 1). 2 이상이면 "이어서 검사하기"의 첫 단원도 503 → 1분 대기
//   section_retry_limit 2번째 단원(&fail=n)에서 429. 늘 실패, 그 단원만 검사 불가
//   claude_upstream_error 2번째 단원(&fail=n)에서 502. 처음 2번(첫 검사 + 자동 재시도) 실패 → "다시 검사"는 성공
//   claude_refused     2번째 단원(&fail=n)에서 422. 늘 실패, 그 단원만 "검사할 수 없었어요"
//   check_expired      2번째 단원(&fail=n)에서 409. 모두 멈춤 → "업로드 화면으로 돌아가기"(새로고침 전까지 한 번만 남)
//   check_not_found    2번째 단원(&fail=n)에서 404. check_expired와 같음
//   auth_not_configured 2번째 단원(&fail=n)에서 500. 늘 실패, 모두 멈춤(재시도·이어서 검사 없음).
//                      &at=start면 검사 시작에서 500
//   (503과 함께) &resume502=N  503 뒤 "이어서 검사하기"로 보낸 단원 중 아직 안 보냈던 단원이 처음 N번 502를 받는다.
//                      1이면 자동 재시도로 성공, 2 이상이면 그 단원만 실패 + "다시 검사"
type MockErrorCode =
  | "claude_refused"
  | "auth_not_configured"
  | "check_expired"
  | "check_not_found"
  | "section_retry_limit"
  | "claude_upstream_error"
  | "daily_limit"
  | "too_many_sections"
  | "unauthorized"
  | "payload_too_large"
  | "service_unavailable";

const MOCK_ERROR_STATUS: Record<MockErrorCode, number> = {
  daily_limit: 429,
  too_many_sections: 400,
  unauthorized: 401,
  payload_too_large: 413,
  service_unavailable: 503,
  section_retry_limit: 429,
  claude_upstream_error: 502,
  claude_refused: 422,
  check_expired: 409,
  check_not_found: 404,
  auth_not_configured: 500,
};

function mockErrorParam(): MockErrorCode | null {
  const raw = new URLSearchParams(window.location.search).get("error")?.toLowerCase();
  return raw && raw in MOCK_ERROR_STATUS ? (raw as MockErrorCode) : null;
}

function mockApiError(code: MockErrorCode): CheckError {
  const body: Record<string, unknown> = { error: `(mock) ${code}`, code: code.toUpperCase() };
  if (code === "daily_limit") {
    body.remaining = 0;
    body.resetAt = nextKstMidnightIso();
  }
  return errorFromResponse(MOCK_ERROR_STATUS[code], body);
}

/** 다음 한국 시간 자정을 UTC ISO로 (서버의 resetAt과 같은 모양) */
function nextKstMidnightIso(): string {
  const KST_MS = 9 * 60 * 60 * 1000;
  const kstNow = new Date(Date.now() + KST_MS);
  const nextMidnightKst = Date.UTC(
    kstNow.getUTCFullYear(),
    kstNow.getUTCMonth(),
    kstNow.getUTCDate() + 1,
  );
  return new Date(nextMidnightKst - KST_MS).toISOString();
}

async function mockStartSession(
  file: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<{ session: CheckSession; quota: CheckQuota | null }> {
  await delay(500);
  const error = mockErrorParam();
  const atStart = new URLSearchParams(window.location.search).get("at") === "start";
  if (
    error === "daily_limit" ||
    error === "too_many_sections" ||
    (error === "auth_not_configured" && atStart)
  ) {
    throwApiError(mockApiError(error), "throw");
  }
  const before = await getCheckQuota();
  if (before && before.remaining <= 0) throwApiError(mockApiError("daily_limit"), "throw");
  const sections = buildMockSections();
  return {
    session: {
      checkId: `mock-${Date.now()}`,
      outline: sections.map(({ id, title }) => ({ id, title })),
      members: new Map(sections.map((s) => [s.id, []])),
      note: { fileName: file.name, format: noteFormatOf(file.name), paragraphs: [] },
      lecture: { fileName: lectureName, pages: toLecturePages(pages) },
      summaryFile: file,
    },
    // ?quota=n을 붙였을 때만 줄인다(붙이지 않은 평소 mock 시험은 횟수에 막히지 않게 3에 둔다).
    quota:
      before && mockQuotaSeed() !== null
        ? { remaining: before.remaining - 1, limit: before.limit }
        : before,
  };
}

async function mockCheckSection(session: CheckSession, sectionId: string): Promise<Issue[]> {
  // 응답을 기다리는 동안 503이 나도 "보낸 단원"이므로 보내는 순간 적는다.
  if ((mockFailCount.get(`${session.checkId}:service_unavailable`) ?? 0) === 0) {
    mockSentBefore503.add(`${session.checkId}:${sectionId}`);
  }
  await delay(1000 + Math.random() * 1000);
  const index = session.outline.findIndex((item) => item.id === sectionId);
  const section = buildMockSections().find((s) => s.id === sectionId);
  if (index === -1 || !section) throw new CheckError("other", "없는 단원이에요.");

  const params = new URLSearchParams(window.location.search);
  const fail = params.get("fail");

  const error = mockErrorParam();
  if (error === "unauthorized" && index === 0) {
    // 진행 화면이 안내를 먼저 보여 주므로 실제 checkSection처럼 바로 옮겨 가지 않는다.
    throwApiError(mockApiError(error), "throw");
  }
  if (
    error &&
    error !== "unauthorized" &&
    !(error === "auth_not_configured" && params.get("at") === "start") &&
    (fail !== null ? Number(fail) : 2) === index + 1
  ) {
    // 404·409는 업로드 화면으로 돌아가 다시 시작(새 checkId)한 검사가 성공하는지 보려고 탭에서 한 번만 낸다.
    const once = error === "check_expired" || error === "check_not_found";
    // 몇 번까지 실패할지: 413·422·429는 늘, 503은 검사 하나에 &times=N번(기본 1), 502는 2번, 404·409는 1번
    const limit =
      error === "service_unavailable"
        ? Number(params.get("times") ?? "1")
        : error === "claude_upstream_error"
          ? 2
          : once
            ? 1
            : Infinity;
    const key = once ? `tab:${error}` : `${session.checkId}:${error}`;
    const firedSoFar = mockFailCount.get(key) ?? 0;
    if (firedSoFar < limit) {
      mockFailCount.set(key, firedSoFar + 1);
      throwApiError(mockApiError(error), "throw");
    }
  }

  // 503을 한 번 낸 뒤(이어서 검사하기) 처음 보내는 단원은 &resume502=N번 502를 받는다.
  const resume502 = Number(params.get("resume502") ?? "0");
  if (
    error === "service_unavailable" &&
    resume502 > 0 &&
    (mockFailCount.get(`${session.checkId}:service_unavailable`) ?? 0) > 0 &&
    !mockSentBefore503.has(`${session.checkId}:${sectionId}`)
  ) {
    const key = `${session.checkId}:resume502:${sectionId}`;
    const firedSoFar = mockFailCount.get(key) ?? 0;
    if (firedSoFar < resume502) {
      mockFailCount.set(key, firedSoFar + 1);
      throwApiError(mockApiError("claude_upstream_error"), "throw");
    }
  }
  // 주소에 ?fail=2가 있으면 2번째 단원을 실패시킨다.
  //   &reason=timeout|network|500|429  오류 종류 (기본 500)
  //   &times=N                         N번 실패한 뒤 성공 (기본 1: 자동 재시도로 살아남는다)
  //   &always=1                        다시 검사해도 계속 실패
  const key = `${session.checkId}:${sectionId}`;
  const times = params.get("always") === "1" ? Infinity : Number(params.get("times") ?? "1");
  const failedSoFar = mockFailCount.get(key) ?? 0;
  if (fail !== null && Number(fail) === index + 1 && failedSoFar < times) {
    mockFailCount.set(key, failedSoFar + 1);
    const kind = MOCK_FAIL_REASONS[params.get("reason") ?? "500"] ?? "server";
    throw new CheckError(kind, "이 단원을 검사하지 못했어요. (mock 실패)");
  }
  return section.issues;
}

const mockFailCount = new Map<string, number>();
/** 503이 나기 전에 보낸 단원 (resume502 흉내에서 제외) */
const mockSentBefore503 = new Set<string>();

/**
 * 결과 화면 주소의 ?saveFail=1 → 첫 저장만 실패(다시 저장하기는 성공), ?saveFail=always → 늘 실패.
 * 실패 횟수는 탭 메모리에만 세므로 새로고침하면 다시 한 번 실패한다.
 */
function mockSaveShouldFail(): boolean {
  const raw = new URLSearchParams(window.location.search).get("saveFail");
  if (raw === null) return false;
  if (raw === "always") return true;
  const firedSoFar = mockFailCount.get("save") ?? 0;
  if (firedSoFar >= (Number(raw) || 1)) return false;
  mockFailCount.set("save", firedSoFar + 1);
  return true;
}

const MOCK_FAIL_REASONS: Record<string, CheckErrorKind> = {
  timeout: "timeout",
  network: "network",
  "500": "server",
  "429": "rateLimit",
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * mock Word용 예시 정리본 문단: 이슈의 문단 ID·글자를 그 자리에 두고, 사이는 빈 문단으로 채워 p001부터 잇는다.
 * (C의 함수는 정리본 전체 문단을 p001부터 순서대로 받아야 한다)
 */
function mockNoteParagraphs(issues: Issue[]): NoteParagraph[] {
  const byId = new Map<string, string>();
  for (const issue of issues) {
    if (/^p\d{3,}$/.test(issue.targetParagraphId)) {
      byId.set(issue.targetParagraphId, issue.targetText);
    }
  }
  const last = Math.max(1, ...[...byId.keys()].map((id) => Number(id.slice(1))));
  return Array.from({ length: last }, (_, k) => {
    const id = `p${String(k + 1).padStart(3, "0")}`;
    const fallback = k === 0 ? "[예시] mock Word 파일입니다. 실제 검사 결과가 아닙니다." : "";
    return { id, text: byId.get(id) ?? fallback };
  });
}
