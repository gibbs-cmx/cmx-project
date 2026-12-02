import type { CreateTaskCommand, GanttCommand, GanttState, GanttTask } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import type { GanttCommandsResult } from "@/shared/api/types";

import {
  applyLocal,
  descendantCount,
  describeError,
  type EditorView,
  initialView,
  patchState,
  predecessorTexts,
  pushHistory,
  reconcile,
  SEND_LIMIT,
  takeBatch,
  visibleRows,
} from "./editor-core";

/** 일정 시작일 2026-11-16(월), 공휴일 없음 */
const EMPTY: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };

function viewOf(commands: GanttCommand[], base: GanttState = EMPTY): EditorView {
  const init = initialView(base);
  if (!init.ok) throw new Error(init.error.message);
  const r = applyLocal(init.view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

const create = (
  taskId: string,
  sortKey: string,
  extra: Partial<Omit<CreateTaskCommand, "type" | "taskId" | "sortKey">> = {},
): CreateTaskCommand => ({
  type: "CreateTask",
  taskId,
  parentId: null,
  sortKey,
  name: taskId,
  ...extra,
});

const taskOf = (view: EditorView, id: string): GanttTask => {
  const t = view.computed.state.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`no task ${id}`);
  return t;
};

/** 서버 응답 — 화면 상태에서 바뀐 것을 그대로 돌려줄 때 */
function echo(view: EditorView, before: GanttState, version = 1): GanttCommandsResult {
  const prev = new Map(before.tasks.map((t) => [t.id, t]));
  return {
    version,
    tasks: view.computed.state.tasks.filter((t) => prev.get(t.id) !== t),
    removedTaskIds: before.tasks
      .filter((t) => !view.computed.state.tasks.some((x) => x.id === t.id))
      .map((t) => t.id),
    dependencies: view.computed.state.dependencies.filter((d) => !before.dependencies.includes(d)),
    removedDependencyIds: [],
    violations: view.computed.violations,
  };
}

describe("applyLocal — 적용 + 증분 계산 + 되돌리는 command", () => {
  it("만들고 의존성을 걸면 후행 작업이 밀린다. inverse 로 원래대로", () => {
    const v1 = viewOf([create("a", "V", { duration: 5 }), create("b", "W", { duration: 2 })]);
    const r = applyLocal(v1, [
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    if (!r.ok) throw new Error(r.error.message);
    expect(taskOf(r.view, "b").startDate).toBe("2026-11-23");
    expect(r.view.rows.map((x) => x.taskId)).toEqual(["a", "b"]);
    const back = applyLocal(r.view, r.inverse);
    if (!back.ok) throw new Error(back.error.message);
    expect(taskOf(back.view, "b").startDate).toBe("2026-11-16");
    expect(back.view.computed.state.dependencies).toEqual([]);
  });

  it("규칙 위반이면 오류 (순환) — 화면 상태는 그대로", () => {
    const v = viewOf([
      create("a", "V"),
      create("b", "W"),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    const r = applyLocal(v, [
      {
        type: "AddDependency",
        dependencyId: "d2",
        predecessorId: "b",
        successorId: "a",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("DEPENDENCY_CYCLE");
  });
});

describe("reconcile — 저장 응답 맞추기", () => {
  it("(a) 남은 편집 없음 + 서버 = 화면 → 화면 상태를 그대로 쓴다 (다시 계산 안 함), violations 는 서버 값", () => {
    const base = viewOf([create("a", "V")]);
    const local = applyLocal(base, [{ type: "UpdateTask", taskId: "a", duration: 3 }]);
    if (!local.ok) throw new Error();
    const result = { ...echo(local.view, base.computed.state, 2), violations: { a: ["x"] } };
    const r = reconcile(local.view, base.computed.state, result, []);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.corrected).toBe(false);
    expect(r.view.computed.state).toBe(local.view.computed.state);
    expect(r.view.rows).toBe(local.view.rows);
    expect(r.confirmed).toBe(local.view.computed.state);
    expect(r.view.computed.violations).toEqual({ a: ["x"] });
  });

  it("(b) 서버 값이 화면과 다르면 서버 상태에서 다시 계산한다", () => {
    const base = viewOf([create("a", "V")]);
    const local = applyLocal(base, [{ type: "UpdateTask", taskId: "a", duration: 2 }]);
    if (!local.ok) throw new Error();
    // 서버는 기간 3 으로 저장했다고 답한다 (계산값은 일부러 낡게)
    const serverTask = { ...taskOf(local.view, "a"), duration: 3, calcDuration: 3 };
    const result: GanttCommandsResult = {
      version: 2,
      tasks: [serverTask],
      removedTaskIds: [],
      dependencies: [],
      removedDependencyIds: [],
      violations: {},
    };
    const r = reconcile(local.view, base.computed.state, result, []);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.corrected).toBe(true);
    expect(taskOf(r.view, "a").duration).toBe(3);
    expect(taskOf(r.view, "a").endDate).toBe("2026-11-18");
    expect(r.confirmed.tasks.find((t) => t.id === "a")?.duration).toBe(3);
  });

  it("(c) 보내는 동안 쌓인 편집은 서버 상태 위에 다시 얹는다", () => {
    const base = viewOf([create("a", "V")]);
    const sent: GanttCommand[] = [{ type: "UpdateTask", taskId: "a", name: "보낸 이름" }];
    const pending: GanttCommand[] = [{ type: "UpdateTask", taskId: "a", progress: 50 }];
    const afterSent = applyLocal(base, sent);
    if (!afterSent.ok) throw new Error();
    const local = applyLocal(afterSent.view, pending);
    if (!local.ok) throw new Error();
    // 서버는 이름을 다듬어 저장했다고 답한다 → 서버 이름 + 아직 안 보낸 진척률 50
    const result: GanttCommandsResult = {
      version: 2,
      tasks: [{ ...taskOf(afterSent.view, "a"), name: "서버 이름" }],
      removedTaskIds: [],
      dependencies: [],
      removedDependencyIds: [],
      violations: {},
    };
    const r = reconcile(local.view, base.computed.state, result, pending);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.corrected).toBe(true);
    expect(taskOf(r.view, "a").name).toBe("서버 이름");
    expect(taskOf(r.view, "a").progress).toBe(50);
    // 서버가 아는 상태에는 남은 편집이 없다
    expect(r.confirmed.tasks.find((t) => t.id === "a")?.progress).toBe(0);
  });

  it("(c') 남은 편집이 서버 상태 위에 안 맞으면 오류", () => {
    const base = viewOf([create("a", "V")]);
    const pending: GanttCommand[] = [{ type: "UpdateTask", taskId: "a", progress: 50 }];
    const local = applyLocal(base, pending);
    if (!local.ok) throw new Error();
    const result: GanttCommandsResult = {
      version: 2,
      tasks: [],
      removedTaskIds: ["a"],
      dependencies: [],
      removedDependencyIds: [],
      violations: {},
    };
    expect(reconcile(local.view, base.computed.state, result, pending).ok).toBe(false);
  });

  it("patchState — 지운 것 빼고 바뀐 것 덮고, 그대로인 행은 같은 객체", () => {
    const v = viewOf([create("a", "V"), create("b", "W")]);
    const a = taskOf(v, "a");
    const s = patchState(v.computed.state, {
      version: 3,
      tasks: [{ ...taskOf(v, "b"), name: "B" }],
      removedTaskIds: [],
      dependencies: [],
      removedDependencyIds: [],
      violations: {},
    });
    expect(s.tasks.find((t) => t.id === "a")).toBe(a);
    expect(s.tasks.find((t) => t.id === "b")?.name).toBe("B");
  });
});

describe("저장 큐 · 되돌리기 스택", () => {
  it("한 번에 500개까지", () => {
    const cmds = Array.from({ length: 1200 }, (_, i): GanttCommand => ({
      type: "DeleteTask",
      taskId: `t${i}`,
    }));
    const { batch, rest } = takeBatch(cmds);
    expect(batch).toHaveLength(SEND_LIMIT);
    expect(rest).toHaveLength(700);
    expect(rest[0]).toBe(cmds[500]);
  });

  it("되돌리기 스택은 200개까지 — 오래된 것부터 버린다", () => {
    let stack = pushHistory([], { forward: [], inverse: [] });
    for (let i = 1; i < 250; i++)
      stack = pushHistory(stack, {
        forward: [{ type: "DeleteTask", taskId: `t${i}` }],
        inverse: [],
      });
    expect(stack).toHaveLength(200);
    expect(stack[199]?.forward[0]).toEqual({ type: "DeleteTask", taskId: "t249" });
  });
});

describe("그리기 도우미", () => {
  const tree = () =>
    viewOf([
      create("p", "V", { name: "상위" }),
      { type: "CreateTask", taskId: "c1", parentId: "p", sortKey: "V", name: "" },
      { type: "CreateTask", taskId: "c2", parentId: "p", sortKey: "W", name: "" },
      create("q", "W"),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "c1",
        successorId: "c2",
        dependencyType: "SS",
        lag: 2,
      },
      {
        type: "AddDependency",
        dependencyId: "d2",
        predecessorId: "q",
        successorId: "c2",
        dependencyType: "FS",
        lag: 0,
      },
    ]);

  it("접힌 작업의 하위를 빼도 행 번호는 그대로", () => {
    const v = tree();
    const rows = visibleRows(v.rows, new Set(["p"]));
    expect(rows.map((r) => [r.taskId, r.row])).toEqual([
      ["p", 1],
      ["q", 4],
    ]);
    expect(descendantCount(v.rows, "p")).toBe(2);
    expect(descendantCount(v.rows, "q")).toBe(0);
  });

  it("선행 작업 칸 글자 — 행 번호 순", () => {
    const v = tree();
    expect(predecessorTexts(v.computed.state, v.rows).get("c2")).toBe("2SS+2,4");
  });

  it("오류 문장 — 순환은 행 번호, '이름 없는 작업'은 'N행 작업'", () => {
    const v = tree();
    expect(
      describeError(
        { code: "DEPENDENCY_CYCLE", message: "의존성이 순환합니다: …", taskIds: ["c1", "c2"] },
        v.rows,
      ),
    ).toBe("의존성이 순환합니다: 2행 → 3행 → 2행");
    expect(
      describeError(
        {
          code: "SUMMARY_DEPENDENCY",
          message: "이름 없는 작업은(는) 요약 작업이라…",
          taskId: "c2",
        },
        v.rows,
      ),
    ).toBe("3행 작업은(는) 요약 작업이라…");
    expect(describeError({ code: "X", message: "그대로" }, v.rows)).toBe("그대로");
  });
});
