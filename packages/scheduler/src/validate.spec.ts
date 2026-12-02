import { describe, expect, it } from "vitest";

import { dep, manual, task } from "./test-helpers";
import { findDependencyCycle, validateSchedule } from "./validate";

describe("validateSchedule", () => {
  it("올바른 입력이면 빈 배열", () => {
    expect(
      validateSchedule({
        tasks: [task("s"), task("a", { parentId: "s" }), task("b"), manual("c", -2)],
        dependencies: [dep("a", "b"), dep("b", "c", "SS", -1)],
      }),
    ).toEqual([]);
  });

  it("작업 · 의존성 id 중복", () => {
    expect(
      validateSchedule({
        tasks: [task("a"), task("a"), task("b")],
        dependencies: [dep("a", "b"), { ...dep("b", "a"), id: "a>b" }],
      }),
    ).toEqual([
      { kind: "DUPLICATE_TASK_ID", taskId: "a" },
      { kind: "DUPLICATE_DEPENDENCY_ID", dependencyId: "a>b" },
    ]);
  });

  it("리프 작업의 값 — duration · progress · manualStart", () => {
    expect(
      validateSchedule({
        tasks: [
          task("a", { duration: -1 }),
          task("b", { duration: 1.5, progress: 101 }),
          task("c", { mode: "manual", manualStart: null, progress: -1 }),
          manual("d", 0.5),
        ],
        dependencies: [],
      }),
    ).toEqual([
      { kind: "INVALID_TASK_FIELD", taskId: "a", field: "duration" },
      { kind: "INVALID_TASK_FIELD", taskId: "b", field: "duration" },
      { kind: "INVALID_TASK_FIELD", taskId: "b", field: "progress" },
      { kind: "INVALID_TASK_FIELD", taskId: "c", field: "progress" },
      { kind: "INVALID_TASK_FIELD", taskId: "c", field: "manualStart" },
      { kind: "INVALID_TASK_FIELD", taskId: "d", field: "manualStart" },
    ]);
  });

  it("요약 작업의 값은 보지 않는다", () => {
    expect(
      validateSchedule({
        tasks: [
          task("s", { mode: "manual", manualStart: null, duration: -5, progress: 500 }),
          task("a", { parentId: "s" }),
        ],
        dependencies: [],
      }),
    ).toEqual([]);
  });

  it("lag 는 정수", () => {
    expect(
      validateSchedule({ tasks: [task("a"), task("b")], dependencies: [dep("a", "b", "FS", 0.5)] }),
    ).toEqual([{ kind: "INVALID_LAG", dependencyId: "a>b" }]);
  });

  it("없는 상위 작업", () => {
    expect(validateSchedule({ tasks: [task("a", { parentId: "x" })], dependencies: [] })).toEqual([
      { kind: "UNKNOWN_PARENT", taskId: "a", parentId: "x" },
    ]);
  });

  it("parentId 순환 — 순환마다 한 번, 가장 작은 id 부터", () => {
    expect(
      validateSchedule({
        tasks: [
          task("c", { parentId: "b" }),
          task("b", { parentId: "a" }),
          task("a", { parentId: "c" }),
          task("x", { parentId: "a" }), // 순환에 매달린 작업은 순환이 아니다
          task("s", { parentId: "s" }),
        ],
        dependencies: [],
      }),
    ).toEqual([
      { kind: "PARENT_CYCLE", taskIds: ["a", "c", "b"] },
      { kind: "PARENT_CYCLE", taskIds: ["s"] },
    ]);
  });

  it("없는 작업을 가리키는 의존성", () => {
    expect(
      validateSchedule({ tasks: [task("a")], dependencies: [dep("a", "x"), dep("y", "a")] }),
    ).toEqual([
      { kind: "UNKNOWN_DEPENDENCY_TASK", dependencyId: "a>x", taskId: "x" },
      { kind: "UNKNOWN_DEPENDENCY_TASK", dependencyId: "y>a", taskId: "y" },
    ]);
  });

  it("자기 자신 의존성", () => {
    expect(validateSchedule({ tasks: [task("a")], dependencies: [dep("a", "a")] })).toEqual([
      { kind: "SELF_DEPENDENCY", dependencyId: "a>a", taskId: "a" },
    ]);
  });

  it("같은 쌍 중복 — 타입이 달라도", () => {
    expect(
      validateSchedule({
        tasks: [task("a"), task("b")],
        dependencies: [dep("a", "b"), { ...dep("a", "b", "SS", 2), id: "d2" }],
      }),
    ).toEqual([
      { kind: "DUPLICATE_DEPENDENCY_PAIR", dependencyId: "d2", existingDependencyId: "a>b" },
    ]);
  });

  it("방향이 반대인 쌍은 중복이 아니라 순환이다", () => {
    expect(
      validateSchedule({
        tasks: [task("a"), task("b")],
        dependencies: [dep("b", "a"), dep("a", "b")],
      }),
    ).toEqual([{ kind: "DEPENDENCY_CYCLE", taskIds: ["a", "b"], dependencyIds: ["a>b", "b>a"] }]);
  });

  it("요약 작업에 걸린 의존성 — 선행 · 후행 모두 허용, 서로 걸면 순환만 (2026-12-01 수정안)", () => {
    const tasks = [task("s"), task("a", { parentId: "s" }), task("b")];
    expect(validateSchedule({ tasks, dependencies: [dep("s", "b")] })).toEqual([]);
    expect(validateSchedule({ tasks, dependencies: [dep("b", "s")] })).toEqual([]);
    expect(validateSchedule({ tasks, dependencies: [dep("s", "b"), dep("b", "s")] })).toEqual([
      { kind: "DEPENDENCY_CYCLE", taskIds: ["b", "s"], dependencyIds: ["b>s", "s>b"] },
    ]);
  });

  it("순환은 입력 순서와 상관없이 같은 것을 돌려준다", () => {
    const tasks = [task("a"), task("b"), task("c"), task("d")];
    const deps = [dep("a", "b"), dep("b", "c"), dep("c", "a"), dep("c", "d"), dep("d", "b")];
    const expected = validateSchedule({ tasks, dependencies: deps });
    expect(expected).toEqual([
      { kind: "DEPENDENCY_CYCLE", taskIds: ["a", "b", "c"], dependencyIds: ["a>b", "b>c", "c>a"] },
    ]);
    expect(
      validateSchedule({ tasks: [...tasks].reverse(), dependencies: [...deps].reverse() }),
    ).toEqual(expected);
  });
});

describe("findDependencyCycle", () => {
  const deps = [dep("a", "b"), dep("b", "c"), dep("x", "c")];

  it("순환이 안 생기면 null", () => {
    expect(findDependencyCycle(deps, { id: "n", predecessorId: "a", successorId: "c" })).toBeNull();
    expect(
      findDependencyCycle(deps, { id: "n", predecessorId: "c", successorId: "x2" }),
    ).toBeNull();
  });

  it("순환이 생기면 그 순환 (새 의존성 포함)", () => {
    expect(findDependencyCycle(deps, { id: "n", predecessorId: "c", successorId: "a" })).toEqual({
      taskIds: ["a", "b", "c"],
      dependencyIds: ["a>b", "b>c", "n"],
    });
  });

  it("자기 자신이면 작업 하나짜리 순환", () => {
    expect(findDependencyCycle(deps, { id: "n", predecessorId: "a", successorId: "a" })).toEqual({
      taskIds: ["a"],
      dependencyIds: ["n"],
    });
  });
});
