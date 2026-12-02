/**
 * 07. 요약 작업 의존성 (DOMAIN.md 4.1, 2026-12-01 수정안 — MS Project 방식)
 *
 * 요약이 선행 · 후행인 의존성 저장 · 계산 · 위반, 조상 · 자손 사이 의존성 400, 내포 순환 400,
 * 의존성이 걸린 작업 아래에 하위 넣기 허용. 일정 시작일 2026-11-16(월), 공휴일 없음 가정(11월 셋째 · 넷째 주).
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf, ErrorBody } from "./support/http";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type Saved = ApiOf<GanttService["applyCommands"]>;
type Created = ApiOf<GanttService["create"]>;
type DomainErrorBody = ErrorBody & { code: string; commandIndex?: number };

const t = setupSuite();

async function createPlan() {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name: "요약 의존성 일정", startDate: "2026-11-16" },
    { token: t.token("member1") },
  );
  expect(res.status).toBe(201);
  return res.body.id;
}

function send(planId: number, baseVersion: number, commands: unknown[]) {
  return t.ctx.api.post<Saved>(
    `plans/${planId}/commands`,
    { baseVersion, commands },
    { token: t.token("member1") },
  );
}

const getDoc = (planId: number) =>
  t.ctx.api.get<Doc>(`plans/${planId}`, { token: t.token("member1") });

const taskOf = (doc: Doc, id: string) => doc.tasks.find((x) => x.id === id);

const link = (predecessorId: string, successorId: string) => ({
  type: "AddDependency",
  dependencyId: `${predecessorId}_${successorId}`,
  predecessorId,
  successorId,
  dependencyType: "FS",
  lag: 0,
});

/** x(3일) · 요약 s(하위 a 2일 · m manual 11-16) · y */
async function seeded() {
  const id = await createPlan();
  const r = await send(id, 0, [
    { type: "CreateTask", taskId: "x", parentId: null, sortKey: "a", duration: 3 },
    { type: "CreateTask", taskId: "s", parentId: null, sortKey: "b" },
    { type: "CreateTask", taskId: "a", parentId: "s", sortKey: "a", duration: 2 },
    {
      type: "CreateTask",
      taskId: "m",
      parentId: "s",
      sortKey: "b",
      mode: "manual",
      manualStart: "2026-11-16",
    },
    { type: "CreateTask", taskId: "y", parentId: null, sortKey: "c" },
  ]);
  expect(r.status).toBe(201);
  return id;
}

describe("요약 작업 의존성", () => {
  it("요약이 후행 — auto 하위는 밀리고 manual 하위는 위반, 요약이 선행 — 롤업 끝 뒤", async () => {
    const id = await seeded();
    const r = await send(id, 1, [link("x", "s"), link("s", "y")]);
    expect(r.status).toBe(201);
    // 저장 응답의 위반 — manual 하위 m 이 요약 s 에 걸린 x → s 를 어긴다
    expect(r.body.violations).toEqual({ m: ["x_s"] });

    const doc = (await getDoc(id)).body;
    expect(doc.dependencies.map((d) => d.id).sort()).toEqual(["s_y", "x_s"]);
    expect(taskOf(doc, "a")?.startDate).toBe("2026-11-19");
    expect(taskOf(doc, "m")?.startDate).toBe("2026-11-16");
    // s = 11-16(m) ~ 11-20(a 끝), y 는 그 다음 근무일 11-23(월)
    expect(taskOf(doc, "s")?.endDate).toBe("2026-11-20");
    expect(taskOf(doc, "y")?.startDate).toBe("2026-11-23");
    expect(doc.violations).toEqual({ m: ["x_s"] });
  });

  it("조상 · 자손 사이 의존성은 400 HIERARCHY_DEPENDENCY, 저장되지 않는다", async () => {
    const id = await seeded();
    for (const [p, s] of [
      ["s", "a"],
      ["a", "s"],
    ]) {
      const r = await send(id, 1, [link(p, s)]);
      expect(r.status).toBe(400);
      expect(r.body as unknown as DomainErrorBody).toMatchObject({
        code: "HIERARCHY_DEPENDENCY",
        commandIndex: 0,
      });
    }
    expect((await getDoc(id)).body.version).toBe(1);
  });

  it("요약 ↔ 하위 내포를 거치는 순환은 400 DEPENDENCY_CYCLE (a → y → s)", async () => {
    const id = await seeded();
    const r = await send(id, 1, [link("a", "y"), link("y", "s")]);
    expect(r.status).toBe(400);
    expect(r.body as unknown as DomainErrorBody).toMatchObject({
      code: "DEPENDENCY_CYCLE",
      commandIndex: 1,
    });
  });

  it("의존성이 걸린 작업 아래에 하위를 넣을 수 있다 — 걸린 의존성은 요약 의존성이 된다", async () => {
    const id = await seeded();
    expect((await send(id, 1, [link("x", "y")])).status).toBe(201);
    const r = await send(id, 2, [
      { type: "CreateTask", taskId: "y1", parentId: "y", sortKey: "a", duration: 2 },
    ]);
    expect(r.status).toBe(201);
    const doc = (await getDoc(id)).body;
    // y1 은 x(11-16~18) 뒤 11-19 부터
    expect(taskOf(doc, "y1")?.startDate).toBe("2026-11-19");
    expect(taskOf(doc, "y")?.startDate).toBe("2026-11-19");
  });
});
