"use client";

import { useSyncExternalStore } from "react";

/**
 * 편집 화면 사이드바 펼침 여부 — 이 브라우저에 기억 (localStorage). 기본 = 접힘(56px 띠).
 * useSyncExternalStore 로 읽어 정적 export 의 미리 그린 화면(접힘)과 어긋나지 않게 한다
 */
const KEY = "cmx-project-sidebar-open";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setSidebarOpen(open: boolean) {
  try {
    localStorage.setItem(KEY, open ? "1" : "0");
  } catch {
    // 저장 못 해도 이번 화면에서는 아래 알림으로 바뀐다
  }
  memo = open;
  listeners.forEach((l) => l());
}

let memo: boolean | null = null;

export function useSidebarOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (memo ??= read()),
    () => false,
  );
}
