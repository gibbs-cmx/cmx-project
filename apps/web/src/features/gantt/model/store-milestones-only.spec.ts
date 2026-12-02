/**
 * 편집 스토어 — "마일스톤만 보기" (간트 재디자인, 지시서 2-4). API 는 가짜로 바꾼다
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import { displayRows, NEW_ROW, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: { sendGanttCommands: vi.fn(), getGanttPlan: vi.fn(), updateGanttPlan: vi.fn() },
}));

function doc(): GanttPlanDocument {
  return {
    plan: {
      id: 9,
      name: "마일스톤만",
      startDate: "2026-11-16",
      ownerId: 1,
      ownerName: "소유자",
      updatedAt: "2026-11-18T00:00:00.000Z",
    },
    version: 0,
    tasks: [],
    dependencies: [],
    holidays: [],
    editors: [],
    violations: {},
    canEdit: true,
    canManage: true,
  };
}

const S = () => useGanttEditor.getState();
const idOf = (name: string) => S().view!.computed.state.tasks.find((t) => t.name === name)!.id;
const shown = () =>
  displayRows(S()).map((r) => (r.kind === "task" ? S().taskById.get(r.key)!.name : r.kind));

function typeRows(...rows: string[]) {
  S().select({ key: NEW_ROW, col: "name" });
  for (const name of rows) {
    S().startEdit(name);
    S().commitEdit("enter");
  }
  S().cancelEdit();
}

beforeEach(() => {
  vi.useFakeTimers();
  useGanttEditor.setState({ planId: null, notice: null, milestonesOnly: false });
  S().load(doc());
  // G ─ a, m(마일스톤) / H ─ b / c
  typeRows("G", "a", "m", "H", "b", "c");
  for (const n of ["a", "m", "b"]) {
    S().selectRow(idOf(n), "only");
    S().indent();
  }
  S().commit([{ type: "UpdateTask", taskId: idOf("m"), duration: 0 }]);
  useGanttEditor.setState({ undoStack: [], redoStack: [], pending: [], notice: null });
});

describe("마일스톤만 보기", () => {
  it("요약 작업 가운데 마일스톤을 품은 것 + 마일스톤만 남는다 (빈 입력 행은 그대로)", () => {
    expect(shown()).toEqual(["G", "a", "m", "H", "b", "c", "new"]);
    S().setMilestonesOnly(true);
    expect(shown()).toEqual(["G", "m", "new"]);
    S().setMilestonesOnly(false);
    expect(shown()).toEqual(["G", "a", "m", "H", "b", "c", "new"]);
  });

  it("고른 칸이 숨으면 보이는 줄로 옮기고, 방향키는 보이는 줄만 다닌다", () => {
    S().select({ key: idOf("c"), col: "duration" });
    S().setMilestonesOnly(true);
    expect(["G", "m"].map(idOf).concat(NEW_ROW)).toContain(S().selection!.key);
    S().select({ key: idOf("G"), col: "name" });
    S().move(1, 0);
    expect(S().selection!.key).toBe(idOf("m"));
  });

  it("보통 작업을 만들면 모두 보기로 돌아온다 (만든 작업이 숨지 않게) — 마일스톤을 만들면 그대로", () => {
    S().setMilestonesOnly(true);
    S().select({ key: idOf("m"), col: "name" });
    S().insertTask("below", { milestone: true });
    expect(S().milestonesOnly).toBe(true);
    S().cancelEdit();
    S().select({ key: idOf("m"), col: "name" });
    S().insertTask("below");
    expect(S().milestonesOnly).toBe(false);
    expect(S().notice?.message).toContain("모든 작업");
    expect(S().editing?.col).toBe("name");
  });
});
