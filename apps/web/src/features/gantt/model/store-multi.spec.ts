/**
 * 편집 스토어 — 여러 행 선택 · 한꺼번에 조작 · 복사 · 붙여넣기 · 옮기기 · 삭제 알림. API 는 가짜로 바꾼다
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import { NEW_ROW, selectedTaskIds, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: { sendGanttCommands: vi.fn(), getGanttPlan: vi.fn(), updateGanttPlan: vi.fn() },
}));

function doc(): GanttPlanDocument {
  return {
    plan: {
      id: 9,
      name: "여러 행",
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
const task = (name: string) => S().view!.computed.state.tasks.find((t) => t.name === name)!;
const idOf = (name: string) => task(name).id;
const names = () => S().view!.rows.map((r) => S().taskById.get(r.taskId)!.name);
const outline = () =>
  S().view!.rows.map((r) => `${"  ".repeat(r.depth)}${S().taskById.get(r.taskId)!.name}`);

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
  useGanttEditor.setState({ planId: null, notice: null });
  S().load(doc());
  typeRows("A", "B", "C", "D", "E");
  // 입력으로 쌓인 되돌리기 · 큐는 비우고 시작한다
  useGanttEditor.setState({ undoStack: [], redoStack: [], pending: [] });
});

describe("행 선택", () => {
  it("행 번호 클릭 · Shift+클릭 범위 · Ctrl+클릭 낱개", () => {
    S().selectRow(idOf("B"), "only");
    S().selectRow(idOf("D"), "range");
    expect(selectedTaskIds(S()).map((id) => S().taskById.get(id)!.name)).toEqual(["B", "C", "D"]);
    S().selectRow(idOf("C"), "toggle");
    S().selectRow(idOf("A"), "toggle");
    expect(selectedTaskIds(S()).map((id) => S().taskById.get(id)!.name)).toEqual(["A", "B", "D"]);
  });

  it("Shift+↓ 로 행 선택을 넓히고, 방향키만 누르면 풀린다", () => {
    S().selectRow(idOf("A"), "only");
    S().extend(1, 0);
    S().extend(1, 0);
    expect(selectedTaskIds(S())).toHaveLength(3);
    S().move(1, 0);
    expect(S().rowSelect).toBeNull();
    expect(selectedTaskIds(S())).toEqual([idOf("D")]);
  });

  it("칸에서 Shift+↓ = 칸 범위 — 행 단위 조작은 범위에 걸친 행에", () => {
    S().select({ key: idOf("B"), col: "duration" });
    S().extend(2, 0);
    expect(S().rangeAnchor).toEqual({ key: idOf("B"), col: "duration" });
    expect(selectedTaskIds(S())).toEqual([idOf("B"), idOf("C"), idOf("D")]);
  });
});

describe("한꺼번에 조작 — 실행 취소 한 번", () => {
  it("들여쓰기 · 내어쓰기", () => {
    S().selectRow(idOf("B"), "only");
    S().selectRow(idOf("D"), "range");
    S().indent();
    expect(outline()).toEqual(["A", "  B", "  C", "  D", "E"]);
    expect(S().undoStack).toHaveLength(1);
    S().outdent();
    expect(outline()).toEqual(["A", "B", "C", "D", "E"]);
    S().undo();
    expect(outline()).toEqual(["A", "  B", "  C", "  D", "E"]);
    S().undo();
    expect(outline()).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("삭제 — 묻지 않고 지운 뒤 [실행 취소] 알림, 한 번에 되살아난다", () => {
    S().selectRow(idOf("B"), "only");
    S().selectRow(idOf("C"), "range");
    S().indent(); // A(B, C)
    S().selectRow(idOf("A"), "only");
    S().selectRow(idOf("D"), "toggle");
    S().deleteRows();
    expect(names()).toEqual(["E"]);
    expect(S().notice).toMatchObject({
      message: "하위 작업 2개를 포함해 4행을 지웠어요",
      action: "undo",
    });
    S().undo();
    expect(names()).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("순서대로 연결 — FS 사슬, 되돌리면 모두 사라진다", () => {
    S().selectRow(idOf("A"), "only");
    S().selectRow(idOf("C"), "range");
    S().linkRows();
    const deps = S().view!.computed.state.dependencies;
    expect(
      deps.map(
        (d) =>
          `${S().taskById.get(d.predecessorId)!.name}>${S().taskById.get(d.successorId)!.name}`,
      ),
    ).toEqual(["A>B", "B>C"]);
    expect(task("C").startDate).toBe("2026-11-18");
    expect(S().notice?.action).toBe("undo");
    S().undo();
    expect(S().view!.computed.state.dependencies).toHaveLength(0);
  });

  it("한 행만 고르면 연결하지 않고 안내", () => {
    S().selectRow(idOf("A"), "only");
    S().linkRows();
    expect(S().view!.computed.state.dependencies).toHaveLength(0);
    expect(S().notice?.message).toContain("두 개 이상");
  });
});

describe("행 옮기기", () => {
  it("Alt+Shift+↑/↓ — 고른 행이 함께, 선택은 따라간다", () => {
    S().selectRow(idOf("C"), "only");
    S().selectRow(idOf("D"), "range");
    S().moveRows(-1);
    expect(names()).toEqual(["A", "C", "D", "B", "E"]);
    S().moveRows(1);
    S().moveRows(1);
    expect(names()).toEqual(["A", "B", "E", "C", "D"]);
    expect(selectedTaskIds(S())).toEqual([idOf("C"), idOf("D")]);
    S().undo();
    expect(names()).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("끌어 놓기 — 다른 요약 작업의 하위로, 한 번에 되돌린다", () => {
    S().selectRow(idOf("B"), "only");
    S().indent(); // A(B)
    S().dropRows([idOf("E")], {
      parentId: idOf("A"),
      beforeId: idOf("B"),
      depth: 1,
      aboveId: idOf("A"),
    });
    expect(outline()).toEqual(["A", "  E", "  B", "C", "D"]);
    S().undo();
    expect(outline()).toEqual(["A", "  B", "C", "D", "E"]);
  });
});

describe("복사 · 붙여넣기", () => {
  it("이름 20줄을 빈 입력 행에 붙이면 작업 20개, 실행 취소 한 번에 모두 사라진다", () => {
    S().select({ key: NEW_ROW, col: "name" });
    const lines = Array.from({ length: 20 }, (_, i) => `붙인 작업 ${i + 1}`);
    S().paste(`${lines.join("\r\n")}\r\n`);
    expect(names()).toEqual(["A", "B", "C", "D", "E", ...lines]);
    expect(S().undoStack).toHaveLength(1);
    expect(S().notice).toMatchObject({
      message: "20행을 붙여 넣었어요 (새 작업 20개)",
      action: "undo",
    });
    // 붙인 곳이 범위로 골라진다
    expect(selectedTaskIds(S())).toHaveLength(20);
    S().undo();
    expect(names()).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("이름 + 기간 2열을 중간 행에 — 덮어쓰고 모자란 행은 새로, 잘못된 값은 그 칸만 건너뛰고 알린다", () => {
    S().select({ key: idOf("D"), col: "name" });
    S().paste("D2\t4\nE2\tabc\nF\t2일\n");
    expect(names()).toEqual(["A", "B", "C", "D2", "E2", "F"]);
    expect(task("D2").duration).toBe(4);
    expect(task("E2").duration).toBe(1);
    expect(task("F").duration).toBe(2);
    expect(S().notice?.message).toBe(
      "3행을 붙여 넣었어요 (새 작업 1개) · 1칸은 값을 읽지 못해 비워 뒀어요",
    );
  });

  it("행 복사 → 다른 곳에 붙이기 — 자동 작업은 자동 그대로", () => {
    S().select({ key: idOf("A"), col: "duration" });
    S().startEdit("3");
    S().commitEdit("none");
    S().selectRow(idOf("A"), "only");
    S().selectRow(idOf("B"), "range");
    const text = S().copyText();
    // 열 순서 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 구분(2026-12-01) · 진척
    expect(text).toBe(
      "A\t3\t2026-11-16\t2026-11-18\t\t\t\t0\nB\t1\t2026-11-16\t2026-11-16\t\t\t\t0",
    );
    S().select({ key: NEW_ROW, col: "name" });
    S().paste(text!);
    const copies = S().view!.computed.state.tasks.filter((t) => t.name === "A" || t.name === "B");
    expect(copies).toHaveLength(4);
    expect(copies.every((t) => t.mode === "auto")).toBe(true);
    expect(names().slice(-2)).toEqual(["A", "B"]);
  });

  // UX 개선 2차(사용자 승인 P0-1): 모드 열이 없어 범위가 이름 · 기간 · 시작
  it("칸 범위 복사 — 고른 열 그대로", () => {
    S().select({ key: idOf("A"), col: "name" });
    S().extend(1, 2); // A~B × 이름 · 기간 · 시작
    expect(S().copyText()).toBe("A\t1\t2026-11-16\nB\t1\t2026-11-16");
  });
});
