/**
 * 편집 스토어 — UX 개선 P1: 찾기 · 필터(P1-2) · 채우기(P1-7). API 는 가짜로 바꾼다
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import { EMPTY_FILTER } from "./find-filter";
import { displayRows, findMatches, NEW_ROW, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: { sendGanttCommands: vi.fn(), getGanttPlan: vi.fn(), updateGanttPlan: vi.fn() },
}));

function doc(id = 9): GanttPlanDocument {
  return {
    plan: {
      id,
      name: "P1",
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
  useGanttEditor.setState({
    planId: null,
    notice: null,
    milestonesOnly: false,
    filter: EMPTY_FILTER,
    filterSnap: null,
    find: { open: false, query: "", index: -1 },
  });
  S().load(doc());
  // G ─ a(김), b(이) / H ─ c(김) / d
  typeRows("G", "a", "b", "H", "c", "d");
  for (const n of ["a", "b", "c"]) {
    S().selectRow(idOf(n), "only");
    S().indent();
  }
  S().commit([
    { type: "UpdateTask", taskId: idOf("a"), owner: "김" },
    { type: "UpdateTask", taskId: idOf("b"), owner: "이" },
    { type: "UpdateTask", taskId: idOf("c"), owner: "김", note: "펌웨어 메모" },
  ]);
  useGanttEditor.setState({ undoStack: [], redoStack: [], pending: [], notice: null });
});

describe("필터 (P1-2)", () => {
  it("맞는 작업과 그 상위만 남고, 해제하면 모두", () => {
    S().setFilter({ ...EMPTY_FILTER, owners: ["김"] });
    expect(shown()).toEqual(["G", "a", "H", "c", "new"]);
    S().clearFilter();
    expect(shown()).toEqual(["G", "a", "b", "H", "c", "d", "new"]);
  });

  it("필터 중에도 고치기 · 실행 취소가 되고, 조건에서 벗어나도 행이 바로 사라지지 않는다", () => {
    S().setFilter({ ...EMPTY_FILTER, owners: ["김"] });
    S().select({ key: idOf("a"), col: "owner" });
    S().startEdit("박");
    S().commitEdit("none");
    expect(S().taskById.get(idOf("a"))!.owner).toBe("박");
    expect(shown()).toEqual(["G", "a", "H", "c", "new"]);
    S().undo();
    expect(S().taskById.get(idOf("a"))!.owner).toBe("김");
  });

  it("필터 중 새로 만든 작업은 보인다", () => {
    S().setFilter({ ...EMPTY_FILTER, owners: ["김"] });
    S().select({ key: idOf("c"), col: "name" });
    S().insertTask("below");
    S().setEditValue("새것");
    S().commitEdit("none");
    expect(shown()).toEqual(["G", "a", "H", "c", "새것", "new"]);
  });

  it("고른 칸이 숨으면 보이는 줄로 옮긴다", () => {
    S().select({ key: idOf("d"), col: "name" });
    S().setFilter({ ...EMPTY_FILTER, owners: ["김"] });
    expect(["G", "a", "H", "c"].map(idOf).concat(NEW_ROW)).toContain(S().selection!.key);
  });

  it("다른 일정을 열면 필터 · 찾기가 풀린다", () => {
    S().setFilter({ ...EMPTY_FILTER, owners: ["김"] });
    S().openFind();
    S().setFindQuery("김");
    S().load(doc(10));
    expect(S().filterSnap).toBeNull();
    expect(S().find.open).toBe(false);
  });
});

describe("찾기 (P1-2)", () => {
  it("이름 · 담당 · 비고에서 찾고, 치는 동안 첫 행으로 간다", () => {
    S().openFind();
    S().setFindQuery("김");
    expect(findMatches(S()).map((id) => S().taskById.get(id)!.name)).toEqual(["a", "c"]);
    expect(S().selection?.key).toBe(idOf("a"));
    expect(S().find.index).toBe(0);
    S().setFindQuery("펌웨어");
    expect(S().selection?.key).toBe(idOf("c"));
  });

  it("Enter / Shift+Enter = 다음 · 이전 (끝에서 돈다), 접힌 상위는 편다", () => {
    S().setCollapsed(idOf("H"), true);
    S().openFind();
    S().setFindQuery("김");
    S().findStep(1);
    expect(S().selection?.key).toBe(idOf("c"));
    expect(S().collapsed.has(idOf("H"))).toBe(false);
    S().findStep(1);
    expect(S().selection?.key).toBe(idOf("a"));
    S().findStep(-1);
    expect(S().selection?.key).toBe(idOf("c"));
  });

  it("필터 중이면 보이는 작업에서만 찾는다", () => {
    S().setFilter({ ...EMPTY_FILTER, owners: ["이"] });
    S().openFind();
    S().setFindQuery("김");
    expect(findMatches(S())).toEqual([]);
  });

  it("닫으면 글자는 남기고(다시 열면 이어서) 강조는 끈다", () => {
    S().openFind();
    S().setFindQuery("김");
    S().closeFind();
    expect(S().find.open).toBe(false);
    expect(S().find.query).toBe("김");
  });
});

describe("채우기 Ctrl+D (P1-7)", () => {
  it("칸 범위의 맨 위 값을 아래로 — 실행 취소 한 번에 되돌아간다", () => {
    S().select({ key: idOf("a"), col: "owner" });
    S().select({ key: idOf("d"), col: "owner" }, { extend: true });
    S().fillDown();
    expect(["b", "H", "c", "d"].map((n) => S().taskById.get(idOf(n))!.owner)).toEqual([
      "김",
      "김",
      "김",
      "김",
    ]);
    S().undo();
    expect(S().taskById.get(idOf("b"))!.owner).toBe("이");
    expect(S().taskById.get(idOf("d"))!.owner).toBeUndefined();
  });

  it("행 번호로 여러 행을 고르면 모든 열(기간 · 진척 · 담당 …)을 맨 위 행 값으로, 요약 행은 건너뛰고 — 실행 취소 한 번", () => {
    S().commit([{ type: "UpdateTask", taskId: idOf("a"), duration: 4, progress: 30 }]);
    useGanttEditor.setState({ undoStack: [], redoStack: [] });
    S().selectRow(idOf("a"), "only");
    S().selectRow(idOf("d"), "range");
    S().fillDown();
    const get = (n: string) => S().taskById.get(idOf(n))!;
    for (const n of ["b", "c", "d"]) {
      expect([get(n).owner, get(n).duration, get(n).progress]).toEqual(["김", 4, 30]);
    }
    expect(get("H").owner).toBeUndefined();
    expect(S().undoStack).toHaveLength(1);
    S().undo();
    expect([get("b").owner, get("b").duration, get("d").owner]).toEqual(["이", 1, undefined]);
  });

  it("한 칸만 골랐으면 안내만", () => {
    S().select({ key: idOf("a"), col: "owner" });
    S().fillDown();
    expect(S().notice?.message).toContain("Shift");
  });
});
