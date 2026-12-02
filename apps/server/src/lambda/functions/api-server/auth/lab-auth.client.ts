/**
 * lab-system 로그인 확인 — 인터페이스 뒤에 두어 테스트 · 로컬 개발에서 가짜로 바꾼다 (adr/0003-auth-lab-only.md).
 *
 * - http: lab-system API 의 POST /auth/login → GET /users/me (그 토큰으로). 토큰 · 비밀번호는 저장하지 않고 버린다
 * - mock: 실제로 부르지 않는다. cmx-project users 에 있는 사용자(seed 된 개발 계정)를 고정 개발 비밀번호로 통과 — production 에서는 켜지지 않는다
 *
 * NestJS import 금지 (HttpLabAuthClient 는 fetch 를 주입받아 단위 테스트한다)
 */

/** lab-system 이 확인해 준 사용자 */
export interface LabUser {
  email: string;
  name: string;
}

export type LabVerifyResult =
  | { kind: "ok"; user: LabUser }
  /** 아이디 · 비밀번호가 틀림, 잠김, 퇴사 등 — lab-system 의 안내 문구가 있으면 그대로 */
  | { kind: "invalid"; message?: string }
  /** lab-system 임시 비밀번호 상태 — lab-system 에서 비밀번호를 먼저 바꿔야 한다 */
  | { kind: "password-change-required" };

export interface LabAuthClient {
  /** lab-system 에 닿지 못하거나 응답이 이상하면 LabUnavailableError */
  verify(email: string, password: string): Promise<LabVerifyResult>;
}

/** Nest 주입 토큰 */
export const LAB_AUTH_CLIENT = Symbol("LAB_AUTH_CLIENT");

export class LabUnavailableError extends Error {
  constructor(reason: string) {
    super(`lab-system 로그인 서버에 닿지 못했습니다: ${reason}`);
    this.name = "LabUnavailableError";
  }
}

/** 로컬 개발 mock 의 고정 비밀번호 */
export const MOCK_LAB_PASSWORD = "test1234";

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 8000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/**
 * lab-system 응답 모양 (lab-system apps/server 기준, 2026-12-01 확인)
 * - POST /auth/login → 201 { accessToken, user: { …, passwordChanged } } / 401 { message } (틀림 · 잠김 · 퇴사)
 *   임시 비밀번호 상태여도 201 이고 user.passwordChanged = false — 그 토큰은 비밀번호 변경 API 외에 403
 * - GET /users/me → 200 { id, email, name, isActive, passwordChanged, … }
 */
export class HttpLabAuthClient implements LabAuthClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly timeoutMs = TIMEOUT_MS,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async verify(email: string, password: string): Promise<LabVerifyResult> {
    const login = await this.call("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (login.status === 401) {
      const body = await readJson(login);
      const message = isRecord(body) && typeof body.message === "string" ? body.message : undefined;
      return { kind: "invalid", message };
    }
    // 400 = lab-system 이 요청 모양을 거절 (이메일 형식 등) — 틀린 로그인으로 본다
    if (login.status === 400) return { kind: "invalid" };
    if (!login.ok) throw new LabUnavailableError(`로그인 응답 ${login.status}`);

    const body = await readJson(login);
    if (!isRecord(body) || typeof body.accessToken !== "string") {
      throw new LabUnavailableError("로그인 응답 모양이 다릅니다");
    }
    if (isRecord(body.user) && body.user.passwordChanged === false) {
      return { kind: "password-change-required" };
    }

    const me = await this.call("/users/me", {
      method: "GET",
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    if (me.status === 403) return { kind: "password-change-required" };
    if (me.status === 401) return { kind: "invalid" };
    if (!me.ok) throw new LabUnavailableError(`사용자 정보 응답 ${me.status}`);
    const user = await readJson(me);
    if (!isRecord(user) || typeof user.email !== "string" || typeof user.name !== "string") {
      throw new LabUnavailableError("사용자 정보 응답 모양이 다릅니다");
    }
    if (user.isActive === false) return { kind: "invalid" };
    return { kind: "ok", user: { email: user.email.trim().toLowerCase(), name: user.name } };
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new LabUnavailableError(e instanceof Error ? e.message : String(e));
    }
  }
}

/** 로컬 개발용 — seed 된 개발 사용자 이름을 찾는 함수만 받는다 (Prisma 를 몰라도 되게) */
export class MockLabAuthClient implements LabAuthClient {
  constructor(private readonly findLabUser: (email: string) => Promise<LabUser | null>) {}

  async verify(email: string, password: string): Promise<LabVerifyResult> {
    const user = await this.findLabUser(email);
    if (!user || password !== MOCK_LAB_PASSWORD) return { kind: "invalid" };
    return { kind: "ok", user };
  }
}

export interface LabAuthEnv {
  LAB_AUTH_MODE?: string;
  LAB_AUTH_URL?: string;
  NODE_ENV?: string;
  AWS_LAMBDA_FUNCTION_NAME?: string;
}

/**
 * 환경변수로 구현을 고른다. 잘못된 설정은 앱 시작 때 실패한다.
 * mock 은 production(NODE_ENV) · Lambda 에서 켜지지 않는다
 */
export function createLabAuthClient(
  env: LabAuthEnv,
  findLabUser: (email: string) => Promise<LabUser | null>,
): LabAuthClient {
  const mode = env.LAB_AUTH_MODE || "http";
  if (mode === "mock") {
    if (env.NODE_ENV === "production" || env.AWS_LAMBDA_FUNCTION_NAME) {
      throw new Error("LAB_AUTH_MODE=mock 은 production · Lambda 에서 쓸 수 없습니다");
    }
    return new MockLabAuthClient(findLabUser);
  }
  if (mode !== "http") throw new Error(`LAB_AUTH_MODE 는 http 또는 mock 입니다 (입력값: ${mode})`);
  if (!env.LAB_AUTH_URL) throw new Error("LAB_AUTH_URL 이 필요합니다 (LAB_AUTH_MODE=http)");
  return new HttpLabAuthClient(env.LAB_AUTH_URL);
}
