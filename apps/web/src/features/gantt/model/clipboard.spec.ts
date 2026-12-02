import { applyCommands, type GanttCommand, type GanttState, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import {
  clipColumnIndex,
  clipValue,
  formatTsv,
  parseTsv,
  pasteCommands,
  type PasteInput,
} from "./clipboard";
import { applyLocal, initialView } from "./editor-core";

const EMPTY: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };

function stateOf(commands: GanttCommand[]): GanttState {
  const init = initialView(EMPTY);
  if (!init.ok) throw new Error();
  const r = applyLocal(init.view, commands);
  if (!r.ok) throw new Error(r.error.message);
  return r.view.computed.state;
}

const create = (id: string, sortKey: string, parentId: string | null = null): GanttCommand => ({
  type: "CreateTask",
  taskId: id,
  parentId,
  sortKey,
  name: id,
});

let seq = 0;
const makeId = () => `n${++seq}`;

function paste(state: GanttState, partial: Partial<PasteInput> & Pick<PasteInput, "cells">) {
  seq = 0;
  const r = pasteCommands({
    state,
    targets: [],
    summaries: new Set(),
    insertAt: { parentId: null, index: state.tasks.filter((t) => t.parentId === null).length },
    startCol: 0,
    makeId,
    ...partial,
  });
  if (!r.ok) throw new Error(r.error.message);
  const applied = applyCommands(state, r.commands);
  if (!applied.ok) throw new Error(applied.error.message);
  return { ...r, after: applied.state };
}

const namesInOrder = (s: GanttState) => {
  const byId = new Map(s.tasks.map((t) => [t.id, t]));
  return taskRows(s).map((r) => byId.get(r.taskId)!.name);
};

describe("TSV", () => {
  it("탭 · 줄바꿈(\\r\\n · \\n)으로 나누고 맨 끝 빈 줄은 버린다", () => {
    expect(parseTsv("a\t5\r\nb\t3\r\n")).toEqual([
      ["a", "5"],
      ["b", "3"],
    ]);
    expect(parseTsv("하나\n둘\n\n")).toEqual([["하나"], ["둘"]]);
    expect(parseTsv("")).toEqual([]);
  });

  it('Excel 의 따옴표 칸 — 안의 탭 · 줄바꿈 · "" 를 푼다', () => {
    expect(parseTsv('"줄\n바꿈"\t"따옴표 ""x"""\nc')).toEqual([["줄\n바꿈", '따옴표 "x"'], ["c"]]);
  });

  it("formatTsv ↔ parseTsv 가 그대로 돌아온다", () => {
    const cells = [
      ["이름\t탭", "5"],
      ['"인용"', "줄\n바꿈"],
    ];
    expect(parseTsv(formatTsv(cells))).toEqual(cells);
  });

  // UX 개선 2차(사용자 승인 P0-1): 모드 열이 없어지고 열 순서가 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 진척
  it("붙여넣기 시작 열 = 그리드 열 순서", () => {
    expect(clipColumnIndex("name")).toBe(0);
    expect(clipColumnIndex("pred")).toBe(4);
    expect(clipColumnIndex("owner")).toBe(5);
    // 2026-12-01: 담당 뒤에 구분 열
    expect(clipColumnIndex("category")).toBe(6);
    expect(clipColumnIndex("progress")).toBe(7);
  });
});

describe("붙여넣기 — 새 작업", () => {
  it("이름만 여러 줄 = 작업 여러 개 (맨 아래, 순서대로)", () => {
    const s = stateOf([create("a", "a")]);
    const cells = Array.from({ length: 20 }, (_, i) => [`작업 ${i + 1}`]);
    const r = paste(s, { cells });
    expect(r.createdIds).toHaveLength(20);
    expect(r.skipped).toBe(0);
    expect(namesInOrder(r.after)).toEqual(["a", ...cells.map((c) => c[0])]);
  });

  it("이름 + 기간 + 시작일 — 기간은 기간 규칙, 시작일은 수동 일정", () => {
    const r = paste(stateOf([]), {
      cells: [
        ["설계", "5", "2026-11-18"],
        ["시험", "3일", ""],
        ["검토", "0", "11/20"],
      ],
    });
    const byName = new Map(r.after.tasks.map((t) => [t.name, t]));
    expect(byName.get("설계")).toMatchObject({
      duration: 5,
      mode: "manual",
      manualStart: "2026-11-18",
    });
    expect(byName.get("시험")).toMatchObject({ duration: 3, mode: "auto" });
    expect(byName.get("검토")).toMatchObject({ duration: 0, manualStart: "2026-11-20" });
  });

  it("잘못된 값은 그 칸만 건너뛰고 센다 — 작업은 만든다", () => {
    const r = paste(stateOf([]), {
      cells: [
        ["가", "abc", "다음주"],
        ["나", "5", "2026-13-01"],
        ["다", "-1", ""],
      ],
    });
    expect(r.skipped).toBe(4);
    expect(namesInOrder(r.after)).toEqual(["가", "나", "다"]);
    expect(r.after.tasks.find((t) => t.name === "나")!.duration).toBe(5);
  });

  it("빈 줄은 새 작업을 만들지 않는다", () => {
    const r = paste(stateOf([]), { cells: [["가"], [""], ["나"]] });
    expect(namesInOrder(r.after)).toEqual(["가", "나"]);
    expect(r.rows).toBe(3);
  });

  it("넣을 자리 — 상위 아래 index 번째 앞", () => {
    const s = stateOf([create("P", "a"), create("x", "a", "P"), create("y", "b", "P")]);
    const r = paste(s, { cells: [["새1"], ["새2"]], insertAt: { parentId: "P", index: 1 } });
    expect(namesInOrder(r.after)).toEqual(["P", "x", "새1", "새2", "y"]);
  });
});

describe("붙여넣기 — 기존 행 덮어쓰기", () => {
  it("선택 칸부터 아래 · 오른쪽 — 행이 모자라면 새로 만든다", () => {
    const s = stateOf([create("a", "a"), create("b", "b")]);
    const r = paste(s, {
      targets: ["b"],
      cells: [
        ["B", "4"],
        ["C", "2"],
      ],
      insertAt: { parentId: null, index: 2 },
    });
    expect(namesInOrder(r.after)).toEqual(["a", "B", "C"]);
    expect(r.after.tasks.find((t) => t.id === "b")!.duration).toBe(4);
    expect(r.createdIds).toHaveLength(1);
  });

  // UX 개선 2차(사용자 승인 P0-1): 열 순서가 바뀌어 진척률은 기간에서 여섯째 칸
  it("기간 칸부터 붙이면 기간 · 시작일 · 종료일(건너뜀) · 선행 · 담당 · 구분 · 진척률 순", () => {
    const s = stateOf([create("a", "a")]);
    const r = paste(s, {
      targets: ["a"],
      startCol: 1,
      cells: [["7", "2026-11-17", "2026-11-25", "", "", "", "40%"]],
    });
    expect(r.skipped).toBe(0);
    expect(r.after.tasks[0]).toMatchObject({
      duration: 7,
      progress: 40,
      manualStart: "2026-11-17",
    });
  });

  it("요약 작업은 이름만 — 다른 값은 건너뛴 칸으로 센다", () => {
    const s = stateOf([create("P", "a"), create("x", "a", "P")]);
    const r = paste(s, { targets: ["P"], summaries: new Set(["P"]), cells: [["단계", "5"]] });
    expect(r.skipped).toBe(1);
    expect(r.after.tasks.find((t) => t.id === "P")!.name).toBe("단계");
  });

  it("바뀐 값이 없으면 command 가 없다 (빈 칸은 지우지 않는다)", () => {
    const s = stateOf([create("a", "a")]);
    const r = paste(s, { targets: ["a"], cells: [["a", "1", ""]] });
    expect(r.commands).toEqual([]);
  });

  it("그리드에서 복사한 자동 작업의 시작일 칸은 건너뛴다 (수동으로 바뀌지 않게)", () => {
    const s = stateOf([create("a", "a"), create("b", "b")]);
    const r = paste(s, {
      targets: ["b"],
      cells: [["a", "1", "2026-11-16"]],
      autoStartCells: new Set(["0,2"]),
    });
    expect(r.after.tasks.find((t) => t.id === "b")!.mode).toBe("auto");
  });
});

describe("붙여넣기 — 선행 작업", () => {
  // UX 개선 2차(사용자 승인 P0-1): 선행 열이 다섯째(번호 4)로
  it("모든 행이 생긴 뒤 화면 행 번호로 — 잘못된 칸 · 순환 칸만 건너뛴다", () => {
    const s = stateOf([create("a", "a")]);
    const r = paste(s, {
      cells: [
        ["b", "", "", "", "1"],
        ["c", "", "", "", "2FS+1"],
        ["d", "", "", "", "9"], // 없는 행
      ],
    });
    expect(r.skipped).toBe(1);
    expect(r.after.dependencies).toHaveLength(2);
  });

  it("한 칸이 순환이면 그 칸만 빠지고 나머지는 들어간다", () => {
    const s = stateOf([create("a", "a"), create("b", "b")]);
    const r = paste(s, {
      targets: ["a", "b"],
      startCol: 4,
      cells: [["2"], ["1"]], // a ← b, b ← a : 순환
    });
    expect(r.skipped).toBe(1);
    expect(r.after.dependencies).toHaveLength(1);
  });
});

describe("복사 값", () => {
  it("다시 붙일 수 있는 글자 — 기간 · 진척률 숫자, 요약 작업은 계산값, 선행 작업 그대로", () => {
    const s = stateOf([create("a", "a")]);
    const t = s.tasks[0]!;
    expect(clipValue(t, false, "duration", "")).toBe("1");
    expect(clipValue(t, false, "start", "")).toBe("2026-11-16");
    expect(clipValue(t, false, "pred", "3FS+2")).toBe("3FS+2");
    // 요약 작업의 선행도 복사한다 (요약 의존성, 2026-12-01 — 예전에는 빈 칸)
    expect(clipValue(t, true, "pred", "3")).toBe("3");
  });
});
