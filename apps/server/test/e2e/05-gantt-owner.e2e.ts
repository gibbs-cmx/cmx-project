/**
 * 05. 담당(owner) — 작업마다 자유 글자 (DOMAIN.md 3장, UX 개선 2차 P1-1)
 *
 * 저장 · 다시 읽기 · 지우기 · 되살리기(DeleteTask 의 되돌리기) · 모양 오류 400 · 요약 작업에도 적기.
 * 일정 시작일 2026-11-16(월)
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf, ErrorBody } from "./support/http";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type Saved = ApiOf<GanttService["applyCommands"]>;
type Created = ApiOf<GanttService["create"]>;
type DomainErrorBody = ErrorBody & { code: string; field?: string; commandIndex?: number };

const t = setupSuite();

async function createPlan() {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name: "담당 일정", startDate: "2026-11-16" },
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

describe("담당", () => {
  it("만들 때 · 고칠 때 저장되고 다시 읽어도 남는다, null 로 지운다", async () => {
    const id = await createPlan();
    const r1 = await send(id, 0, [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "a", name: "설계" },
      { type: "CreateTask", taskId: "b", parentId: null, sortKey: "b", owner: "HW 파트" },
    ]);
    expect(r1.status).toBe(201);
    expect(r1.body.tasks.find((x) => x.id === "b")?.owner).toBe("HW 파트");
    // 담당이 없으면 응답에 필드가 없다
    expect(r1.body.tasks.find((x) => x.id === "a")).not.toHaveProperty("owner");

    const r2 = await send(id, 1, [{ type: "UpdateTask", taskId: "a", owner: "김 연구원" }]);
    expect(r2.status).toBe(201);
    // 담당만 바뀐 행 하나만 돌아온다 (계산값은 그대로)
    expect(r2.body.tasks.map((x) => x.id)).toEqual(["a"]);
    let doc = (await getDoc(id)).body;
    expect(taskOf(doc, "a")?.owner).toBe("김 연구원");
    expect(taskOf(doc, "b")?.owner).toBe("HW 파트");

    const r3 = await send(id, 2, [{ type: "UpdateTask", taskId: "b", owner: null }]);
    expect(r3.status).toBe(201);
    doc = (await getDoc(id)).body;
    expect(taskOf(doc, "b")).not.toHaveProperty("owner");
  });

  it("지운 작업을 되살리면(되돌리기 command) 담당도 되살아난다", async () => {
    const id = await createPlan();
    await send(id, 0, [
      { type: "CreateTask", taskId: "p", parentId: null, sortKey: "a", owner: "PM" },
      { type: "CreateTask", taskId: "c", parentId: "p", sortKey: "a", owner: "SW 파트" },
    ]);
    expect((await send(id, 1, [{ type: "DeleteTask", taskId: "p" }])).status).toBe(201);
    // 화면의 실행 취소가 보내는 것과 같은 command
    const back = await send(id, 2, [
      { type: "CreateTask", taskId: "p", parentId: null, sortKey: "a", owner: "PM" },
      { type: "CreateTask", taskId: "c", parentId: "p", sortKey: "a", owner: "SW 파트" },
    ]);
    expect(back.status).toBe(201);
    const doc = (await getDoc(id)).body;
    expect(taskOf(doc, "p")?.owner).toBe("PM");
    expect(taskOf(doc, "c")?.owner).toBe("SW 파트");
  });

  it("요약 작업에도 적을 수 있다", async () => {
    const id = await createPlan();
    await send(id, 0, [
      { type: "CreateTask", taskId: "p", parentId: null, sortKey: "a" },
      { type: "CreateTask", taskId: "c", parentId: "p", sortKey: "a" },
    ]);
    const r = await send(id, 1, [{ type: "UpdateTask", taskId: "p", owner: "PM" }]);
    expect(r.status).toBe(201);
    expect(taskOf((await getDoc(id)).body, "p")?.owner).toBe("PM");
  });

  it.each([
    ["빈 글자", ""],
    ["41자", "가".repeat(41)],
    ["숫자", 7],
  ])("모양 오류 400 — %s", async (_, owner) => {
    const id = await createPlan();
    await send(id, 0, [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "a" }]);
    const r = await send(id, 1, [{ type: "UpdateTask", taskId: "a", owner }]);
    expect(r.status).toBe(400);
    const body = r.body as unknown as DomainErrorBody;
    expect(body).toMatchObject({ code: "INVALID_COMMAND", field: "owner", commandIndex: 0 });
    // 버전은 그대로 — 아무것도 저장되지 않았다
    expect((await getDoc(id)).body.version).toBe(1);
  });
});
