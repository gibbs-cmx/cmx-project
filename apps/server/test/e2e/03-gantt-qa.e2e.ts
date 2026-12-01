/**
 * 03. 일정 — QA 보강 (02-gantt 에 없는 사례)
 * 권한(편집 권한 없음 · 지정 편집자 · 관리자 · 퇴사자) · 삭제된 일정 · raw UPDATE 바인딩 ·
 * 다른 일정의 작업 id · 작업 5,000개 상한 · 트랜잭션 롤백 · 요청 모양
 *
 * lab-system 16-gantt-qa.e2e.ts 에서 옮겼다. 바뀐 점: 주소 gantt-plans → plans,
 * 연결 과제 PM(보류 · 완료 과제) 시험은 연결 과제를 뺐으므로(PLAN.md 2장) 뺐다
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf, ErrorBody } from "./support/http";
import type { UserKey } from "./support/seed";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type Saved = ApiOf<GanttService["applyCommands"]>;
type Created = ApiOf<GanttService["create"]>;
type DomainErrorBody = ErrorBody & { code?: string; commandIndex?: number };

const t = setupSuite();
const START = "2026-11-16";

async function createPlan(user: UserKey = "member1") {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name: "QA 일정", startDate: START },
    { token: t.token(user) },
  );
  expect(res.status).toBe(201);
  return res.body.id;
}

function send(planId: number, baseVersion: number, commands: unknown[], user: UserKey = "member1") {
  return t.ctx.api.post<Saved & DomainErrorBody>(
    `plans/${planId}/commands`,
    { baseVersion, commands },
    { token: t.token(user) },
  );
}

function post(path: string, body: unknown, user: UserKey) {
  return t.ctx.api.post<DomainErrorBody>(path, body, { token: t.token(user) });
}

function getDoc(planId: number, user: UserKey = "member1") {
  return t.ctx.api.get<Doc>(`plans/${planId}`, { token: t.token(user) });
}

async function version(planId: number) {
  const p = await t.ctx.prisma.ganttPlan.findUniqueOrThrow({ where: { id: planId } });
  return p.version;
}

const createTask = (taskId: string, sortKey: string, over: Record<string, unknown> = {}) => ({
  type: "CreateTask",
  taskId,
  parentId: null,
  sortKey,
  ...over,
});

describe("QA 권한", () => {
  it("편집 권한이 없는 구성원 — command · update · members · delete 모두 403, 아무것도 안 바뀐다", async () => {
    const id = await createPlan();
    await send(id, 0, [createTask("a", "a")]);
    expect((await send(id, 1, [{ type: "DeleteTask", taskId: "a" }], "member2")).status).toBe(403);
    expect((await post(`plans/${id}/update`, { name: "탈취" }, "member2")).status).toBe(403);
    expect((await post(`plans/${id}/update`, { startDate: "2026-12-01" }, "member2")).status).toBe(
      403,
    );
    expect(
      (await post(`plans/${id}/members`, { userIds: [t.s.users.member2.id] }, "member2")).status,
    ).toBe(403);
    expect((await post(`plans/${id}/delete`, {}, "member2")).status).toBe(403);

    const doc = await getDoc(id, "member2");
    expect(doc.status).toBe(200); // 열람은 된다
    expect(doc.body).toMatchObject({ version: 1, canEdit: false, canManage: false });
    expect(doc.body.plan).toMatchObject({ name: "QA 일정", startDate: START });
    expect(doc.body.tasks.map((x) => x.id)).toEqual(["a"]);
    expect(doc.body.editors).toEqual([]);
  });

  it("지정 편집자 — 편집 · update 는 되고 삭제 · 편집자 지정은 403, 편집자에서 빠지면 곧바로 403", async () => {
    const id = await createPlan();
    await post(`plans/${id}/members`, { userIds: [t.s.users.member2.id] }, "member1");
    expect((await send(id, 0, [createTask("a", "a")], "member2")).status).toBe(201);
    expect((await post(`plans/${id}/update`, { name: "바꾼 이름" }, "member2")).status).toBe(201);
    expect((await post(`plans/${id}/delete`, {}, "member2")).status).toBe(403);
    expect(
      (await post(`plans/${id}/members`, { userIds: [t.s.users.member3.id] }, "member2")).status,
    ).toBe(403);

    await post(`plans/${id}/members`, { userIds: [] }, "member1");
    expect((await send(id, 1, [createTask("b", "b")], "member2")).status).toBe(403);
    expect((await getDoc(id, "member2")).body.canEdit).toBe(false);
  });

  it("관리자 — 남의 일정에 command · update · members · delete 모두 된다", async () => {
    const id = await createPlan();
    expect((await send(id, 0, [createTask("a", "a")], "admin")).status).toBe(201);
    expect((await post(`plans/${id}/update`, { name: "관리자" }, "admin")).status).toBe(201);
    expect(
      (await post(`plans/${id}/members`, { userIds: [t.s.users.member3.id] }, "admin")).status,
    ).toBe(201);
    expect((await post(`plans/${id}/delete`, {}, "admin")).status).toBe(201);
  });

  it("퇴사자 토큰은 목록 · 문서 · command 모두 막힌다", async () => {
    const id = await createPlan();
    const list = await t.ctx.api.get("plans", { token: t.token("inactive") });
    expect([401, 403]).toContain(list.status);
    expect([401, 403]).toContain((await getDoc(id, "inactive")).status);
    expect([401, 403]).toContain((await send(id, 0, [createTask("a", "a")], "inactive")).status);
  });

  it("삭제된 일정 — 문서 · update · members · delete · command 모두 404", async () => {
    const id = await createPlan();
    await post(`plans/${id}/delete`, {}, "member1");
    expect((await getDoc(id)).status).toBe(404);
    expect((await post(`plans/${id}/update`, { name: "x" }, "member1")).status).toBe(404);
    expect((await post(`plans/${id}/members`, { userIds: [] }, "member1")).status).toBe(404);
    expect((await post(`plans/${id}/delete`, {}, "member1")).status).toBe(404);
    expect((await send(id, 0, [], "member1")).status).toBe(404);
  });
});

describe("QA raw UPDATE 바인딩", () => {
  const NAMES = [
    "따옴표 ' 하나",
    'big "quote"',
    "백슬래시 \\ 와 \\' 섞기",
    "'); DROP TABLE gantt_tasks; --",
    "$1 $2 %s %% ::date",
    "이모지 🎉👩‍👩‍👧‍👦🇰🇷",
    "줄\n바꿈\t탭",
    "가".repeat(200),
    "😀".repeat(100), // UTF-16 200자 = 글자 100개
  ];

  it("이름 · sortKey 를 UPDATE 경로로 바꾼 뒤 다시 읽으면 바이트 그대로", async () => {
    const id = await createPlan();
    const ids = NAMES.map((_, i) => `n${i}`);
    expect(
      (
        await send(
          id,
          0,
          ids.map((x, i) => createTask(x, `k${i}x`)),
        )
      ).status,
    ).toBe(201);
    // 이름 변경 + 255자 sortKey 로 이동 → createMany 가 아닌 raw UPDATE … FROM VALUES 경로
    const longKey = `${"z".repeat(254)}y`;
    const res = await send(id, 1, [
      ...NAMES.map((name, i) => ({ type: "UpdateTask", taskId: ids[i], name })),
      { type: "MoveTask", taskId: "n0", parentId: null, sortKey: longKey },
    ]);
    expect(res.status).toBe(201);
    const doc = await getDoc(id);
    const byId = Object.fromEntries(doc.body.tasks.map((x) => [x.id, x]));
    NAMES.forEach((name, i) => expect(byId[ids[i] as string]?.name).toBe(name));
    expect(byId.n0?.sortKey).toBe(longKey);
    const rows = await t.ctx.prisma.ganttTask.findMany({ where: { planId: id } });
    expect(rows).toHaveLength(NAMES.length);
    expect(await t.ctx.prisma.ganttTask.count()).toBe(NAMES.length); // 표가 그대로
  });

  it("이름에 NUL 문자 — 500 이 아니라 400 이고, 버전 · 행이 그대로", async () => {
    const id = await createPlan();
    await send(id, 0, [createTask("a", "a")]);
    const upd = await send(id, 1, [{ type: "UpdateTask", taskId: "a", name: "앞\u0000뒤" }]);
    const crt = await send(id, 1, [createTask("b", "b", { name: "\u0000" })]);
    // 롤백은 먼저 확인한다 (상태 코드와 따로)
    expect(await version(id)).toBe(1);
    expect((await getDoc(id)).body.tasks.map((x) => x.name)).toEqual([""]);
    // [버그 재현] 지금은 둘 다 500 (Postgres text 에 NUL 을 넣지 못함) — 모양 검사에서 400 이어야 한다
    expect({ update: upd.status, create: crt.status }).toEqual({ update: 400, create: 400 });
  });
});

describe("QA 다른 일정의 작업 id", () => {
  it("다른 일정의 작업을 가리키면 없는 작업이고, 같은 id 로 만들어도 서로 섞이지 않는다", async () => {
    const p1 = await createPlan();
    await send(p1, 0, [
      createTask("a", "a", { name: "일정1-a", duration: 5 }),
      createTask("b", "b"),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    const p2 = await createPlan("member2");
    const upd = await send(p2, 0, [{ type: "UpdateTask", taskId: "a", name: "x" }], "member2");
    expect(upd.status).toBe(400);
    expect(upd.body.code).toBe("TASK_NOT_FOUND");
    const dep = await send(
      p2,
      0,
      [
        createTask("x", "x"),
        {
          type: "AddDependency",
          dependencyId: "d9",
          predecessorId: "a",
          successorId: "x",
          dependencyType: "FS",
          lag: 0,
        },
      ],
      "member2",
    );
    expect(dep.status).toBe(400);
    expect(
      (await send(p2, 0, [{ type: "RemoveDependency", dependencyId: "d1" }], "member2")).status,
    ).toBe(400);

    // 같은 id 로 만들고 지워도 일정1 은 그대로
    expect((await send(p2, 0, [createTask("a", "a", { name: "일정2-a" })], "member2")).status).toBe(
      201,
    );
    expect((await send(p2, 1, [{ type: "DeleteTask", taskId: "a" }], "member2")).status).toBe(201);
    const doc1 = await getDoc(p1);
    expect(doc1.body.version).toBe(1);
    expect(doc1.body.tasks.map((x) => [x.id, x.name]).sort()).toEqual([
      ["a", "일정1-a"],
      ["b", ""],
    ]);
    expect(doc1.body.dependencies.map((d) => d.id)).toEqual(["d1"]);
    expect(doc1.body.tasks.find((x) => x.id === "b")?.startDate).toBe("2026-11-23");
  });
});

describe("QA 작업 5,000개 상한", () => {
  it("5,000개까지 되고 넘으면 400 TOO_MANY_TASKS — 버전 · 행 그대로", async () => {
    const id = await createPlan();
    const day = new Date(`${START}T00:00:00.000Z`);
    await t.ctx.prisma.ganttTask.createMany({
      data: Array.from({ length: 4999 }, (_, i) => ({
        planId: id,
        id: `t${i}`,
        parentId: null,
        sortKey: `k${i}x`,
        name: "",
        mode: "auto",
        duration: 1,
        progress: 0,
        manualStart: null,
        startDate: day,
        endDate: day,
        calcDuration: 1,
        calcProgress: 0,
      })),
    });
    const over = await send(id, 0, [createTask("n1", "n1"), createTask("n2", "n2")]);
    expect(over.status).toBe(400);
    expect(over.body.code).toBe("TOO_MANY_TASKS");
    expect(await version(id)).toBe(0);
    expect(await t.ctx.prisma.ganttTask.count({ where: { planId: id } })).toBe(4999);

    const ok = await send(id, 0, [createTask("n1", "n1")]);
    expect(ok.status).toBe(201);
    expect(await t.ctx.prisma.ganttTask.count({ where: { planId: id } })).toBe(5000);
    const again = await send(id, 1, [createTask("n2", "n2")]);
    expect(again.status).toBe(400);
    expect(again.body.code).toBe("TOO_MANY_TASKS");
    // 지우고 만들면(개수 그대로) 된다
    expect(
      (await send(id, 1, [{ type: "DeleteTask", taskId: "t0" }, createTask("n2", "n2")])).status,
    ).toBe(201);
  }, 60_000);
});

describe("QA 트랜잭션 · 요청 모양", () => {
  it("묶음 앞쪽이 성공해도 뒤에서 실패하면 아무것도 저장되지 않는다 (작업 · 의존성 · 버전)", async () => {
    const id = await createPlan();
    await send(id, 0, [createTask("a", "a"), createTask("b", "b")]);
    const res = await send(id, 1, [
      { type: "UpdateTask", taskId: "a", duration: 7, name: "바뀜" },
      createTask("c", "c"),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 0,
      },
      { type: "DeleteTask", taskId: "b" },
      { type: "UpdateTask", taskId: "b", name: "지운 작업" }, // 실패
    ]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "TASK_NOT_FOUND", commandIndex: 4 });
    expect(await version(id)).toBe(1);
    const rows = await t.ctx.prisma.ganttTask.findMany({
      where: { planId: id },
      orderBy: { id: "asc" },
    });
    expect(rows.map((r) => [r.id, r.name, r.duration])).toEqual([
      ["a", "", 1],
      ["b", "", 1],
    ]);
    expect(await t.ctx.prisma.ganttDependency.count({ where: { planId: id } })).toBe(0);
  });

  it("일정 시작일을 바꾸면 그 전 버전으로 보낸 command 는 409", async () => {
    const id = await createPlan();
    await send(id, 0, [createTask("a", "a")]);
    await post(`plans/${id}/update`, { startDate: "2026-11-23" }, "member1");
    expect((await send(id, 1, [createTask("b", "b")])).status).toBe(409);
    expect((await send(id, 2, [createTask("b", "b")])).status).toBe(201);
  });

  it("baseVersion · commands 모양이 틀리면 400 (저장 없음)", async () => {
    const id = await createPlan();
    const token = t.token("member1");
    for (const body of [
      { commands: [] },
      { baseVersion: 0.5, commands: [] },
      { baseVersion: 0, commands: {} },
      { baseVersion: 0, commands: "[]" },
      { baseVersion: 0 },
      {
        baseVersion: 0,
        commands: Array.from({ length: 501 }, () => ({ type: "IndentTask", taskId: "a" })),
      },
      { baseVersion: 0, commands: [null] },
    ]) {
      const res = await t.ctx.api.post(`plans/${id}/commands`, body, { token });
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    expect(await version(id)).toBe(0);
  });
});
