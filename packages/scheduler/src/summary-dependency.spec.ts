/**
 * 요약 작업 의존성 (DOMAIN.md 4.1 — 2026-12-01 수정안, MS Project 방식)
 * - 요약이 선행: 요약의 롤업 start · end 로 후행을 제약
 * - 요약이 후행: 조건이 하위 리프 전부에 걸린다 (auto 는 밀리고, manual 은 위반 표시)
 * - 조상 · 자손 사이 의존성 금지, 순환 검사에 요약 ↔ 하위 내포 관계 포함
 */

import { describe, expect, it } from "vitest";

import { schedule } from "./compute";
import { reschedule } from "./incremental";
import { dep, manual, ok, sorted, span, task } from "./test-helpers";
import type { ScheduleInput } from "./types";
import { findDependencyCycle, validateSchedule } from "./validate";

describe("요약 작업이 선행", () => {
  it("FS — 요약의 롤업 end 뒤에 시작", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          task("a", { parentId: "s", duration: 3 }),
          manual("b", 2, { parentId: "s", duration: 4 }),
          task("x", { duration: 2 }),
        ],
        dependencies: [dep("s", "x")],
      }),
    );
    expect(span(out, "s")).toEqual([0, 6]);
    expect(span(out, "x")).toEqual([6, 8]);
  });

  it("SS + lag — 요약의 롤업 start 기준", () => {
    const out = ok(
      schedule({
        tasks: [task("s"), manual("a", 4, { parentId: "s", duration: 2 }), task("x")],
        dependencies: [dep("s", "x", "SS", 1)],
      }),
    );
    expect(span(out, "x")).toEqual([5, 6]);
  });
});

describe("요약 작업이 후행", () => {
  it("auto 하위 전부가 조건만큼 밀린다 (모든 깊이)", () => {
    const out = ok(
      schedule({
        tasks: [
          task("p", { duration: 5 }),
          task("s"),
          task("a", { parentId: "s", duration: 2 }),
          task("s2", { parentId: "s" }),
          task("b", { parentId: "s2", duration: 1 }),
        ],
        dependencies: [dep("p", "s", "FS", 1)],
      }),
    );
    expect(span(out, "a")).toEqual([6, 8]);
    expect(span(out, "b")).toEqual([6, 7]);
    expect(span(out, "s")).toEqual([6, 8]);
    expect(out.get("s")!.violations).toEqual([]);
  });

  it("하위 자신의 조건과 조상 조건 중 큰 쪽", () => {
    const out = ok(
      schedule({
        tasks: [
          task("p", { duration: 2 }),
          task("q", { duration: 7 }),
          task("s"),
          task("a", { parentId: "s" }),
          task("b", { parentId: "s" }),
        ],
        dependencies: [dep("p", "s"), dep("q", "b")],
      }),
    );
    expect(span(out, "a")).toEqual([2, 3]);
    expect(span(out, "b")).toEqual([7, 8]);
  });

  it("manual 하위는 안 밀리고 조상에 걸린 의존성을 위반으로 적는다 (id 순)", () => {
    const out = ok(
      schedule({
        tasks: [
          task("p", { duration: 5 }),
          task("z", { duration: 3 }),
          task("s"),
          manual("m", 1, { parentId: "s" }),
        ],
        dependencies: [dep("p", "s"), dep("z", "m")],
      }),
    );
    expect(span(out, "m")).toEqual([1, 2]);
    expect(out.get("m")!.violations).toEqual(["p>s", "z>m"]);
    expect(out.get("s")!.violations).toEqual([]);
  });

  it("요약 → 요약", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s1"),
          task("a", { parentId: "s1", duration: 4 }),
          task("s2"),
          task("b", { parentId: "s2", duration: 2 }),
        ],
        dependencies: [dep("s1", "s2")],
      }),
    );
    expect(span(out, "b")).toEqual([4, 6]);
  });
});

describe("검증 — 조상 · 자손, 내포 순환", () => {
  const tree = [
    task("s"),
    task("a", { parentId: "s" }),
    task("s2", { parentId: "s" }),
    task("c", { parentId: "s2" }),
    task("b"),
  ];

  it("요약에 걸린 의존성 자체는 오류가 아니다", () => {
    expect(validateSchedule({ tasks: tree, dependencies: [dep("s", "b")] })).toEqual([]);
    expect(
      validateSchedule({ tasks: tree, dependencies: [dep("b", "s2"), dep("a", "b")] }),
    ).toEqual([]);
  });

  it("요약 → b → 그 요약의 하위 요약 은 순환 (s 의 end 는 s2 에서 온다)", () => {
    expect(
      validateSchedule({ tasks: tree, dependencies: [dep("s", "b"), dep("b", "s2")] }),
    ).toEqual([
      { kind: "DEPENDENCY_CYCLE", taskIds: ["b", "s2", "c", "s"], dependencyIds: ["b>s2", "s>b"] },
    ]);
  });

  it("조상 → 자손, 자손 → 조상은 HIERARCHY_DEPENDENCY", () => {
    expect(validateSchedule({ tasks: tree, dependencies: [dep("s", "c")] })).toEqual([
      { kind: "HIERARCHY_DEPENDENCY", dependencyId: "s>c", ancestorId: "s", descendantId: "c" },
    ]);
    expect(validateSchedule({ tasks: tree, dependencies: [dep("a", "s")] })).toEqual([
      { kind: "HIERARCHY_DEPENDENCY", dependencyId: "a>s", ancestorId: "s", descendantId: "a" },
    ]);
  });

  it("내포를 거치는 순환 — a(s 아래) → b → s", () => {
    const errors = validateSchedule({ tasks: tree, dependencies: [dep("a", "b"), dep("b", "s")] });
    expect(errors).toEqual([
      { kind: "DEPENDENCY_CYCLE", taskIds: ["a", "b", "s"], dependencyIds: ["a>b", "b>s"] },
    ]);
    expect(schedule({ tasks: tree, dependencies: [dep("a", "b"), dep("b", "s")] }).ok).toBe(false);
  });

  it("요약끼리 서로 걸면 순환", () => {
    const tasks = [
      task("s1"),
      task("a", { parentId: "s1" }),
      task("s2"),
      task("b", { parentId: "s2" }),
    ];
    const kinds = validateSchedule({ tasks, dependencies: [dep("s1", "s2"), dep("s2", "s1")] }).map(
      (e) => e.kind,
    );
    expect(kinds).toEqual(["DEPENDENCY_CYCLE"]);
    // 요약 ↔ 다른 요약의 하위도 순환
    const kinds2 = validateSchedule({ tasks, dependencies: [dep("s1", "b"), dep("b", "s1")] }).map(
      (e) => e.kind,
    );
    expect(kinds2).toEqual(["DEPENDENCY_CYCLE"]);
  });

  it("findDependencyCycle — 내포를 거치는 순환도 찾는다", () => {
    const deps = [dep("a", "b")];
    expect(
      findDependencyCycle(deps, { id: "n", predecessorId: "b", successorId: "s" }, tree),
    ).toEqual({ taskIds: ["a", "b", "s"], dependencyIds: ["a>b", "n"] });
    expect(
      findDependencyCycle(deps, { id: "n", predecessorId: "b", successorId: "s2" }, tree),
    ).toBeNull();
    // 조상 · 자손 사이는 작업 하나 이상의 순환
    expect(
      findDependencyCycle([], { id: "n", predecessorId: "s", successorId: "c" }, tree),
    ).not.toBeNull();
  });
});

describe("증분 계산 = 전체 계산 (요약 의존성)", () => {
  const base: ScheduleInput = {
    tasks: [
      task("p", { duration: 3 }),
      task("s"),
      task("a", { parentId: "s", duration: 2 }),
      task("b", { parentId: "s", duration: 1 }),
      task("x"),
      task("y", { duration: 4 }),
    ],
    dependencies: [dep("s", "x")],
  };

  function check(next: ScheduleInput, changed: string[]): void {
    const prev = ok(schedule(base));
    expect(sorted(ok(reschedule(next, prev, changed)))).toEqual(sorted(ok(schedule(next))));
  }

  it("요약에 후행 의존성을 더하면 하위가 다시 계산된다", () => {
    check({ ...base, dependencies: [...base.dependencies, dep("p", "s")] }, ["s"]);
  });

  it("요약의 선행이 밀리면 하위 · 요약 · 요약의 후행이 함께 밀린다", () => {
    const withDep = { ...base, dependencies: [...base.dependencies, dep("p", "s")] };
    const prev = ok(schedule(withDep));
    const next = {
      ...withDep,
      tasks: withDep.tasks.map((t) => (t.id === "p" ? { ...t, duration: 9 } : t)),
    };
    expect(sorted(ok(reschedule(next, prev, ["p"])))).toEqual(sorted(ok(schedule(next))));
  });

  it("조건이 걸린 요약 아래로 작업을 옮기면 그 작업이 밀린다", () => {
    const withDep = { ...base, dependencies: [...base.dependencies, dep("p", "s")] };
    const prev = ok(schedule(withDep));
    const next = {
      ...withDep,
      tasks: withDep.tasks.map((t) => (t.id === "y" ? { ...t, parentId: "s" } : t)),
    };
    expect(sorted(ok(reschedule(next, prev, ["y", "s"])))).toEqual(sorted(ok(schedule(next))));
  });
});
