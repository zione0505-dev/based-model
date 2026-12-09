"use client";

import { useRef, useState } from "react";
import FileDropZone from "@/components/FileDropZone";
import { startCheck, type StartCheckResult } from "@/lib/client/api";
// A의 extractPages가 나오면 이 한 줄만 "@/lib/client/extractPages"로 바꾼다.
import { extractPages } from "@/lib/client/extractPages.mock";

type ExtractResult = Awaited<ReturnType<typeof extractPages>>;

const SUMMARY_EXTS = [".docx", ".pdf", ".txt"];
const LECTURE_EXTS = [".pdf"];
// 원본 파일은 서버로 보내지 않고 브라우저에서 글자만 뽑으므로 넉넉하게 둔다.
const SUMMARY_MAX_MB = 20;
const SUMMARY_MAX_BYTES = SUMMARY_MAX_MB * 1024 * 1024;

// 사용자 탓이 아니라 서비스가 아직 받을 수 있는 범위를 알려 주는 투로 쓴다.
const MSG = {
  summaryFormat:
    "정리본은 지금 Word·PDF·TXT 파일만 읽을 수 있어요. 이 형식으로 저장한 파일을 올려 주시겠어요?",
  lectureFormat:
    "강의록은 지금 PDF 파일만 읽을 수 있어요. PDF로 저장한 파일을 올려 주시겠어요?",
  tooBig: `정리본은 지금 ${SUMMARY_MAX_MB}MB까지 검사할 수 있어요. 그림을 빼거나 나눠서 저장한 파일로 올려 주시겠어요?`,
  scanned:
    "이 강의록에서는 글자를 찾지 못했어요. 스캔한 PDF는 아직 읽지 못해서, 글자를 선택할 수 있는 PDF로 올려 주시면 바로 검사할게요.",
  other: "이 파일은 읽어 오지 못했어요. 다른 파일로 한 번 더 올려 주시겠어요?",
};

type LectureState =
  | { kind: "idle" }
  | { kind: "reading"; file: File; done: number; total: number | null }
  | { kind: "ready"; file: File; result: ExtractResult }
  | { kind: "error"; file: File; message: string };

type StartState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "started"; result: StartCheckResult }
  | { kind: "error"; message: string };

function hasExt(file: File, exts: string[]): boolean {
  const name = file.name.toLowerCase();
  return exts.some((ext) => name.endsWith(ext));
}

export default function CheckPage() {
  const [summaryFile, setSummaryFile] = useState<File | null>(null);
  const [summaryName, setSummaryName] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [lecture, setLecture] = useState<LectureState>({ kind: "idle" });
  const [start, setStart] = useState<StartState>({ kind: "idle" });
  // 강의록을 읽는 도중 다른 파일을 고르면 앞 결과를 버리기 위한 번호
  const readSeq = useRef(0);

  function handleSummary(file: File) {
    setStart({ kind: "idle" });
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
    setSummaryFile(null);
    setSummaryName(null);
    setSummaryError(null);
  }

  function clearLecture() {
    setStart({ kind: "idle" });
    // 읽는 중이던 결과가 나중에 도착해도 버리도록 번호를 올린다.
    readSeq.current++;
    setLecture({ kind: "idle" });
  }

  async function handleLecture(file: File) {
    setStart({ kind: "idle" });
    const seq = ++readSeq.current;
    if (!hasExt(file, LECTURE_EXTS)) {
      setLecture({ kind: "error", file, message: MSG.lectureFormat });
      return;
    }
    setLecture({ kind: "reading", file, done: 0, total: null });
    try {
      const result = await extractPages(file, (done, total) => {
        if (seq === readSeq.current) {
          setLecture({ kind: "reading", file, done, total });
        }
      });
      if (seq !== readSeq.current) return;
      if (result.isScanned) {
        setLecture({ kind: "error", file, message: MSG.scanned });
      } else {
        setLecture({ kind: "ready", file, result });
      }
    } catch {
      // 암호 걸린 PDF 등 드문 경우도 모두 이 안내로 보여 준다.
      if (seq !== readSeq.current) return;
      setLecture({ kind: "error", file, message: MSG.other });
    }
  }

  async function handleStart() {
    if (!summaryFile || lecture.kind !== "ready") return;
    setStart({ kind: "starting" });
    try {
      const result = await startCheck(
        summaryFile,
        lecture.result.pages,
        lecture.file.name,
      );
      setStart({ kind: "started", result });
    } catch (error) {
      setStart({
        kind: "error",
        message: error instanceof Error ? error.message : MSG.other,
      });
    }
  }

  let lectureStatus: string | null = null;
  if (lecture.kind === "reading") {
    lectureStatus =
      lecture.total === null
        ? "읽는 중…"
        : `읽는 중… ${lecture.done}/${lecture.total}`;
  } else if (lecture.kind === "ready") {
    lectureStatus = `${lecture.result.numPages}장 · ${lecture.result.totalChars.toLocaleString("ko-KR")}자 읽음`;
  }

  const starting = start.kind === "starting";
  const canStart =
    summaryFile !== null && lecture.kind === "ready" && !starting;

  return (
    <main className="flex flex-1 flex-col bg-surface text-ink">
      <div className="page-shell gap-section">
        <header className="flex flex-col gap-tight">
          <h1 className="break-keep text-title font-bold tracking-tight sm:text-title-lg">
            파일 올리기
          </h1>
          <p className="break-keep text-body text-muted">
            정리본과 강의록 PDF를 하나씩 올려 주세요.
          </p>
        </header>

        <div className="flex flex-col gap-block sm:flex-row">
          <FileDropZone
            label="정리본"
            hint={`Word·PDF·TXT, ${SUMMARY_MAX_MB}MB까지`}
            accept=".docx,.pdf,.txt"
            fileName={summaryName}
            status={summaryFile ? "준비됨" : null}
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
            fileName={lecture.kind === "idle" ? null : lecture.file.name}
            status={lectureStatus}
            error={lecture.kind === "error" ? lecture.message : null}
            ready={lecture.kind === "ready"}
            disabled={starting}
            onSelect={handleLecture}
            onClear={clearLecture}
          />
        </div>

        <div className="flex flex-col gap-item">
          <button
            type="button"
            onClick={handleStart}
            disabled={!canStart}
            className="btn-primary sm:self-start"
          >
            {starting ? "시작하는 중…" : "검사 시작"}
          </button>
          {!canStart && !starting && (
            <p className="break-keep text-small text-subtle">
              두 파일이 모두 준비되면 누를 수 있어요.
            </p>
          )}
          <div aria-live="polite">
            {start.kind === "started" && (
              <p className="break-keep text-small text-muted">
                검사를 시작했어요 (단원 {start.result.sections.length}개)
              </p>
            )}
            {start.kind === "error" && (
              <p role="alert" className="break-keep text-small text-danger">
                {start.message}
              </p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
