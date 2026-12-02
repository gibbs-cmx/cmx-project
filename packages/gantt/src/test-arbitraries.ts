/**
 * 테스트 전용 — property test 용 command 생성기. 공개 API 가 아니다.
 * 추상 편집(번호로 고른 작업 · 위치)을 만들고, 적용 직전의 상태에 맞춰 실제 command 로 바꾼다.
 * 그래서 대부분 유효하지만 일부러 틀린 것(순환, 조상 · 자손 사이 의존성 등)도 섞인다 — 적용이 실패하면 건너뛴다.
 * 요약 작업에 거는 의존성은 유효하다 (DOMAIN.md 4.1, 2026-12-01 수정안) — 그대로 적용돼 property 에 들어간다.
 */

import fc from "fast-check";

import { compareSiblings } from "./rows";
import { sortKeyBetween } from "./sort-key";
import type { GanttCommand, GanttState, UpdateDependencyCommand, UpdateTaskCommand } from "./types";

/** 주말(11/14, 12/5) · 공휴일(11/25) · 일정 시작 전(11/10) 포함 */
const DATES = [
  "2026-11-10",
  "2026-11-14",
  "2026-11-16",
  "2026-11-20",
  "2026-11-25",
  "2026-12-01",
  "2026-12-05",
];

const mode = fc.constantFrom("auto" as const, "manual" as const);
const depType = fc.constantFrom("FS" as const, "SS" as const);

export type Op =
  | {
      kind: "create";
      parent: number;
      pos: number;
      mode: "auto" | "manual";
      date: number;
      duration: number;
      progress: number;
    }
  | {
      kind: "update";
      task: number;
      name: string | null;
      mode: "auto" | "manual" | null;
      duration: number | null;
      progress: number | null;
      date: number | null;
    }
  | { kind: "move"; task: number; parent: number; pos: number }
  | { kind: "indent"; task: number }
  | { kind: "delete"; task: number }
  | { kind: "addDep"; a: number; b: number; type: "FS" | "SS"; lag: number }
  | { kind: "updateDep"; dep: number; type: "FS" | "SS" | null; lag: number | null }
  | { kind: "removeDep"; dep: number };

const maybe = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | null> =>
  fc.option(arb, { nil: null, freq: 2 });

export const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("create" as const),
      parent: fc.nat(),
      pos: fc.nat(),
      mode,
      date: fc.nat({ max: DATES.length - 1 }),
      duration: fc.integer({ min: 0, max: 6 }),
      progress: fc.integer({ min: 0, max: 100 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("update" as const),
      task: fc.nat(),
      name: maybe(fc.constantFrom("", "설계", "시험")),
      mode: maybe(mode),
      duration: maybe(fc.integer({ min: 0, max: 6 })),
      progress: maybe(fc.integer({ min: 0, max: 100 })),
      date: maybe(fc.nat({ max: DATES.length - 1 })),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("move" as const),
      task: fc.nat(),
      parent: fc.nat(),
      pos: fc.nat(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("indent" as const), task: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("delete" as const), task: fc.nat() }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("addDep" as const),
      a: fc.nat(),
      b: fc.nat(),
      type: depType,
      lag: fc.integer({ min: -3, max: 4 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("updateDep" as const),
      dep: fc.nat(),
      type: maybe(depType),
      lag: maybe(fc.integer({ min: -3, max: 4 })),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("removeDep" as const), dep: fc.nat() }) },
);

/** 상위 고르기 — 작업 수 + 1 로 나눈 나머지, 0 이면 최상위 */
function pickParent(state: GanttState, n: number): string | null {
  const k = n % (state.tasks.length + 1);
  return k === 0 ? null : state.tasks[k - 1]!.id;
}

/** parentId 아래 pos 번째 자리의 sortKey (selfId 는 형제에서 뺀다) */
function keyAt(state: GanttState, parentId: string | null, pos: number, selfId?: string): string {
  const siblings = state.tasks
    .filter((t) => t.parentId === parentId && t.id !== selfId)
    .sort(compareSiblings);
  const k = pos % (siblings.length + 1);
  return sortKeyBetween(siblings[k - 1]?.sortKey ?? null, siblings[k]?.sortKey ?? null);
}

/** 추상 편집 → 지금 상태에 맞는 command. 대상이 없으면 null */
export function toCommand(state: GanttState, o: Op, seq: number): GanttCommand | null {
  const tasks = state.tasks;
  const task = (n: number) => tasks[n % tasks.length]!;
  switch (o.kind) {
    case "create": {
      const parentId = pickParent(state, o.parent);
      return {
        type: "CreateTask",
        taskId: `t${seq}`,
        parentId,
        sortKey: keyAt(state, parentId, o.pos),
        mode: o.mode,
        manualStart: o.mode === "manual" ? DATES[o.date]! : null,
        duration: o.duration,
        progress: o.progress,
      };
    }
    case "update": {
      if (tasks.length === 0) return null;
      const c: UpdateTaskCommand = { type: "UpdateTask", taskId: task(o.task).id };
      if (o.name !== null) c.name = o.name;
      if (o.duration !== null) c.duration = o.duration;
      if (o.progress !== null) c.progress = o.progress;
      if (o.date !== null) c.startDate = DATES[o.date]!;
      else if (o.mode !== null) c.mode = o.mode;
      if (Object.keys(c).length === 2) c.name = "이름";
      return c;
    }
    case "move": {
      if (tasks.length === 0) return null;
      const t = task(o.task);
      const parentId = pickParent(state, o.parent);
      return {
        type: "MoveTask",
        taskId: t.id,
        parentId,
        sortKey: keyAt(state, parentId, o.pos, t.id),
      };
    }
    case "indent":
      return tasks.length === 0 ? null : { type: "IndentTask", taskId: task(o.task).id };
    case "delete":
      return tasks.length === 0 ? null : { type: "DeleteTask", taskId: task(o.task).id };
    case "addDep":
      if (tasks.length === 0) return null;
      return {
        type: "AddDependency",
        dependencyId: `d${seq}`,
        predecessorId: task(o.a).id,
        successorId: task(o.b).id,
        dependencyType: o.type,
        lag: o.lag,
      };
    case "updateDep": {
      const deps = state.dependencies;
      if (deps.length === 0) return null;
      const c: UpdateDependencyCommand = {
        type: "UpdateDependency",
        dependencyId: deps[o.dep % deps.length]!.id,
      };
      if (o.type !== null) c.dependencyType = o.type;
      if (o.lag !== null || o.type === null) c.lag = o.lag ?? 1;
      return c;
    }
    case "removeDep": {
      const deps = state.dependencies;
      if (deps.length === 0) return null;
      return { type: "RemoveDependency", dependencyId: deps[o.dep % deps.length]!.id };
    }
  }
}
