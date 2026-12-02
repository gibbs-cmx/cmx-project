/**
 * 편집 스토어 — 레인에서 마일스톤으로 가기 · [날짜 지정]으로 시작 칸 달력 열기 (간트 재디자인). API 는 가짜로 바꾼다
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import { displayRows, NEW_ROW, selectedTaskIds, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: { sendGanttCommands: vi.fn(), getGanttPlan: vi.fn(), updateGanttPlan: vi.fn() },
}));

function doc(canEdit = true): GanttPlanDocument {
  return {
    plan: {
      id: 9,
      name: "가기",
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
    canEdit,
    canManage: canEdit,
  };
}

const S = () => useGanttEditor.getState();
const idOf = (name: string) => S().view!.computed.state.tasks.find((t) => t.name === name)!.id;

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
  // G ─ a, m1, m2 / c
  typeRows("G", "a", "m1", "m2", "c");
  for (const n of ["a", "m1", "m2"]) {
    S().selectRow(idOf(n), "only");
    S().indent();
  }
  S().commit([
    { type: "UpdateTask", taskId: idOf("m1"), duration: 0 },
    { type: "UpdateTask", taskId: idOf("m2"), duration: 0 },
  ]);
  useGanttEditor.setState({ undoStack: [], redoStack: [], pending: [], notice: null });
});

describe("레인 → 마일스톤 행", () => {
  it("접힌 상위를 펴고 그 행들을 고른다 (첫 행이 지금 칸)", () => {
    S().setCollapsed(idOf("G"), true);
    expect(displayRows(S()).some((r) => r.key === idOf("m1"))).toBe(false);
    S().revealRows([idOf("m1"), idOf("m2")]);
    expect(S().collapsed.has(idOf("G"))).toBe(false);
    expect(selectedTaskIds(S())).toEqual([idOf("m1"), idOf("m2")]);
    expect(S().selection).toEqual({ key: idOf("m1"), col: "name" });
  });

  it("편집 중이면 확정하고 간다, 없는 작업은 무시한다", () => {
    S().select({ key: idOf("c"), col: "name" });
    S().startEdit("c2");
    S().revealRows([idOf("m2")]);
    expect(S().editing).toBeNull();
    expect(S().taskById.get(idOf("c2"))?.name).toBe("c2");
    S().revealRows(["없는-작업"]);
    expect(S().selection?.key).toBe(idOf("m2"));
  });
});

describe("[날짜 지정] → 시작 칸 달력", () => {
  it("접힌 상위 · 마일스톤만 보기를 풀고 시작 칸을 편집으로 연다 (달력은 날짜 칸 편집 중에 뜬다)", () => {
    S().setCollapsed(idOf("G"), true);
    S().setMilestonesOnly(true);
    S().pickStartDate(idOf("a"));
    expect(S().milestonesOnly).toBe(false);
    expect(S().collapsed.has(idOf("G"))).toBe(false);
    expect(S().selection).toEqual({ key: idOf("a"), col: "start" });
    expect(S().editing).toMatchObject({ key: idOf("a"), col: "start" });
  });

  it("열람 전용이면 열지 않는다", () => {
    useGanttEditor.setState({ planId: null });
    S().load({ ...doc(false), tasks: S().view!.computed.state.tasks.map((t) => ({ ...t })) });
    S().pickStartDate(S().view!.rows[1]!.taskId);
    expect(S().editing).toBeNull();
  });
});
