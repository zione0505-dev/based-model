"use client";

import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";

interface FileDropZoneProps {
  label: string;
  hint: string;
  /** input accept 값, 예: ".docx,.pdf,.txt" */
  accept: string;
  fileName: string | null;
  /** 파일 아래 회색 상태 줄 (예: "읽는 중… 1/3") */
  status?: string | null;
  /** 칸 바로 아래 빨간 오류 문구 */
  error?: string | null;
  /** 준비 완료 표시 */
  ready?: boolean;
  disabled?: boolean;
  onSelect: (file: File) => void;
  /** 올린 파일 지우기. 파일이 있을 때만 버튼이 보인다. */
  onClear?: () => void;
}

export default function FileDropZone({
  label,
  hint,
  accept,
  fileName,
  status,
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
    ? "border-danger"
    : dragging
      ? "border-ink bg-surface-hover"
      : ready
        ? "border-ink"
        : "border-line-strong hover:border-line-hover";

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-tight">
      <span className="text-small font-semibold">
        {label} <span className="font-normal text-subtle">(필수)</span>
      </span>
      {/* 지우기 버튼을 칸 안이 아닌 형제로 두어 버튼 안에 버튼이 들어가지 않게 한다. */}
      <div className="relative">
        <div
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-label={`${label} 파일 고르기`}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          aria-disabled={disabled || undefined}
          onClick={openPicker}
          onKeyDown={handleKeyDown}
          onDragOver={handleDragOver}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex min-h-zone cursor-pointer flex-col items-center justify-center gap-tight rounded-card border-2 border-dashed px-zone-x py-stack text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${borderClass} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
        >
          {fileName ? (
            <span className="w-full break-all text-small font-medium">{fileName}</span>
          ) : (
            <span className="break-keep text-small text-muted">
              여기에 끌어다 놓거나 눌러서 고르세요
            </span>
          )}
          <span id={hintId} className="break-keep text-caption text-subtle">
            {hint}
          </span>
          {status && (
            <span className="text-small text-muted" aria-live="polite">
              {status}
            </span>
          )}
        </div>
        {fileName && onClear && (
          <button
            type="button"
            onClick={onClear}
            disabled={disabled}
            aria-label={`${label} 파일 지우기`}
            title="지우기"
            className="absolute right-icon-inset top-icon-inset flex size-icon-button items-center justify-center rounded-full text-faint transition-colors hover:bg-surface-hover hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-icon"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M9 9l6 6M15 9l-6 6" />
            </svg>
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="break-keep text-small text-danger">
          {error}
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
