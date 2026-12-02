import type { GanttTask } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { allowedDrags, progressCommands, progressFromX } from "./drag";

/** P1-8 일부 — 막대의 진척 끝을 끌어 진척률 (5% 단위, Shift = 1%) */

describe("진척률 끌기", () => {
  it("막대 왼쪽에서 떨어진 거리 → 진척률 (5% 단위로 반올림, 0~100 으로 자름)", () => {
    expect(progressFromX(50, 100, 5)).toBe(50);
    expect(progressFromX(52, 100, 5)).toBe(50);
    expect(progressFromX(53, 100, 5)).toBe(55);
    expect(progressFromX(-10, 100, 5)).toBe(0);
    expect(progressFromX(130, 100, 5)).toBe(100);
  });

  it("Shift = 1% 단위", () => {
    expect(progressFromX(53, 100, 1)).toBe(53);
    expect(progressFromX(33.4, 200, 1)).toBe(17);
  });

  it("폭이 0 이면 0 (마일스톤 · 요약은 끌 수 없다)", () => {
    expect(progressFromX(10, 0, 5)).toBe(0);
    expect(allowedDrags({ isSummary: true }, { duration: 3 })).not.toContain("progress");
    expect(allowedDrags({ isSummary: false }, { duration: 0 })).not.toContain("progress");
    expect(allowedDrags({ isSummary: false }, { duration: 3 })).toContain("progress");
  });

  it("값이 그대로면 command 없음", () => {
    const task = { id: "a", progress: 40 } as Pick<GanttTask, "id" | "progress">;
    expect(progressCommands(task, 40)).toEqual([]);
    expect(progressCommands(task, 45)).toEqual([{ type: "UpdateTask", taskId: "a", progress: 45 }]);
  });
});
