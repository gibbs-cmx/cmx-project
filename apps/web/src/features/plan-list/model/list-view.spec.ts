import { describe, expect, it } from "vitest";

import { barOf, ddayOf, listAxis, nextMilestoneText, sortPlans, type ListPlan } from "./list-view";

const plan = (over: Partial<ListPlan> & { id: number }): ListPlan => ({
  name: `일정 ${over.id}`,
  spanStart: "2026-11-02",
  spanEnd: "2027-02-03",
  progress: 30,
  nextMilestone: null,
  updatedAt: "2026-12-01T01:00:00.000Z",
  ...over,
});

describe("listAxis — 모든 행이 같은 시간축", () => {
  it("일정들의 처음 ~ 끝과 오늘을 모두 담고 달 경계로 맞춘다", () => {
    const axis = listAxis(
      [
        plan({ id: 1, spanStart: "2026-09-14", spanEnd: "2026-12-18" }),
        plan({ id: 2, spanStart: "2026-11-02", spanEnd: "2027-03-05" }),
      ],
      "2026-12-01",
    );
    expect(axis.start).toBe("2026-09-01");
    expect(axis.end).toBe("2027-04-01");
  });

  it("오늘이 범위 밖이어도 담는다 · 일정이 없으면 오늘 앞 1달 ~ 뒤 5달", () => {
    expect(
      listAxis([plan({ id: 1, spanStart: "2027-03-02", spanEnd: "2027-04-10" })], "2026-12-01"),
    ).toMatchObject({ start: "2026-12-01", end: "2027-05-01" });
    expect(listAxis([plan({ id: 1, spanStart: null, spanEnd: null })], "2026-12-15")).toMatchObject(
      {
        start: "2026-11-01",
        end: "2027-05-01",
      },
    );
  });

  it("아주 긴 일정이 있어도 오늘 앞 6달 ~ 뒤 12달까지만 (막대는 잘린다)", () => {
    const axis = listAxis(
      [plan({ id: 1, spanStart: "2020-01-01", spanEnd: "2036-11-07" })],
      "2026-12-01",
    );
    expect(axis).toMatchObject({ start: "2026-06-01", end: "2027-12-01" });
    const bar = barOf(plan({ id: 1, spanStart: "2020-01-01", spanEnd: "2036-11-07" }), axis)!;
    expect(bar).toMatchObject({ left: 0, clippedStart: true, clippedEnd: true });
    expect(bar.left + bar.width).toBeCloseTo(1);
  });

  it("눈금 — 달 시작마다 위치, 글자는 많아야 5개 (YY.MM)", () => {
    const axis = listAxis(
      [plan({ id: 1, spanStart: "2026-07-01", spanEnd: "2027-06-30" })],
      "2026-12-01",
    );
    const labels = axis.ticks.filter((t) => t.label !== null).map((t) => t.label);
    expect(labels.length).toBeLessThanOrEqual(5);
    expect(labels[0]).toBe("26.07");
    expect(axis.ticks[0]).toMatchObject({ x: 0 });
    expect(axis.today).toBeGreaterThan(0.3);
    expect(axis.today).toBeLessThan(0.5);
  });
});

describe("barOf — 막대 위치 (0~1)", () => {
  const axis = listAxis(
    [plan({ id: 1, spanStart: "2026-07-01", spanEnd: "2027-06-30" })],
    "2026-12-01",
  );
  it("작업이 없으면 막대 없음", () => {
    expect(barOf(plan({ id: 2, spanStart: null, spanEnd: null }), axis)).toBeNull();
  });
  it("끝은 종료일 다음 날 자정까지 — 하루짜리도 폭이 있다", () => {
    const bar = barOf(plan({ id: 2, spanStart: "2026-12-01", spanEnd: "2026-12-01" }), axis)!;
    expect(bar.width).toBeGreaterThan(0);
    expect(bar.clippedStart).toBe(false);
  });
  it("다음 마일스톤 위치", () => {
    const bar = barOf(plan({ id: 3, nextMilestone: { name: "DR1", date: "2026-12-02" } }), axis)!;
    expect(bar.milestone).toBeGreaterThan(axis.today);
  });
});

describe("ddayOf · nextMilestoneText", () => {
  it("D-n · 오늘 · +n일(지남)", () => {
    expect(ddayOf("2026-12-02", "2026-12-01")).toEqual({ text: "D-1", overdue: false });
    expect(ddayOf("2026-12-01", "2026-12-01")).toEqual({ text: "오늘", overdue: false });
    expect(ddayOf("2026-11-27", "2026-12-01")).toEqual({ text: "+4일", overdue: true });
  });
  it("다음 마일스톤이 없으면 다 끝났을 때 '끝남', 아니면 null", () => {
    expect(nextMilestoneText(plan({ id: 1, progress: 100 }))).toBe("끝남");
    expect(nextMilestoneText(plan({ id: 1, progress: 40 }))).toBeNull();
  });
});

describe("sortPlans", () => {
  const rows = [
    plan({ id: 1, name: "나 일정", spanEnd: "2027-01-01", updatedAt: "2026-11-01T00:00:00Z" }),
    plan({ id: 2, name: "가 일정", spanEnd: null, updatedAt: "2026-12-01T00:00:00Z" }),
    plan({ id: 3, name: "다 일정", spanEnd: "2026-12-20", updatedAt: "2026-11-15T00:00:00Z" }),
  ];
  it("최근 수정 순 (새 것 먼저)", () => {
    expect(sortPlans(rows, "updated").map((p) => p.id)).toEqual([2, 3, 1]);
  });
  it("이름 순 (가나다)", () => {
    expect(sortPlans(rows, "name").map((p) => p.id)).toEqual([2, 1, 3]);
  });
  it("끝나는 날 순 (빠른 것 먼저, 작업 없는 일정은 맨 뒤)", () => {
    expect(sortPlans(rows, "end").map((p) => p.id)).toEqual([3, 1, 2]);
  });
  it("원래 배열은 바꾸지 않는다", () => {
    sortPlans(rows, "name");
    expect(rows.map((p) => p.id)).toEqual([1, 2, 3]);
  });
});
