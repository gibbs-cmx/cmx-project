/**
 * 편집 스토어 — 2026-12-01 후속: 구분 칸 · 비고 편집 · 요약 작업 선행 · 마일스톤 레인 유무 · 열 너비. API 는 가짜로 바꾼다
 */
import type { GanttTask } from "@plan/gantt";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GanttPlanDocument } from "@/shared/api/types";

import type { ColumnKey } from "./keymap";

import { DEFAULT_COLUMN_WIDTHS } from "./column-widths";
import { isEditableCell, NEW_ROW, useGanttEditor } from "./store";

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

function edit(key: string, col: ColumnKey, v: string) {
  S().select({ key, col });
  S().startEdit(v);
  S().commitEdit("none");
}

beforeEach(() => {
  vi.useFakeTimers();
  useGanttEditor.setState({ planId: null, notice: null });
});

describe("구분 칸", () => {
  beforeEach(() =>
    S().load(doc([mk("p", "P", "V"), mk("c", "C", "V", { parentId: "p" }), mk("d", "D", "W")])),
  );

  it("적고 · 고치고 · 비우면 지운다 — 요약 작업에도, 실행 취소 한 번에", () => {
    edit("c", "category", "  HW ");
    expect(task("c").category).toBe("HW");
    edit("p", "category", "기구");
    expect(task("p").category).toBe("기구");
    edit("c", "category", "");
    expect(task("c").category).toBeUndefined();
    S().undo();
    expect(task("c").category).toBe("HW");
  });

  it("21자는 칸 오류", () => {
    edit("d", "category", "가".repeat(21));
    expect(S().cellError?.message).toContain("20자");
    expect(task("d").category).toBeUndefined();
  });

  it("Delete = 칸 비우기", () => {
    edit("d", "category", "QA");
    S().select({ key: "d", col: "category" });
    S().clearCell();
    expect(task("d").category).toBeUndefined();
  });

  it("복사 · 붙여넣기 — 구분 열이 담당 뒤에 들어 있다", () => {
    edit("d", "category", "QA");
    S().selectRow("d", "only");
    expect(S().copyText()).toBe("D\t1\t2026-11-16\t2026-11-16\t\t\tQA\t0");
    S().select({ key: NEW_ROW, col: "name" });
    S().paste("E\t2\t\t\t\t\t인증\t0");
    const e = S().view!.computed.state.tasks.find((t) => t.name === "E")!;
    expect(e.category).toBe("인증");
  });
});

describe("요약 작업의 선행 칸 (요약 의존성)", () => {
  beforeEach(() =>
    S().load(
      doc([
        mk("p", "P", "V"),
        mk("c", "C", "V", { parentId: "p" }),
        mk("x", "X", "W", { duration: 3, calcDuration: 3, endDate: "2026-11-18" }),
      ]),
    ),
  );

  it("요약 행의 선행 칸을 고칠 수 있고, 하위가 밀린다", () => {
    expect(isEditableCell(S(), { key: "p", col: "pred" })).toBe(true);
    // 줄 번호: 1 = P, 2 = C, 3 = X
    edit("p", "pred", "3");
    expect(S().cellError).toBeNull();
    expect(S().predText.get("p")).toBe("3");
    expect(task("c").startDate).toBe("2026-11-19");
    S().undo();
    expect(task("c").startDate).toBe("2026-11-16");
  });

  it("선행 칸에서 요약 줄을 가리켜도 된다 — 자기 하위면 칸 오류", () => {
    edit("x", "pred", "1");
    expect(S().cellError).toBeNull();
    expect(S().predText.get("x")).toBe("1");
    edit("c", "pred", "1");
    expect(S().cellError).not.toBeNull();
  });

  it("붙여넣기로 요약 행에 선행을 넣는다", () => {
    S().select({ key: "p", col: "pred" });
    S().paste("3");
    expect(S().predText.get("p")).toBe("3");
  });
});

describe("비고 편집", () => {
  beforeEach(() => S().load(doc([mk("a", "A", "V"), mk("b", "B", "W", { note: "옛 비고" })])));

  it("열기 → 저장(여러 줄) → 실행 취소", () => {
    S().select({ key: "a", col: "duration" });
    S().openNoteEditor();
    expect(S().noteEditor).toEqual({ taskId: "a" });
    expect(S().saveNote("a", "1. 검토\r\n2. 시제품\n")).toBeNull();
    expect(task("a").note).toBe("1. 검토\n2. 시제품");
    expect(S().noteEditor).toBeNull();
    S().undo();
    expect(task("a").note).toBeUndefined();
  });

  it("비우고 저장하면 지운다, 너무 길면 상자를 열어 둔 채 오류 문장", () => {
    S().select({ key: "b", col: "name" });
    S().openNoteEditor();
    expect(S().saveNote("b", "가".repeat(2001))).toContain("2000자");
    expect(S().noteEditor).toEqual({ taskId: "b" });
    expect(S().saveNote("b", "  ")).toBeNull();
    expect(task("b").note).toBeUndefined();
  });

  it("열람 전용이면 열리지 않는다", () => {
    S().load(doc([mk("a", "A", "V")], false));
    S().select({ key: "a", col: "name" });
    S().openNoteEditor();
    expect(S().noteEditor).toBeNull();
  });
});

describe("마일스톤 레인 유무", () => {
  it("마일스톤(기간 0 인 리프)이 없으면 false, 생기면 true", () => {
    S().load(doc([mk("a", "A", "V"), mk("b", "B", "W")]));
    expect(S().hasMilestones).toBe(false);
    S().selectRow("b", "only");
    S().milestoneRows();
    expect(S().hasMilestones).toBe(true);
    S().undo();
    expect(S().hasMilestones).toBe(false);
  });
});

describe("열 너비", () => {
  beforeEach(() => {
    // 단위 테스트는 node — 브라우저 저장소를 가짜로
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    });
    S().resetColWidths();
  });

  it("최소 · 최대로 잘라 저장하고, 다시 읽는다 · 기본값으로", () => {
    S().setColWidth("name", 5000);
    expect(S().colWidths.name).toBe(800);
    S().setColWidth("owner", 10);
    expect(S().colWidths.owner).toBe(36);
    useGanttEditor.setState({ colWidths: { ...DEFAULT_COLUMN_WIDTHS } });
    S().restoreColWidths();
    expect(S().colWidths).toMatchObject({ name: 800, owner: 36 });
    S().resetColWidths();
    S().restoreColWidths();
    expect(S().colWidths).toEqual(DEFAULT_COLUMN_WIDTHS);
  });
});
