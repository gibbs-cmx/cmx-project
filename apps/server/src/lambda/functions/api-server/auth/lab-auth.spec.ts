import { describe, expect, it } from "vitest";

import {
  createLabAuthClient,
  HttpLabAuthClient,
  LabUnavailableError,
  MOCK_LAB_PASSWORD,
  MockLabAuthClient,
} from "./lab-auth.client";
import { isLabEmail, normalizeEmail, parseLabDomains } from "./lab-domains";

describe("연동 도메인", () => {
  it("기본값은 commax.com, 쉼표로 여러 개 · 대소문자 무시", () => {
    expect(parseLabDomains(undefined)).toEqual(["commax.com"]);
    expect(parseLabDomains(" ")).toEqual(["commax.com"]);
    expect(parseLabDomains("Commax.com, example.org,")).toEqual(["commax.com", "example.org"]);
  });

  it("@ 뒤가 정확히 같아야 한다 — 하위 도메인 · 비슷한 이름은 아니다", () => {
    const domains = ["commax.com"];
    expect(isLabEmail("A@COMMAX.COM", domains)).toBe(true);
    expect(isLabEmail(" a@commax.com ", domains)).toBe(true);
    expect(isLabEmail("a@sub.commax.com", domains)).toBe(false);
    expect(isLabEmail("a@notcommax.com", domains)).toBe(false);
    expect(isLabEmail("a@commax.com.evil.io", domains)).toBe(false);
    expect(isLabEmail("commax.com", domains)).toBe(false);
  });

  it("이메일은 앞뒤 공백 제거 + 소문자", () => {
    expect(normalizeEmail("  Kim@Commax.COM ")).toBe("kim@commax.com");
  });
});

/** 가짜 lab-system — 경로별 응답 */
function fakeFetch(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) throw new Error(`없는 경로 ${path}`);
    return route();
  };
  return { fn, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const BASE = "http://lab.test/api/v1";

describe("HttpLabAuthClient", () => {
  it("로그인 → 그 토큰으로 users/me → 이메일(소문자) · 이름", async () => {
    const { fn, calls } = fakeFetch({
      "/api/v1/auth/login": () =>
        json(201, { accessToken: "lab-token", user: { passwordChanged: true } }),
      "/api/v1/users/me": () =>
        json(200, { id: 7, email: "Kim@Commax.com", name: "김연구", isActive: true }),
    });
    const client = new HttpLabAuthClient(`${BASE}/`, fn);
    await expect(client.verify("kim@commax.com", "pw")).resolves.toEqual({
      kind: "ok",
      user: { email: "kim@commax.com", name: "김연구" },
    });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/auth/login`, `${BASE}/users/me`]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      email: "kim@commax.com",
      password: "pw",
    });
    expect(calls[1]?.init.headers).toEqual({ authorization: "Bearer lab-token" });
  });

  it("401 은 invalid — lab-system 안내 문구(잠김 등)를 그대로", async () => {
    const { fn } = fakeFetch({
      "/api/v1/auth/login": () =>
        json(401, { message: "계정이 잠겼습니다. 관리자에게 문의하세요." }),
    });
    await expect(new HttpLabAuthClient(BASE, fn).verify("a@commax.com", "x")).resolves.toEqual({
      kind: "invalid",
      message: "계정이 잠겼습니다. 관리자에게 문의하세요.",
    });
  });

  it("400 은 invalid (문구 없음)", async () => {
    const { fn } = fakeFetch({ "/api/v1/auth/login": () => json(400, { message: "x" }) });
    await expect(new HttpLabAuthClient(BASE, fn).verify("a@commax.com", "x")).resolves.toEqual({
      kind: "invalid",
    });
  });

  it("임시 비밀번호 상태(passwordChanged=false)면 users/me 를 부르지 않고 password-change-required", async () => {
    const { fn, calls } = fakeFetch({
      "/api/v1/auth/login": () => json(201, { accessToken: "t", user: { passwordChanged: false } }),
    });
    await expect(new HttpLabAuthClient(BASE, fn).verify("a@commax.com", "x")).resolves.toEqual({
      kind: "password-change-required",
    });
    expect(calls).toHaveLength(1);
  });

  it("users/me 403 = 임시 비밀번호, 401 · isActive=false = invalid", async () => {
    const login = () => json(201, { accessToken: "t", user: {} });
    const cases: [Response, string][] = [
      [json(403, {}), "password-change-required"],
      [json(401, {}), "invalid"],
      [json(200, { email: "a@commax.com", name: "가", isActive: false }), "invalid"],
    ];
    for (const [me, kind] of cases) {
      const { fn } = fakeFetch({ "/api/v1/auth/login": login, "/api/v1/users/me": () => me });
      expect((await new HttpLabAuthClient(BASE, fn).verify("a@commax.com", "x")).kind).toBe(kind);
    }
  });

  it("닿지 못함 · 5xx · 응답 모양이 다름 · 시간 초과는 LabUnavailableError", async () => {
    const broken: Record<string, () => Response | Promise<Response>>[] = [
      {
        "/api/v1/auth/login": () => {
          throw new TypeError("fetch failed");
        },
      },
      { "/api/v1/auth/login": () => json(502, { message: "Bad Gateway" }) },
      { "/api/v1/auth/login": () => new Response("<html>", { status: 201 }) },
      {
        "/api/v1/auth/login": () => json(201, { accessToken: "t", user: {} }),
        "/api/v1/users/me": () => json(500, {}),
      },
      {
        "/api/v1/auth/login": () => json(201, { accessToken: "t", user: {} }),
        "/api/v1/users/me": () => json(200, { email: 1 }),
      },
    ];
    for (const routes of broken) {
      const { fn } = fakeFetch(routes);
      await expect(new HttpLabAuthClient(BASE, fn).verify("a@commax.com", "x")).rejects.toThrow(
        LabUnavailableError,
      );
    }
    // 시간 초과 — AbortSignal 로 끊긴다
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    await expect(new HttpLabAuthClient(BASE, hang, 20).verify("a@commax.com", "x")).rejects.toThrow(
      LabUnavailableError,
    );
  });
});

describe("MockLabAuthClient · 설정", () => {
  const find = async (email: string) =>
    email === "dev-lab1@commax.com" ? { email, name: "개발연구원일" } : null;

  it("seed 된 LAB 사용자 + 고정 개발 비밀번호만 통과", async () => {
    const mock = new MockLabAuthClient(find);
    expect((await mock.verify("dev-lab1@commax.com", MOCK_LAB_PASSWORD)).kind).toBe("ok");
    expect((await mock.verify("dev-lab1@commax.com", "wrong")).kind).toBe("invalid");
    expect((await mock.verify("nobody@commax.com", MOCK_LAB_PASSWORD)).kind).toBe("invalid");
  });

  it("mock 은 production · Lambda 에서 켜지지 않는다", () => {
    expect(() =>
      createLabAuthClient({ LAB_AUTH_MODE: "mock", NODE_ENV: "production" }, find),
    ).toThrow();
    expect(() =>
      createLabAuthClient({ LAB_AUTH_MODE: "mock", AWS_LAMBDA_FUNCTION_NAME: "api" }, find),
    ).toThrow();
    expect(
      createLabAuthClient({ LAB_AUTH_MODE: "mock", NODE_ENV: "development" }, find),
    ).toBeInstanceOf(MockLabAuthClient);
  });

  it("기본은 http — 주소가 없거나 모드 이름이 틀리면 시작할 때 실패", () => {
    expect(() => createLabAuthClient({}, find)).toThrow("LAB_AUTH_URL");
    expect(() =>
      createLabAuthClient({ LAB_AUTH_MODE: "fake", LAB_AUTH_URL: BASE }, find),
    ).toThrow();
    expect(createLabAuthClient({ LAB_AUTH_URL: BASE }, find)).toBeInstanceOf(HttpLabAuthClient);
  });
});
