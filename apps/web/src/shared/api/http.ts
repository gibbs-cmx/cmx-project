/**
 * fetch 래퍼 — 토큰 관리 + 에러 메시지 통일.
 * 서버 응답이 비어 있으면(null 반환 API) null 로 돌려준다.
 */

/** 서버 주소(오리진) — NEXT_PUBLIC_API_URL, 없으면 로컬 서버(4200). 경로 /api/v1 은 여기서 붙인다 */
const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4200").replace(/\/+$/, "");
export const API_URL = `${API_ORIGIN}/api/v1`;

const TOKEN_KEY = "cmx-project-token";
export const USER_KEY = "cmx-project-user";

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/**
 * API 오류 — status 0 = 네트워크 실패(서버에 닿지 않음), 409 = 다른 곳에서 먼저 저장(충돌).
 * code = 서버 도메인 오류 코드 (LAB_PASSWORD_CHANGE_REQUIRED 등, 없으면 undefined).
 * body = 서버가 준 오류 본문 그대로 (Gantt 400 의 code · taskIds 등을 읽을 때)
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get code(): string | undefined {
    const b = this.body;
    if (typeof b === "object" && b !== null && "code" in b) {
      const code = (b as { code: unknown }).code;
      if (typeof code === "string") return code;
    }
    return undefined;
  }
}

/**
 * 오류 문구 — 우리 서버 형식 {success:false, statusCode, message} 이면 그 message,
 * 아니면(API Gateway 가 직접 준 502/504 "Internal server error"·"Endpoint request timed out" 등) 상태별 한국어
 */
function errorMessage(status: number, body: unknown): string {
  if (typeof body === "object" && body !== null && "statusCode" in body && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  if (status === 504) return "서버 응답이 늦어요. 잠시 뒤 다시 시도해주세요.";
  if (status >= 500) return "서버가 잠시 응답하지 않아요. 잠시 뒤 다시 시도해주세요.";
  if (status === 403) return "권한이 없습니다.";
  if (status === 404) return "요청한 기능을 찾을 수 없습니다. 화면을 새로고침해주세요.";
  return `요청에 실패했습니다 (${status})`;
}

/** 로그인 화면으로 — 다시 로그인하면 지금 보던 화면으로 돌아온다 (?next=) */
function goLogin() {
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.href = `/login/?next=${encodeURIComponent(next)}`;
}

async function request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const token = getAuthToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("서버에 연결할 수 없습니다. 네트워크를 확인해주세요.", 0);
  }

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    // 토큰 만료 · 비활성 사용자 — 로그아웃하고 로그인 화면으로 (로그인 요청 자체의 401 은 화면이 문구를 보여 준다)
    if (res.status === 401 && !path.startsWith("/auth/")) {
      clearAuth();
      goLogin();
      throw new ApiError("로그인이 만료되었습니다. 다시 로그인해주세요.", 401);
    }
    throw new ApiError(errorMessage(res.status, body), res.status, body);
  }

  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** GET — params 는 query string 으로 */
export function get<T>(
  path: string,
  params?: Record<string, string | number | boolean | undefined>,
) {
  const qs = new URLSearchParams();
  Object.entries(params ?? {}).forEach(([k, v]) => {
    if (v !== undefined && v !== "") qs.set(k, String(v));
  });
  const q = qs.toString();
  return request<T>("GET", q ? `${path}?${q}` : path);
}

/** POST — 모든 파라미터는 body 로 */
export function post<T>(path: string, body?: unknown) {
  return request<T>("POST", path, body ?? {});
}
