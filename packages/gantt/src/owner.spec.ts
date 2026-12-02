import { describe, expect, it } from "vitest";

import { applyCommands } from "./apply";
import { parseCommand } from "./parse";
import { applied, build, computed, create, failed, normalized, taskOf } from "./test-helpers";
import type { GanttCommand, GanttState } from "./types";

/** 담당(owner) — DOMAIN.md 3장. 자유 글자 1~40자, 없으면 필드 없음. 계산에 쓰지 않는다 */

function expectUndo(before: GanttState, commands: GanttCommand[]): void {
  const r = applied(applyCommands(before, commands));
  const back = applied(applyCommands(r.state, r.inverse));
  expect(normalized(computed(back.state).state)).toEqual(normalized(computed(before).state));
}

describe("담당 — 모양 검사", () => {
  it("CreateTask · UpdateTask 가 owner 를 받는다 (UpdateTask 의 null = 지우기)", () => {
    for (const v of [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", owner: "HW 파트" },
      { type: "UpdateTask", taskId: "a", owner: "김 연구원" },
      { type: "UpdateTask", taskId: "a", owner: null },
      { type: "UpdateTask", taskId: "a", owner: "가".repeat(40) },
    ])
      expect(parseCommand(v)).toEqual({ ok: true, command: v });
  });

  it.each([
    ["빈 글자", ""],
    ["41자", "가".repeat(41)],
    ["NUL", "a\u0000b"],
    ["숫자", 3],
  ])("거절 — %s", (_, owner) => {
    const r = parseCommand({ type: "UpdateTask", taskId: "a", owner });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "INVALID_COMMAND", field: "owner" });
  });

  it("다른 command 에는 owner 를 줄 수 없다", () => {
    const r = parseCommand({ type: "IndentTask", taskId: "a", owner: "PM" });
    expect(r.ok).toBe(false);
  });
});

describe("담당 — 적용", () => {
  it("새 작업은 담당 없음, CreateTask 에 주면 그 값", () => {
    const s = build([create("a", "V"), create("b", "W", { owner: "PM" })]);
    expect(taskOf(s, "a").owner).toBeUndefined();
    expect(taskOf(s, "b").owner).toBe("PM");
  });

  it("UpdateTask 로 적고 고치고 지운다 — 일정 계산은 그대로", () => {
    const base = build([create("a", "V", { duration: 3 })]);
    const set = build([{ type: "UpdateTask", taskId: "a", owner: "SW 파트" }], base);
    expect(taskOf(set, "a")).toMatchObject({ owner: "SW 파트", startDate: "2026-11-16" });
    expect(taskOf(set, "a").endDate).toBe(taskOf(base, "a").endDate);
    const cleared = build([{ type: "UpdateTask", taskId: "a", owner: null }], set);
    expect(taskOf(cleared, "a").owner).toBeUndefined();
  });

  it("요약 작업에도 적을 수 있다 (스케줄링 값이 아니다)", () => {
    const s = build([create("p", "V"), create("c", "V", { parentId: "p" })]);
    const r = applyCommands(s, [{ type: "UpdateTask", taskId: "p", owner: "PM" }]);
    expect(applied(r).state.tasks.find((t) => t.id === "p")!.owner).toBe("PM");
    // 요약 작업의 스케줄링 값은 여전히 막힌다
    const bad = applyCommands(s, [{ type: "UpdateTask", taskId: "p", owner: "PM", duration: 2 }]);
    expect(failed(bad).code).toBe("SUMMARY_TASK_FIELD");
  });

  it("되돌리기 — 적기 · 고치기 · 지우기 모두 처음으로", () => {
    const base = build([create("a", "V"), create("b", "W", { owner: "PM" })]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "a", owner: "HW" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", owner: "QA" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", owner: null }]);
  });

  it("지웠다 되살리면 담당도 되살아난다", () => {
    const base = build([
      create("p", "V", { owner: "PM" }),
      create("c", "V", { parentId: "p", owner: "HW" }),
    ]);
    expectUndo(base, [{ type: "DeleteTask", taskId: "p" }]);
    const r = applied(applyCommands(base, [{ type: "DeleteTask", taskId: "p" }]));
    const back = applied(applyCommands(r.state, r.inverse)).state;
    expect(taskOf(back, "c").owner).toBe("HW");
    expect(taskOf(back, "p").owner).toBe("PM");
  });
});
