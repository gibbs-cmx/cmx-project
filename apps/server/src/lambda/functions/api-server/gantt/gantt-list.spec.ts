import { describe, expect, it } from "vitest";

import { summarizePlan, type PlanAggregate } from "./gantt-list";

const agg = (over: Partial<PlanAggregate> = {}): PlanAggregate => ({
  taskCount: 3,
  spanStart: "2026-11-02",
  spanEnd: "2026-12-18",
  topCount: 2,
  topWeight: 30,
  topWeighted: 30 * 40,
  topProgressSum: 80,
  lateCount: 1,
  nextMilestoneName: "설계 검토",
  nextMilestoneDate: "2026-12-02",
  ...over,
});

describe("summarizePlan — 목록 한 줄 요약 (SQL 집계 → 응답 값)", () => {
  it("작업이 없으면 기간 · 진척 · 다음 마일스톤이 없고 지연 0", () => {
    expect(summarizePlan(undefined)).toEqual({
      taskCount: 0,
      spanStart: null,
      spanEnd: null,
      progress: null,
      lateCount: 0,
      nextMilestone: null,
    });
  });

  it("진척 = 최상위 작업 기간 가중 평균 (반올림)", () => {
    expect(summarizePlan(agg({ topWeight: 3, topWeighted: 100 })).progress).toBe(33);
    expect(summarizePlan(agg()).progress).toBe(40);
  });

  it("최상위가 모두 마일스톤(기간 합 0)이면 단순 평균", () => {
    expect(
      summarizePlan(agg({ topWeight: 0, topWeighted: 0, topCount: 2, topProgressSum: 150 }))
        .progress,
    ).toBe(75);
  });

  it("다음 마일스톤 · 지연 수 · 기간을 그대로", () => {
    expect(summarizePlan(agg())).toMatchObject({
      taskCount: 3,
      spanStart: "2026-11-02",
      spanEnd: "2026-12-18",
      lateCount: 1,
      nextMilestone: { name: "설계 검토", date: "2026-12-02" },
    });
    expect(summarizePlan(agg({ nextMilestoneName: null, nextMilestoneDate: null })).nextMilestone)
      .toBeNull();
  });
});
