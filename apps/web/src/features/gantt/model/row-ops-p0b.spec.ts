import type { GanttCommand, GanttState } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { applyLocal, type EditorView, initialView } from "./editor-core";
import { autoCommands, insertAboveSlot, milestoneCommands, unlinkRowsCommands } from "./row-ops";

/** UX 개선 2차 — 도구 막대 · 우클릭 메뉴의 행 조작 (P0-6) */

const EMPTY: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };

function viewOf(commands: GanttCommand[]): EditorView {
  const init = initialView(EMPTY);
  if (!init.ok) throw new Error(init.error.message);
  const r = applyLocal(init.view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

function run(view: EditorView, commands: GanttCommand[]): EditorView {
  const r = applyLocal(view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

const create = (
  id: string,
  sortKey: string,
  parentId: string | null = null,
  over: Partial<Extract<GanttCommand, { type: "CreateTask" }>> = {},
): GanttCommand => ({ type: "CreateTask", taskId: id, parentId, sortKey, name: id, ...over });

const fs = (id: string, a: string, b: string): GanttCommand => ({
  type: "AddDependency",
  dependencyId: id,
  predecessorId: a,
  successorId: b,
  dependencyType: "FS",
  lag: 0,
});

const order = (view: EditorView) => view.rows.map((r) => r.taskId);

describe("위에 작업 넣기 자리", () => {
  // P(a, b) · c
  const tree = () =>
    viewOf([create("P", "a"), create("a", "a", "P"), create("b", "b", "P"), create("c", "b")]);

  function insert(view: EditorView, above: string): string[] {
    const slot = insertAboveSlot(view.computed.state, above);
    if (!slot.ok) throw new Error(slot.error.message);
    return order(
      run(view, [
        ...slot.prefix,
        { type: "CreateTask", taskId: "N", parentId: slot.parentId, sortKey: slot.sortKey },
      ]),
    );
  }

  it("앞 형제가 있으면 그 형제(하위 덩어리) 뒤 — 같은 깊이", () => {
    expect(insert(tree(), "c")).toEqual(["P", "a", "b", "N", "c"]);
    expect(insert(tree(), "b")).toEqual(["P", "a", "N", "b", "c"]);
  });

  it("첫 하위면 상위의 첫 하위로, 맨 첫 행이면 맨 위로", () => {
    expect(insert(tree(), "a")).toEqual(["P", "N", "a", "b", "c"]);
    expect(insert(tree(), "P")).toEqual(["N", "P", "a", "b", "c"]);
  });

  it("없는 작업이면 오류", () => {
    expect(insertAboveSlot(tree().computed.state, "zz").ok).toBe(false);
  });
});

describe("연결 끊기", () => {
  // a → b → c, a → c
  const chain = () =>
    viewOf([
      create("a", "a"),
      create("b", "b"),
      create("c", "c"),
      fs("d1", "a", "b"),
      fs("d2", "b", "c"),
      fs("d3", "a", "c"),
    ]);

  it("여러 행 — 고른 작업끼리 걸린 선만", () => {
    const cmds = unlinkRowsCommands(chain().computed.state, ["a", "b"]);
    expect(cmds).toEqual([{ type: "RemoveDependency", dependencyId: "d1" }]);
  });

  it("한 행 — 그 작업에 걸린 선 모두 (MS Project 와 같다)", () => {
    const ids = unlinkRowsCommands(chain().computed.state, ["b"]).map((c) =>
      c.type === "RemoveDependency" ? c.dependencyId : "",
    );
    expect(ids.sort()).toEqual(["d1", "d2"]);
  });

  it("걸린 선이 없으면 빈 묶음", () => {
    const v = viewOf([create("a", "a"), create("b", "b")]);
    expect(unlinkRowsCommands(v.computed.state, ["a", "b"])).toEqual([]);
  });
});

describe("마일스톤으로 · 자동 일정으로", () => {
  const v = () =>
    viewOf([
      create("P", "a"),
      create("x", "a", "P", { duration: 3 }),
      create("m", "b", null, { duration: 0 }),
      create("y", "c", null, { mode: "manual", manualStart: "2026-11-18" }),
    ]);

  it("마일스톤으로 — 리프만, 이미 0 이면 건너뛴다", () => {
    const view = v();
    expect(milestoneCommands(view.computed.state, view.rows, ["P", "x", "m", "y"])).toEqual([
      { type: "UpdateTask", taskId: "x", duration: 0 },
      { type: "UpdateTask", taskId: "y", duration: 0 },
    ]);
  });

  it("자동 일정으로 — 수동 리프만", () => {
    const view = v();
    expect(autoCommands(view.computed.state, view.rows, ["P", "x", "m", "y"])).toEqual([
      { type: "UpdateTask", taskId: "y", mode: "auto" },
    ]);
    const after = run(view, autoCommands(view.computed.state, view.rows, ["y"]));
    expect(after.computed.state.tasks.find((t) => t.id === "y")).toMatchObject({
      mode: "auto",
      startDate: "2026-11-16",
    });
  });
});
