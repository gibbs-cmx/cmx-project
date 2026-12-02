/**
 * 01. 인증 — 모든 로그인을 lab-system 이 확인 (자체 계정 없음), 토큰 · 비활성 (adr/0003-auth-lab-only.md)
 *
 * lab-system 은 이 파일이 띄운 로컬 가짜(support/lab-stub.ts)만 부른다.
 */
import { assertE2eDatabaseUrl, assertLocalLabUrl } from "./support/env";
import type { ErrorBody } from "./support/http";
import { startLabStub, type LabStub } from "./support/lab-stub";
import { setupSuite } from "./support/suite";

interface LoginBody {
  accessToken: string;
  user: { id: number; email: string; name: string; role: string } & Record<string, unknown>;
}
type CodedError = ErrorBody & { code?: string };

let lab: LabStub;
// setupSuite 의 앱 시작보다 먼저 — 앱이 이 가짜 주소를 LAB_AUTH_URL 로 쓴다
beforeAll(async () => {
  lab = await startLabStub();
  process.env.E2E_LAB_AUTH_URL = lab.url;
});
afterAll(async () => {
  delete process.env.E2E_LAB_AUTH_URL;
  await lab.close();
});

const t = setupSuite();

beforeEach(() => {
  lab.mode = "normal";
  lab.calls.length = 0;
  lab.accounts.clear();
  lab.accounts.set("new-lab@commax.com", { password: "lab-pw", name: "새연구원" });
  lab.accounts.set("e2e-member1@commax.com", { password: "lab-pw", name: "김구성(갱신)" });
  lab.accounts.set("e2e-inactive@commax.com", { password: "lab-pw", name: "퇴사자" });
  lab.accounts.set("temp@commax.com", { password: "lab-pw", name: "신입", passwordChanged: false });
  // lab-system 관리자가 lab-system 에 추가해 준 외부 사람 (commax.com 이 아닌 도메인)
  lab.accounts.set("partner@vendor.example", { password: "lab-pw", name: "협력사" });
});

const login = (email: string, password: string) =>
  t.ctx.api.post<LoginBody & CodedError>("auth/login", { email, password });

describe("E2E 환경 안전장치", () => {
  it("로컬이 아니거나 _e2e 가 아닌 DB, 로컬이 아닌 lab-system 주소는 거절한다", () => {
    expect(() => assertE2eDatabaseUrl("postgresql://plan:x@localhost:5466/cmx_project")).toThrow();
    expect(() =>
      assertE2eDatabaseUrl("postgresql://plan:x@db.example.com/cmx_project_e2e"),
    ).toThrow();
    expect(assertE2eDatabaseUrl("postgresql://plan:x@127.0.0.1:5466/cmx_project_e2e")).toContain(
      "_e2e",
    );
    expect(() => assertLocalLabUrl("https://lab-api.example.com/api/v1")).toThrow();
    expect(process.env.LAB_AUTH_URL).toBe(lab.url);
  });
});

describe("로그인 (lab-system 이 확인)", () => {
  it("lab-system 이 확인하면 cmx-project 사용자로 등록(비밀번호 없음)하고 cmx-project 토큰을 준다", async () => {
    const res = await login("New-Lab@Commax.com", "lab-pw");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: "new-lab@commax.com",
      name: "새연구원",
      role: "USER",
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.user).not.toHaveProperty("provider");
    expect(lab.calls).toEqual(["/api/v1/auth/login", "/api/v1/users/me"]);

    const row = await t.ctx.prisma.user.findUniqueOrThrow({
      where: { email: "new-lab@commax.com" },
    });
    expect(row.passwordHash).toBeNull();
    expect(row.lastLoginAt).not.toBeNull();
    // lab-system 토큰 · 비밀번호는 어디에도 남기지 않는다
    expect(JSON.stringify(row)).not.toContain("lab-token");
    expect(JSON.stringify(row)).not.toContain("lab-pw");

    // 받은 토큰은 cmx-project 토큰 — lab-system 없이 users/me 가 된다
    lab.mode = "error500";
    const me = await t.ctx.api.get<{ id: number }>("users/me", {
      token: res.body.accessToken,
    });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: row.id });
  });

  it("이미 있는 LAB 사용자는 이름을 lab-system 값으로 갱신하고 역할은 그대로", async () => {
    await t.ctx.prisma.user.update({
      where: { id: t.s.users.member1.id },
      data: { role: "ADMIN" },
    });
    const res = await login("e2e-member1@commax.com", "lab-pw");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      id: t.s.users.member1.id,
      name: "김구성(갱신)",
      role: "ADMIN",
    });
    expect(await t.ctx.prisma.user.count()).toBe(Object.keys(t.s.users).length);
  });

  it("lab-system 이 거절하면 401 (그 안내 문구), 사용자를 만들지 않는다", async () => {
    const res = await login("new-lab@commax.com", "wrong");
    expect(res.status).toBe(401);
    expect(res.body.message).toBe("이메일 또는 비밀번호가 올바르지 않습니다");
    expect(
      await t.ctx.prisma.user.findUnique({ where: { email: "new-lab@commax.com" } }),
    ).toBeNull();
  });

  it("lab-system 임시 비밀번호 상태면 403 LAB_PASSWORD_CHANGE_REQUIRED (lab-system 에서 먼저 바꾸라는 안내)", async () => {
    const res = await login("temp@commax.com", "lab-pw");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("LAB_PASSWORD_CHANGE_REQUIRED");
    expect(res.body.message).toContain("lab-system");
    expect(await t.ctx.prisma.user.findUnique({ where: { email: "temp@commax.com" } })).toBeNull();
  });

  it("lab-system 에 닿지 못하면 503 LAB_AUTH_UNAVAILABLE (5xx · 연결 끊김)", async () => {
    for (const mode of ["error500", "drop"] as const) {
      lab.mode = mode;
      const res = await login("new-lab@commax.com", "lab-pw");
      expect(res.status, mode).toBe(503);
      expect(res.body.code).toBe("LAB_AUTH_UNAVAILABLE");
      expect(res.body.message).toContain("lab-system");
    }
  });

  it("cmx-project 에서 비활성인 LAB 사용자는 lab-system 이 확인해도 401", async () => {
    const res = await login("e2e-inactive@commax.com", "lab-pw");
    expect(res.status).toBe(401);
  });

  it("commax.com 이 아닌 이메일도 lab-system 이 확인한다 — 도메인으로 나누지 않는다", async () => {
    const res = await login("Partner@Vendor.example", "lab-pw");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: "partner@vendor.example", name: "협력사" });
    expect(lab.calls).toEqual(["/api/v1/auth/login", "/api/v1/users/me"]);

    lab.calls.length = 0;
    expect((await login("ghost@vendor.example", "lab-pw")).status).toBe(401);
    expect(lab.calls).toEqual(["/api/v1/auth/login"]);
  });

  it("예전 자체 계정 행이 남아 있어도 그 비밀번호로는 들어갈 수 없다 — lab-system 이 확인해야 한다", async () => {
    await t.ctx.prisma.user.create({
      data: {
        email: "old-local@vendor.example",
        name: "예전계정",
        provider: "LOCAL",
        passwordHash: "old-hash-not-used",
      },
    });
    const res = await login("old-local@vendor.example", "old-pw");
    expect(res.status).toBe(401);
    expect(lab.calls).toEqual(["/api/v1/auth/login"]);

    // lab-system 에 계정이 생기면 같은 행(id)으로 들어간다
    lab.accounts.set("old-local@vendor.example", { password: "lab-pw", name: "예전계정" });
    const ok = await login("old-local@vendor.example", "lab-pw");
    expect(ok.status).toBe(201);
    const row = await t.ctx.prisma.user.findUniqueOrThrow({
      where: { email: "old-local@vendor.example" },
    });
    expect(ok.body.user.id).toBe(row.id);
  });

  it("형식이 잘못된 요청은 400", async () => {
    expect((await t.ctx.api.post("auth/login", { email: "guest@e2e.example" })).status).toBe(400);
    expect((await t.ctx.api.post("auth/login", { email: "x", password: "y" })).status).toBe(400);
  });
});

describe("토큰", () => {
  it("토큰이 없거나 위조면 401", async () => {
    expect((await t.ctx.api.get("users/me")).status).toBe(401);
    expect((await t.ctx.api.get("users/me", { token: "forged.token.value" })).status).toBe(401);
  });

  it("비활성으로 바뀐 사용자의 토큰은 바로 401", async () => {
    const token = t.token("member2");
    expect((await t.ctx.api.get("users/me", { token })).status).toBe(200);
    await t.ctx.prisma.user.update({
      where: { id: t.s.users.member2.id },
      data: { isActive: false },
    });
    expect((await t.ctx.api.get("users/me", { token })).status).toBe(401);
    expect((await t.ctx.api.get("plans", { token })).status).toBe(401);
  });
});

describe("자체 계정 만들기는 없다", () => {
  it("POST admin/users 는 404 (관리자도)", async () => {
    const res = await t.ctx.api.post(
      "admin/users",
      { email: "a@vendor.example", name: "a" },
      { token: t.token("admin") },
    );
    expect(res.status).toBe(404);
    expect(await t.ctx.prisma.user.count()).toBe(Object.keys(t.s.users).length);
  });
});
