import type { GanttDependency, GanttTask } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import {
  buildPrintRows,
  dayNumber,
  printAxis,
  printSummary,
  printX,
  shortDate,
  tickLabelEvery,
} from "./print-layout";

function task(p: Partial<GanttTask> & { id: string }): GanttTask {
  return {
    parentId: null,
    sortKey: "a",
    name: p.id,
    mode: "auto",
    duration: 1,
    progress: 0,
    manualStart: null,
    startDate: "2026-12-01",
    endDate: "2026-12-01",
    calcDuration: 1,
    calcProgress: 0,
    ...p,
  };
}

describe("buildPrintRows — 편집 화면 표와 같은 순서 · 줄 번호 · WBS · 선행", () => {
  const tasks = [
    task({ id: "S", sortKey: "a", name: "설계", calcDuration: 5, calcProgress: 40 }),
    task({ id: "a", parentId: "S", sortKey: "a", name: "요구", owner: "홍" }),
    task({ id: "b", parentId: "S", sortKey: "b", name: "검토" }),
    task({ id: "m", sortKey: "b", name: "DR1", duration: 0, calcDuration: 0 }),
  ];
  const deps: GanttDependency[] = [
    { id: "d1", predecessorId: "a", successorId: "b", type: "FS", lag: 0 },
    { id: "d2", predecessorId: "S", successorId: "m", type: "SS", lag: 2 },
  ];
  const rows = buildPrintRows(tasks, deps);

  it("깊이 우선 순서와 WBS", () => {
    expect(rows.map((r) => [r.row, r.wbs, r.depth, r.name])).toEqual([
      [1, "1", 0, "설계"],
      [2, "1.1", 1, "요구"],
      [3, "1.2", 1, "검토"],
      [4, "2", 0, "DR1"],
    ]);
  });

  it("종류 — 요약 · 작업 · 마일스톤", () => {
    expect(rows.map((r) => r.kind)).toEqual(["summary", "task", "task", "milestone"]);
  });

  it("선행은 줄 번호 글자 (FS 0 은 번호만)", () => {
    expect(rows[2]!.predecessors).toBe("2");
    expect(rows[3]!.predecessors).toBe("1SS+2");
    expect(rows[0]!.predecessors).toBe("");
  });

  it("기간 · 진척은 계산값, 담당은 없으면 빈 글자", () => {
    expect(rows[0]!.duration).toBe(5);
    expect(rows[0]!.progress).toBe(40);
    expect(rows[1]!.owner).toBe("홍");
    expect(rows[2]!.owner).toBe("");
  });
});

describe("printAxis", () => {
  it("짧은 일정은 주 단위 — 월요일부터, 끝 주 다음 월요일까지", () => {
    const axis = printAxis("2026-12-02", "2026-12-17");
    expect(axis.unit).toBe("week");
    expect(axis.from).toBe("2026-11-30");
    expect(axis.to).toBe("2026-12-21");
    expect(axis.ticks.map((t) => t.label)).toEqual(["11/30", "12/7", "12/14"]);
    expect(axis.months.map((m) => m.label)).toEqual(["2026.11", "2026.12"]);
  });

  it("긴 일정(26주 넘음)은 월 단위 — 1일부터 다음 달 1일까지", () => {
    const axis = printAxis("2026-03-15", "2027-01-10");
    expect(axis.unit).toBe("month");
    expect(axis.from).toBe("2026-03-01");
    expect(axis.to).toBe("2027-02-01");
    expect(axis.ticks[0]!.label).toBe("3월");
    expect(axis.ticks.length).toBe(11);
    expect(axis.months.map((m) => m.label)).toEqual(["2026", "2027"]);
  });

  it("마일스톤 하나(시작 = 끝)도 축이 생긴다", () => {
    const axis = printAxis("2026-12-03", "2026-12-03");
    expect(axis.from).toBe("2026-11-30");
    expect(axis.to).toBe("2026-12-07");
  });
});

describe("printX", () => {
  const axis = printAxis("2026-11-30", "2026-12-06"); // 7일
  it("날짜 → 폭에 비례한 x (끝 = 다음 날 시작)", () => {
    expect(printX(axis, "2026-11-30", 700)).toBe(0);
    expect(printX(axis, "2026-12-07", 700)).toBe(700);
    expect(printX(axis, "2026-12-03", 700)).toBe(300);
  });
  it("축 밖은 양 끝으로 자른다", () => {
    expect(printX(axis, "2026-01-01", 700)).toBe(0);
    expect(printX(axis, "2027-01-01", 700)).toBe(700);
  });
});

describe("printSummary", () => {
  it("기간 · 최상위 기간 가중 진척 · 작업 수", () => {
    const s = printSummary([
      task({
        id: "a",
        startDate: "2026-12-01",
        endDate: "2026-12-10",
        calcDuration: 8,
        calcProgress: 50,
      }),
      task({
        id: "b",
        startDate: "2026-11-20",
        endDate: "2026-12-04",
        calcDuration: 2,
        calcProgress: 100,
      }),
      task({ id: "c", parentId: "a", startDate: "2026-12-01", endDate: "2026-12-31" }),
    ]);
    expect(s).toEqual({ start: "2026-11-20", end: "2026-12-10", progress: 60, taskCount: 3 });
  });
  it("작업이 없으면 null", () => {
    expect(printSummary([])).toEqual({ start: null, end: null, progress: null, taskCount: 0 });
  });
});

describe("날짜 도우미", () => {
  it("dayNumber 차이 = 날 수", () => {
    expect(dayNumber("2026-12-31") - dayNumber("2026-12-01")).toBe(30);
  });
  it("shortDate", () => {
    expect(shortDate("2026-12-01")).toBe("26.12.01");
  });
});

describe("tickLabelEvery", () => {
  it("간격이 넓으면 모두, 좁으면 건너뛴다", () => {
    expect(tickLabelEvery(40)).toBe(1);
    expect(tickLabelEvery(34)).toBe(1);
    expect(tickLabelEvery(30)).toBe(2);
    expect(tickLabelEvery(10)).toBe(4);
  });
});
