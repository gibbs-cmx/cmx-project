import { describe, expect, it } from "vitest";

import { applyCommands } from "./apply";
import { parseCommand } from "./parse";
import { applied, build, computed, create, failed, normalized, taskOf } from "./test-helpers";
import type { GanttCommand, GanttState } from "./types";

/** 구분(category) — DOMAIN.md 3장 (2026-12-01 수정안). 자유 글자 1~20자, 없으면 필드 없음. 계산에 쓰지 않는다 */

function expectUndo(before: GanttState, commands: GanttCommand[]): void {
  const r = applied(applyCommands(before, commands));
  const back = applied(applyCommands(r.state, r.inverse));
  expect(normalized(computed(back.state).state)).toEqual(normalized(computed(before).state));
}

describe("구분 — 모양 검사", () => {
  it("CreateTask · UpdateTask 가 category 를 받는다 (UpdateTask 의 null = 지우기)", () => {
    for (const v of [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", category: "PP" },
      { type: "UpdateTask", taskId: "a", category: "Test Sample" },
      { type: "UpdateTask", taskId: "a", category: null },
      { type: "UpdateTask", taskId: "a", category: "가".repeat(20) },
    ])
      expect(parseCommand(v)).toEqual({ ok: true, command: v });
  });

  it.each([
    ["빈 글자", ""],
    ["21자", "가".repeat(21)],
    ["NUL", "a\u0000b"],
    ["숫자", 3],
  ])("거절 — %s", (_, category) => {
    const r = parseCommand({ type: "UpdateTask", taskId: "a", category });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "INVALID_COMMAND", field: "category" });
  });

  it("다른 command 에는 category 를 줄 수 없다", () => {
    const r = parseCommand({ type: "IndentTask", taskId: "a", category: "x" });
    expect(r.ok).toBe(false);
  });
});

describe("구분 — 적용", () => {
  it("새 작업은 구분 없음, CreateTask 에 주면 그 값", () => {
    const s = build([create("a", "V"), create("b", "W", { category: "PM" })]);
    expect(taskOf(s, "a").category).toBeUndefined();
    expect(taskOf(s, "b").category).toBe("PM");
  });

  it("UpdateTask 로 적고 고치고 지운다 — 일정 계산은 그대로", () => {
    const base = build([create("a", "V", { duration: 3 })]);
    const set = build([{ type: "UpdateTask", taskId: "a", category: "SW 파트" }], base);
    expect(taskOf(set, "a")).toMatchObject({ category: "SW 파트", startDate: "2026-11-16" });
    expect(taskOf(set, "a").endDate).toBe(taskOf(base, "a").endDate);
    const cleared = build([{ type: "UpdateTask", taskId: "a", category: null }], set);
    expect(taskOf(cleared, "a").category).toBeUndefined();
  });

  it("요약 작업에도 적을 수 있다 (스케줄링 값이 아니다)", () => {
    const s = build([create("p", "V"), create("c", "V", { parentId: "p" })]);
    const r = applyCommands(s, [{ type: "UpdateTask", taskId: "p", category: "PM" }]);
    expect(applied(r).state.tasks.find((t) => t.id === "p")!.category).toBe("PM");
    // 요약 작업의 스케줄링 값은 여전히 막힌다
    const bad = applyCommands(s, [
      { type: "UpdateTask", taskId: "p", category: "PM", duration: 2 },
    ]);
    expect(failed(bad).code).toBe("SUMMARY_TASK_FIELD");
  });

  it("되돌리기 — 적기 · 고치기 · 지우기 모두 처음으로", () => {
    const base = build([create("a", "V"), create("b", "W", { category: "PM" })]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "a", category: "HW" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", category: "QA" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", category: null }]);
  });

  it("지웠다 되살리면 구분도 되살아난다", () => {
    const base = build([
      create("p", "V", { category: "PM" }),
      create("c", "V", { parentId: "p", category: "HW" }),
    ]);
    expectUndo(base, [{ type: "DeleteTask", taskId: "p" }]);
    const r = applied(applyCommands(base, [{ type: "DeleteTask", taskId: "p" }]));
    const back = applied(applyCommands(r.state, r.inverse)).state;
    expect(taskOf(back, "c").category).toBe("HW");
    expect(taskOf(back, "p").category).toBe("PM");
  });
});
