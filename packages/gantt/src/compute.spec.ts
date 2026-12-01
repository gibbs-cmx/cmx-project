import { describe, expect, it } from "vitest";

import { computeState, recomputeState } from "./compute";
import { EMPTY, build, computed, create, link, taskOf } from "./test-helpers";
import type { GanttState } from "./types";

describe("computeState", () => {
  it("DOMAIN.md 2.1 예시 — 기간 5 작업 11-16 ~ 11-20, 뒤의 FS 작업 11-23", () => {
    const s = build(
      [create("a", "V", { duration: 5 }), create("b", "W", { duration: 1 }), link("a", "b")],
      { ...EMPTY, holidays: [] },
    );
    expect(taskOf(s, "a")).toMatchObject({ startDate: "2026-11-16", endDate: "2026-11-20" });
    expect(taskOf(s, "b")).toMatchObject({ startDate: "2026-11-23", endDate: "2026-11-23" });
  });

  it("공휴일 · 마일스톤 · 요약 작업 롤업", () => {
    const s = build([
      create("p", "V"),
      create("a", "V", { parentId: "p", duration: 8, progress: 50 }),
      create("m", "W", { parentId: "p", duration: 0, progress: 100 }),
      link("a", "m"),
    ]);
    // 8 근무일: 11/16~11/26 (11/25 공휴일), 마일스톤은 그 다음 근무일 11/27
    expect(taskOf(s, "a")).toMatchObject({ startDate: "2026-11-16", endDate: "2026-11-26" });
    expect(taskOf(s, "m")).toMatchObject({ startDate: "2026-11-27", endDate: "2026-11-27" });
    expect(taskOf(s, "p")).toMatchObject({
      startDate: "2026-11-16",
      endDate: "2026-11-26",
      calcDuration: 8,
      calcProgress: 50,
    });
  });

  it("위반은 어긴 작업만", () => {
    const s = build([
      create("a", "V", { duration: 5 }),
      create("b", "W", { mode: "manual", manualStart: "2026-11-17" }),
      create("c", "X"),
      link("a", "b"),
    ]);
    const r = computed(s);
    expect(r.violations).toEqual({ b: ["a_b"] });
  });

  it("계산값이 그대로인 작업은 같은 객체", () => {
    const s = build([create("a", "V"), create("b", "W")]);
    const r = computed(s);
    expect(r.state.tasks[0]).toBe(s.tasks[0]);
  });

  it("일정 시작일을 바꾸면 날짜가 다시 계산된다 (manual 은 그대로)", () => {
    const s = build([
      create("a", "V", { duration: 2 }),
      create("m", "W", { mode: "manual", manualStart: "2026-11-18" }),
    ]);
    const moved = computed({ ...s, startDate: "2026-12-07" }).state;
    expect(taskOf(moved, "a")).toMatchObject({ startDate: "2026-12-07", endDate: "2026-12-08" });
    expect(taskOf(moved, "m").startDate).toBe("2026-11-18");
  });

  it("날짜 형식이 틀리면 INVALID_CALENDAR, 깨진 데이터면 INVALID_STATE", () => {
    expect(computeState({ ...EMPTY, startDate: "2026-13-01" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_CALENDAR" },
    });
    const s = build([create("a", "V")]);
    const broken: GanttState = {
      ...s,
      tasks: s.tasks.map((t) => ({ ...t, mode: "manual" as const, manualStart: null })),
    };
    expect(computeState(broken)).toMatchObject({
      ok: false,
      error: { code: "INVALID_STATE", taskId: "a" },
    });
    const cyclic: GanttState = { ...s, tasks: [{ ...s.tasks[0]!, parentId: "a" }] };
    expect(computeState(cyclic)).toMatchObject({ ok: false, error: { code: "INVALID_STATE" } });
  });
});

describe("recomputeState", () => {
  it("공휴일이 바뀌면 전체 계산과 같다", () => {
    const s = build([create("a", "V", { duration: 10 })]);
    const prev = computed(s);
    const next = { ...s, holidays: ["2026-11-17"] };
    const r = recomputeState(prev, next, []);
    expect(r).toEqual(computeState(next));
  });
});
