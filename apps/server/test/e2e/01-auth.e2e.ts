/**
 * 01. 인증 — LAB(lab-system 연동) · LOCAL(자체 계정) 로그인, 토큰 · 비활성, 외부 계정 만들기 (adr/0002-auth.md)
 *
 * lab-system 은 이 파일이 띄운 로컬 가짜(support/lab-stub.ts)만 부른다.
 */
import type { UserService } from "../../src/lambda/functions/api-server/user/user.service";

import { assertE2eDatabaseUrl, assertLocalLabUrl } from "./support/env";
import type { ApiOf, ErrorBody } from "./support/http";
import { startLabStub, type LabStub } from "./support/lab-stub";
import { PASSWORD } from "./support/seed";
import { setupSuite } from "./support/suite";

interface LoginBody {
  accessToken: string;
  user: { id: number; email: string; name: string; provider: string; role: string } & Record<
    string,
    unknown
  >;
}
type CodedError = ErrorBody & { code?: string };
type CreatedUser = ApiOf<UserService["createLocal"]>;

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

describe("LAB 로그인 (연동 도메인)", () => {
  it("lab-system 이 확인하면 cmx-project 사용자로 등록(provider LAB, 비밀번호 없음)하고 cmx-project 토큰을 준다", async () => {
    const res = await login("New-Lab@Commax.com", "lab-pw");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: "new-lab@commax.com",
      name: "새연구원",
      provider: "LAB",
      role: "USER",
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");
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
    const me = await t.ctx.api.get<{ id: number; provider: string }>("users/me", {
      token: res.body.accessToken,
    });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: row.id, provider: "LAB" });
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

  it("연동 도메인은 cmx-project 비밀번호로 들어갈 수 없다 — 항상 lab-system 이 확인", async () => {
    // LOCAL 처럼 비밀번호 해시가 있어도 (도메인 연동 전에 만든 계정 등) lab-system 으로 간다
    await t.ctx.prisma.user.create({
      data: {
        email: "old-local@commax.com",
        name: "예전계정",
        provider: "LOCAL",
        passwordHash: (
          await t.ctx.prisma.user.findUniqueOrThrow({ where: { id: t.s.users.guest.id } })
        ).passwordHash,
      },
    });
    const res = await login("old-local@commax.com", PASSWORD);
    expect(res.status).toBe(401);
    expect(lab.calls).toEqual(["/api/v1/auth/login"]);

    // lab-system 이 확인하면 LAB 으로 바뀌고 자체 비밀번호는 지운다
    lab.accounts.set("old-local@commax.com", { password: "lab-pw", name: "예전계정" });
    expect((await login("old-local@commax.com", "lab-pw")).status).toBe(201);
    const row = await t.ctx.prisma.user.findUniqueOrThrow({
      where: { email: "old-local@commax.com" },
    });
    expect(row).toMatchObject({ provider: "LAB", passwordHash: null });
  });
});

describe("LOCAL 로그인 (그 밖의 도메인)", () => {
  it("자체 비밀번호로 확인 — lab-system 을 부르지 않는다", async () => {
    const res = await login("GUEST@e2e.example", PASSWORD);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ id: t.s.users.guest.id, provider: "LOCAL" });
    expect(lab.calls).toEqual([]);
    const me = await t.ctx.api.get<{ id: number }>("users/me", { token: res.body.accessToken });
    expect(me.body.id).toBe(t.s.users.guest.id);
  });

  it("틀린 비밀번호 · 없는 이메일 · 비활성 계정은 같은 401 메시지", async () => {
    for (const [email, password] of [
      ["guest@e2e.example", "nope"],
      ["ghost@e2e.example", PASSWORD],
      ["guest-off@e2e.example", PASSWORD],
    ]) {
      const res = await login(email as string, password as string);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe("이메일 또는 비밀번호가 올바르지 않습니다");
    }
    expect(lab.calls).toEqual([]);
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

describe("외부(LOCAL) 계정 만들기 — POST admin/users", () => {
  const create = (body: Record<string, unknown>, user: "admin" | "member1" | "guest" = "admin") =>
    t.ctx.api.post<CreatedUser & CodedError>("admin/users", body, { token: t.token(user) });

  it("관리자가 만들면 임시 비밀번호를 한 번 주고, 그 비밀번호로 로그인된다", async () => {
    const res = await create({ email: "Partner@Vendor.example", name: " 협력사 " });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: "partner@vendor.example",
      name: "협력사",
      provider: "LOCAL",
      role: "USER",
    });
    expect(res.body.tempPassword).toMatch(/^[A-Za-z0-9_-]{12}$/);
    const ok = await login("partner@vendor.example", res.body.tempPassword);
    expect(ok.status).toBe(201);
    expect(lab.calls).toEqual([]);
  });

  it("관리자가 아니면 403", async () => {
    expect((await create({ email: "a@vendor.example", name: "a" }, "member1")).status).toBe(403);
    expect((await create({ email: "a@vendor.example", name: "a" }, "guest")).status).toBe(403);
  });

  it("연동 도메인 이메일은 400 LAB_DOMAIN_EMAIL, 같은 이메일은 409", async () => {
    const lab1 = await create({ email: "someone@COMMAX.com", name: "x" });
    expect(lab1.status).toBe(400);
    expect(lab1.body.code).toBe("LAB_DOMAIN_EMAIL");
    expect((await create({ email: "guest@e2e.example", name: "x" })).status).toBe(409);
  });
});
