import { type GanttTask, taskRows } from "@plan/gantt";
import { createWorkCalendar } from "@plan/scheduler";
import { describe, expect, it } from "vitest";

import { lateDays, lateInfo } from "./lateness";

/** P1-4 지연 표시 — DOMAIN 3장 "지연" (2026-12-01 수정안) */

const t = (id: string, parentId: string | null, o: Partial<GanttTask> = {}): GanttTask => ({
  id,
  parentId,
  sortKey: id,
  name: id,
  mode: "manual",
  duration: 5,
  progress: 0,
  manualStart: null,
  startDate: "2026-11-23",
  endDate: "2026-11-27",
  calcDuration: 5,
  calcProgress: 0,
  ...o,
});

const cal = (() => {
  const r = createWorkCalendar("2026-11-02", ["2026-12-25"]);
  if (!r.ok) throw new Error("calendar");
  return r.calendar;
})();

describe("lateDays — 종료일 다음 날부터 오늘까지의 근무일 수", () => {
  it("종료일 당일 · 그 전은 0", () => {
    expect(lateDays("2026-11-27", "2026-11-27", cal)).toBe(0);
    expect(lateDays("2026-11-27", "2026-11-26", cal)).toBe(0);
  });
  it("금요일에 끝날 작업 — 토 · 일은 0, 월 1, 화 2", () => {
    expect(lateDays("2026-11-27", "2026-11-28", cal)).toBe(0);
    expect(lateDays("2026-11-27", "2026-11-29", cal)).toBe(0);
    expect(lateDays("2026-11-27", "2026-11-30", cal)).toBe(1);
    expect(lateDays("2026-11-27", "2026-12-01", cal)).toBe(2);
  });
  it("공휴일은 세지 않는다 — 12-24(목) 끝, 12-28(월) 은 1일 (25일 금 공휴일 · 주말)", () => {
    expect(lateDays("2026-12-24", "2026-12-28", cal)).toBe(1);
  });
});

describe("lateInfo", () => {
  const TODAY = "2026-12-01"; // 화
  const tasks: GanttTask[] = [
    t("G", null, { startDate: "2026-11-16", endDate: "2026-12-11" }),
    t("a", "G", { progress: 50 }), // 11-27 끝, 50% → 2일 지연
    t("b", "G", { progress: 100 }), // 끝났지만 100% → 지연 아님
    t("c", "G", { startDate: "2026-11-30", endDate: "2026-12-11" }), // 시작 지남, 0% → 시작 지연
    t("d", "G", { startDate: "2026-12-07", endDate: "2026-12-11" }), // 아직
    t("m", "G", {
      duration: 0,
      calcDuration: 0,
      startDate: "2026-11-25",
      endDate: "2026-11-25",
    }), // 마일스톤 11-25, 0% → 4일 지연
    t("u", null, { startDate: "2026-11-02", endDate: "2026-11-02", duration: 1 }), // 일정 미정으로 표시되는 작업
  ];
  const state = { startDate: "2026-11-02", holidays: ["2026-12-25"], tasks };
  const rows = taskRows(state);
  const info = lateInfo(state, rows, new Set(["u"]), TODAY);

  it("끝 지연 — 종료일이 지났고 진척 < 100 인 리프만, 근무일 수", () => {
    expect([...info.finish.entries()].sort()).toEqual([
      ["a", 2],
      ["m", 4],
    ]);
  });
  it("시작 지연 — 시작일이 오늘이거나 지났는데 진척 0 (끝 지연이면 끝 지연으로만)", () => {
    expect([...info.start].sort()).toEqual(["c"]);
  });
  it("요약 작업은 하위 끝 지연 수", () => {
    expect(info.summaryCount.get("G")).toBe(2);
    expect(info.finish.has("G")).toBe(false);
  });
  it("일정 미정은 지연으로 보지 않는다", () => {
    expect(info.finish.has("u")).toBe(false);
    expect(info.start.has("u")).toBe(false);
  });
});
