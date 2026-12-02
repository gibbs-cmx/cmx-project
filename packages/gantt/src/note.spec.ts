import { describe, expect, it } from "vitest";

import { applyCommands } from "./apply";
import { parseCommand } from "./parse";
import { applied, build, computed, create, failed, normalized, taskOf } from "./test-helpers";
import type { GanttCommand, GanttState } from "./types";

/** 비고(note) — DOMAIN.md 3장 (2026-12-01 수정안). 자유 글자 1~2000자(줄바꿈 허용), 없으면 필드 없음. 계산에 쓰지 않는다 */

function expectUndo(before: GanttState, commands: GanttCommand[]): void {
  const r = applied(applyCommands(before, commands));
  const back = applied(applyCommands(r.state, r.inverse));
  expect(normalized(computed(back.state).state)).toEqual(normalized(computed(before).state));
}

describe("비고 — 모양 검사", () => {
  it("CreateTask · UpdateTask 가 note 를 받는다 (UpdateTask 의 null = 지우기)", () => {
    for (const v of [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", note: "산출물: 회로도" },
      { type: "UpdateTask", taskId: "a", note: "1. 설계 검토\n2. 시제품 제작" },
      { type: "UpdateTask", taskId: "a", note: null },
      { type: "UpdateTask", taskId: "a", note: "가".repeat(2000) },
    ])
      expect(parseCommand(v)).toEqual({ ok: true, command: v });
  });

  it.each([
    ["빈 글자", ""],
    ["2001자", "가".repeat(2001)],
    ["NUL", "a\u0000b"],
    ["숫자", 3],
  ])("거절 — %s", (_, note) => {
    const r = parseCommand({ type: "UpdateTask", taskId: "a", note });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "INVALID_COMMAND", field: "note" });
  });

  it("다른 command 에는 note 를 줄 수 없다", () => {
    const r = parseCommand({ type: "IndentTask", taskId: "a", note: "x" });
    expect(r.ok).toBe(false);
  });
});

describe("비고 — 적용", () => {
  it("새 작업은 비고 없음, CreateTask 에 주면 그 값", () => {
    const s = build([create("a", "V"), create("b", "W", { note: "PM" })]);
    expect(taskOf(s, "a").note).toBeUndefined();
    expect(taskOf(s, "b").note).toBe("PM");
  });

  it("UpdateTask 로 적고 고치고 지운다 — 일정 계산은 그대로", () => {
    const base = build([create("a", "V", { duration: 3 })]);
    const set = build([{ type: "UpdateTask", taskId: "a", note: "SW 파트" }], base);
    expect(taskOf(set, "a")).toMatchObject({ note: "SW 파트", startDate: "2026-11-16" });
    expect(taskOf(set, "a").endDate).toBe(taskOf(base, "a").endDate);
    const cleared = build([{ type: "UpdateTask", taskId: "a", note: null }], set);
    expect(taskOf(cleared, "a").note).toBeUndefined();
  });

  it("요약 작업에도 적을 수 있다 (스케줄링 값이 아니다)", () => {
    const s = build([create("p", "V"), create("c", "V", { parentId: "p" })]);
    const r = applyCommands(s, [{ type: "UpdateTask", taskId: "p", note: "PM" }]);
    expect(applied(r).state.tasks.find((t) => t.id === "p")!.note).toBe("PM");
    // 요약 작업의 스케줄링 값은 여전히 막힌다
    const bad = applyCommands(s, [{ type: "UpdateTask", taskId: "p", note: "PM", duration: 2 }]);
    expect(failed(bad).code).toBe("SUMMARY_TASK_FIELD");
  });

  it("되돌리기 — 적기 · 고치기 · 지우기 모두 처음으로", () => {
    const base = build([create("a", "V"), create("b", "W", { note: "PM" })]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "a", note: "HW" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", note: "QA" }]);
    expectUndo(base, [{ type: "UpdateTask", taskId: "b", note: null }]);
  });

  it("지웠다 되살리면 비고도 되살아난다", () => {
    const base = build([
      create("p", "V", { note: "PM" }),
      create("c", "V", { parentId: "p", note: "HW" }),
    ]);
    expectUndo(base, [{ type: "DeleteTask", taskId: "p" }]);
    const r = applied(applyCommands(base, [{ type: "DeleteTask", taskId: "p" }]));
    const back = applied(applyCommands(r.state, r.inverse)).state;
    expect(taskOf(back, "c").note).toBe("HW");
    expect(taskOf(back, "p").note).toBe("PM");
  });
});
