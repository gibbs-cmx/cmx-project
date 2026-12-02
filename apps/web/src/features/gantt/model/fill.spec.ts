import type { GanttTask } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { fillDownCommands, rowFillDownCommands } from "./fill";

/** P1-7 채우기 (Ctrl+D) — 고른 칸 범위에서 맨 위 값을 아래로 */

const t = (id: string, o: Partial<GanttTask> = {}): GanttTask => ({
  id,
  parentId: null,
  sortKey: id,
  name: id,
  mode: "auto",
  duration: 3,
  progress: 0,
  manualStart: null,
  startDate: "2026-12-07",
  endDate: "2026-12-09",
  calcDuration: 3,
  calcProgress: 0,
  ...o,
});

const tasks = new Map(
  [
    t("a", {
      duration: 5,
      calcDuration: 5,
      owner: "김",
      category: "ES",
      progress: 40,
      calcProgress: 40,
      mode: "manual",
      manualStart: "2026-12-01",
      startDate: "2026-12-01",
    }),
    t("b", { owner: "이" }),
    t("S", { calcDuration: 10, calcProgress: 20 }),
    t("c", { mode: "manual", manualStart: "2026-12-01", startDate: "2026-12-01" }),
  ].map((x) => [x.id, x]),
);
const summaries = new Set(["S"]);

describe("fillDownCommands", () => {
  it("열마다 맨 위 값을 아래 행에 — 바뀌는 것만 command", () => {
    const r = fillDownCommands({ tasks, summaries, keys: ["a", "b", "S", "c"], cols: ["owner"] });
    expect(r.commands).toEqual([
      { type: "UpdateTask", taskId: "b", owner: "김" },
      { type: "UpdateTask", taskId: "S", owner: "김" },
      { type: "UpdateTask", taskId: "c", owner: "김" },
    ]);
  });

  it("기간 · 진척 · 시작은 요약 작업에 넣지 않는다(롤업)", () => {
    const r = fillDownCommands({
      tasks,
      summaries,
      keys: ["a", "b", "S", "c"],
      cols: ["duration", "progress"],
    });
    expect(r.commands).toEqual([
      { type: "UpdateTask", taskId: "b", duration: 5 },
      { type: "UpdateTask", taskId: "c", duration: 5 },
      { type: "UpdateTask", taskId: "b", progress: 40 },
      { type: "UpdateTask", taskId: "c", progress: 40 },
    ]);
  });

  it("시작 — 날짜를 넣는다(자동 작업은 수동이 된다, Q1). 이미 같은 날이면 건너뛴다", () => {
    const r = fillDownCommands({ tasks, summaries, keys: ["a", "b", "c"], cols: ["start"] });
    expect(r.commands).toEqual([{ type: "UpdateTask", taskId: "b", startDate: "2026-12-01" }]);
  });

  it("빈 값도 채운다 — 맨 위가 담당 없음이면 아래도 지운다", () => {
    const r = fillDownCommands({ tasks, summaries, keys: ["c", "a"], cols: ["owner", "category"] });
    expect(r.commands).toEqual([
      { type: "UpdateTask", taskId: "a", owner: null },
      { type: "UpdateTask", taskId: "a", category: null },
    ]);
  });

  it("요약 작업이 맨 위면 보이는 값(롤업)을 내린다", () => {
    const r = fillDownCommands({ tasks, summaries, keys: ["S", "b"], cols: ["duration"] });
    expect(r.commands).toEqual([{ type: "UpdateTask", taskId: "b", duration: 10 }]);
  });

  it("채울 수 없는 열(이름 · 종료 · 선행)과 한 행은 아무것도 안 한다", () => {
    expect(
      fillDownCommands({ tasks, summaries, keys: ["a", "b"], cols: ["name", "end", "pred"] })
        .commands,
    ).toEqual([]);
    expect(fillDownCommands({ tasks, summaries, keys: ["a"], cols: ["owner"] }).commands).toEqual(
      [],
    );
  });
});

describe("rowFillDownCommands — 행 번호로 여러 행을 골랐을 때 (Excel 행 선택 Ctrl+D)", () => {
  it("고칠 수 있는 모든 열(기간 · 시작 · 담당 · 구분 · 진척)을 맨 위 행 값으로, 요약 행은 건너뛴다", () => {
    const r = rowFillDownCommands({ tasks, summaries, keys: ["a", "b", "S", "c"] });
    expect(r.commands).toEqual([
      { type: "UpdateTask", taskId: "b", duration: 5 },
      { type: "UpdateTask", taskId: "c", duration: 5 },
      { type: "UpdateTask", taskId: "b", startDate: "2026-12-01" },
      { type: "UpdateTask", taskId: "b", owner: "김" },
      { type: "UpdateTask", taskId: "c", owner: "김" },
      { type: "UpdateTask", taskId: "b", category: "ES" },
      { type: "UpdateTask", taskId: "c", category: "ES" },
      { type: "UpdateTask", taskId: "b", progress: 40 },
      { type: "UpdateTask", taskId: "c", progress: 40 },
    ]);
  });

  it("맨 위가 요약 행이면 그 아래 첫 세부 작업이 원본", () => {
    const r = rowFillDownCommands({ tasks, summaries, keys: ["S", "c", "b"] });
    expect(r.commands.every((c) => c.type === "UpdateTask" && c.taskId === "b")).toBe(true);
    expect(r.commands).toContainEqual({ type: "UpdateTask", taskId: "b", owner: null });
  });

  it("요약을 빼고 한 행만 남으면 아무것도 안 한다", () => {
    expect(rowFillDownCommands({ tasks, summaries, keys: ["S", "a"] }).commands).toEqual([]);
  });
});
