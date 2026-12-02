import type { GanttTask, TaskRow } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import {
  allowedDrags,
  daysFromDx,
  dragLabel,
  linkCommand,
  linkProblem,
  moveCommands,
  resizeCommands,
} from "./drag";

/** 2026-11-16(월) 시작, 공휴일 없음 */
const CAL = { startDate: "2026-11-16", holidays: [] as string[] };

const task = (extra: Partial<GanttTask> = {}): GanttTask => ({
  id: "a",
  parentId: null,
  sortKey: "V",
  name: "A",
  mode: "auto",
  duration: 5,
  progress: 0,
  manualStart: null,
  startDate: "2026-11-16",
  endDate: "2026-11-20",
  calcDuration: 5,
  calcProgress: 0,
  ...extra,
});

describe("할 수 있는 드래그", () => {
  it("요약 작업은 연결만(2026-12-01 요약 의존성), 마일스톤은 이동 · 연결만, 리프는 전부", () => {
    expect(allowedDrags({ isSummary: true }, { duration: 3 })).toEqual(["link-start", "link-end"]);
    expect(allowedDrags({ isSummary: false }, { duration: 0 })).toEqual([
      "move",
      "link-start",
      "link-end",
    ]);
    expect(allowedDrags({ isSummary: false }, { duration: 2 })).toContain("resize");
  });

  it("끈 거리 → 날 수 (반올림 snap)", () => {
    expect(daysFromDx(50, 34)).toBe(1);
    expect(daysFromDx(16, 34)).toBe(0);
    expect(daysFromDx(-52, 34)).toBe(-2);
  });
});

describe("이동", () => {
  it("자동 작업 → startDate (수동이 된다). 0일이어도 놓으면 command", () => {
    expect(moveCommands(task(), 3)).toEqual([
      { type: "UpdateTask", taskId: "a", startDate: "2026-11-19" },
    ]);
    expect(moveCommands(task(), 0)).toEqual([
      { type: "UpdateTask", taskId: "a", startDate: "2026-11-16" },
    ]);
  });

  it("수동 작업 — 날짜만, 제자리 · 같은 근무일로 맞춰지는 주말이면 command 없음", () => {
    const m = task({ mode: "manual", manualStart: "2026-11-16" });
    expect(moveCommands(m, 0)).toEqual([]);
    // 일요일(11-15)로 끌면 월요일(11-16)로 맞춰진다 → 그대로
    const toMonday = (d: string) => (d === "2026-11-15" ? "2026-11-16" : d);
    expect(moveCommands(m, -1, toMonday)).toEqual([]);
    expect(moveCommands(m, -2)).toEqual([
      { type: "UpdateTask", taskId: "a", startDate: "2026-11-14" },
    ]);
  });
});

describe("기간 조절 (오른쪽 끝)", () => {
  it("종료일을 옮긴 만큼 근무일로 센다", () => {
    expect(resizeCommands(CAL, task(), 3)).toEqual([
      { type: "UpdateTask", taskId: "a", duration: 6 },
    ]); // 11-23(월)까지
    expect(resizeCommands(CAL, task(), -2)).toEqual([
      { type: "UpdateTask", taskId: "a", duration: 3 },
    ]);
  });

  it("주말에 놓으면 그 앞 근무일까지 — 그대로면 command 없음", () => {
    expect(resizeCommands(CAL, task(), 1)).toEqual([]); // 11-21(토) → 금요일까지 = 5일 그대로
    expect(resizeCommands(CAL, task(), 2)).toEqual([]);
  });

  it("최소 1일", () => {
    expect(resizeCommands(CAL, task(), -10)).toEqual([
      { type: "UpdateTask", taskId: "a", duration: 1 },
    ]);
  });

  it("공휴일도 근무일에서 뺀다", () => {
    const cal = { ...CAL, holidays: ["2026-11-23"] };
    expect(resizeCommands(cal, task(), 4)).toEqual([
      { type: "UpdateTask", taskId: "a", duration: 6 },
    ]); // 11-24 까지, 23 빼고
  });
});

describe("연결", () => {
  const rows: TaskRow[] = [
    { taskId: "p", row: 1, depth: 0, wbs: "1", isSummary: true },
    { taskId: "a", row: 2, depth: 1, wbs: "1.1", isSummary: false },
    { taskId: "b", row: 3, depth: 1, wbs: "1.2", isSummary: false },
    { taskId: "c", row: 4, depth: 0, wbs: "2", isSummary: false },
  ];
  const deps = [{ id: "d1", predecessorId: "a", successorId: "b", type: "FS" as const, lag: 0 }];

  it("끝 연결점 = FS, 시작 연결점 = SS, lag 0", () => {
    expect(linkCommand("link-end", "a", "c", "x")).toEqual({
      type: "AddDependency",
      dependencyId: "x",
      predecessorId: "a",
      successorId: "c",
      dependencyType: "FS",
      lag: 0,
    });
    expect(linkCommand("link-start", "a", "c", "x")).toMatchObject({ dependencyType: "SS" });
  });

  // 구조: p(요약) ⊃ a, b / c — rows 와 같다
  const tasks = [
    { id: "p", parentId: null },
    { id: "a", parentId: "p" },
    { id: "b", parentId: "p" },
    { id: "c", parentId: null },
  ];

  it("걸 수 없는 대상 — 자기 자신 · 조상 · 자손 · 이미 연결된 쌍(어느 방향이든) · 순환", () => {
    expect(rows).toHaveLength(4);
    const st = { tasks, dependencies: deps };
    expect(linkProblem(st, "a", "a")).toContain("자기 자신");
    // 요약 ↔ 자기 하위 — 어느 방향이든 (예전 규칙 "요약 작업에는 불가"를 바꿨다, DOMAIN 4.1 2026-12-01)
    expect(linkProblem(st, "a", "p")).toContain("상위 작업과 그 하위");
    expect(linkProblem(st, "p", "b")).toContain("상위 작업과 그 하위");
    expect(linkProblem(st, "a", "b")).toContain("이미 연결");
    expect(linkProblem(st, "b", "a")).toContain("이미 연결");
    expect(
      linkProblem(
        {
          tasks,
          dependencies: [...deps, { ...deps[0]!, id: "d2", predecessorId: "b", successorId: "c" }],
        },
        "c",
        "a",
      ),
    ).toContain("순환");
    expect(linkProblem(st, "a", "c")).toBeNull();
  });

  it("요약 작업도 선행 · 후행이 될 수 있다 — 조상 · 자손이 아니면", () => {
    const st = { tasks, dependencies: deps };
    expect(linkProblem(st, "p", "c")).toBeNull();
    expect(linkProblem(st, "c", "p")).toBeNull();
  });

  it("요약 ↔ 하위 내포를 거치는 순환도 막는다 — a → c, c → p 이면 p 의 조건이 a 에 걸려 순환", () => {
    const st = {
      tasks,
      dependencies: [
        { id: "d9", predecessorId: "a", successorId: "c", type: "FS" as const, lag: 0 },
      ],
    };
    expect(linkProblem(st, "c", "p")).toContain("순환");
  });
});

describe("툴팁", () => {
  it("기간 · 마일스톤", () => {
    expect(dragLabel(task())).toBe("11-16 ~ 11-20 · 5일");
    expect(dragLabel({ startDate: "2026-11-20", endDate: "2026-11-20", calcDuration: 0 })).toBe(
      "11-20 · 마일스톤",
    );
  });
});
