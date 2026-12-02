import { type GanttTask, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { collectMilestones, needsProgressInput, planSummary } from "./plan-summary";

/** 간트 재디자인 — 요약 카드 4개 값 (지시서 5장) */

const t = (id: string, parentId: string | null, o: Partial<GanttTask> = {}): GanttTask => ({
  id,
  parentId,
  sortKey: id,
  name: id,
  mode: "manual",
  duration: 5,
  progress: 0,
  manualStart: null,
  startDate: "2026-12-01",
  endDate: "2026-12-07",
  calcDuration: 5,
  calcProgress: 0,
  ...o,
});

// 오늘 2026-12-02(수) — 이번 주 = 11-30(월) ~ 12-06(일)
const TODAY = "2026-12-02";
const tasks: GanttTask[] = [
  t("G", null, { name: "Lobby / Guard Phone", startDate: "2026-10-01", endDate: "2027-06-18" }),
  t("a", "G", { name: "ES", startDate: "2026-11-25", endDate: "2026-12-03" }), // 이번 주 진행, 진척 0 → 확인 필요
  t("b", "G", {
    name: "SW Development",
    startDate: "2026-12-04",
    endDate: "2027-01-10",
    progress: 40,
  }), // 이번 주 시작
  t("c", "G", { name: "UI/UX", startDate: "2026-11-02", endDate: "2026-11-27", progress: 100 }), // 지난주에 끝남 · 완료
  t("d", "G", { name: "PP", startDate: "2026-12-07", endDate: "2027-02-01" }), // 다음 주 시작
  t("m1", "G", {
    name: "Test Sample Ready",
    duration: 0,
    calcDuration: 0,
    startDate: "2027-03-02",
    endDate: "2027-03-02",
  }),
  t("m2", "G", {
    name: "PP Sample Ready",
    duration: 0,
    calcDuration: 0,
    startDate: "2027-06-18",
    endDate: "2027-06-18",
  }),
  t("u", null, {
    name: "Zigbee",
    mode: "auto",
    duration: 1,
    calcDuration: 1,
    startDate: "2026-10-01",
    endDate: "2026-10-01",
  }),
];
const rows = taskRows({ tasks });
const unscheduled = new Set(["u"]);

describe("요약 카드", () => {
  const s = planSummary({ tasks, rows, planStartDate: "2026-10-01", today: TODAY, unscheduled });

  it("① 프로젝트 기간 — 일정 시작 · 가장 늦은 종료, 달력 일수, 작업(리프) 수 · 완료 수", () => {
    expect(s.period).toEqual({
      start: "2026-10-01",
      end: "2027-06-18",
      days: 261,
      tasks: 7,
      done: 1,
    });
  });

  it("② 다음 마일스톤", () => {
    expect(s.next?.date).toBe("2027-03-02");
    expect(s.next?.dDay).toBe(90);
    expect(s.next?.names).toEqual([{ name: "Test Sample Ready", count: 1 }]);
    expect(s.next?.groups).toEqual(["Lobby / Guard Phone"]);
  });

  it("③ 이번 주 진행 중 — 이번 주(월~일)에 걸치고 아직 안 끝난(100% 아님) 작업, 마일스톤 · 일정 미정 빼고 + 종류별", () => {
    expect(s.thisWeek.count).toBe(2);
    expect(s.thisWeek.byType).toEqual([
      { type: "ES", count: 1 },
      { type: "SW", count: 1 },
    ]);
  });

  it("④ 확인 필요 — 시작일 ≤ 오늘 && 진척 0% (일정 미정 · 요약 빼고)", () => {
    expect(s.needsProgress).toBe(1);
  });
});

describe("진척 미입력 점", () => {
  it("시작일이 오늘이거나 지났고 0% 인 리프만", () => {
    const base = { isSummary: false, unscheduled: false, today: TODAY };
    expect(needsProgressInput({ startDate: "2026-12-02", progress: 0 }, base)).toBe(true);
    expect(needsProgressInput({ startDate: "2026-12-03", progress: 0 }, base)).toBe(false);
    expect(needsProgressInput({ startDate: "2026-11-01", progress: 10 }, base)).toBe(false);
    expect(
      needsProgressInput({ startDate: "2026-11-01", progress: 0 }, { ...base, isSummary: true }),
    ).toBe(false);
    expect(
      needsProgressInput({ startDate: "2026-11-01", progress: 0 }, { ...base, unscheduled: true }),
    ).toBe(false);
  });
});

describe("마일스톤 목록", () => {
  it("기간 0 인 리프를 행 순서로 — 종류 · 상위 이름과 함께", () => {
    expect(collectMilestones(tasks, rows)).toEqual([
      {
        id: "m1",
        name: "Test Sample Ready",
        date: "2027-03-02",
        type: "TS",
        groupName: "Lobby / Guard Phone",
      },
      {
        id: "m2",
        name: "PP Sample Ready",
        date: "2027-06-18",
        type: "PP",
        groupName: "Lobby / Guard Phone",
      },
    ]);
  });
});

describe("구분(category) — 요약 카드 · 마일스톤 목록이 구분 값을 쓴다 (2026-12-01)", () => {
  const withCat: GanttTask[] = [
    t("a", null, { name: "ES", startDate: "2026-11-25", endDate: "2026-12-03", category: "HW" }),
    t("b", null, { name: "SW", startDate: "2026-12-01", endDate: "2026-12-03", category: "hw" }),
    t("c", null, { name: "SW Dev", startDate: "2026-12-01", endDate: "2026-12-03" }),
    t("e", null, { name: "QA", startDate: "2026-12-01", endDate: "2026-12-03", category: "QA" }),
    t("m", null, {
      name: "PP Sample",
      duration: 0,
      calcDuration: 0,
      startDate: "2027-03-02",
      endDate: "2027-03-02",
      category: "인증",
    }),
  ];
  const r = taskRows({ tasks: withCat });

  it("이번 주 종류별 — 이름 추측 다음에 구분 값(대소문자 무시 · 많은 것부터, 처음 쓴 글자)", () => {
    const s = planSummary({
      tasks: withCat,
      rows: r,
      planStartDate: "2026-10-01",
      today: TODAY,
      unscheduled: new Set(),
    });
    expect(s.thisWeek.count).toBe(4);
    expect(s.thisWeek.byType.map((x) => [x.label ?? x.type, x.count])).toEqual([
      ["SW", 1],
      ["HW", 2],
      ["QA", 1],
    ]);
  });

  it("마일스톤은 구분이 있으면 그 값과 색 (이름 추측 PP 보다 먼저)", () => {
    const [m] = collectMilestones(withCat, r);
    expect(m).toMatchObject({ id: "m", category: "인증" });
    expect(m!.type).toMatch(/^C[0-7]$/);
  });
});
