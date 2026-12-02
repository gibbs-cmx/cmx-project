import { applyCommands, type GanttCommand, type GanttState, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { applyLocal, type EditorView, initialView } from "./editor-core";
import {
  deleteRowsCommands,
  dropDepthRange,
  dropTarget,
  indentRowsCommands,
  linkRowsCommands,
  moveRowsCommands,
  moveRowsStepCommands,
  outdentRowsCommands,
} from "./row-ops";
import { withDescendants } from "./selection";

const EMPTY: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };

function viewOf(commands: GanttCommand[]): EditorView {
  const init = initialView(EMPTY);
  if (!init.ok) throw new Error(init.error.message);
  const r = applyLocal(init.view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

const create = (id: string, sortKey: string, parentId: string | null = null): GanttCommand => ({
  type: "CreateTask",
  taskId: id,
  parentId,
  sortKey,
  name: id,
});

/** 행 순서 이름 + 깊이 ("  " 하나 = 한 단계) */
function outline(view: EditorView): string[] {
  return view.rows.map((r) => `${"  ".repeat(r.depth)}${r.taskId}`);
}

function run(view: EditorView, commands: GanttCommand[]): EditorView {
  const r = applyLocal(view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

/** 평평한 a b c d e */
const flat = () =>
  viewOf([
    create("a", "a"),
    create("b", "b"),
    create("c", "c"),
    create("d", "d"),
    create("e", "e"),
  ]);

describe("들여쓰기 · 내어쓰기 여러 행", () => {
  it("이어진 b c d 를 한꺼번에 들여쓰면 모두 a 의 하위 (같은 깊이)", () => {
    const v = run(flat(), indentRowsCommands(["b", "c", "d"]));
    expect(outline(v)).toEqual(["a", "  b", "  c", "  d", "e"]);
  });

  it("들일 위 형제가 없는 행이 섞이면 묶음 전체가 실패한다", () => {
    const r = applyLocal(flat(), indentRowsCommands(["a", "b"]));
    expect(r.ok).toBe(false);
  });

  it("b c 를 내어쓰면 둘 다 a 와 같은 깊이, 뒤 형제 d 는 c 의 하위 (DOMAIN 5.1)", () => {
    const v = run(flat(), indentRowsCommands(["b", "c", "d"]));
    const r = outdentRowsCommands(v.computed.state, ["b", "c"]);
    if (!r.ok) throw new Error(r.error.message);
    expect(outline(run(v, r.commands))).toEqual(["a", "b", "c", "  d", "e"]);
  });

  it("최상위 행이 섞이면 이유와 함께 실패", () => {
    const r = outdentRowsCommands(flat().computed.state, ["a"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NO_PARENT");
  });
});

describe("삭제 · 연결", () => {
  it("여러 행 삭제 — 한 묶음, 역 command 로 그대로 되살아난다", () => {
    const v = flat();
    const r = applyCommands(v.computed.state, deleteRowsCommands(["b", "d"]));
    if (!r.ok) throw new Error();
    expect(taskRows(r.state).map((x) => x.taskId)).toEqual(["a", "c", "e"]);
    const back = applyCommands(r.state, r.inverse);
    if (!back.ok) throw new Error();
    expect(taskRows(back.state).map((x) => x.taskId)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("순서대로 연결 — 행 순서대로 FS 사슬, 요약 작업은 건너뛰고 이미 있는 쌍은 그대로", () => {
    let n = 0;
    const id = () => `dep${++n}`;
    const v = run(flat(), [
      ...indentRowsCommands(["c"]), // b(c)
      {
        type: "AddDependency",
        dependencyId: "old",
        predecessorId: "a",
        successorId: "c",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    const r = linkRowsCommands(v.computed.state, v.rows, new Set(["e", "a", "b", "c", "d"]), id);
    expect(r.skippedSummaries).toBe(1);
    expect(r.leaves).toBe(4);
    expect(
      r.commands.map((c) =>
        c.type === "AddDependency" ? `${c.predecessorId}>${c.successorId}` : "",
      ),
    ).toEqual(["c>d", "d>e"]);
    expect(applyLocal(v, r.commands).ok).toBe(true);
  });

  it("거꾸로 이어진 쌍이 있으면 순환으로 막힌다", () => {
    const v = run(flat(), [
      {
        type: "AddDependency",
        dependencyId: "x",
        predecessorId: "b",
        successorId: "a",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    const r = linkRowsCommands(v.computed.state, v.rows, new Set(["a", "b"]), () => "y");
    const applied = applyLocal(v, r.commands);
    expect(applied.ok).toBe(false);
    if (!applied.ok) expect(applied.error.code).toBe("DEPENDENCY_CYCLE");
  });
});

describe("옮기기", () => {
  it("다른 형제 앞으로 · 맨 뒤로, 여러 행은 이어서", () => {
    const v = flat();
    expect(outline(run(v, moveRowsCommands(v.computed.state, ["d", "e"], null, "b")))).toEqual([
      "a",
      "d",
      "e",
      "b",
      "c",
    ]);
    expect(outline(run(v, moveRowsCommands(v.computed.state, ["a"], null, null)))).toEqual([
      "b",
      "c",
      "d",
      "e",
      "a",
    ]);
  });

  it("자리가 그대로면 빈 묶음", () => {
    const v = flat();
    expect(moveRowsCommands(v.computed.state, ["b", "c"], null, "d")).toEqual([]);
  });

  it("같은 사이로 다시 놓아 지금 키와 겹치면 형제 키를 다시 매긴다 — 적용해도 오류 없음", () => {
    const v = flat();
    // c, b 순서로 b 와 d 사이에 — 새 키가 b · c 의 지금 키와 겹칠 수 있다
    const cmds = moveRowsCommands(v.computed.state, ["c", "b"], null, "d");
    expect(outline(run(v, cmds))).toEqual(["a", "c", "b", "d", "e"]);
  });

  it("요약 작업을 옮기면 하위가 따라간다, 다른 상위 밑으로도", () => {
    const v = run(flat(), indentRowsCommands(["b"])); // a(b) c d e
    expect(outline(run(v, moveRowsCommands(v.computed.state, ["a"], null, "e")))).toEqual([
      "c",
      "d",
      "a",
      "  b",
      "e",
    ]);
    expect(outline(run(v, moveRowsCommands(v.computed.state, ["d"], "a", "b")))).toEqual([
      "a",
      "  d",
      "  b",
      "c",
      "e",
    ]);
  });

  it("Alt+Shift+↑/↓ — 한 칸씩, 끝이면 빈 묶음, 다른 상위가 섞이면 실패", () => {
    const v = flat();
    const up = moveRowsStepCommands(v.computed.state, ["c", "d"], -1);
    if (!up.ok) throw new Error();
    expect(outline(run(v, up.commands))).toEqual(["a", "c", "d", "b", "e"]);
    const down = moveRowsStepCommands(v.computed.state, ["b"], 1);
    if (!down.ok) throw new Error();
    expect(outline(run(v, down.commands))).toEqual(["a", "c", "b", "d", "e"]);
    const top = moveRowsStepCommands(v.computed.state, ["a"], -1);
    expect(top.ok && top.commands).toEqual([]);
    const bottom = moveRowsStepCommands(v.computed.state, ["e"], 1);
    expect(bottom.ok && bottom.commands).toEqual([]);

    const nested = run(v, indentRowsCommands(["b"]));
    expect(moveRowsStepCommands(nested.computed.state, ["b", "c"], 1).ok).toBe(false);
  });
});

describe("끌어 놓을 자리", () => {
  // a(b, c(d)), e — 행: a b c d e
  const v = run(flat(), [
    ...indentRowsCommands(["b", "c", "d"]), // a(b, c, d)
    ...indentRowsCommands(["d"]), // c(d)
  ]);
  const rows = v.rows;

  it("놓을 수 있는 깊이 — 아래 행 깊이 ~ 위 행 깊이 (위 행의 첫 하위 자리면 그 깊이)", () => {
    const none = new Set<string>();
    // a 와 b 사이: b 는 a 의 하위 → 깊이 1 만
    expect(dropDepthRange(rows, none, 1)).toMatchObject({ min: 1, max: 1 });
    // d 와 e 사이: 0 ~ 2
    expect(dropDepthRange(rows, none, 4)).toMatchObject({ min: 0, max: 2 });
    // 맨 끝: 0 ~ 0 (e 리프 밑으로는 넣지 않는다)
    expect(dropDepthRange(rows, none, 5)).toMatchObject({ min: 0, max: 0 });
  });

  it("깊이에 따라 상위 · 앞 행이 정해지고, 그대로 적용하면 그 자리에 들어간다", () => {
    const moving = withDescendants(rows, new Set(["e"]));
    // d 아래 깊이 1 = a 의 하위 맨 뒤 (c 다음)
    const t = dropTarget(rows, moving, 4, 1);
    expect(t).toEqual({ parentId: "a", beforeId: null, depth: 1, aboveId: "d" });
    const out = run(v, moveRowsCommands(v.computed.state, ["e"], t.parentId, t.beforeId));
    expect(outline(out)).toEqual(["a", "  b", "  c", "    d", "  e"]);
    // 맨 위
    expect(dropTarget(rows, moving, 0, 3)).toEqual({
      parentId: null,
      beforeId: "a",
      depth: 0,
      aboveId: null,
    });
  });

  it("옮기는 행 자신의 안은 없는 것으로 본다 — 자기 하위 밑으로 놓이지 않는다", () => {
    const moving = withDescendants(rows, new Set(["c"])); // c, d
    const t = dropTarget(rows, moving, 4, 5); // d 와 e 사이 → c · d 를 빼면 b 와 e 사이
    expect(t.parentId).not.toBe("c");
    expect(t).toEqual({ parentId: "a", beforeId: null, depth: 1, aboveId: "b" });
  });
});
