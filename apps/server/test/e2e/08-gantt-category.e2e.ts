/**
 * 08. 구분(category) — 작업마다 자유 글자 1~20자, 막대 색 · 범례에 쓴다 (DOMAIN.md 3장, 2026-12-01 수정안)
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
    { name: "구분 일정", startDate: "2026-11-16" },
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

describe("구분", () => {
  it("만들 때 · 고칠 때 저장되고(20자) 다시 읽어도 남는다, null 로 지운다", async () => {
    const id = await createPlan();
    const r1 = await send(id, 0, [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "a", name: "설계" },
      { type: "CreateTask", taskId: "b", parentId: null, sortKey: "b", category: "PP Sample" },
    ]);
    expect(r1.status).toBe(201);
    expect(r1.body.tasks.find((x) => x.id === "b")?.category).toBe("PP Sample");
    // 구분가 없으면 응답에 필드가 없다
    expect(r1.body.tasks.find((x) => x.id === "a")).not.toHaveProperty("category");

    const long = "가".repeat(20);
    const r2 = await send(id, 1, [{ type: "UpdateTask", taskId: "a", category: long }]);
    expect(r2.status).toBe(201);
    // 구분만 바뀐 행 하나만 돌아온다 (계산값은 그대로)
    expect(r2.body.tasks.map((x) => x.id)).toEqual(["a"]);
    let doc = (await getDoc(id)).body;
    expect(taskOf(doc, "a")?.category).toBe(long);
    expect(taskOf(doc, "b")?.category).toBe("PP Sample");

    const r3 = await send(id, 2, [{ type: "UpdateTask", taskId: "b", category: null }]);
    expect(r3.status).toBe(201);
    doc = (await getDoc(id)).body;
    expect(taskOf(doc, "b")).not.toHaveProperty("category");
  });

  it("지운 작업을 되살리면(되돌리기 command) 구분도 되살아난다, 요약 작업에도 적을 수 있다", async () => {
    const id = await createPlan();
    await send(id, 0, [
      { type: "CreateTask", taskId: "p", parentId: null, sortKey: "a", category: "ES" },
      { type: "CreateTask", taskId: "c", parentId: "p", sortKey: "a", category: "SW" },
    ]);
    expect(
      (await send(id, 1, [{ type: "UpdateTask", taskId: "p", category: "Lobby" }])).status,
    ).toBe(201);
    expect((await send(id, 2, [{ type: "DeleteTask", taskId: "p" }])).status).toBe(201);
    const back = await send(id, 3, [
      { type: "CreateTask", taskId: "p", parentId: null, sortKey: "a", category: "Lobby" },
      { type: "CreateTask", taskId: "c", parentId: "p", sortKey: "a", category: "SW" },
    ]);
    expect(back.status).toBe(201);
    const doc = (await getDoc(id)).body;
    expect(taskOf(doc, "p")?.category).toBe("Lobby");
    expect(taskOf(doc, "c")?.category).toBe("SW");
  });

  it.each([
    ["빈 글자", ""],
    ["21자", "가".repeat(21)],
    ["숫자", 7],
  ])("모양 오류 400 — %s", async (_, category) => {
    const id = await createPlan();
    await send(id, 0, [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "a" }]);
    const r = await send(id, 1, [{ type: "UpdateTask", taskId: "a", category }]);
    expect(r.status).toBe(400);
    const body = r.body as unknown as DomainErrorBody;
    expect(body).toMatchObject({ code: "INVALID_COMMAND", field: "category", commandIndex: 0 });
    expect((await getDoc(id)).body.version).toBe(1);
  });
});
