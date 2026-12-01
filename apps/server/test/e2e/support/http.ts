/**
 * 작은 HTTP 클라이언트 — Node 내장 fetch.
 * 응답 타입은 서비스 반환 타입을 Jsonify 해서 붙인다 (Date → string) — 실제 API 모양과 함께 바뀐다
 */

/** JSON 직렬화 뒤 모양 — Date 는 문자열 */
export type Jsonify<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Jsonify<U>[]
    : T extends object
      ? { [K in keyof T]: Jsonify<T[K]> }
      : T;

/** 서비스 메서드의 응답 모양 */
export type ApiOf<F extends (...args: never[]) => unknown> = Jsonify<Awaited<ReturnType<F>>>;

/** GlobalExceptionFilter 가 내려주는 오류 */
export interface ErrorBody {
  success: false;
  statusCode: number;
  message: string;
}

export interface ApiResponse<T> {
  status: number;
  body: T;
}

type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  token?: string;
  query?: Query;
}

export interface ApiClient {
  get<T = unknown>(path: string, opts?: RequestOptions): Promise<ApiResponse<T>>;
  post<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  /** 원시 요청 (헤더 직접 지정) */
  raw(path: string, init: RequestInit): Promise<ApiResponse<unknown>>;
}

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function createClient(baseUrl: string): ApiClient {
  const url = (path: string, query?: Query) => {
    const u = new URL(`${baseUrl}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) u.searchParams.set(k, String(v));
    }
    return u.toString();
  };
  const headers = (token?: string): Record<string, string> => ({
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });
  return {
    async get<T>(path: string, opts: RequestOptions = {}) {
      const res = await fetch(url(path, opts.query), { headers: headers(opts.token) });
      return { status: res.status, body: (await parse(res)) as T };
    },
    async post<T>(path: string, body?: unknown, opts: RequestOptions = {}) {
      const res = await fetch(url(path, opts.query), {
        method: "POST",
        headers: headers(opts.token),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: (await parse(res)) as T };
    },
    async raw(path: string, init: RequestInit) {
      const res = await fetch(url(path), init);
      return { status: res.status, body: await parse(res) };
    },
  };
}
