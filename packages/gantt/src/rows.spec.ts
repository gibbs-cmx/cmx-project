import { describe, expect, it } from "vitest";

import { taskRows } from "./rows";
import { build, create } from "./test-helpers";

describe("taskRows", () => {
  it("깊이 우선 · 형제는 sortKey 순, WBS 번호", () => {
    const s = build([
      create("b", "W"),
      create("a", "V"),
      create("a2", "W", { parentId: "a" }),
      create("a1", "V", { parentId: "a" }),
      create("a21", "V", { parentId: "a2" }),
      create("c", "X"),
    ]);
    expect(taskRows(s)).toEqual([
      { taskId: "a", row: 1, depth: 0, wbs: "1", isSummary: true },
      { taskId: "a1", row: 2, depth: 1, wbs: "1.1", isSummary: false },
      { taskId: "a2", row: 3, depth: 1, wbs: "1.2", isSummary: true },
      { taskId: "a21", row: 4, depth: 2, wbs: "1.2.1", isSummary: false },
      { taskId: "b", row: 5, depth: 0, wbs: "2", isSummary: false },
      { taskId: "c", row: 6, depth: 0, wbs: "3", isSummary: false },
    ]);
  });

  it("빈 일정이면 빈 목록", () => {
    expect(taskRows({ tasks: [] })).toEqual([]);
  });
});
