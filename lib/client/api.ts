// 화면(B)에서 쓰는 클라이언트 쪽 함수 모음. 화면은 API를 직접 부르지 않고 이 파일의 함수만 쓴다.
// NEXT_PUBLIC_USE_MOCK=1이면 shared/mock-result.json으로 가짜 동작한다.

import type {
  CheckRequest,
  CheckResult,
  Issue,
  LecturePage,
  NoteFormat,
  NoteParagraph,
  SaveRequest,
} from "@/shared/types";
import { splitDocxParagraphs, splitTextParagraphs } from "@/shared/paragraphs";
import { hasSupabaseEnv, loginRedirectPath, safeNextPath } from "@/lib/auth";
import { createSupabaseBrowserClient } from "@/lib/auth/client";
import mockResult from "@/shared/mock-result.json";
import demoResult from "./demoResult.json";
// A의 extractPages(lib/client/extractPages.ts)가 나오면 이 한 줄만 바꾼다. 화면은 아래 re-export를 쓴다.
import { extractPages } from "./extractPages.mock";

export { extractPages };
export type { ExtractPagesResult } from "./extractPages.mock";

const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === "1";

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
  /** 로그인한 이메일. mock에서 실제 세션이 없으면 null */
  email: string | null;
  /** 실제 Supabase 세션이 있어 로그아웃할 수 있는지 (mock의 가짜 로그인은 false) */
  canLogout: boolean;
}

/**
 * 로그인한 사람의 표시용 정보. 로그인 여부 자체는 isLoggedIn()으로 확인하고,
 * 로그인했을 때 화면에 보여 줄 이메일을 여기서 받는다.
 */
export async function getLoginAccount(): Promise<LoginAccount> {
  if (!hasSupabaseEnv()) return { email: null, canLogout: false };
  try {
    const { data } = await createSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user;
    return user ? { email: user.email ?? null, canLogout: true } : { email: null, canLogout: false };
  } catch {
    return { email: null, canLogout: false };
  }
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

/**
 * 현재 주소(또는 returnTo)로 돌아오도록 로그인 화면으로 보낸다.
 * 여러 요청이 한꺼번에 401을 받아도 한 번만 옮겨 간다.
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
/** 한 번에 검사할 수 있는 목차 수 */
export const MAX_SECTIONS = 30;

export interface CheckQuota {
  remaining: number;
  limit: number;
}

/** 검사 시작 전에 띄우는 제한 안내 */
export type QuotaNoticeKind = "dailyLimit" | "tooManySections";

/**
 * 오늘 남은 검사 횟수.
 * 서버가 알려 주는 방법이 정해지기 전이라 실제 모드는 null(자리를 숨긴다).
 * mock은 주소의 ?quota=n (0~limit, 기본 3)을 쓴다.
 */
export async function getCheckQuota(): Promise<CheckQuota | null> {
  if (!USE_MOCK) return null;
  const raw = new URLSearchParams(window.location.search).get("quota");
  const n = raw === null ? 3 : Number(raw);
  const remaining = Number.isInteger(n) ? Math.min(Math.max(n, 0), DAILY_CHECK_LIMIT) : 3;
  return { remaining, limit: DAILY_CHECK_LIMIT };
}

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

/** 잠깐 뒤 다시 하면 될 수도 있는 오류인지 (자동 재시도 대상) */
export function isRetryable(kind: CheckErrorKind): boolean {
  return kind === "timeout" || kind === "network" || kind === "server";
}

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

/**
 * 밖(서버 또는 A의 목차 나누기)에서 나눠 준 단원.
 * 단원에 속한 문단 ID 목록이 있어야 note.paragraphs를 고를 수 있다. 모양은 A와 합의해 맞춘다.
 */
export interface ProvidedSection {
  id: string;
  title: string;
  paragraphIds: string[];
}

const SECTION_ID = /^s\d{2,}$/;

/**
 * 나눠 준 단원(provided)이 쓸 만하면 그대로, 아니면 정리본 전체를 단원 하나(s01, 제목은 파일 이름)로 둔다.
 * 화면은 startCheck가 돌려준 sections만 보므로, 단원을 나누는 곳이 생겨도 화면은 고치지 않는다.
 */
function resolveSections(
  provided: ProvidedSection[] | null | undefined,
  paragraphs: NoteParagraph[],
  fileName: string,
): { outline: OutlineItem[]; members: Map<string, NoteParagraph[]> } {
  const byId = new Map(paragraphs.map((p) => [p.id, p]));
  if (provided && provided.length > 0) {
    const ids = new Set<string>();
    const valid = provided.every((s) => {
      if (!SECTION_ID.test(s.id) || ids.has(s.id) || !s.title?.trim()) return false;
      ids.add(s.id);
      return Array.isArray(s.paragraphIds) && s.paragraphIds.every((id) => byId.has(id));
    });
    if (valid) {
      return {
        outline: provided.map((s) => ({ id: s.id, title: s.title.trim() })),
        members: new Map(
          provided.map((s) => [s.id, s.paragraphIds.map((id) => byId.get(id)!)]),
        ),
      };
    }
  }
  const id = sectionIdAt(0);
  return {
    outline: [{ id, title: baseName(fileName) }],
    members: new Map([[id, paragraphs]]),
  };
}

/**
 * 목차 나누기는 아직 합의 전이라(docs/plans/sections.md) 나눠 주는 곳이 없다.
 * A가 넣으면 여기서 받아 온다. null이면 정리본 전체를 단원 하나로 검사한다.
 */
async function fetchProvidedSections(): Promise<ProvidedSection[] | null> {
  return null;
}

// ---------------------------------------------------------------------------
// 검사 한 번의 정보 (이 탭의 메모리에만 둔다. 원본 파일은 서버·저장소에 보내지 않는다)
// ---------------------------------------------------------------------------

interface CheckSession {
  checkId: string;
  outline: OutlineItem[];
  /** 단원 id → 그 단원의 문단 (빈 문단 포함, 보낼 때 뺀다) */
  members: Map<string, NoteParagraph[]>;
  note: { fileName: string; format: NoteFormat; paragraphs: NoteParagraph[] };
  lecture: { fileName: string; pages: LecturePage[] };
  /** docx 정리본 원본. Word 메모를 여기에 단다. PDF/TXT는 null (문단으로 새 docx를 만든다) */
  docx: ArrayBuffer | null;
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
  const session = USE_MOCK
    ? await mockStartSession(summaryFile, pages, lectureName)
    : await realStartSession(summaryFile, pages, lectureName);
  current = session;
  return {
    checkId: session.checkId,
    sections: session.outline.map((s) => ({ sectionId: s.id, title: s.title })),
  };
}

async function realStartSession(
  file: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<CheckSession> {
  const format = noteFormatOf(file.name);
  const { paragraphs, docx } = await readNote(file, format);
  if (!paragraphs.some((p) => p.text.trim() !== "")) {
    throw new CheckError(
      "other",
      "정리본에서 글자를 찾지 못했어요. 글자가 들어 있는 파일로 올려 주시겠어요?",
    );
  }
  const { outline, members } = resolveSections(
    await fetchProvidedSections(),
    paragraphs,
    file.name,
  );
  return {
    checkId: newCheckId(),
    outline,
    members,
    note: { fileName: file.name, format, paragraphs },
    lecture: { fileName: lectureName, pages: toLecturePages(pages) },
    docx,
  };
}

/** 정리본 → 문단 (shared/ 공통 함수). docx는 원본 바이트도 돌려준다. */
async function readNote(
  file: File,
  format: NoteFormat,
): Promise<{ paragraphs: NoteParagraph[]; docx: ArrayBuffer | null }> {
  try {
    if (format === "docx") {
      const buf = await file.arrayBuffer();
      const paragraphs = await splitDocxParagraphs(buf);
      return { paragraphs: paragraphs.map(({ id, text }) => ({ id, text })), docx: buf };
    }
    let text: string;
    if (format === "txt") {
      text = await file.text();
    } else {
      const result = await extractPages(file);
      if (result.isScanned) {
        throw new CheckError(
          "other",
          "이 정리본 PDF에서는 글자를 찾지 못했어요. 글자를 선택할 수 있는 PDF나 Word로 올려 주시겠어요?",
        );
      }
      // 쪽 경계는 빈 줄로 이어 문단 경계로 본다.
      text = result.pages.map((p) => p.text).join("\n\n");
    }
    return {
      paragraphs: splitTextParagraphs(text).map(({ id, text }) => ({ id, text })),
      docx: null,
    };
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError(
      "other",
      "정리본을 읽어 오지 못했어요. 다른 파일로 한 번 더 올려 주시겠어요?",
    );
  }
}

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

/** c-20261210-3f9a1c2b */
function newCheckId(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const rand = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `c-${ymd}-${rand}`;
}

/** 단원 하나를 검사해 이슈 목록을 받는다. 전체 단원 목록(outline)은 여기서 붙인다. */
export async function checkSection(checkId: string, sectionId: string): Promise<Issue[]> {
  const session = sessionFor(checkId);
  const section = session.outline.find((s) => s.id === sectionId);
  if (!section) throw new CheckError("other", "목록에 없는 단원이에요.");

  if (USE_MOCK) return mockCheckSection(session, sectionId);

  const body: CheckRequest = {
    checkId,
    section: { ...section },
    // 호출마다 같은 내용이어야 한다(프롬프트 캐싱). 복사해서 보낸다.
    outline: session.outline.map((s) => ({ ...s })),
    note: {
      fileName: session.note.fileName,
      format: session.note.format,
      paragraphs: (session.members.get(sectionId) ?? []).filter((p) => p.text.trim() !== ""),
    },
    lecture: session.lecture,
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

/** 이슈 하나가 맞았는지 평가한다. 계약상 서버 값은 up/down이다. */
export async function rateIssue(checkId: string, issueId: string, rating: Rating): Promise<void> {
  if (USE_MOCK) return delay(300);
  await postJson("/api/rating", {
    checkId,
    issueId,
    rating: rating === "correct" ? "up" : "down",
  });
}

/**
 * Word에 넣을 이슈 ID: 전체 이슈 중 "틀린 지적"으로 표시한 것만 뺀 나머지.
 * 저장(acceptedIssueIds)과 Word 메모에 같은 값을 쓴다.
 */
export function acceptedIssueIds(issues: Issue[], ratings: Record<string, Rating>): string[] {
  return issues.filter((i) => ratings[i.id] !== "wrong").map((i) => i.id);
}

/** 합친 검사 결과와 받아들인 이슈를 저장한다. */
export async function saveCheck(
  checkId: string,
  issues: Issue[],
  accepted: string[],
): Promise<void> {
  if (USE_MOCK) return delay(300);
  const body: SaveRequest = { checkId, issues, acceptedIssueIds: accepted };
  // Word를 받는 중이므로 로그인 화면으로 옮겨 가지 않고 오류만 던진다.
  await postJson("/api/save", body, { on401: "throw" });
}

/** 이 탭에 원본 정리본이 남아 있어 Word를 만들 수 있는지 (새로고침하면 사라진다) */
export function canExportWord(checkId: string): boolean {
  if (USE_MOCK) return true;
  return current !== null && current.checkId === checkId;
}

export interface WordExport {
  blob: Blob;
  fileName: string;
  /** 문단 위치를 찾지 못해 첫 문단 메모에 모은 이슈 수 */
  notFoundCount: number;
}

/**
 * 메모가 달린 Word 파일을 만든다(브라우저에서, C의 lib/export).
 * docx는 원본에 메모만 달고, PDF/TXT는 정리본 문단으로 새 docx를 만들어 메모를 단다.
 */
export async function exportWord(checkId: string, issues: Issue[]): Promise<WordExport> {
  if (USE_MOCK) {
    await delay(800);
    return {
      blob: base64ToBlob(MOCK_DOCX_BASE64, DOCX_MIME),
      fileName: "예시_메모.docx",
      notFoundCount: 0,
    };
  }
  if (!canExportWord(checkId)) {
    throw new CheckError(
      "other",
      "원본 정리본이 이 탭에 남아 있지 않아요. 파일을 다시 올려 검사하면 Word를 받을 수 있어요.",
    );
  }
  const session = current!;
  // jszip이 커서 누를 때만 불러온다.
  const { annotateDocxWithReport, buildAnnotatedDocxWithReport } = await import("@/lib/export");
  try {
    const { blob, report } = session.docx
      ? await annotateDocxWithReport(session.docx, issues)
      : await buildAnnotatedDocxWithReport(session.note.paragraphs, issues);
    return {
      blob,
      fileName: `${baseName(session.note.fileName)}_메모.docx`,
      notFoundCount: report.notFound.length,
    };
  } catch {
    throw new CheckError("other", "Word 파일을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  }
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
/** /api/check는 강의록 전체를 보내 Claude가 읽으므로 더 기다린다. */
const CHECK_TIMEOUT_MS = 150_000;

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
const RATINGS_KEY = "based-model:ratings";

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

/** 이슈별 평가. 새로고침해도 "틀린 지적" 표시가 남도록 검사별로 둔다. */
export function loadRatings(checkId: string): Record<string, Rating> {
  const saved = readStorage<{ checkId: string; ratings: Record<string, Rating> }>(RATINGS_KEY);
  return saved && saved.checkId === checkId && saved.ratings ? saved.ratings : {};
}

export function saveRatings(checkId: string, ratings: Record<string, Rating>): boolean {
  return writeStorage(RATINGS_KEY, { checkId, ratings });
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

async function mockStartSession(
  file: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<CheckSession> {
  await delay(500);
  const sections = buildMockSections();
  return {
    checkId: `mock-${Date.now()}`,
    outline: sections.map(({ id, title }) => ({ id, title })),
    members: new Map(sections.map((s) => [s.id, []])),
    note: { fileName: file.name, format: noteFormatOf(file.name), paragraphs: [] },
    lecture: { fileName: lectureName, pages: toLecturePages(pages) },
    docx: null,
  };
}

async function mockCheckSection(session: CheckSession, sectionId: string): Promise<Issue[]> {
  await delay(1000 + Math.random() * 1000);
  const index = session.outline.findIndex((item) => item.id === sectionId);
  const section = buildMockSections().find((s) => s.id === sectionId);
  if (index === -1 || !section) throw new CheckError("other", "없는 단원이에요.");

  // 주소에 ?fail=2가 있으면 2번째 단원을 실패시킨다.
  //   &reason=timeout|network|500|429  오류 종류 (기본 500)
  //   &times=N                         N번 실패한 뒤 성공 (기본 1: 자동 재시도로 살아남는다)
  //   &always=1                        다시 검사해도 계속 실패
  const params = new URLSearchParams(window.location.search);
  const fail = params.get("fail");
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
