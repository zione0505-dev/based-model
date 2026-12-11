"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileSearch } from "lucide-react";
import AlertBanner from "@/components/AlertBanner";
import AppShell from "@/components/AppShell";
import FileDropZone from "@/components/FileDropZone";
import Spinner from "@/components/Spinner";
import { QuotaNotice, useCheckQuota } from "@/components/QuotaNotice";
import CheckProgress, {
  AUTH_EXPIRED_MSG,
  type SectionState,
} from "@/components/CheckProgress";
import {
  checkSection,
  clearLecture as clearSavedLecture,
  errorKindOf,
  extractPages,
  getResetMarker,
  goToLogin,
  isLoggedIn,
  isRetryable,
  loadLecture,
  resetCheckSession,
  saveCheckResult,
  saveLecture,
  startCheck,
  CheckError,
  CHECK_NOT_FOUND_MSG,
  NOT_CONFIGURED_MSG,
  SERVICE_UNAVAILABLE_MSG,
  canRetryManually,
  type SavedLecture,
  type SectionInfo,
} from "@/lib/client/api";
import type { CheckResult, Issue } from "@/shared/types";

const SUMMARY_EXTS = [".docx", ".pdf", ".txt"];
const LECTURE_EXTS = [".pdf"];
// 원본 파일은 서버로 보내지 않고 브라우저에서 글자만 뽑으므로 넉넉하게 둔다.
const SUMMARY_MAX_MB = 20;
const SUMMARY_MAX_BYTES = SUMMARY_MAX_MB * 1024 * 1024;
/** 첫 단원 다음부터 동시에 검사할 단원 수 */
const CONCURRENCY = 2;
/** 시간 초과·네트워크·서버 오류일 때 자동으로 다시 시도하는 횟수 (계약: 1번까지만) */
const AUTO_RETRIES = 1;
/** 이어서 하기의 첫 단원도 503이면 이 시간 동안 버튼을 막는다. */
const RESUME_COOLDOWN_MS = 60_000;
/** 401 안내를 읽을 시간을 두고 로그인 화면으로 옮겨 간다. */
const LOGIN_REDIRECT_DELAY_MS = 2500;

// 무슨 일 + 왜 + 어떻게. 사용자 탓이 아니라 서비스가 받을 수 있는 범위를 알려 주는 투로 쓴다.
const MSG = {
  summaryFormat:
    "이 정리본은 읽을 수 없는 형식이에요. Word·PDF·TXT로 저장한 정리본을 올려 주세요.",
  lectureFormat: "강의록은 PDF만 읽을 수 있어요. PDF로 저장한 강의록을 올려 주세요.",
  tooBig: `정리본이 ${SUMMARY_MAX_MB}MB보다 커서 검사할 수 없어요. 그림을 빼거나 나눠서 저장한 정리본을 올려 주세요.`,
  scanned:
    "이 강의록은 글자를 읽을 수 없는 스캔본이에요. 글자가 선택되는 PDF로 올려 주세요.",
  lectureOther: "이 강의록을 읽어 오지 못했어요. 다른 강의록 PDF로 다시 올려 주세요.",
  startFailed: "검사를 시작하지 못했어요. 잠시 뒤 검사 시작하기를 다시 눌러 주세요.",
};

// 강의록은 읽은 글자만 들고 있는다. (File이 아니어야 새로고침 뒤에도 복원할 수 있다)
type LectureState =
  | { kind: "idle" }
  | { kind: "reading"; fileName: string; done: number; total: number | null }
  | { kind: "ready"; lecture: SavedLecture }
  | { kind: "error"; fileName: string; message: string };

type StartState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "error"; message: string };

interface Run {
  checkId: string;
  sections: SectionInfo[];
}

function hasExt(file: File, exts: string[]): boolean {
  const name = file.name.toLowerCase();
  return exts.some((ext) => name.endsWith(ext));
}

/**
 * 단원 순서대로 이슈를 합쳐 결과 하나로 만든다.
 * sourcePage + concept가 같은 이슈는 중복으로 보고 처음 것만 남긴 뒤 summary를 다시 센다.
 */
function mergeResult(run: Run, issuesBySection: Map<string, Issue[]>): CheckResult {
  const seen = new Set<string>();
  const issues = run.sections
    .flatMap((s) => issuesBySection.get(s.sectionId) ?? [])
    .filter((issue) => {
      const key = `${issue.sourcePage}\u0000${issue.concept.trim()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const summary = { essential: 0, supplement: 0, optional: 0 };
  for (const issue of issues) summary[issue.category]++;
  return { checkId: run.checkId, status: "done", summary, issues };
}

export default function CheckPage() {
  const router = useRouter();
  const [summaryFile, setSummaryFile] = useState<File | null>(null);
  const [summaryName, setSummaryName] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [lecture, setLecture] = useState<LectureState>({ kind: "idle" });
  const [start, setStart] = useState<StartState>({ kind: "idle" });
  // 강의록을 읽는 도중 다른 파일을 고르면 앞 결과를 버리기 위한 번호
  const readSeq = useRef(0);

  // 진행 화면
  const [run, setRun] = useState<Run | null>(null);
  const [states, setStates] = useState<Record<string, SectionState>>({});
  const issuesRef = useRef(new Map<string, Issue[]>());
  // 한 번이라도 서버로 보낸 단원 (이어서 검사하기에서 자동 재시도할지 정할 때 쓴다)
  const sentRef = useRef(new Set<string>());
  // 업로드 화면으로 돌아가면 번호를 올려, 늦게 도착한 응답을 버린다.
  const runSeq = useRef(0);
  const finishedRef = useRef(false);
  // 로그인이 끝나(401) 검사를 멈췄는지
  const [authExpired, setAuthExpired] = useState(false);
  const loginTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 서비스를 쓸 수 없어(503) 모든 전송·재시도를 멈췄는지
  const [serviceDown, setServiceDown] = useState(false);
  // "이어서 검사하기"의 첫 단원을 보내 확인하는 중인지, 언제까지 버튼을 막을지
  const [resuming, setResuming] = useState(false);
  const [resumeBlockedUntil, setResumeBlockedUntil] = useState<number | null>(null);
  // 이 checkId를 더 쓸 수 없어(404·409) 모두 멈췄는지
  /** 404·409로 이 checkId를 더 쓸 수 없을 때의 안내 문구 (null = 아님) */
  const [checkGone, setCheckGone] = useState<string | null>(null);
  // 서버 설정 문제(500 auth_not_configured)로 모두 멈췄는지. 재시도·이어서 검사 없음.
  const [notConfigured, setNotConfigured] = useState(false);
  // 오늘 남은 검사 횟수 · 제한 안내 (검사 시작 응답·오류로 갱신)
  const { quota, notice: quotaNotice, setQuota, setNotice } = useCheckQuota();

  useEffect(() => {
    return () => {
      if (loginTimer.current) clearTimeout(loginTimer.current);
    };
  }, []);

  /** 안내를 먼저 보여 준 뒤, 지금 주소를 기억하고 로그인 화면으로 보낸다. */
  function scheduleLogin() {
    if (loginTimer.current) return;
    loginTimer.current = setTimeout(() => goToLogin(), LOGIN_REDIRECT_DELAY_MS);
  }

  /** 검사 중 401: 남은 단원 검사를 멈추고 안내한 뒤 로그인 화면으로 간다. */
  function handleAuthExpired() {
    // 번호를 올려 함께 돌던 요청의 응답(또 다른 401 포함)을 모두 버린다.
    runSeq.current++;
    setAuthExpired(true);
    // 돌던 단원은 끝난 것이 아니므로 대기로 되돌린다. (진행 막대는 끝난 수만 센다)
    setStates((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, st]) => [
          id,
          st.kind === "running" ? ({ kind: "waiting" } as SectionState) : st,
        ]),
      ),
    );
    scheduleLogin();
  }

  /**
   * 503 service_unavailable: 다시 보내도 성공하지 않는다.
   * 진행 중인 전송의 응답과 남은 단원 전송, 재시도를 모두 버리고 안내만 남긴다.
   */
  function handleServiceDown() {
    runSeq.current++;
    setServiceDown(true);
    // 보내지 않은 단원(대기)과 응답을 버린 단원(검사 중)은 "중단"으로 바꾼다.
    setStates((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, st]) => [
          id,
          st.kind === "waiting" || st.kind === "running"
            ? ({ kind: "stopped" } as SectionState)
            : st,
        ]),
      ),
    );
  }

  /**
   * 404 check_not_found · 409 check_expired · 400 invalid_check_id: 이 checkId로는 어느 단원도 검사할 수 없다.
   * 계약대로 검사를 처음부터 다시 시작해야 하므로, 남은 전송을 모두 멈추고 안내와 "업로드 화면으로 돌아가기"를 보여 준다.
   * 재시도하지 않는다. 다시 시작은 하루 횟수를 1 쓰므로 사용자가 업로드 화면에서 직접 누른다.
   */
  function handleCheckGone(message: string) {
    runSeq.current++;
    setCheckGone(message);
    setServiceDown(false);
    setResuming(false);
    setStates((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, st]) => [
          id,
          st.kind === "waiting" || st.kind === "running"
            ? ({ kind: "stopped" } as SectionState)
            : st,
        ]),
      ),
    );
  }

  /**
   * 500 auth_not_configured: 서버 설정 문제라 어느 단원도 다시 보내도 같다(계약 #15, 재시도 없음).
   * 남은 전송을 모두 멈추고 안내만 남긴다. 다시 검사·이어서 검사 버튼은 숨긴다.
   */
  function handleNotConfigured() {
    runSeq.current++;
    setNotConfigured(true);
    setServiceDown(false);
    setResuming(false);
    setStates((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, st]) => [
          id,
          st.kind === "waiting" || st.kind === "running"
            ? ({ kind: "stopped" } as SectionState)
            : st,
        ]),
      ),
    );
  }

  // 업로드 화면으로 다시 와도(뒤로 가기·새로고침) 이미 읽은 강의록 글자를 되살린다.
  useEffect(() => {
    const saved = loadLecture();
    if (saved) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 브라우저 저장값을 처음 한 번 읽는다.
      setLecture((current) =>
        current.kind === "idle" ? { kind: "ready", lecture: saved } : current,
      );
    }
  }, []);

  /**
   * 업로드 칸이 빈 처음 상태로: 진행 상태·결과·checkId·읽어 둔 강의록 글자·오류를 모두 비운다.
   * 브라우저에 남은 이전 검사 정보(api.ts)는 resetAll이 지운다. 오늘 남은 횟수와 "횟수 소진" 안내는 남긴다.
   */
  function clearScreen() {
    // 늦게 도착하는 검사 응답·강의록 읽기 결과를 모두 버린다.
    runSeq.current++;
    readSeq.current++;
    if (loginTimer.current) {
      clearTimeout(loginTimer.current);
      loginTimer.current = null;
    }
    issuesRef.current = new Map();
    sentRef.current = new Set();
    finishedRef.current = false;
    setRun(null);
    setStates({});
    setStart({ kind: "idle" });
    setAuthExpired(false);
    setServiceDown(false);
    setResuming(false);
    setResumeBlockedUntil(null);
    setCheckGone(null);
    setNotConfigured(false);
    setSummaryFile(null);
    setSummaryName(null);
    setSummaryError(null);
    setLecture({ kind: "idle" });
    setNotice((prev) => (prev?.kind === "tooManySections" ? null : prev));
  }

  /** "정리본·강의록 다시 올리기": 이전 검사 정보를 지우고 처음 상태로 (결과 화면 "다른 정리본 검사하기"와 같은 초기화) */
  function resetAll() {
    resetCheckSession();
    seenResetMarker.current = getResetMarker();
    clearScreen();
  }

  // 다른 화면에서 초기화했으면(결과 화면 "다른 정리본 검사하기") 남아 있던 이 화면도 비운다.
  // router가 보존해 둔 화면이 다시 보일 때(effect가 다시 돈다)와 뒤로 가기 캐시(pageshow)에서 확인한다.
  const seenResetMarker = useRef<string | null | undefined>(undefined);
  const onResetElsewhere = useEffectEvent(() => clearScreen());
  useEffect(() => {
    function sync() {
      const marker = getResetMarker();
      if (seenResetMarker.current === undefined) {
        seenResetMarker.current = marker;
        return;
      }
      if (marker !== seenResetMarker.current) {
        seenResetMarker.current = marker;
        onResetElsewhere();
      }
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) sync();
    }
    sync();
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  /** 정리본을 바꾸면 "단원이 너무 많아요" 안내는 앞 정리본 이야기라 지운다. */
  function clearSectionsNotice() {
    if (quotaNotice?.kind === "tooManySections") setNotice(null);
  }

  function handleSummary(file: File) {
    setStart({ kind: "idle" });
    clearSectionsNotice();
    setSummaryName(file.name);
    if (!hasExt(file, SUMMARY_EXTS)) {
      setSummaryFile(null);
      setSummaryError(MSG.summaryFormat);
      return;
    }
    if (file.size > SUMMARY_MAX_BYTES) {
      setSummaryFile(null);
      setSummaryError(MSG.tooBig);
      return;
    }
    setSummaryFile(file);
    setSummaryError(null);
  }

  function clearSummary() {
    setStart({ kind: "idle" });
    clearSectionsNotice();
    setSummaryFile(null);
    setSummaryName(null);
    setSummaryError(null);
  }

  function clearLecture() {
    setStart({ kind: "idle" });
    // 읽는 중이던 결과가 나중에 도착해도 버리도록 번호를 올린다.
    readSeq.current++;
    setLecture({ kind: "idle" });
    clearSavedLecture();
  }

  async function handleLecture(file: File) {
    setStart({ kind: "idle" });
    const seq = ++readSeq.current;
    clearSavedLecture();
    if (!hasExt(file, LECTURE_EXTS)) {
      setLecture({ kind: "error", fileName: file.name, message: MSG.lectureFormat });
      return;
    }
    setLecture({ kind: "reading", fileName: file.name, done: 0, total: null });
    try {
      const result = await extractPages(file, (done, total) => {
        if (seq === readSeq.current) {
          setLecture({ kind: "reading", fileName: file.name, done, total });
        }
      });
      if (seq !== readSeq.current) return;
      if (result.isScanned) {
        setLecture({ kind: "error", fileName: file.name, message: MSG.scanned });
        return;
      }
      const saved: SavedLecture = {
        fileName: file.name,
        pages: result.pages,
        numPages: result.numPages,
        totalChars: result.totalChars,
      };
      // 저장이 안 돼도(용량 초과) 이번 화면에서는 그대로 쓸 수 있다.
      saveLecture(saved);
      setLecture({ kind: "ready", lecture: saved });
    } catch (error) {
      // 암호 걸린 PDF·손상된 파일 등은 api.ts가 고른 안내(CheckError)를, 그 밖은 기본 안내를 보여 준다.
      if (seq !== readSeq.current) return;
      const message = error instanceof CheckError ? error.message : MSG.lectureOther;
      setLecture({ kind: "error", fileName: file.name, message });
    }
  }

  /**
   * 단원 하나를 검사한다. retries만큼 잠깐 뒤 다시 하면 될 오류는 조용히 다시 시도한다.
   * 어떻게 끝났는지 돌려준다 (stale = 그사이 검사가 멈추거나 바뀌어 결과를 버림).
   */
  async function checkOne(
    target: Run,
    sectionId: string,
    seq: number,
    retries: number,
  ): Promise<
    | "done"
    | "failed"
    | "blocked"
    | "unavailable"
    | "unauthorized"
    | "checkGone"
    | "notConfigured"
    | "stale"
  > {
    setStates((prev) => ({ ...prev, [sectionId]: { kind: "running" } }));
    for (let attempt = 0; ; attempt++) {
      try {
        sentRef.current.add(sectionId);
        const issues = await checkSection(target.checkId, sectionId);
        if (seq !== runSeq.current) return "stale";
        issuesRef.current.set(sectionId, issues);
        setStates((prev) => ({ ...prev, [sectionId]: { kind: "done" } }));
        return "done";
      } catch (error) {
        if (seq !== runSeq.current) return "stale";
        const kind = errorKindOf(error);
        if (kind === "unauthorized") {
          handleAuthExpired();
          return "unauthorized";
        }
        if (kind === "unavailable") {
          handleServiceDown();
          return "unavailable";
        }
        if (kind === "notConfigured") {
          handleNotConfigured();
          return "notConfigured";
        }
        if (kind === "checkGone") {
          handleCheckGone(error instanceof Error ? error.message : CHECK_NOT_FOUND_MSG);
          return "checkGone";
        }
        // 429 section_retry_limit: 이 단원은 더 보내지 않는다. 다른 단원은 계속 간다.
        if (kind === "retryLimit") {
          setStates((prev) => ({ ...prev, [sectionId]: { kind: "blocked" } }));
          return "blocked";
        }
        if (attempt < retries && isRetryable(kind)) continue;
        setStates((prev) => ({ ...prev, [sectionId]: { kind: "failed", errorKind: kind } }));
        return "failed";
      }
    }
  }

  /** 첫 단원은 혼자 보내고(서버가 강의록 캐시를 먼저 만들게), 끝나면 나머지를 동시에 보낸다. */
  async function runAll(target: Run, seq: number) {
    const [first, ...rest] = target.sections.map((s) => s.sectionId);
    if (first === undefined) return;
    await checkOne(target, first, seq, AUTO_RETRIES);
    await runQueue(target, rest, seq, AUTO_RETRIES);
  }

  /**
   * 남은 단원을 CONCURRENCY개씩 동시에 검사한다. 번호(seq)가 바뀌면 새로 보내지 않는다.
   * retries는 숫자 또는 단원별로 정하는 함수 (보내는 순간에 정한다).
   */
  async function runQueue(
    target: Run,
    sectionIds: string[],
    seq: number,
    retries: number | ((sectionId: string) => number),
  ) {
    const queue = [...sectionIds];
    async function worker() {
      while (queue.length > 0 && seq === runSeq.current) {
        const sectionId = queue.shift()!;
        await checkOne(
          target,
          sectionId,
          seq,
          typeof retries === "number" ? retries : retries(sectionId),
        );
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  async function handleStart() {
    if (!summaryFile || lecture.kind !== "ready") return;
    setStart({ kind: "starting" });
    const seq = ++runSeq.current;
    if (!(await isLoggedIn())) {
      // 전체 페이지로 연다(router 이동은 이전 로그인 폼 단계가 남는다).
      if (seq === runSeq.current) goToLogin("/check");
      return;
    }
    try {
      const result = await startCheck(
        summaryFile,
        lecture.lecture.pages,
        lecture.lecture.fileName,
      );
      if (seq !== runSeq.current) return;
      const next: Run = { checkId: result.checkId, sections: result.sections };
      issuesRef.current = new Map();
      sentRef.current = new Set();
      finishedRef.current = false;
      setQuota(result.quota);
      setNotice(null);
      setAuthExpired(false);
      setServiceDown(false);
      setResuming(false);
      setResumeBlockedUntil(null);
      setCheckGone(null);
    setNotConfigured(false);
      setStates(
        Object.fromEntries(
          result.sections.map((s) => [s.sectionId, { kind: "waiting" } as SectionState]),
        ),
      );
      setRun(next);
      setStart({ kind: "idle" });
      void runAll(next, seq);
    } catch (error) {
      if (seq !== runSeq.current) return;
      if (errorKindOf(error) === "unauthorized") {
        setStart({ kind: "error", message: AUTH_EXPIRED_MSG });
        scheduleLogin();
        return;
      }
      if (error instanceof CheckError && error.kind === "dailyLimit") {
        setStart({ kind: "idle" });
        setQuota(quota ? { remaining: 0, limit: quota.limit } : null);
        setNotice({ kind: "dailyLimit", resetAt: error.resetAt });
        return;
      }
      if (error instanceof CheckError && error.kind === "tooManySections") {
        setStart({ kind: "idle" });
        setNotice({ kind: "tooManySections" });
        return;
      }
      if (errorKindOf(error) === "unavailable") {
        setStart({ kind: "error", message: SERVICE_UNAVAILABLE_MSG });
        return;
      }
      if (errorKindOf(error) === "notConfigured") {
        setStart({ kind: "error", message: NOT_CONFIGURED_MSG });
        return;
      }
      setStart({
        kind: "error",
        message: error instanceof CheckError ? error.message : MSG.startFailed,
      });
    }
  }

  /**
   * 503으로 멈춘 뒤 "이어서 검사하기": 같은 checkId로 멈춘 단원부터 이어서 보낸다.
   * 검사를 새로 시작하지 않으므로 오늘 횟수는 더 줄지 않는다.
   * 먼저 1개만 보내 서비스가 돌아왔는지 보고, 503이 아니면 나머지를 원래대로(CONCURRENCY개씩) 보낸다.
   * 그 1개도 503이면 다시 모두 멈추고 1분 동안 버튼을 막는다.
   * 다시 보내도 안 되는 단원(너무 긴 단원·검사 불가)은 그대로 둔다.
   * 아직 한 번도 보내지 않은 단원은 일시 오류(시간 초과·네트워크·5xx·502)면 자동으로 1번 다시 보낸다.
   * 이미 보낸 적 있는 단원은 단원마다 호출 횟수(재시도 포함 3번)가 정해져 있어 한 번씩만 보낸다.
   * 503은 checkOne이 재시도 없이 바로 모두 멈춘다.
   */
  async function handleResume() {
    if (!run || authExpired || !serviceDown || resuming) return;
    if (resumeBlockedUntil !== null && Date.now() < resumeBlockedUntil) return;
    const [first, ...rest] = run.sections
      .map((s) => s.sectionId)
      .filter((id) => {
        const st = states[id];
        return (
          st === undefined ||
          st.kind === "stopped" ||
          st.kind === "waiting" ||
          (st.kind === "failed" && canRetryManually(st.errorKind))
        );
      });
    if (first === undefined) {
      setServiceDown(false);
      return;
    }
    const seq = ++runSeq.current;
    setResuming(true);
    const retriesFor = (id: string) => (sentRef.current.has(id) ? 0 : AUTO_RETRIES);
    const outcome = await checkOne(run, first, seq, retriesFor(first));
    if (outcome === "unavailable") {
      // handleServiceDown이 이미 모두 멈췄다. 연달아 누르지 못하게 1분 막는다.
      setResuming(false);
      setResumeBlockedUntil(Date.now() + RESUME_COOLDOWN_MS);
      return;
    }
    if (seq !== runSeq.current) return; // 401·정리본·강의록 다시 올리기 등으로 그사이 멈춤
    // 503이 아니면 서비스는 돌아왔다(그 단원만의 실패는 그 단원에 표시된다). 나머지를 이어서 보낸다.
    setResuming(false);
    setResumeBlockedUntil(null);
    setServiceDown(false);
    setStates((prev) => ({
      ...prev,
      ...Object.fromEntries(rest.map((id) => [id, { kind: "waiting" } as SectionState])),
    }));
    await runQueue(run, rest, seq, retriesFor);
  }

  function handleRetry(sectionId: string) {
    if (!run || authExpired || serviceDown || checkGone !== null || notConfigured) return;
    // 사용자가 누른 다시 검사는 한 번만 보낸다. (자동 재시도는 처음 검사에서만)
    void checkOne(run, sectionId, runSeq.current, 0);
  }

  function handleBack() {
    runSeq.current++;
    setRun(null);
    setStates({});
    setStart({ kind: "idle" });
    setServiceDown(false);
    setResuming(false);
    setResumeBlockedUntil(null);
    setCheckGone(null);
    setNotConfigured(false);
  }

  function finish(target: Run) {
    if (finishedRef.current) return;
    finishedRef.current = true;
    // 결과를 받지 못한 단원 = 실패한 채로 건너뛴 단원
    const failedSections = target.sections
      .filter((s) => !issuesRef.current.has(s.sectionId))
      .map((s) => s.title);
    saveCheckResult({
      result: mergeResult(target, issuesRef.current),
      failedSections,
      totalSections: target.sections.length,
    });
    router.push("/results");
  }

  // 모든 단원이 ✓(또는 더 보낼 수 없는 "검사 불가")가 되면 결과를 합쳐 결과 화면으로 간다.
  // 검사 불가 단원은 결과 화면의 "검사하지 못한 단원"에 나온다. 결과가 하나도 없으면 넘어가지 않는다.
  useEffect(() => {
    if (!run || run.sections.length === 0) return;
    const kinds = run.sections.map((s) => states[s.sectionId]?.kind);
    const allSettled = kinds.every((k) => k === "done" || k === "blocked");
    if (allSettled && kinds.includes("done")) finish(run);
  });

  if (run) {
    return (
      <AppShell>
        <main className="flex flex-1 flex-col">
          <div className="page-shell">
            <CheckProgress
              sections={run.sections}
              states={states}
              onRetry={handleRetry}
              onBack={handleBack}
              onReset={resetAll}
              onSkipFailed={() => finish(run)}
              authExpired={authExpired}
              onLogin={() => goToLogin()}
              serviceDown={serviceDown}
              onResume={() => void handleResume()}
              resuming={resuming}
              resumeBlockedUntil={resumeBlockedUntil}
              checkGone={checkGone}
              notConfigured={notConfigured}
            />
          </div>
        </main>
      </AppShell>
    );
  }

  let lectureStatus: string | null = null;
  if (lecture.kind === "reading") {
    lectureStatus =
      lecture.total === null ? "읽는 중…" : `읽는 중… ${lecture.done}/${lecture.total}쪽`;
  } else if (lecture.kind === "ready") {
    lectureStatus = `${lecture.lecture.numPages}쪽 · 글자 ${lecture.lecture.totalChars.toLocaleString("ko-KR")}자 읽음`;
  }

  const starting = start.kind === "starting";
  const quotaUsedUp = quotaNotice?.kind === "dailyLimit";
  const canStart =
    summaryFile !== null && lecture.kind === "ready" && !starting && !quotaUsedUp;

  return (
    <AppShell>
      <main className="flex flex-1 flex-col">
        <div className="page-shell">
          <div className="flex w-full max-w-content flex-col gap-section lg:gap-section-lg">
            <header className="flex flex-col gap-stack">
              <div className="flex flex-col gap-tight">
                <h1 className="break-keep text-heading-1 lg:text-heading-1-lg">
                  정리본과 강의록 올리기
                </h1>
                <p className="break-keep text-body text-muted-foreground">
                  정리본과 강의록 PDF를 하나씩 올려 주세요.
                </p>
              </div>
              {/* 지금 상태 알림 띠: 하루 횟수 소진 · 단원 수 초과 */}
              <QuotaNotice notice={quotaNotice} />
            </header>

            <div className="flex flex-col gap-stack sm:flex-row lg:gap-block">
              <FileDropZone
                label="정리본"
                hint={`Word·PDF·TXT, ${SUMMARY_MAX_MB}MB까지`}
                accept=".docx,.pdf,.txt"
                fileName={summaryName}
                status={summaryFile ? "준비됐어요" : null}
                error={summaryError}
                ready={summaryFile !== null}
                disabled={starting}
                onSelect={handleSummary}
                onClear={clearSummary}
              />
              <FileDropZone
                label="강의록"
                hint="PDF만"
                accept=".pdf,application/pdf"
                fileName={
                  lecture.kind === "idle"
                    ? null
                    : lecture.kind === "ready"
                      ? lecture.lecture.fileName
                      : lecture.fileName
                }
                status={lectureStatus}
                busy={lecture.kind === "reading"}
                error={lecture.kind === "error" ? lecture.message : null}
                ready={lecture.kind === "ready"}
                disabled={starting}
                onSelect={handleLecture}
                onClear={clearLecture}
              />
            </div>

            <div className="flex flex-col gap-item">
              <div aria-live="polite" className="empty:hidden">
                {start.kind === "error" && <AlertBanner title={start.message} />}
              </div>
              <button
                type="button"
                onClick={handleStart}
                disabled={!canStart}
                aria-busy={starting || undefined}
                className="btn-primary sm:self-start"
              >
                {starting ? (
                  <Spinner />
                ) : (
                  <FileSearch aria-hidden="true" strokeWidth={2} className="size-icon-sm" />
                )}
                {starting ? "시작하는 중…" : "검사 시작하기"}
              </button>
              {!canStart && !starting && !quotaUsedUp && (
                <p className="break-keep text-body-sm text-muted-foreground">
                  정리본과 강의록이 모두 준비되면 누를 수 있어요.
                </p>
              )}
            </div>
          </div>
        </div>
      </main>
    </AppShell>
  );
}
