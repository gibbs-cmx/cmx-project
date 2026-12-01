/**
 * 04. 일정 열람 범위 — 임시 기본값 (사용자 미확정, adr/0002-auth.md)
 * LAB 사용자 · 관리자 = 모든 일정, LOCAL(외부) 사용자 = 소유 · 편집자인 일정만. 비활성은 전부 거절
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf } from "./support/http";
import type { UserKey } from "./support/seed";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type List = ApiOf<GanttService["list"]>;
type Created = ApiOf<GanttService["create"]>;

const t = setupSuite();
const START = "2026-11-16";

async function createPlan(user: UserKey, name = "일정") {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name, startDate: START },
    { token: t.token(user) },
  );
  expect(res.status).toBe(201);
  return res.body.id;
}

const listIds = async (user: UserKey) =>
  (await t.ctx.api.get<List>("plans", { token: t.token(user) })).body.map((p) => p.id).sort();
const getDoc = (id: number, user: UserKey) =>
  t.ctx.api.get<Doc>(`plans/${id}`, { token: t.token(user) });
const post = (path: string, body: unknown, user: UserKey) =>
  t.ctx.api.post(path, body, { token: t.token(user) });
const task = (taskId: string) => ({ type: "CreateTask", taskId, parentId: null, sortKey: taskId });

describe("일정 열람 범위", () => {
  it("LAB 사용자 · 관리자는 모든 일정을 보고, LOCAL 사용자는 자기 일정만 본다", async () => {
    const labPlan = await createPlan("member1");
    const guestPlan = await createPlan("guest");
    for (const user of ["member2", "admin"] as const) {
      expect(await listIds(user)).toEqual([labPlan, guestPlan]);
    }
    expect(await listIds("guest")).toEqual([guestPlan]);
    expect(await listIds("guest2")).toEqual([]);
    // LAB 사용자는 외부 사용자 일정도 열람만 된다
    expect((await getDoc(guestPlan, "member2")).body).toMatchObject({ canEdit: false });
  });

  it("LOCAL 사용자에게 남의 일정은 없는 일정처럼 404 — 문서 · 수정 · 삭제 · 편집자 · command 모두", async () => {
    const id = await createPlan("member1");
    expect((await getDoc(id, "guest")).status).toBe(404);
    expect((await post(`plans/${id}/update`, { name: "x" }, "guest")).status).toBe(404);
    expect((await post(`plans/${id}/delete`, {}, "guest")).status).toBe(404);
    expect((await post(`plans/${id}/members`, { userIds: [] }, "guest")).status).toBe(404);
    expect(
      (await post(`plans/${id}/commands`, { baseVersion: 0, commands: [task("a")] }, "guest"))
        .status,
    ).toBe(404);
    const row = await t.ctx.prisma.ganttPlan.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: "일정", version: 0, deletedAt: null });
  });

  it("편집자로 지정된 LOCAL 사용자는 보고 편집한다 — 빠지면 다시 404", async () => {
    const id = await createPlan("member1");
    const set = await post(`plans/${id}/members`, { userIds: [t.s.users.guest.id] }, "member1");
    expect(set.status).toBe(201);
    expect(await listIds("guest")).toEqual([id]);
    const doc = await getDoc(id, "guest");
    expect(doc.body).toMatchObject({ canEdit: true, canManage: false });
    expect(
      (await post(`plans/${id}/commands`, { baseVersion: 0, commands: [task("a")] }, "guest"))
        .status,
    ).toBe(201);
    expect((await post(`plans/${id}/delete`, {}, "guest")).status).toBe(403);

    await post(`plans/${id}/members`, { userIds: [] }, "member1");
    expect(await listIds("guest")).toEqual([]);
    expect((await getDoc(id, "guest")).status).toBe(404);
  });

  it("LOCAL 사용자가 만든 일정은 소유자로 편집 · 관리한다", async () => {
    const id = await createPlan("guest");
    expect((await getDoc(id, "guest")).body).toMatchObject({ canEdit: true, canManage: true });
    expect(
      (await post(`plans/${id}/members`, { userIds: [t.s.users.guest2.id] }, "guest")).status,
    ).toBe(201);
    expect(await listIds("guest2")).toEqual([id]);
  });

  it("비활성 사용자는 편집자로 넣을 수 없다 (LAB · LOCAL)", async () => {
    const id = await createPlan("member1");
    for (const user of ["inactive", "guestInactive"] as const) {
      const res = await post(`plans/${id}/members`, { userIds: [t.s.users[user].id] }, "member1");
      expect(res.status).toBe(400);
    }
  });

  it("비활성 사용자 토큰은 목록 · 만들기 · 문서 모두 401", async () => {
    const id = await createPlan("member1");
    for (const user of ["inactive", "guestInactive"] as const) {
      expect((await t.ctx.api.get("plans", { token: t.token(user) })).status).toBe(401);
      expect((await post("plans", { name: "x", startDate: START }, user)).status).toBe(401);
      expect((await getDoc(id, user)).status).toBe(401);
    }
  });
});
