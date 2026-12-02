/**
 * 편집 스토어 — UX 개선 2차: Tab = 옆 칸(P0-2) · 날짜 짧은 입력 · 종료일 → 기간(P0-7 · P1-6) · 담당(P1-1) ·
 * 작업 넣기 · 연결 끊기 · 마일스톤으로 · 자동 일정으로(P0-6) · [실행 취소] 알림 닫기. API 는 가짜로 바꾼다
 */
import type { GanttTask } from "@plan/gantt";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import type { ColumnKey } from "./keymap";

import { DRAFT_ROW, isEditableCell, NEW_ROW, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: { sendGanttCommands: vi.fn(), getGanttPlan: vi.fn(), updateGanttPlan: vi.fn() },
}));

function doc(tasks: GanttTask[] = [], canEdit = true): GanttPlanDocument {
  return {
    plan: {
      id: 11,
      name: "2차",
      startDate: "2026-11-16",
      ownerId: 1,
      ownerName: "소유자",
      updatedAt: "2026-11-18T00:00:00.000Z",
    },
    version: 0,
    tasks,
    dependencies: [],
    holidays: [{ date: "2026-11-25", name: "가상 공휴일" }],
    editors: [],
    violations: {},
    canEdit,
    canManage: canEdit,
  };
}

const mk = (id: string, name: string, sortKey: string, extra: Partial<GanttTask> = {}) =>
  ({
    id,
    parentId: null,
    sortKey,
    name,
    mode: "auto",
    duration: 1,
    progress: 0,
    manualStart: null,
    startDate: "2026-11-16",
    endDate: "2026-11-16",
    calcDuration: 1,
    calcProgress: 0,
    ...extra,
  }) satisfies GanttTask;

const S = () => useGanttEditor.getState();
const task = (id: string) => S().taskById.get(id)!;
const names = () => S().view!.rows.map((r) => S().taskById.get(r.taskId)!.name);

function edit(key: string, col: ColumnKey, v: string) {
  S().select({ key, col });
  S().startEdit(v);
  S().commitEdit("none");
}

beforeEach(() => {
  vi.useFakeTimers();
  useGanttEditor.setState({ planId: null, notice: null });
});

describe("Tab = 옆 칸 (P0-2)", () => {
  beforeEach(() => S().load(doc([mk("a", "A", "V"), mk("b", "B", "W")])));

  it("편집 중 Tab = 확정 후 옆 칸, Shift+Tab = 앞 칸", () => {
    S().select({ key: "a", col: "name" });
    S().startEdit("가");
    S().tab(1);
    expect(task("a").name).toBe("가");
    expect(S().selection).toEqual({ key: "a", col: "duration" });
    expect(S().editing).toBeNull();
    S().tab(-1);
    expect(S().selection).toEqual({ key: "a", col: "name" });
  });

  it("이름 → 기간 → 시작 … 을 Tab 으로 이어 입력하고 Enter 면 다음 줄의 처음 칸(Excel)", () => {
    S().select({ key: "a", col: "name" });
    S().startEdit("설계");
    S().tab(1);
    S().startEdit("5");
    S().tab(1);
    expect(S().selection).toEqual({ key: "a", col: "start" });
    S().startEdit("11/18");
    S().commitEdit("enter");
    expect(task("a")).toMatchObject({ name: "설계", duration: 5, manualStart: "2026-11-18" });
    expect(S().selection).toEqual({ key: "b", col: "name" });
  });

  it("줄 끝(진척)에서 Tab = 다음 줄 첫 칸, 줄 처음에서 Shift+Tab = 앞 줄 끝 칸", () => {
    S().select({ key: "a", col: "progress" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "b", col: "name" });
    S().tab(-1);
    expect(S().selection).toEqual({ key: "a", col: "progress" });
  });

  // 2026-12-01: 요약 작업도 선행(요약 의존성) · 구분을 고칠 수 있다
  it("고칠 수 없는 칸은 건너뛴다 — 요약 작업은 이름 → 선행 → 담당 → 구분", () => {
    S().load(doc([mk("p", "P", "V"), mk("c", "C", "V", { parentId: "p" })]));
    S().select({ key: "p", col: "name" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "p", col: "pred" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "p", col: "owner" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "p", col: "category" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "c", col: "name" });
  });

  it("새 행에서 이름을 치고 Tab = 작업을 만들고 그 작업의 기간 칸으로", () => {
    S().select({ key: NEW_ROW, col: "name" });
    S().startEdit("시험");
    S().tab(1);
    const id = S().view!.rows.find((r) => task(r.taskId).name === "시험")!.taskId;
    expect(S().selection).toEqual({ key: id, col: "duration" });
  });

  it("값을 못 읽으면 칸에 남는다 (오류 말풍선)", () => {
    S().select({ key: "a", col: "duration" });
    S().startEdit("다섯");
    S().tab(1);
    expect(S().selection).toEqual({ key: "a", col: "duration" });
    expect(S().cellError?.message).toContain("기간");
  });

  it("열람 전용은 칸마다 이동만 (건너뛰지 않는다)", () => {
    S().load(doc([mk("a", "A", "V")], false));
    S().select({ key: "a", col: "name" });
    S().tab(1);
    expect(S().selection).toEqual({ key: "a", col: "duration" });
    S().tab(1);
    S().tab(1);
    expect(S().selection).toEqual({ key: "a", col: "end" });
  });
});

describe("날짜 · 종료일 · 기간 짧은 입력 (P0-7 · P1-6)", () => {
  beforeEach(() =>
    S().load(doc([mk("a", "A", "V", { duration: 3 }), mk("m", "M", "W", { duration: 0 })])),
  );

  it("시작일 1207 · +3 — 수동 일정이 된다", () => {
    edit("a", "start", "1207");
    expect(task("a")).toMatchObject({ mode: "manual", startDate: "2026-12-07" });
    edit("a", "start", "+3"); // 12-07(월) + 근무일 3 = 12-10(목)
    expect(task("a").startDate).toBe("2026-12-10");
  });

  it("기간 2주 = 10일", () => {
    edit("a", "duration", "2주");
    expect(task("a").duration).toBe(10);
  });

  it("종료일을 적으면 기간이 바뀐다 — 시작일 · 모드는 그대로", () => {
    edit("a", "end", "11/20");
    expect(task("a")).toMatchObject({ duration: 5, mode: "auto", startDate: "2026-11-16" });
    edit("a", "end", "+1"); // 11-20(금) + 1 = 11-23(월)
    expect(task("a")).toMatchObject({ duration: 6, endDate: "2026-11-23" });
  });

  it("종료일이 비근무일이면 그 앞 근무일까지, 시작보다 앞이면 칸 오류", () => {
    edit("a", "end", "11/22"); // 일요일 → 11-20(금)
    expect(task("a").duration).toBe(5);
    S().select({ key: "a", col: "end" });
    S().startEdit("2026-11-13");
    S().commitEdit("none");
    expect(S().cellError?.message).toContain("시작일보다 앞");
    expect(task("a").duration).toBe(5);
  });

  it("마일스톤에 시작일과 같은 날 = 그대로 마일스톤 (command 없음)", () => {
    const before = S().pending.length;
    edit("m", "end", "2026-11-16");
    expect(task("m").duration).toBe(0);
    expect(S().pending.length).toBe(before);
  });

  it("종료일 칸은 리프만 고칠 수 있다", () => {
    S().load(doc([mk("p", "P", "V"), mk("c", "C", "V", { parentId: "p" })]));
    expect(isEditableCell(S(), { key: "c", col: "end" })).toBe(true);
    expect(isEditableCell(S(), { key: "p", col: "end" })).toBe(false);
    expect(isEditableCell(S(), { key: "p", col: "owner" })).toBe(true);
    expect(isEditableCell(S(), { key: NEW_ROW, col: "owner" })).toBe(false);
  });
});

describe("담당 (P1-1)", () => {
  beforeEach(() => S().load(doc([mk("a", "A", "V")])));

  it("적고 · 지우고(Delete) · 되돌린다", () => {
    edit("a", "owner", "  HW 파트 ");
    expect(task("a").owner).toBe("HW 파트");
    expect(S().pending).toContainEqual({ type: "UpdateTask", taskId: "a", owner: "HW 파트" });
    S().select({ key: "a", col: "owner" });
    S().clearCell();
    expect(task("a").owner).toBeUndefined();
    S().undo();
    expect(task("a").owner).toBe("HW 파트");
  });

  it("빈 글자로 확정하면 지운다, 같은 값이면 command 없음, 40자 넘으면 칸 오류", () => {
    edit("a", "owner", "PM");
    const n = S().pending.length;
    edit("a", "owner", "PM ");
    expect(S().pending.length).toBe(n);
    edit("a", "owner", "   ");
    expect(task("a").owner).toBeUndefined();
    S().select({ key: "a", col: "owner" });
    S().startEdit("가".repeat(41));
    S().commitEdit("none");
    expect(S().cellError?.message).toContain("40자");
  });

  it("복사 · 붙여넣기 열 순서에 담당이 들어 있다", () => {
    edit("a", "owner", "SW");
    S().selectRow("a", "only");
    expect(S().copyText()).toBe("A\t1\t2026-11-16\t2026-11-16\t\tSW\t\t0");
    S().select({ key: "a", col: "owner" });
    S().paste("QA");
    expect(task("a").owner).toBe("QA");
  });
});

describe("작업 넣기 (P0-6)", () => {
  beforeEach(() => S().load(doc([mk("a", "A", "V"), mk("b", "B", "W")])));

  it("위에 · 아래에 넣기 — 이름 없는 작업을 만들고 이름 칸을 편집 중으로", () => {
    S().select({ key: "b", col: "duration" });
    S().insertTask("above");
    expect(names()).toEqual(["A", "", "B"]);
    expect(S().editing).toMatchObject({ col: "name", value: "" });
    S().setEditValue("가운데");
    S().commitEdit("none");
    expect(names()).toEqual(["A", "가운데", "B"]);
    S().select({ key: "b", col: "name" });
    S().insertTask("below");
    expect(names()).toEqual(["A", "가운데", "B", ""]);
    S().cancelEdit();
    S().undo();
    expect(names()).toEqual(["A", "가운데", "B"]);
  });

  it("마일스톤 넣기 — 기간 0", () => {
    S().select({ key: "a", col: "name" });
    S().insertTask("below", { milestone: true });
    const id = S().editing!.key;
    expect(task(id).duration).toBe(0);
    expect(names()).toEqual(["A", "", "B"]);
  });

  it("고른 것이 없으면 맨 아래", () => {
    useGanttEditor.setState({ selection: null });
    S().insertTask("below");
    expect(names()).toEqual(["A", "B", ""]);
  });

  it("편집 중이면 확정한 뒤 넣는다", () => {
    S().select({ key: "a", col: "name" });
    S().startEdit("첫째");
    S().insertTask("below");
    expect(names()).toEqual(["첫째", "", "B"]);
  });

  it("열람 전용은 아무것도 안 한다", () => {
    S().load(doc([mk("a", "A", "V")], false));
    S().select({ key: "a", col: "name" });
    S().insertTask("below");
    expect(names()).toEqual(["A"]);
  });

  it("빈 새 행(바로 아래 새 행)에서는 아무것도 만들지 않는다", () => {
    S().select({ key: "a", col: "name" });
    S().startEdit("A");
    S().commitEdit("enter"); // 바로 아래 새 행이 열린다
    expect(S().selection?.key).toBe(DRAFT_ROW);
    S().insertTask("below");
    expect(names()).toEqual(["A", "B"]);
  });
});

describe("연결 끊기 · 마일스톤으로 · 자동 일정으로 (P0-6)", () => {
  beforeEach(() =>
    S().load({
      ...doc([
        mk("a", "A", "V", { duration: 2 }),
        mk("b", "B", "W", { mode: "manual", manualStart: "2026-11-20" }),
      ]),
      dependencies: [{ id: "d1", predecessorId: "a", successorId: "b", type: "FS", lag: 0 }],
    }),
  );

  it("연결 끊기 — 고른 행끼리, 실행 취소 한 번", () => {
    S().selectRow("a", "only");
    S().selectRow("b", "range");
    S().unlinkRows();
    expect(S().view!.computed.state.dependencies).toEqual([]);
    expect(S().notice).toMatchObject({ action: "undo" });
    S().undo();
    expect(S().view!.computed.state.dependencies).toHaveLength(1);
  });

  it("끊을 선이 없으면 알린다", () => {
    S().selectRow("a", "only");
    S().unlinkRows();
    S().selectRow("a", "only");
    S().unlinkRows();
    expect(S().notice?.message).toContain("끊을 연결이 없어요");
  });

  it("마일스톤으로 · 자동 일정으로 — 고른 행에", () => {
    S().selectRow("a", "only");
    S().selectRow("b", "range");
    S().milestoneRows();
    expect([task("a").duration, task("b").duration]).toEqual([0, 0]);
    S().resetToAuto();
    expect(task("b").mode).toBe("auto");
  });

  it("자동 일정으로 — 칸 하나만 고른 상태에서도 그 행에", () => {
    S().select({ key: "b", col: "start" });
    S().resetToAuto();
    expect(task("b").mode).toBe("auto");
  });
});

describe("[실행 취소] 알림은 다른 편집을 하면 닫힌다", () => {
  beforeEach(() => S().load(doc([mk("a", "A", "V"), mk("b", "B", "W"), mk("c", "C", "X")])));

  it("지운 뒤 다른 칸을 고치면 알림이 사라진다 (엉뚱한 편집이 되돌려지지 않게)", () => {
    S().deleteRows(["a"]);
    expect(S().notice?.action).toBe("undo");
    edit("b", "duration", "3");
    expect(S().notice).toBeNull();
  });

  it("Ctrl+Z 로 직접 되돌려도 닫힌다", () => {
    S().deleteRows(["a"]);
    S().undo();
    expect(S().notice).toBeNull();
  });

  it("[실행 취소] 가 없는 안내는 그대로", () => {
    S().selectRow("a", "only");
    S().linkRows(); // "두 개 이상" 안내 (실행 취소 없음)
    const notice = S().notice;
    edit("b", "duration", "2");
    expect(S().notice).toBe(notice);
  });
});
