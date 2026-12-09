// 화면(B)에서 쓰는 클라이언트 쪽 함수 모음.
// NEXT_PUBLIC_USE_MOCK=1이면 shared/mock-result.json으로 가짜 동작한다.

import type { Issue } from "@/shared/types";
import mockResult from "@/shared/mock-result.json";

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
const LOGIN_PATH = "/login?next=/check";

/** "검사 시작" 버튼이 보낼 주소. 로그인했으면 /check, 아니면 로그인 화면. */
export function getStartHref(): string {
  return isLoggedIn() ? "/check" : LOGIN_PATH;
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

// ---------------------------------------------------------------------------
// 공개 함수
// ---------------------------------------------------------------------------

/** 검사를 시작하고 단원 목록을 받는다. */
export async function startCheck(
  summaryFile: File,
  pages: ExtractedPage[],
  lectureName: string,
): Promise<StartCheckResult> {
  if (USE_MOCK) return mockStartCheck();
  // 정리본을 단원·문단으로 나누는 공통 함수(A 담당, shared/)가 나오면 연결한다.
  void summaryFile;
  void pages;
  void lectureName;
  throw notReady("검사 시작");
}

/** 단원 하나를 검사해 이슈 목록을 받는다. */
export async function checkSection(
  checkId: string,
  sectionId: string,
): Promise<Issue[]> {
  if (USE_MOCK) return mockCheckSection(sectionId);
  // POST /api/check는 단원 문단·강의록 텍스트가 필요하다. startCheck 연결 때 함께 만든다.
  void checkId;
  throw notReady("단원 검사");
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

async function postJson(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `요청이 실패했어요 (${res.status})`;
    throw new Error(message);
  }
  return data;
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
    info: { sectionId: `s${String(index + 1).padStart(2, "0")}`, title },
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

async function mockCheckSection(sectionId: string): Promise<Issue[]> {
  await delay(1000 + Math.random() * 1000);
  const sections = buildMockSections();
  const index = sections.findIndex((s) => s.info.sectionId === sectionId);
  if (index === -1) throw new Error("없는 단원이에요.");

  // 주소에 ?fail=2가 있으면 2번째 단원을 실패시킨다.
  const fail = new URLSearchParams(window.location.search).get("fail");
  if (fail !== null && Number(fail) === index + 1) {
    throw new Error("이 단원을 검사하지 못했어요. (mock 실패)");
  }
  return sections[index].issues;
}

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
