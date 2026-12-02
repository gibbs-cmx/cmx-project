"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { api } from "@/shared/api/api";
import { clearAuth, getAuthToken, USER_KEY } from "@/shared/api/http";
import type { User } from "@/shared/api/types";

interface AuthContextType {
  user: User | null;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType>({ user: null, logout: () => {} });

export function storeAuthUser(user: User) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  // 같은 탭의 useStoredUser 에도 알림 (storage 이벤트는 다른 탭에서만 오므로)
  window.dispatchEvent(new StorageEvent("storage", { key: USER_KEY }));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function isUser(value: unknown): value is User {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "number" && typeof v.email === "string" && typeof v.name === "string";
}

/**
 * localStorage 에 저장된 로그인 사용자.
 * - undefined: 아직 하이드레이션 전 (서버 렌더 포함) → 판단 보류
 * - null: 로그인 정보 없음
 */
export function useStoredUser(): User | null | undefined {
  const raw = useSyncExternalStore(
    subscribe,
    () => (getAuthToken() ? localStorage.getItem(USER_KEY) : null),
    () => undefined,
  );
  return useMemo(() => {
    if (raw === undefined) return undefined;
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return isUser(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }, [raw]);
}

/**
 * 로그인 필요 영역 — 로그인 정보가 없으면 /login 으로 보낸다.
 * 토큰이 만료됐거나 비활성 사용자면 API 가 401 → http.ts 가 로그아웃하고 /login 으로 보낸다
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const user = useStoredUser();

  useEffect(() => {
    if (user === null) router.replace("/login");
  }, [user, router]);

  // 이름 · 역할이 바뀌었으면 다시 로그인하지 않아도 반영되도록 내 정보를 한 번 새로 받는다 (만료면 여기서 401 → /login)
  const userId = user ? user.id : null;
  useEffect(() => {
    if (userId === null) return;
    api
      .getMe()
      .then(storeAuthUser)
      .catch(() => {});
  }, [userId]);

  const logout = useCallback(() => {
    clearAuth();
    window.dispatchEvent(new StorageEvent("storage", { key: USER_KEY }));
    router.replace("/login");
  }, [router]);

  if (!user) return null;
  return <AuthContext.Provider value={{ user, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
