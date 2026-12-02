/**
 * 10. 일정 목록 요약 · 관리 (P1-13 · P1-11)
 *
 * 목록 응답의 요약 값(기간 · 진척 · 작업 수 · 다음 마일스톤 · 지연 수 · 마지막으로 고친 사람 · canManage),
 * 복제(POST plans/:id/duplicate), 편집자 이메일 찾기(GET users/lookup), 삭제는 표시만(소프트 삭제),
 * 목록 응답 시간(일정 50개 · 작업 1,000개짜리 섞어서).
 * "오늘"은 실제 KST 오늘이라 지난 날 = 2026-01, 앞날 = 2029~2030 으로 잡는다. 공휴일 없음.
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";
import type { UserService } from "../../src/lambda/functions/api-server/user/user.service";

import type { ApiOf, ErrorBody } from "./support/http";
import type { UserKey } from "./support/seed";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type List = ApiOf<GanttService["list"]>;
type Created = ApiOf<GanttService["create"]>;
type Duplicated = ApiOf<GanttService["duplicate"]>;
type Members = ApiOf<GanttService["setMembers"]>;
type Lookup = ApiOf<UserService["lookupByEmail"]>;

const t = setupSuite();
const START = "2026-01-05";

async function createPlan(user: UserKey, name = "일정") {
  const res = await t.ctx.api.post<Created>(
    "plans",
    { name, startDate: START },
    { token: t.token(user) },
  );
  expect(res.status).toBe(201);
  return res.body.id;
}

const send = (planId: number, baseVersion: number, commands: unknown[], user: UserKey) =>
  t.ctx.api.post(`plans/${planId}/commands`, { baseVersion, commands }, { token: t.token(user) });
const list = async (user: UserKey) =>
  (await t.ctx.api.get<List>("plans", { token: t.token(user) })).body;
const getDoc = async (id: number, user: UserKey = "member1") =>
  (await t.ctx.api.get<Doc>(`plans/${id}`, { token: t.token(user) })).body;

const manual = (
  taskId: string,
  parentId: string | null,
  sortKey: string,
  manualStart: string,
  duration: number,
  progress = 0,
) => ({
  type: "CreateTask",
  taskId,
  parentId,
  sortKey,
  name: taskId,
  mode: "manual",
  manualStart,
  duration,
  progress,
});

/**
 * S(요약: a 지난 · 50%, b 앞날) · m1(지난 마일스톤 · 완료) · m2(앞날 마일스톤) · late(지난 · 0%) · done(지난 · 100%) · a → b
 */
async function seeded() {
  const id = await createPlan("member1", "요약 일정");
  const r = await send(
    id,
    0,
    [
      { type: "CreateTask", taskId: "S", parentId: null, sortKey: "a", name: "단계" },
      manual("a", "S", "a", "2026-01-05", 3, 50),
      manual("b", "S", "b", "2030-01-07", 5),
      manual("m1", null, "b", "2026-01-12", 0, 100),
      manual("m2", null, "c", "2029-06-04", 0),
      manual("m3", null, "d", "2029-09-03", 0),
      manual("late", null, "e", "2026-02-02", 2),
      manual("done", null, "f", "2026-02-02", 2, 100),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "SS",
        lag: 2,
      },
    ],
    "member1",
  );
  expect(r.status).toBe(201);
  return id;
}

describe("일정 목록 요약", () => {
  it("기간 · 진척(최상위 기간 가중) · 작업 수 · 다음 마일스톤 · 지연 수", async () => {
    const id = await seeded();
    const empty = await createPlan("member2", "빈 일정");
    const doc = await getDoc(id);
    const rows = await list("member1");
    const row = rows.find((p) => p.id === id)!;

    const tops = doc.tasks.filter((x) => x.parentId === null);
    const weight = tops.reduce((s, x) => s + x.calcDuration, 0);
    const weighted = tops.reduce((s, x) => s + x.calcDuration * x.calcProgress, 0);
    const b = doc.tasks.find((x) => x.id === "b")!;
    expect(row).toMatchObject({
      taskCount: 8,
      spanStart: "2026-01-05",
      spanEnd: b.endDate,
      progress: Math.round(weighted / weight),
      // a(50%, 지난) · late(0%, 지난) — 요약 S · 완료 done · 완료 마일스톤 m1 은 빼고
      lateCount: 2,
      nextMilestone: { name: "m2", date: "2029-06-04" },
      ownerName: "김구성",
      updatedByName: "김구성",
      canEdit: true,
      canManage: true,
    });
    expect(rows.find((p) => p.id === empty)).toMatchObject({
      taskCount: 0,
      spanStart: null,
      spanEnd: null,
      progress: null,
      lateCount: 0,
      nextMilestone: null,
      canEdit: false,
      canManage: false,
    });
  });

  it("지난 마일스톤이 미완료면 그것이 다음 마일스톤 (지연으로도 센다)", async () => {
    const id = await createPlan("member1");
    await send(
      id,
      0,
      [manual("old", null, "a", "2026-01-07", 0), manual("new", null, "b", "2029-01-08", 0)],
      "member1",
    );
    const row = (await list("member1")).find((p) => p.id === id)!;
    expect(row).toMatchObject({
      nextMilestone: { name: "old", date: "2026-01-07" },
      lateCount: 1,
    });
  });

  it("마지막으로 고친 사람 — 편집자가 저장하면 그 사람, 이름 바꾸기도", async () => {
    const id = await createPlan("member1");
    await t.ctx.api.post(
      `plans/${id}/members`,
      { userIds: [t.s.users.member2.id] },
      { token: t.token("member1") },
    );
    await send(id, 0, [manual("x", null, "a", "2029-01-08", 1)], "member2");
    expect((await list("member3")).find((p) => p.id === id)).toMatchObject({
      updatedByName: "박구성",
      canEdit: false,
      canManage: false,
    });
    await t.ctx.api.post(`plans/${id}/update`, { name: "새 이름" }, { token: t.token("admin") });
    const row = (await list("member1")).find((p) => p.id === id)!;
    expect(row).toMatchObject({ name: "새 이름", updatedByName: "관리자" });
    expect((await getDoc(id)).plan.updatedByName).toBe("관리자");
  });
});

describe("복제", () => {
  it("작업 · 의존성(계산값 포함)을 그대로 — 복제한 사람이 소유자, 편집자는 옮기지 않음", async () => {
    const id = await seeded();
    await t.ctx.api.post(
      `plans/${id}/members`,
      { userIds: [t.s.users.member2.id] },
      { token: t.token("member1") },
    );
    // 열람만 되는 사용자도 복제할 수 있다
    const res = await t.ctx.api.post<Duplicated>(
      `plans/${id}/duplicate`,
      {},
      { token: t.token("member3") },
    );
    expect(res.status).toBe(201);
    const copyId = res.body.id;
    expect(copyId).not.toBe(id);

    const [src, copy] = [await getDoc(id), await getDoc(copyId, "member3")];
    expect(copy.plan).toMatchObject({
      name: "요약 일정 (사본)",
      startDate: START,
      ownerName: "이구성",
    });
    expect(copy).toMatchObject({ version: 0, editors: [], canEdit: true, canManage: true });
    const byId = <T extends { id: string }>(xs: readonly T[]) =>
      [...xs].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(byId(copy.tasks)).toEqual(byId(src.tasks));
    expect(byId(copy.dependencies)).toEqual(byId(src.dependencies));
    expect(copy.violations).toEqual(src.violations);

    // 원본은 그대로, 사본을 고쳐도 원본은 안 바뀐다
    const edit = await send(
      copyId,
      0,
      [{ type: "UpdateTask", taskId: "late", name: "사본에서 고침" }],
      "member3",
    );
    expect(edit.status).toBe(201);
    expect((await getDoc(id)).tasks.find((x) => x.id === "late")!.name).toBe("late");
  });

  it("이름을 주면 그 이름 · 없는/삭제된 일정은 404 · 빈 이름 400", async () => {
    const id = await createPlan("member1", "원본");
    const named = await t.ctx.api.post<Duplicated>(
      `plans/${id}/duplicate`,
      { name: "  다른 이름 " },
      { token: t.token("member2") },
    );
    expect(named.status).toBe(201);
    expect((await getDoc(named.body.id)).plan.name).toBe("다른 이름");
    expect(
      (await t.ctx.api.post(`plans/${id}/duplicate`, { name: "" }, { token: t.token("member2") }))
        .status,
    ).toBe(400);
    expect(
      (await t.ctx.api.post(`plans/9999/duplicate`, {}, { token: t.token("member2") })).status,
    ).toBe(404);
    await t.ctx.api.post(`plans/${id}/delete`, {}, { token: t.token("member1") });
    expect(
      (await t.ctx.api.post(`plans/${id}/duplicate`, {}, { token: t.token("member2") })).status,
    ).toBe(404);
  });
});

describe("삭제는 표시만", () => {
  it("행 · 작업은 남고 deleted_at 만 찍힌다 — 목록 · 문서에서 빠진다", async () => {
    const id = await seeded();
    const res = await t.ctx.api.post(`plans/${id}/delete`, {}, { token: t.token("member1") });
    expect(res.status).toBe(201);
    const row = await t.ctx.prisma.ganttPlan.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
    expect(await t.ctx.prisma.ganttTask.count({ where: { planId: id } })).toBe(8);
    expect((await list("member1")).some((p) => p.id === id)).toBe(false);
    expect((await t.ctx.api.get(`plans/${id}`, { token: t.token("member1") })).status).toBe(404);
  });
});

describe("편집자 — 이메일로 찾기", () => {
  it("한 번 로그인한 활성 사용자만 (대소문자 · 공백 무시) — 없거나 비활성은 404 USER_NOT_FOUND", async () => {
    const ok = await t.ctx.api.get<Lookup>("users/lookup", {
      token: t.token("member1"),
      query: { email: "  E2E-Member2@commax.com " },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      id: t.s.users.member2.id,
      email: "e2e-member2@commax.com",
      name: "박구성",
    });
    for (const email of ["nobody@commax.com", "e2e-inactive@commax.com"]) {
      const res = await t.ctx.api.get<ErrorBody & { code: string }>("users/lookup", {
        token: t.token("member1"),
        query: { email },
      });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("USER_NOT_FOUND");
    }
    expect((await t.ctx.api.get("users/lookup", { query: { email: "x@y.z" } })).status).toBe(401);
    expect((await t.ctx.api.get("users/lookup", { token: t.token("member1") })).status).toBe(400);
  });

  it("편집자 목록에 이메일이 함께 온다", async () => {
    const id = await createPlan("member1");
    const res = await t.ctx.api.post<Members>(
      `plans/${id}/members`,
      { userIds: [t.s.users.member2.id] },
      { token: t.token("member1") },
    );
    expect(res.body.editors).toEqual([
      { userId: t.s.users.member2.id, name: "박구성", email: "e2e-member2@commax.com" },
    ]);
    expect((await getDoc(id)).editors).toEqual(res.body.editors);
  });
});

describe("목록 응답 시간", () => {
  it("일정 50개(작업 1,000개짜리 하나 + 20개짜리 49개) — 문서 계산 없이 집계", async () => {
    const owner = t.s.users.member1.id;
    const start = new Date("2026-01-05T00:00:00Z");
    for (let p = 0; p < 50; p++) {
      const plan = await t.ctx.prisma.ganttPlan.create({
        data: { name: `성능 ${p}`, startDate: start, ownerId: owner },
      });
      const n = p === 0 ? 1000 : 20;
      const groups = Math.ceil(n / 10);
      const data = [];
      for (let g = 0; g < groups; g++) {
        data.push({
          planId: plan.id,
          id: `g${g}`,
          parentId: null,
          sortKey: `a${String(g).padStart(4, "0")}`,
          name: `단계 ${g}`,
          startDate: start,
          endDate: new Date("2026-03-02T00:00:00Z"),
          calcDuration: 40,
          calcProgress: 30,
        });
        for (let k = 0; k < 9 && data.length < n; k++) {
          data.push({
            planId: plan.id,
            id: `t${g}_${k}`,
            parentId: `g${g}`,
            sortKey: `a${k}`,
            name: `작업 ${g}-${k}`,
            duration: k === 8 ? 0 : 5,
            startDate: start,
            endDate: new Date("2026-01-09T00:00:00Z"),
            calcDuration: k === 8 ? 0 : 5,
            calcProgress: k % 3 === 0 ? 100 : 20,
          });
        }
      }
      await t.ctx.prisma.ganttTask.createMany({ data });
    }
    await list("member1"); // 연결 · 계획 준비
    const times: number[] = [];
    let rows: List = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      rows = await list("member1");
      times.push(performance.now() - t0);
    }
    expect(rows).toHaveLength(50);
    expect(rows.find((r) => r.name === "성능 0")!.taskCount).toBe(1000);
    times.sort((a, b) => a - b);
    const median = times[2]!;
    console.log(
      `[목록 응답 시간] 일정 50 · 작업 ${1000 + 49 * 20}개 — 중앙값 ${median.toFixed(1)}ms (${times.map((x) => x.toFixed(0)).join(", ")})`,
    );
    expect(median).toBeLessThan(100);
  });
});
