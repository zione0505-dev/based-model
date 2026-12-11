"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CircleCheck } from "lucide-react";

/** 토스트가 떠 있는 시간 */
const TOAST_MS = 3000;

interface ToastItem {
  id: number;
  message: string;
}

/**
 * 토스트 (design.md 7절). 아래쪽에 잠깐 뜨는 "지나간 일" 안내: "소중한 피드백을 전달했어요!", "복사했어요".
 * 조치가 필요한 오류는 토스트로 띄우지 않는다(알림 띠로).
 *
 * 쓰는 법: const toast = useToast();  …  toast.show("복사했어요");  …  {toast.node}
 */
export function useToast(): { show: (message: string) => void; node: ReactNode } {
  const [item, setItem] = useState<ToastItem | null>(null);

  useEffect(() => {
    if (!item) return;
    const timer = setTimeout(() => setItem(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [item]);

  const show = useCallback((message: string) => {
    setItem((prev) => ({ id: (prev?.id ?? 0) + 1, message }));
  }, []);

  return { show, node: <ToastView item={item} /> };
}

function ToastView({ item }: { item: ToastItem | null }) {
  // 화면 읽기 프로그램이 읽도록 빈 알림 자리는 늘 둔다.
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-page-x pb-section"
    >
      {item && (
        <div
          key={item.id}
          role="status"
          className="pointer-events-auto flex max-w-content items-center gap-tight rounded-md border border-border bg-card px-stack py-item text-body-sm text-foreground shadow-toast"
        >
          <CircleCheck aria-hidden="true" strokeWidth={2} className="size-icon-md shrink-0 text-success" />
          <span className="break-keep">{item.message}</span>
        </div>
      )}
    </div>
  );
}
