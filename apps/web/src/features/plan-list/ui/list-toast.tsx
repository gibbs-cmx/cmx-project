"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** 목록 화면 알림 — 아래 가운데 잉크 토스트 (편집 화면 토스트와 같은 모양). 4초 뒤 닫힌다, 버튼이 있으면 8초 */
export interface ToastMessage {
  text: string;
  tone?: "default" | "error";
  action?: { label: string; href: string };
}

export function useListToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((message: ToastMessage) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(null), message.action ? 8000 : 4000);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return { toast, show, close: () => setToast(null) };
}

export function ListToast({ toast, onClose }: { toast: ToastMessage | null; onClose: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"
    >
      {toast && (
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-[13px] text-white shadow-[0_10px_28px_rgba(16,24,40,0.24)]">
          <span className={toast.tone === "error" ? "text-[#ffb4a2]" : undefined}>
            {toast.text}
          </span>
          {toast.action && (
            <a
              href={toast.action.href}
              className="font-semibold text-white underline underline-offset-2"
            >
              {toast.action.label}
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="알림 닫기"
            className="-mr-1 rounded px-1 text-side-text hover:text-white"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
