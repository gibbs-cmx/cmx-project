import { type GanttTask, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { unscheduledInfo } from "./unscheduled";

/** 간트 재디자인 — 일정 미정 (자리표시 값) 판별 */

const t = (id: string, parentId: string | null, o: Partial<GanttTask> = {}): GanttTask => ({
  id,
  parentId,
  sortKey: id,
  name: id,
  mode: "auto",
  duration: 1,
  progress: 0,
  manualStart: null,
  startDate: "2026-10-01",
  endDate: "2026-10-01",
  calcDuration: 1,
  calcProgress: 0,
  ...o,
});

const info = (tasks: GanttTask[], deps: { predecessorId: string; successorId: string }[] = []) =>
  unscheduledInfo(
    {
      startDate: "2026-10-01",
      holidays: [],
      tasks,
      dependencies: deps.map((d, i) => ({ id: `d${i}`, type: "FS", lag: 0, ...d })),
    },
    taskRows({ tasks }),
  );

describe("일정 미정 — 자동 · 선행 없음 · 후행 없음 · 기간 1 · 진척 0 인 리프", () => {
  it("자리표시 리프만 고른다", () => {
    const r = info([
      t("a", null),
      t("b", null, { duration: 5, calcDuration: 5, endDate: "2026-10-07" }), // 기간이 있다
      t("c", null, { mode: "manual", manualStart: "2026-10-01" }), // 수동
      t("d", null, { duration: 0, calcDuration: 0 }), // 마일스톤
      t("e", null, { progress: 30, calcProgress: 30 }), // 진척이 있다
    ]);
    expect([...r.leaves]).toEqual(["a"]);
  });

  it("선행이나 후행이 걸려 있으면 정해진 일정이다", () => {
    const r = info(
      [t("a", null), t("b", null), t("c", null)],
      [{ predecessorId: "a", successorId: "b" }],
    );
    expect([...r.leaves]).toEqual(["c"]);
  });

  it("하위 리프가 모두 미정인 요약 작업은 묶음 — 버튼은 맨 위 묶음 한 줄에 개수와 첫 작업으로", () => {
    const r = info([
      t("G", null),
      t("g1", "G"),
      t("g2", "G"),
      t("H", null),
      t("h1", "H", { duration: 3, calcDuration: 3, endDate: "2026-10-05" }),
      t("h2", "H"),
      t("Z", null, { mode: "manual", manualStart: "2026-10-01" }), // 수동 작업이 있는 일정 (둘레 조건, 2026-12-01)
    ]);
    expect([...r.leaves].sort()).toEqual(["g1", "g2", "h2"]);
    expect(r.groups.has("G")).toBe(true);
    expect(r.groups.has("H")).toBe(false);
    // 묶음 G 는 G 줄에 한 번, 묶음에 들지 않은 h2 는 자기 줄에
    expect([...r.anchors.entries()]).toEqual([
      ["G", { count: 2, firstId: "g1" }],
      ["h2", { count: 1, firstId: "h2" }],
    ]);
  });

  it("묶음 안의 묶음은 바깥 묶음 한 줄로", () => {
    const r = info([
      t("A", null),
      t("B", "A"),
      t("b1", "B"),
      t("a1", "A"),
      t("Z", null, { mode: "manual", manualStart: "2026-10-01" }), // 둘레 조건 (2026-12-01)
    ]);
    expect(r.groups.has("A")).toBe(true);
    expect(r.groups.has("B")).toBe(true);
    expect([...r.anchors.entries()]).toEqual([["A", { count: 2, firstId: "b1" }]]);
  });
});

/** 2026-12-01 좁힘 — 새로 만든 작업 · 전부 자동으로 짜는 일정에서는 미정 표시를 띄우지 않는다 */
describe("일정 미정 — 둘레 조건 · 요약 의존성 · 시작일", () => {
  it("수동 작업도, 날짜가 정해진 형제도 없으면 미정이 아니다 (새 일정의 새 작업들)", () => {
    expect([...info([t("a", null), t("b", null), t("c", null)]).leaves]).toEqual([]);
  });

  it("같은 상위 아래 형제 가운데 날짜가 정해진 것이 있으면 그 상위 아래의 자리표시만 미정", () => {
    const r = info([
      t("G", null),
      t("g1", "G", { duration: 3, calcDuration: 3, endDate: "2026-10-05" }),
      t("g2", "G"),
      t("H", null),
      t("h1", "H"),
    ]);
    // G 는 롤업이 하루짜리가 아니라 최상위의 정해진 형제 — 그래도 h1 의 형제(H 아래)는 h1 뿐이다
    expect([...r.leaves]).toEqual(["g2"]);
  });

  it("수동 작업이 하나라도 있으면 일정 어디서든", () => {
    const r = info([
      t("G", null),
      t("g1", "G"),
      t("m", null, { mode: "manual", manualStart: "2026-11-02", startDate: "2026-11-02" }),
    ]);
    expect([...r.leaves]).toEqual(["g1"]);
  });

  it("조상 요약 작업에 의존성이 걸렸으면 하위는 날짜가 정해진 것", () => {
    const r = info(
      [
        t("x", null, { mode: "manual", manualStart: "2026-10-01" }),
        t("S", null),
        t("s1", "S"),
        t("y", null),
      ],
      [{ predecessorId: "x", successorId: "S" }],
    );
    expect([...r.leaves]).toEqual(["y"]);
  });

  it("시작이 일정 시작일이 아니면 미정이 아니다", () => {
    const r = info([
      t("m", null, { mode: "manual", manualStart: "2026-10-01" }),
      t("a", null, { startDate: "2026-10-02", endDate: "2026-10-02" }),
      t("b", null),
    ]);
    expect([...r.leaves]).toEqual(["b"]);
  });

  it("일정 시작일이 주말이면 그 뒤 첫 근무일과 비교한다", () => {
    const tasks = [
      t("m", null, { mode: "manual", manualStart: "2026-10-05", startDate: "2026-10-05" }),
      t("a", null, { startDate: "2026-10-05", endDate: "2026-10-05" }),
    ];
    const r = unscheduledInfo(
      { startDate: "2026-10-03", holidays: [], tasks, dependencies: [] },
      taskRows({ tasks }),
    );
    expect([...r.leaves]).toEqual(["a"]);
  });
});
