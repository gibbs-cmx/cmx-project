import { type GanttCommand, type GanttState, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { applyLocal, initialView } from "./editor-core";
import { cellRange, keysBetween, selectedKeys, topLevelIds, withDescendants } from "./selection";

const EMPTY: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };

/** P(a, b(c)), d — 행 순서 P a b c d */
function tree() {
  const cmds: GanttCommand[] = [
    { type: "CreateTask", taskId: "P", parentId: null, sortKey: "a", name: "P" },
    { type: "CreateTask", taskId: "a", parentId: "P", sortKey: "a", name: "a" },
    { type: "CreateTask", taskId: "b", parentId: "P", sortKey: "b", name: "b" },
    { type: "CreateTask", taskId: "c", parentId: "b", sortKey: "a", name: "c" },
    { type: "CreateTask", taskId: "d", parentId: null, sortKey: "b", name: "d" },
  ];
  const init = initialView(EMPTY);
  if (!init.ok) throw new Error();
  const r = applyLocal(init.view, cmds);
  if (!r.ok) throw new Error(r.error.message);
  return r.view;
}

const items = [
  { key: "P", kind: "task" },
  { key: "a", kind: "task" },
  { key: "__draft__", kind: "draft" },
  { key: "b", kind: "task" },
  { key: "__new__", kind: "new" },
];

describe("범위", () => {
  it("keysBetween — 순서와 상관없이 양 끝 포함, 작업 줄만", () => {
    expect(keysBetween(items, "b", "P")).toEqual(["P", "a", "b"]);
    expect(keysBetween(items, "a", "a")).toEqual(["a"]);
    expect(keysBetween(items, "x", "a")).toEqual([]);
  });

  // UX 개선 2차(사용자 승인 P0-1): 모드 열이 빠져 기간 = 1, 시작 = 2
  it("cellRange — 줄 · 열 번호의 사각형", () => {
    expect(cellRange(items, { key: "b", col: "start" }, { key: "P", col: "duration" })).toEqual({
      r0: 0,
      r1: 3,
      c0: 1,
      c1: 2,
    });
  });
});

describe("selectedKeys — 행 단위 조작 대상", () => {
  it("행 선택이 있으면 그 행들(화면 순서)", () => {
    const rows = new Set(["b", "P"]);
    expect(selectedKeys(items, { key: "b", col: "name" }, null, { rows, anchor: "P" })).toEqual([
      "P",
      "b",
    ]);
  });

  it("칸 범위면 범위에 걸친 작업 행, 없으면 지금 행 하나, 빈 입력 행은 빠진다", () => {
    expect(
      selectedKeys(items, { key: "__new__", col: "name" }, { key: "a", col: "pred" }, null),
    ).toEqual(["a", "b"]);
    expect(selectedKeys(items, { key: "a", col: "name" }, null, null)).toEqual(["a"]);
    expect(selectedKeys(items, { key: "__new__", col: "name" }, null, null)).toEqual([]);
    expect(selectedKeys(items, null, null, null)).toEqual([]);
  });
});

describe("상위 · 하위", () => {
  it("topLevelIds — 상위가 함께 골라진 하위는 뺀다", () => {
    const rows = tree().rows;
    expect(topLevelIds(rows, new Set(["P", "a", "c", "d"]))).toEqual(["P", "d"]);
    expect(topLevelIds(rows, new Set(["c", "a"]))).toEqual(["a", "c"]);
  });

  it("withDescendants — 고른 작업 + 하위 전부", () => {
    const rows = taskRows(tree().computed.state);
    expect([...withDescendants(rows, new Set(["b"]))].sort()).toEqual(["b", "c"]);
    expect([...withDescendants(rows, new Set(["P"]))].sort()).toEqual(["P", "a", "b", "c"]);
  });
});
