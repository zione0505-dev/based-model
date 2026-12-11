"use client";

import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { CircleCheck, TriangleAlert, Upload, X } from "lucide-react";
import Spinner from "@/components/Spinner";

interface FileDropZoneProps {
  /** "정리본" | "강의록" */
  label: string;
  hint: string;
  /** input accept 값, 예: ".docx,.pdf,.txt" */
  accept: string;
  fileName: string | null;
  /** 파일 이름 아래 회색 상태 줄 (예: "읽는 중… 1/3", "3쪽 · 글자 읽음") */
  status?: string | null;
  /** 읽는 중이면 상태 줄 앞에 스피너 */
  busy?: boolean;
  /** 칸 바로 아래 빨간 오류 문구 */
  error?: string | null;
  /** 준비 완료 표시 (실선 테두리 + ✓) */
  ready?: boolean;
  disabled?: boolean;
  onSelect: (file: File) => void;
  /** 올린 것 지우기. 올렸을 때만 버튼이 보인다. */
  onClear?: () => void;
}

/**
 * 업로드 칸 (design.md 7절 "파일 칸").
 * 처음: 점선 input 테두리 + 업로드 아이콘. 올리면: 실선 + success ✓ + 이름 + 상태 줄(body-sm).
 * 오류: destructive 테두리 + 칸 바로 아래 ⚠ + 문구.
 */
export default function FileDropZone({
  label,
  hint,
  accept,
  fileName,
  status,
  busy,
  error,
  ready,
  disabled,
  onSelect,
  onClear,
}: FileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const hintId = useId();
  const errorId = useId();

  function openPicker() {
    if (!disabled) inputRef.current?.click();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openPicker();
    }
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!disabled) setDragging(true);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files[0];
    if (file) onSelect(file);
  }

  const borderClass = error
    ? "border-solid border-destructive"
    : dragging
      ? "border-dashed border-primary bg-muted"
      : ready
        ? "border-solid border-success"
        : fileName
          ? "border-solid border-input"
          : "border-dashed border-input hover:bg-muted";

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-tight">
      <span className="text-label text-foreground">
        {label} <span className="text-muted-foreground">(필수)</span>
      </span>
      {/* 지우기 버튼을 칸 안이 아닌 형제로 두어 버튼 안에 버튼이 들어가지 않게 한다. */}
      <div className="relative">
        <div
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-label={`${label} 고르기`}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          aria-disabled={disabled || undefined}
          onClick={openPicker}
          onKeyDown={handleKeyDown}
          onDragOver={handleDragOver}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex min-h-zone cursor-pointer flex-col items-center justify-center gap-tight rounded-lg border-2 bg-card px-zone-x py-stack text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${borderClass} ${disabled ? "cursor-not-allowed bg-muted text-disabled-foreground" : ""}`}
        >
          {fileName ? (
            <span className="flex w-full items-center justify-center gap-tight">
              {ready && (
                <CircleCheck
                  aria-hidden="true"
                  strokeWidth={2}
                  className="size-icon-md shrink-0 text-success"
                />
              )}
              <span className="min-w-0 break-all text-label">{fileName}</span>
            </span>
          ) : (
            <>
              <Upload aria-hidden="true" strokeWidth={2} className="size-icon-lg text-muted-foreground" />
              <span className="break-keep text-body-sm text-muted-foreground">
                여기에 끌어다 놓거나 눌러서 고르세요
              </span>
            </>
          )}
          {status && (
            <span
              className="flex items-center gap-tight text-body-sm text-muted-foreground"
              aria-live="polite"
            >
              {busy && <Spinner />}
              {ready && <span className="sr-only">준비 완료: </span>}
              {status}
            </span>
          )}
          <span id={hintId} className="break-keep text-caption text-muted-foreground">
            {hint}
          </span>
        </div>
        {fileName && onClear && (
          <button
            type="button"
            onClick={onClear}
            disabled={disabled}
            aria-label={`${label} 지우기`}
            title="지우기"
            className="absolute right-tight top-tight flex size-icon-button items-center justify-center rounded-full text-muted-foreground transition-colors hover:not-disabled:bg-muted hover:not-disabled:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:text-disabled-foreground"
          >
            <X aria-hidden="true" strokeWidth={2} className="size-icon-md" />
          </button>
        )}
      </div>
      {error && (
        <p
          id={errorId}
          role="alert"
          className="flex items-start gap-tight break-keep text-body-sm text-destructive"
        >
          <TriangleAlert aria-hidden="true" strokeWidth={2} className="mt-hair size-icon-sm shrink-0" />
          <span>{error}</span>
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onSelect(file);
          // 같은 파일을 다시 골라도 onChange가 오도록 비운다.
          e.target.value = "";
        }}
      />
    </div>
  );
}
