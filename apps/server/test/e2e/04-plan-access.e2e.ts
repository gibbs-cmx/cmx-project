/**
 * 04. 일정 열람 범위 — 임시 기본값 (사용자 미확정, adr/0003-auth-lab-only.md)
 * 로그인한 사용자 = 모든 일정 열람, 편집 = 소유자 · 지정 편집자 · 관리자. 비활성은 전부 거절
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
  it("로그인한 사용자는 모든 일정을 본다 — 남의 일정은 열람만", async () => {
    const plan1 = await createPlan("member1");
    const plan2 = await createPlan("member2");
    for (const user of ["member1", "member2", "member3", "admin"] as const) {
      expect(await listIds(user)).toEqual([plan1, plan2]);
    }
    const doc = await getDoc(plan1, "member3");
    expect(doc.status).toBe(200);
    expect(doc.body).toMatchObject({ canEdit: false, canManage: false });
  });

  it("편집자가 아닌 사용자 — 문서는 보이고 수정 · 삭제 · 편집자 · command 는 403", async () => {
    const id = await createPlan("member1");
    expect((await getDoc(id, "member3")).status).toBe(200);
    expect((await post(`plans/${id}/update`, { name: "x" }, "member3")).status).toBe(403);
    expect((await post(`plans/${id}/delete`, {}, "member3")).status).toBe(403);
    expect((await post(`plans/${id}/members`, { userIds: [] }, "member3")).status).toBe(403);
    expect(
      (await post(`plans/${id}/commands`, { baseVersion: 0, commands: [task("a")] }, "member3"))
        .status,
    ).toBe(403);
    const row = await t.ctx.prisma.ganttPlan.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: "일정", version: 0, deletedAt: null });
  });

  it("지정 편집자는 편집한다 — 빠지면 다시 열람만", async () => {
    const id = await createPlan("member1");
    const set = await post(`plans/${id}/members`, { userIds: [t.s.users.member3.id] }, "member1");
    expect(set.status).toBe(201);
    const doc = await getDoc(id, "member3");
    expect(doc.body).toMatchObject({ canEdit: true, canManage: false });
    expect(
      (await post(`plans/${id}/commands`, { baseVersion: 0, commands: [task("a")] }, "member3"))
        .status,
    ).toBe(201);
    expect((await post(`plans/${id}/delete`, {}, "member3")).status).toBe(403);

    await post(`plans/${id}/members`, { userIds: [] }, "member1");
    expect((await getDoc(id, "member3")).body).toMatchObject({ canEdit: false });
  });

  it("비활성 사용자는 편집자로 넣을 수 없다", async () => {
    const id = await createPlan("member1");
    const res = await post(`plans/${id}/members`, { userIds: [t.s.users.inactive.id] }, "member1");
    expect(res.status).toBe(400);
  });

  it("비활성 사용자 토큰은 목록 · 만들기 · 문서 모두 401", async () => {
    const id = await createPlan("member1");
    expect((await t.ctx.api.get("plans", { token: t.token("inactive") })).status).toBe(401);
    expect((await post("plans", { name: "x", startDate: START }, "inactive")).status).toBe(401);
    expect((await getDoc(id, "inactive")).status).toBe(401);
  });
});
