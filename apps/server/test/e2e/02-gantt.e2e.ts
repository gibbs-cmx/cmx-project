/**
 * 02. 일정 — 문서 · 편집자 · command 저장 (낙관적 잠금 · 순환 차단 · 권한 · 재계산)
 *
 * lab-system 15-gantt.e2e.ts 에서 옮겼다. 바뀐 점 (규칙 변경 — PLAN.md 2장, adr/0002-auth.md):
 * - 주소 gantt-plans → plans
 * - 연결 과제(projectId) 제거 — 과제 표시 · 없는 과제 400 · 과제 PM 편집 · 연결 과제 바꾸기 시험을 뺐고, projectId 를 보내면 400
 * - 개발대기 스위치(dev_preview) 없음 — 그 시험을 뺐다 (LOCAL 사용자 열람 범위는 04-plan-access)
 *
 * 일정 시작일 2026-11-16(월). 공휴일은 테스트마다 비어 있다 (필요한 테스트에서 넣는다)
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf, ErrorBody } from "./support/http";
import type { UserKey } from "./support/seed";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type List = ApiOf<GanttService["list"]>;
type Saved = ApiOf<GanttService["applyCommands"]>;
type Created = ApiOf<GanttService["create"]>;
type DomainErrorBody = ErrorBody & { code: string; commandIndex?: number; taskIds?: string[] };

const t = setupSuite();
const START = "2026-11-16";

async function createPlan() {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name: "개발 일정", startDate: START },
    { token: t.token("member1") },
  );
  expect(res.status).toBe(201);
  return res.body.id;
}

function send(planId: number, baseVersion: number, commands: unknown[], user: UserKey = "member1") {
  return t.ctx.api.post<Saved>(
    `plans/${planId}/commands`,
    { baseVersion, commands },
    { token: t.token(user) },
  );
}

function getDoc(planId: number, user: UserKey = "member1") {
  return t.ctx.api.get<Doc>(`plans/${planId}`, { token: t.token(user) });
}

const createTask = (taskId: string, sortKey: string, over: Record<string, unknown> = {}) => ({
  type: "CreateTask",
  taskId,
  parentId: null,
  sortKey,
  ...over,
});
const fs = (dependencyId: string, predecessorId: string, successorId: string) => ({
  type: "AddDependency",
  dependencyId,
  predecessorId,
  successorId,
  dependencyType: "FS",
  lag: 0,
});

/** a(5일) → b(3일) FS */
const AB = [
  createTask("a", "a", { name: "설계", duration: 5 }),
  createTask("b", "b", { name: "구현", duration: 3 }),
  fs("d1", "a", "b"),
];

const byId = <T extends { id: string }>(rows: readonly T[]) =>
  Object.fromEntries(rows.map((r) => [r.id, r])) as Record<string, T>;

describe("Gantt 일정 문서", () => {
  it("만들기 → 목록 · 문서 (만든 사람이 소유자)", async () => {
    const id = await createPlan();
    const list = await t.ctx.api.get<List>("plans", { token: t.token("member2") });
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      id,
      name: "개발 일정",
      startDate: START,
      ownerId: t.s.users.member1.id,
      taskCount: 0,
      spanStart: null,
      progress: null,
      canEdit: false,
    });

    const doc = await getDoc(id);
    expect(doc.status).toBe(200);
    expect(doc.body).toMatchObject({ version: 0, tasks: [], canEdit: true, canManage: true });
  });

  it("없는 날짜 · 연결 과제(projectId, 이제 없는 필드)는 400, 없는 일정은 404", async () => {
    const token = t.token("member1");
    const bad = await t.ctx.api.post("plans", { name: "x", startDate: "2026-02-30" }, { token });
    expect(bad.status).toBe(400);
    const noProject = await t.ctx.api.post(
      "plans",
      { name: "x", startDate: START, projectId: 1 },
      { token },
    );
    expect(noProject.status).toBe(400);
    expect((await getDoc(99999)).status).toBe(404);
  });

  it("일정 이름에 NUL · 짝 없는 서러게이트가 있으면 400 (만들기 · 수정), 이모지는 된다", async () => {
    const token = t.token("member1");
    for (const name of ["앞\u0000뒤", "\uD800"]) {
      const res = await t.ctx.api.post("plans", { name, startDate: START }, { token });
      expect(res.status).toBe(400);
    }
    const id = await createPlan();
    const bad = await t.ctx.api.post(`plans/${id}/update`, { name: "\u0000" }, { token });
    expect(bad.status).toBe(400);
    const ok = await t.ctx.api.post<Doc>(`plans/${id}/update`, { name: "일정 😀" }, { token });
    expect(ok.body.plan.name).toBe("일정 😀");
  });

  it("삭제는 소유자 · 관리자만, 삭제하면 목록에서 빠지고 404", async () => {
    const id = await createPlan();
    const other = await t.ctx.api.post(`plans/${id}/delete`, {}, { token: t.token("member2") });
    expect(other.status).toBe(403);
    const del = await t.ctx.api.post(`plans/${id}/delete`, {}, { token: t.token("admin") });
    expect(del.status).toBe(201);
    expect((await getDoc(id)).status).toBe(404);
    const list = await t.ctx.api.get<List>("plans", { token: t.token("member1") });
    expect(list.body).toEqual([]);
    expect((await send(id, 0, AB)).status).toBe(404);
  });

  it("편집자 지정 — 소유자만 정하고, 지정된 사람은 편집할 수 있다", async () => {
    const id = await createPlan();
    expect((await send(id, 0, AB, "member2")).status).toBe(403);
    const notOwner = await t.ctx.api.post(
      `plans/${id}/members`,
      { userIds: [t.s.users.member3.id] },
      { token: t.token("member2") },
    );
    expect(notOwner.status).toBe(403);

    const set = await t.ctx.api.post<{ editors: { userId: number }[] }>(
      `plans/${id}/members`,
      { userIds: [t.s.users.member2.id, t.s.users.member1.id] },
      { token: t.token("member1") },
    );
    expect(set.status).toBe(201);
    // 소유자는 목록에 넣지 않는다
    expect(set.body.editors.map((e) => e.userId)).toEqual([t.s.users.member2.id]);
    expect((await getDoc(id, "member2")).body.canEdit).toBe(true);
    expect((await getDoc(id, "member2")).body.canManage).toBe(false);
    expect((await send(id, 0, AB, "member2")).status).toBe(201);
  });
});

describe("Gantt command 저장", () => {
  it("작업 · 의존성 추가 → 응답과 다시 읽은 문서가 계산값까지 같다", async () => {
    const id = await createPlan();
    const res = await send(id, 0, AB);
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(1);
    const saved = byId(res.body.tasks);
    expect(saved.a).toMatchObject({ startDate: "2026-11-16", endDate: "2026-11-20" });
    // FS: a 가 끝난 다음 근무일(월)
    expect(saved.b).toMatchObject({ startDate: "2026-11-23", endDate: "2026-11-25" });
    expect(res.body.dependencies).toEqual([
      { id: "d1", predecessorId: "a", successorId: "b", type: "FS", lag: 0 },
    ]);

    const doc = await getDoc(id);
    expect(doc.body.version).toBe(1);
    expect(byId(doc.body.tasks)).toEqual(saved);
    expect(doc.body.dependencies).toEqual(res.body.dependencies);

    // 목록 요약
    const list = await t.ctx.api.get<List>("plans", { token: t.token("member1") });
    expect(list.body[0]).toMatchObject({
      taskCount: 2,
      spanStart: "2026-11-16",
      spanEnd: "2026-11-25",
      progress: 0,
    });
  });

  it("공휴일은 근무일에서 빠진다", async () => {
    await t.ctx.prisma.holiday.create({
      data: { date: new Date("2026-11-23T00:00:00.000Z"), name: "시험 공휴일" },
    });
    const id = await createPlan();
    const res = await send(id, 0, AB);
    expect(byId(res.body.tasks).b).toMatchObject({
      startDate: "2026-11-24",
      endDate: "2026-11-26",
    });
    const doc = await getDoc(id);
    expect(doc.body.holidays).toEqual([{ date: "2026-11-23", name: "시험 공휴일" }]);
  });

  it("바뀐 행만 돌려준다 — 선행 작업 기간을 늘리면 그 작업과 후행 작업만", async () => {
    const id = await createPlan();
    await send(id, 0, [...AB, createTask("c", "c", { duration: 2 })]);
    const res = await send(id, 1, [{ type: "UpdateTask", taskId: "a", duration: 6 }]);
    expect(res.status).toBe(201);
    expect(res.body.tasks.map((x) => x.id).sort()).toEqual(["a", "b"]);
    expect(byId(res.body.tasks).b.startDate).toBe("2026-11-24");
    expect(res.body.removedTaskIds).toEqual([]);
  });

  it("버전이 다르면 409 — 저장되지 않는다", async () => {
    const id = await createPlan();
    expect((await send(id, 0, AB)).status).toBe(201);
    const stale = await send(id, 0, [createTask("x", "x")]);
    expect(stale.status).toBe(409);
    const doc = await getDoc(id);
    expect(doc.body.version).toBe(1);
    expect(doc.body.tasks.map((x) => x.id).sort()).toEqual(["a", "b"]);
  });

  it("순환 의존성은 400 (code · commandIndex · 순환 작업) — 묶음 전체가 안 되고 버전 그대로", async () => {
    const id = await createPlan();
    await send(id, 0, AB);
    const res = await t.ctx.api.post<DomainErrorBody>(
      `plans/${id}/commands`,
      { baseVersion: 1, commands: [createTask("c", "c"), fs("d2", "b", "a")] },
      { token: t.token("member1") },
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("DEPENDENCY_CYCLE");
    expect(res.body.commandIndex).toBe(1);
    expect(res.body.taskIds?.slice().sort()).toEqual(["a", "b"]);
    expect(res.body.message).toEqual(expect.any(String));
    const doc = await getDoc(id);
    expect(doc.body.version).toBe(1);
    expect(doc.body.tasks.map((x) => x.id).sort()).toEqual(["a", "b"]);
  });

  it("모양이 틀린 command 는 400 INVALID_COMMAND", async () => {
    const id = await createPlan();
    const res = await t.ctx.api.post<DomainErrorBody>(
      `plans/${id}/commands`,
      {
        baseVersion: 0,
        commands: [{ type: "CreateTask", taskId: "a b", parentId: null, sortKey: "a" }],
      },
      { token: t.token("member1") },
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_COMMAND");
    expect(res.body.commandIndex).toBe(0);
  });

  it("같은 버전으로 동시에 두 요청 — 하나만 성공", async () => {
    const id = await createPlan();
    const [r1, r2] = await Promise.all([
      send(id, 0, [createTask("x", "x")]),
      send(id, 0, [createTask("y", "y")]),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const doc = await getDoc(id);
    expect(doc.body.version).toBe(1);
    expect(doc.body.tasks).toHaveLength(1);
  });

  it("일정 시작일을 바꾸면 날짜가 다시 계산되고 version+1", async () => {
    const id = await createPlan();
    await send(id, 0, AB);
    const res = await t.ctx.api.post<Doc>(
      `plans/${id}/update`,
      { startDate: "2026-11-23" },
      { token: t.token("member1") },
    );
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(2);
    expect(res.body.plan.startDate).toBe("2026-11-23");
    const tasks = byId(res.body.tasks);
    expect(tasks.a).toMatchObject({ startDate: "2026-11-23", endDate: "2026-11-27" });
    expect(tasks.b).toMatchObject({ startDate: "2026-11-30", endDate: "2026-12-02" });
    // 이름만 바꾸면 버전 그대로
    const renamed = await t.ctx.api.post<Doc>(
      `plans/${id}/update`,
      { name: "새 이름" },
      { token: t.token("member1") },
    );
    expect(renamed.body.version).toBe(2);
    expect(renamed.body.plan.name).toBe("새 이름");
    // 편집 권한 없는 사람은 403
    const other = await t.ctx.api.post(
      `plans/${id}/update`,
      { name: "x" },
      { token: t.token("member2") },
    );
    expect(other.status).toBe(403);
  });

  it("요약 작업이 됐다가 하위가 없어지면 자기 값(기간 · 진척률)이 되살아난다", async () => {
    const id = await createPlan();
    await send(id, 0, [createTask("p", "a", { duration: 4, progress: 30 })]);
    const summary = await send(id, 1, [
      createTask("c", "a", { parentId: "p", duration: 2, progress: 100 }),
    ]);
    expect(byId(summary.body.tasks).p).toMatchObject({
      duration: 4,
      progress: 30,
      calcDuration: 2,
      calcProgress: 100,
    });
    const leaf = await send(id, 2, [{ type: "DeleteTask", taskId: "c" }]);
    expect(leaf.body.removedTaskIds).toEqual(["c"]);
    expect(byId(leaf.body.tasks).p).toMatchObject({
      duration: 4,
      progress: 30,
      calcDuration: 4,
      calcProgress: 30,
      endDate: "2026-11-19",
    });
    const doc = await getDoc(id);
    expect(doc.body.tasks).toHaveLength(1);
    expect(doc.body.tasks[0]).toMatchObject({ calcDuration: 4, calcProgress: 30 });
  });

  it("위반 경고 — manual 작업이 선행 조건을 어기면 violations 에 담는다 (저장은 안 함)", async () => {
    const id = await createPlan();
    await send(id, 0, AB);
    const res = await send(id, 1, [{ type: "UpdateTask", taskId: "b", startDate: "2026-11-17" }]);
    expect(res.status).toBe(201);
    expect(byId(res.body.tasks).b).toMatchObject({
      mode: "manual",
      manualStart: "2026-11-17",
      startDate: "2026-11-17",
    });
    expect(res.body.violations).toEqual({ b: ["d1"] });
    expect((await getDoc(id)).body.violations).toEqual({ b: ["d1"] });
  });

  it("빈 묶음은 아무것도 바꾸지 않고 지금 version 을 돌려준다 (버전 검사 없음)", async () => {
    const id = await createPlan();
    await send(id, 0, AB);
    for (const base of [1, 0]) {
      const res = await send(id, base, []);
      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        version: 1,
        tasks: [],
        removedTaskIds: [],
        dependencies: [],
        removedDependencyIds: [],
        violations: {},
      });
    }
    expect((await getDoc(id)).body.version).toBe(1);
  });

  it("저장 뒤 수정 시각은 지금 시각 — 목록 · 작업 · 의존성 모두 (DB 세션 시간대와 무관)", async () => {
    const id = await createPlan();
    await send(id, 0, AB);
    // 일괄 UPDATE 를 타도록 이미 있는 작업 · 의존성을 고친다
    const res = await send(id, 1, [
      { type: "UpdateTask", taskId: "a", duration: 6 },
      { type: "UpdateDependency", dependencyId: "d1", lag: 1 },
    ]);
    expect(res.status).toBe(201);
    const near = (at: Date | string) =>
      expect(Math.abs(new Date(at).getTime() - Date.now())).toBeLessThan(60_000);

    const list = await t.ctx.api.get<List>("plans", { token: t.token("member1") });
    near(list.body[0].updatedAt);
    const task = await t.ctx.prisma.ganttTask.findFirstOrThrow({ where: { planId: id, id: "a" } });
    near(task.updatedAt);
    const dep = await t.ctx.prisma.ganttDependency.findFirstOrThrow({
      where: { planId: id, id: "d1" },
    });
    near(dep.updatedAt);
  });
});

describe("Gantt — 저장 뒤 캘린더가 바뀌었을 때", () => {
  /** a(11-16~20) → b(11-23~25) 를 저장한 뒤 a 기간 안(11-20 금)에 공휴일이 생긴다 → 지금 캘린더로는 a 11-16~23, b 11-24~26 */
  async function planThenHoliday() {
    const id = await createPlan();
    await send(id, 0, AB);
    await t.ctx.prisma.holiday.create({
      data: { date: new Date("2026-11-20T00:00:00.000Z"), name: "새 공휴일" },
    });
    return id;
  }

  it("GET 문서는 지금 캘린더로 계산한 값을 준다 (저장값은 그대로)", async () => {
    const id = await planThenHoliday();
    const doc = await getDoc(id);
    const tasks = byId(doc.body.tasks);
    expect(tasks.a).toMatchObject({ startDate: "2026-11-16", endDate: "2026-11-23" });
    expect(tasks.b).toMatchObject({ startDate: "2026-11-24", endDate: "2026-11-26" });
    expect(doc.body.version).toBe(1);
    const stored = await t.ctx.prisma.ganttTask.findFirstOrThrow({
      where: { planId: id, id: "b" },
    });
    expect(stored.startDate.toISOString().slice(0, 10)).toBe("2026-11-23");
  });

  it("mode 만 manual 로 바꾸면 새 캘린더 기준 시작일을 쓰고, 낡은 행도 함께 맞춰 저장한다", async () => {
    const id = await planThenHoliday();
    const res = await send(id, 1, [{ type: "UpdateTask", taskId: "b", mode: "manual" }]);
    expect(res.status).toBe(201);
    const saved = byId(res.body.tasks);
    expect(saved.b).toMatchObject({
      mode: "manual",
      manualStart: "2026-11-24",
      startDate: "2026-11-24",
      endDate: "2026-11-26",
    });
    // a 는 command 대상이 아니지만 저장값이 낡아 함께 저장된다
    expect(saved.a).toMatchObject({ endDate: "2026-11-23" });
    expect(res.body.violations).toEqual({});
    const stored = await t.ctx.prisma.ganttTask.findMany({
      where: { planId: id },
      orderBy: { id: "asc" },
    });
    expect(stored.map((r) => r.endDate.toISOString().slice(0, 10))).toEqual([
      "2026-11-23",
      "2026-11-26",
    ]);
  });
});
