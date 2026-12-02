/** 테스트 전용 — property test 용 fast-check 생성기와 증분 계산의 "바뀐 작업" 기준 구현. 공개 API 가 아니다 */

import fc from "fast-check";

import type { ScheduleInput, SchedulerDependency, SchedulerTask } from "./types";

const taskFields = fc.record({
  mode: fc.constantFrom("auto" as const, "manual" as const),
  manualStart: fc.integer({ min: -5, max: 15 }),
  duration: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 8 })),
  progress: fc.integer({ min: 0, max: 100 }),
});

type TaskFields = typeof taskFields extends fc.Arbitrary<infer T> ? T : never;

function toTask(id: string, parentId: string | null, f: TaskFields): SchedulerTask {
  return {
    id,
    parentId,
    mode: f.mode,
    manualStart: f.mode === "manual" ? f.manualStart : null,
    duration: f.duration,
    progress: f.progress,
  };
}

const depSpec = fc.record({
  a: fc.nat(),
  b: fc.nat(),
  type: fc.constantFrom("FS" as const, "SS" as const),
  lag: fc.integer({ min: -3, max: 5 }),
});

/**
 * 유효한 입력 — 작업 트리(상위는 늘 앞 번호라 parentId 순환 없음) + 비순환 의존성(앞 번호 → 뒤 번호).
 * 요약 작업에도 의존성을 건다 (DOMAIN.md 4.1). 조상 · 자손 사이는 빼고, 요약을 하위 리프로 펼친 그래프(leafReach)에서
 * 순환이 생기는 의존성도 뺀다 — 엔진의 검증 코드와 따로 구현한 기준이다.
 * id 는 번호와 무관한 순서가 되게 섞는다 (id 순 정렬이 번호 순과 같지 않도록).
 */
export const validInput: fc.Arbitrary<ScheduleInput> = fc
  .integer({ min: 1, max: 25 })
  .chain((n) =>
    fc.record({
      n: fc.constant(n),
      idOrder: fc.shuffledSubarray(
        Array.from({ length: n }, (_, i) => i),
        { minLength: n, maxLength: n },
      ),
      parents: fc.array(fc.nat(), { minLength: n, maxLength: n }),
      fields: fc.array(taskFields, { minLength: n, maxLength: n }),
      deps: fc.array(depSpec, { maxLength: n * 2 }),
    }),
  )
  .map(({ n, idOrder, parents, fields, deps }) => {
    const ids = idOrder.map((k) => `t${k}`);
    // 번호 i 의 상위 = 0 이면 없음, 아니면 앞 번호 중 하나 (절반쯤은 최상위)
    const parentIdx = parents.map((p, i) => (i === 0 || p % 2 === 0 ? -1 : (p >> 1) % i));
    const tasks = ids.map((id, i) =>
      toTask(id, parentIdx[i]! < 0 ? null : ids[parentIdx[i]!]!, fields[i]!),
    );
    const isAncestor = (a: number, b: number): boolean => {
      for (let p = parentIdx[b]!; p >= 0; p = parentIdx[p]!) if (p === a) return true;
      return false;
    };
    // 번호 → 하위 리프 번호 (리프면 자기 자신)
    const leavesOf = (x: number): number[] => {
      const kids = parentIdx.flatMap((p, i) => (p === x ? [i] : []));
      return kids.length === 0 ? [x] : kids.flatMap(leavesOf);
    };
    const leafEdges = new Map<number, Set<number>>();
    const reaches = (from: number, to: number): boolean => {
      const seenNodes = new Set([from]);
      const stack = [from];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (cur === to) return true;
        for (const nx of leafEdges.get(cur) ?? []) {
          if (!seenNodes.has(nx)) {
            seenNodes.add(nx);
            stack.push(nx);
          }
        }
      }
      return false;
    };
    const seen = new Set<string>();
    const dependencies: SchedulerDependency[] = [];
    for (const d of deps) {
      const x = d.a % n;
      const y = d.b % n;
      if (x === y || isAncestor(x, y) || isAncestor(y, x)) continue;
      const [from, to] = x < y ? [x, y] : [y, x];
      const key = `${from}>${to}`;
      if (seen.has(key)) continue;
      // 펼친 리프 간선 from 리프 → to 리프를 더했을 때 순환이 생기면 뺀다
      const fromLeaves = leavesOf(from);
      const toLeaves = leavesOf(to);
      if (toLeaves.some((tl) => fromLeaves.some((fl) => reaches(tl, fl)))) continue;
      for (const fl of fromLeaves) {
        const set = leafEdges.get(fl) ?? new Set<number>();
        for (const tl of toLeaves) set.add(tl);
        leafEdges.set(fl, set);
      }
      seen.add(key);
      dependencies.push({
        id: `d${dependencies.length}`,
        predecessorId: ids[from]!,
        successorId: ids[to]!,
        type: d.type,
        lag: d.lag,
      });
    }
    return { tasks, dependencies };
  });

/** 입력 하나를 바꾸는 편집 — 결과가 유효하지 않을 수도 있다 (테스트에서 검증으로 거른다) */
export type Mutation =
  | { kind: "edit"; i: number; fields: TaskFields }
  | { kind: "addDep"; a: number; b: number; type: "FS" | "SS"; lag: number }
  | { kind: "removeDep"; i: number }
  | { kind: "editDep"; i: number; type: "FS" | "SS"; lag: number }
  | { kind: "deleteTask"; i: number }
  | { kind: "addTask"; parent: number; fields: TaskFields }
  | { kind: "moveTask"; i: number; parent: number };

export const mutation: fc.Arbitrary<Mutation> = fc.oneof(
  fc.record({ kind: fc.constant("edit" as const), i: fc.nat(), fields: taskFields }),
  fc.record({
    kind: fc.constant("addDep" as const),
    a: fc.nat(),
    b: fc.nat(),
    type: fc.constantFrom("FS" as const, "SS" as const),
    lag: fc.integer({ min: -3, max: 5 }),
  }),
  fc.record({ kind: fc.constant("removeDep" as const), i: fc.nat() }),
  fc.record({
    kind: fc.constant("editDep" as const),
    i: fc.nat(),
    type: fc.constantFrom("FS" as const, "SS" as const),
    lag: fc.integer({ min: -3, max: 5 }),
  }),
  fc.record({ kind: fc.constant("deleteTask" as const), i: fc.nat() }),
  fc.record({ kind: fc.constant("addTask" as const), parent: fc.nat(), fields: taskFields }),
  fc.record({ kind: fc.constant("moveTask" as const), i: fc.nat(), parent: fc.nat() }),
);

/** 편집을 적용한 새 입력 (원래 입력은 그대로). parent 번호는 작업 수 + 1 로 나눈 나머지 — 0 이면 최상위 */
export function applyMutation(input: ScheduleInput, m: Mutation, seq: number): ScheduleInput {
  const tasks = [...input.tasks];
  let deps = [...input.dependencies];
  const n = tasks.length;
  const pickParent = (p: number): string | null => {
    const k = p % (n + 1);
    return k === 0 ? null : tasks[k - 1]!.id;
  };
  switch (m.kind) {
    case "edit": {
      if (n === 0) break;
      const t = tasks[m.i % n]!;
      tasks[m.i % n] = toTask(t.id, t.parentId, m.fields);
      break;
    }
    case "addDep": {
      if (n === 0) break;
      deps.push({
        id: `new-d${seq}`,
        predecessorId: tasks[m.a % n]!.id,
        successorId: tasks[m.b % n]!.id,
        type: m.type,
        lag: m.lag,
      });
      break;
    }
    case "removeDep":
      if (deps.length > 0) deps.splice(m.i % deps.length, 1);
      break;
    case "editDep": {
      if (deps.length === 0) break;
      const k = m.i % deps.length;
      deps[k] = { ...deps[k]!, type: m.type, lag: m.lag };
      break;
    }
    case "deleteTask": {
      if (n === 0) break;
      // 하위 작업까지 지우고, 지운 작업에 걸린 의존성도 지운다
      const gone = new Set([tasks[m.i % n]!.id]);
      for (let grew = true; grew;) {
        grew = false;
        for (const t of tasks) {
          if (t.parentId !== null && gone.has(t.parentId) && !gone.has(t.id)) {
            gone.add(t.id);
            grew = true;
          }
        }
      }
      deps = deps.filter((d) => !gone.has(d.predecessorId) && !gone.has(d.successorId));
      return { tasks: tasks.filter((t) => !gone.has(t.id)), dependencies: deps };
    }
    case "addTask":
      tasks.push(toTask(`new-t${seq}`, pickParent(m.parent), m.fields));
      break;
    case "moveTask": {
      if (n === 0) break;
      const t = tasks[m.i % n]!;
      tasks[m.i % n] = { ...t, parentId: pickParent(m.parent) };
      break;
    }
  }
  return { tasks, dependencies: deps };
}

/**
 * reschedule 에 넘길 "바뀐 작업" — reschedule 문서의 규칙을 엔진과 따로 구현한 기준:
 * 자기 값이 바뀐 작업 · 새 작업, 들어오는 의존성 묶음이 바뀐 작업, 직속 하위 묶음이 바뀐 작업.
 */
export function changedTaskIds(before: ScheduleInput, after: ScheduleInput): string[] {
  const changed = new Set<string>();
  const oldTasks = new Map(before.tasks.map((t) => [t.id, JSON.stringify(t)]));
  for (const t of after.tasks) if (oldTasks.get(t.id) !== JSON.stringify(t)) changed.add(t.id);

  const group = (input: ScheduleInput) => {
    const incoming = new Map<string, string[]>();
    const children = new Map<string, string[]>();
    const add = (m: Map<string, string[]>, k: string, v: string) =>
      m.set(k, [...(m.get(k) ?? []), v]);
    for (const d of input.dependencies) add(incoming, d.successorId, JSON.stringify(d));
    for (const t of input.tasks) if (t.parentId !== null) add(children, t.parentId, t.id);
    return { incoming, children };
  };
  const a = group(before);
  const b = group(after);
  for (const key of ["incoming", "children"] as const) {
    for (const id of new Set([...a[key].keys(), ...b[key].keys()])) {
      const x = [...(a[key].get(id) ?? [])].sort().join("\n");
      const y = [...(b[key].get(id) ?? [])].sort().join("\n");
      if (x !== y) changed.add(id);
    }
  }
  return [...changed];
}
