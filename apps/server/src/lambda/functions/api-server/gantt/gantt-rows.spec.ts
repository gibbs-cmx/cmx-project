import type { GanttDependency, GanttTask } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { diffById, sameDependency, sameTask } from "./gantt-rows";

function task(id: string, over: Partial<GanttTask> = {}): GanttTask {
  return {
    id,
    parentId: null,
    sortKey: "a",
    name: id,
    mode: "auto",
    duration: 1,
    progress: 0,
    manualStart: null,
    startDate: "2026-11-16",
    endDate: "2026-11-16",
    calcDuration: 1,
    calcProgress: 0,
    ...over,
  };
}

const dep = (id: string, over: Partial<GanttDependency> = {}): GanttDependency => ({
  id,
  predecessorId: "a",
  successorId: "b",
  type: "FS",
  lag: 0,
  ...over,
});

describe("diffById — 달라진 행 고르기", () => {
  it("그대로인 행은 고르지 않는다", () => {
    const rows = [task("a"), task("b")];
    expect(
      diffById(
        rows,
        rows.map((r) => ({ ...r })),
        sameTask,
      ),
    ).toEqual({
      created: [],
      updated: [],
      removedIds: [],
    });
  });

  it("새 행 · 바뀐 행 · 없어진 행을 나눈다 (id 순)", () => {
    const before = [task("a"), task("b"), task("c")];
    const after = [task("z"), task("c", { name: "바뀜" }), task("a"), task("d")];
    const diff = diffById(before, after, sameTask);
    expect(diff.created.map((t) => t.id)).toEqual(["d", "z"]);
    expect(diff.updated).toEqual([task("c", { name: "바뀜" })]);
    expect(diff.removedIds).toEqual(["b"]);
  });

  it("계산값만 달라져도 바뀐 행이다 (시작일 · 종료일 · 롤업)", () => {
    const before = [task("a")];
    for (const over of [
      { startDate: "2026-11-17" },
      { endDate: "2026-11-20" },
      { calcDuration: 3 },
      { calcProgress: 50 },
    ]) {
      expect(diffById(before, [task("a", over)], sameTask).updated).toHaveLength(1);
    }
  });

  it("자기 값이 달라지면 바뀐 행이다 (요약 작업이 되어도 보관하는 값 포함)", () => {
    const before = [task("a")];
    for (const over of [
      { parentId: "p" },
      { sortKey: "b" },
      { mode: "manual" as const, manualStart: "2026-11-16" },
      { duration: 2 },
      { progress: 10 },
    ]) {
      expect(diffById(before, [task("a", over)], sameTask).updated).toHaveLength(1);
    }
  });

  it("의존성: 타입 · lag 가 바뀌면 바뀐 행", () => {
    const before = [dep("d1"), dep("d2")];
    const diff = diffById(
      before,
      [dep("d1", { type: "SS" }), dep("d2", { lag: 2 })],
      sameDependency,
    );
    expect(diff.updated.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(diffById(before, before, sameDependency).updated).toEqual([]);
  });
});
