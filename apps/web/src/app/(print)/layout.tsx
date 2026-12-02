"use client";

import { useEffect } from "react";

import { useStoredUser } from "@/shared/auth/auth-context";

/**
 * 인쇄용 화면 틀 — 사이드바 없이 본문만. 로그인 정보가 없으면 로그인 화면으로(다시 로그인하면 이 주소로, ?next=).
 * 토큰 만료 · 비활성은 API 401 → http.ts 가 같은 식으로 보낸다
 */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  const user = useStoredUser();

  useEffect(() => {
    if (user !== null) return;
    const next = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/login/?next=${encodeURIComponent(next)}`);
  }, [user]);

  if (!user) return null;
  return <>{children}</>;
}
