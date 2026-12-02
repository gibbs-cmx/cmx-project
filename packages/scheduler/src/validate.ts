/**
 * 입력 검증 — 계산 전에 걸러야 하는 것 (DOMAIN.md 3 · 4.1 · 5.1장). 예외를 던지지 않고 오류 목록을 돌려준다.
 * @plan/gantt 의 command 검사가 이 함수를 그대로 쓴다.
 */

import { cmp, findCycle, findCycleWithEdge, type Cycle, type Edge } from "./graph";
import type { ScheduleError, ScheduleInput, SchedulerDependency, SchedulerTask } from "./types";

/**
 * 입력 전체를 검사한다. 오류가 없으면 빈 배열.
 * 오류는 찾을 수 있는 만큼 모두 돌려주지만, 의존성 순환은 하나만 (가장 작은 id 쪽) 돌려준다.
 */
export function validateSchedule(input: ScheduleInput): ScheduleError[] {
  const errors: ScheduleError[] = [];

  // 작업 id 중복
  const parentOf = new Map<string, string | null>();
  for (const t of input.tasks) {
    if (parentOf.has(t.id)) errors.push({ kind: "DUPLICATE_TASK_ID", taskId: t.id });
    else parentOf.set(t.id, t.parentId);
  }

  // 요약 작업 = 하위가 하나라도 있는 작업
  const summaries = new Set<string>();
  for (const t of input.tasks) {
    if (t.parentId === null) continue;
    if (!parentOf.has(t.parentId)) {
      errors.push({ kind: "UNKNOWN_PARENT", taskId: t.id, parentId: t.parentId });
    } else {
      summaries.add(t.parentId);
    }
  }
  const parentCycles = findParentCycles(parentOf);
  errors.push(...parentCycles);
  // 상위 관계가 깨졌으면(없는 상위 · 순환) 조상 · 내포 순환 검사는 하지 않는다
  const treeOk = parentCycles.length === 0 && errors.every((e) => e.kind !== "UNKNOWN_PARENT");

  // 리프 작업의 값 (요약 작업의 값은 롤업으로 덮으므로 보지 않는다)
  for (const t of input.tasks) {
    if (summaries.has(t.id)) continue;
    if (!Number.isInteger(t.duration) || t.duration < 0) {
      errors.push({ kind: "INVALID_TASK_FIELD", taskId: t.id, field: "duration" });
    }
    if (!Number.isInteger(t.progress) || t.progress < 0 || t.progress > 100) {
      errors.push({ kind: "INVALID_TASK_FIELD", taskId: t.id, field: "progress" });
    }
    if (t.mode === "manual" && !Number.isInteger(t.manualStart)) {
      errors.push({ kind: "INVALID_TASK_FIELD", taskId: t.id, field: "manualStart" });
    }
  }

  // 의존성 하나씩
  const depIds = new Set<string>();
  const pairs = new Map<string, string>();
  const edges: Edge[] = [];
  for (const d of input.dependencies) {
    if (depIds.has(d.id)) {
      errors.push({ kind: "DUPLICATE_DEPENDENCY_ID", dependencyId: d.id });
      continue;
    }
    depIds.add(d.id);
    if (!Number.isInteger(d.lag)) errors.push({ kind: "INVALID_LAG", dependencyId: d.id });

    let usable = true;
    for (const taskId of endpoints(d)) {
      if (!parentOf.has(taskId)) {
        errors.push({ kind: "UNKNOWN_DEPENDENCY_TASK", dependencyId: d.id, taskId });
        usable = false;
      }
    }
    if (d.predecessorId === d.successorId) {
      errors.push({ kind: "SELF_DEPENDENCY", dependencyId: d.id, taskId: d.predecessorId });
      continue;
    }
    if (usable && treeOk) {
      const pair = hierarchyPair(parentOf, d.predecessorId, d.successorId);
      if (pair) {
        errors.push({ kind: "HIERARCHY_DEPENDENCY", dependencyId: d.id, ...pair });
        usable = false;
      }
    }
    // 쌍 키 — id 에 어떤 글자가 와도 겹치지 않게 JSON 으로
    const key = JSON.stringify([d.predecessorId, d.successorId]);
    const existing = pairs.get(key);
    if (existing !== undefined) {
      errors.push({
        kind: "DUPLICATE_DEPENDENCY_PAIR",
        dependencyId: d.id,
        existingDependencyId: existing,
      });
      continue;
    }
    pairs.set(key, d.id);
    if (usable) edges.push({ id: d.id, from: d.predecessorId, to: d.successorId });
  }

  const cycle = findCycle([...parentOf.keys()], edges);
  if (cycle) {
    errors.push({ kind: "DEPENDENCY_CYCLE", taskIds: cycle.nodeIds, dependencyIds: cycle.edgeIds });
  } else if (treeOk && edges.length > 0) {
    // 의존성만으로는 순환이 없어도 요약 ↔ 하위 내포를 거치면 돌 수 있다
    const split = splitGraph(parentOf, summaries, edges);
    const nested = findCycle(split.nodes, split.edges);
    if (nested) errors.push({ kind: "DEPENDENCY_CYCLE", ...fromSplitCycle(nested) });
  }
  return errors;
}

/**
 * 상위 관계 + 의존성 구조만 검사한다 — 조상 · 자손 사이 의존성, 요약 ↔ 하위 내포를 거치는 순환.
 * 옮기기 · 들여쓰기로 상위가 바뀐 뒤 이런 관계가 생겼는지 볼 때 쓴다 (DOMAIN.md 4.1 · 5.1).
 * tasks 의 상위 관계는 올바르다고 본다(없는 상위 · parentId 순환 없음). 문제가 없으면 null, 있으면 첫 문제 하나.
 */
export function findDependencyStructureError(
  tasks: readonly Pick<SchedulerTask, "id" | "parentId">[],
  dependencies: readonly Pick<SchedulerDependency, "id" | "predecessorId" | "successorId">[],
): ScheduleError | null {
  const parentOf = new Map(tasks.map((t) => [t.id, t.parentId]));
  const summaries = new Set<string>();
  for (const t of tasks) if (t.parentId !== null) summaries.add(t.parentId);
  const edges: Edge[] = [];
  for (const d of [...dependencies].sort((a, b) => cmp(a.id, b.id))) {
    const pair = hierarchyPair(parentOf, d.predecessorId, d.successorId);
    if (pair) return { kind: "HIERARCHY_DEPENDENCY", dependencyId: d.id, ...pair };
    edges.push({ id: d.id, from: d.predecessorId, to: d.successorId });
  }
  const cycle = findCycle([...parentOf.keys()], edges);
  if (cycle)
    return { kind: "DEPENDENCY_CYCLE", taskIds: cycle.nodeIds, dependencyIds: cycle.edgeIds };
  const split = splitGraph(parentOf, summaries, edges);
  const nested = findCycle(split.nodes, split.edges);
  return nested && { kind: "DEPENDENCY_CYCLE", ...fromSplitCycle(nested) };
}

/** 한쪽이 다른 쪽의 조상이면 그 쌍, 아니면 null */
function hierarchyPair(
  parentOf: ReadonlyMap<string, string | null>,
  a: string,
  b: string,
): { ancestorId: string; descendantId: string } | null {
  if (isAncestor(parentOf, a, b)) return { ancestorId: a, descendantId: b };
  if (isAncestor(parentOf, b, a)) return { ancestorId: b, descendantId: a };
  return null;
}

/** ancestor 가 id 의 (모든 깊이의) 상위인가. parentId 순환이 없다고 본다 */
function isAncestor(
  parentOf: ReadonlyMap<string, string | null>,
  ancestor: string,
  id: string,
): boolean {
  for (let p = parentOf.get(id) ?? null; p !== null; p = parentOf.get(p) ?? null) {
    if (p === ancestor) return true;
  }
  return false;
}

/*
 * 내포 순환 검사용 그래프 — 작업마다 노드 둘: "i"+id(조건이 들어오는 곳) · "o"+id(결과가 나가는 곳).
 * 의존성 P → S = oP → iS. 상위 → 하위 = i상위 → i하위 (조건이 내려간다). 하위 → 상위 = o하위 → o상위 (롤업).
 * 리프 = iL → oL. 간선 id 는 의존성이면 "d"+의존성 id, 내포면 "h".
 */
function splitGraph(
  parentOf: ReadonlyMap<string, string | null>,
  summaries: ReadonlySet<string>,
  depEdges: readonly Edge[],
): { nodes: string[]; edges: Edge[] } {
  const nodes: string[] = [];
  const edges: Edge[] = [];
  for (const [id, parentId] of parentOf) {
    nodes.push(`i${id}`, `o${id}`);
    if (!summaries.has(id)) edges.push({ id: "h", from: `i${id}`, to: `o${id}` });
    if (parentId !== null) {
      edges.push({ id: "h", from: `i${parentId}`, to: `i${id}` });
      edges.push({ id: "h", from: `o${id}`, to: `o${parentId}` });
    }
  }
  for (const e of depEdges) edges.push({ id: `d${e.id}`, from: `o${e.from}`, to: `i${e.to}` });
  return { nodes, edges };
}

/** 내포 그래프의 순환 → 작업 id(같은 작업은 처음 나온 자리에 한 번, 가장 작은 id 부터) · 의존성 id(순환 순서) */
function fromSplitCycle(c: Cycle): { taskIds: string[]; dependencyIds: string[] } {
  const ids = [...new Set(c.nodeIds.map((n) => n.slice(1)))];
  let min = 0;
  for (let i = 1; i < ids.length; i++) if (ids[i]! < ids[min]!) min = i;
  return {
    taskIds: [...ids.slice(min), ...ids.slice(0, min)],
    dependencyIds: c.edgeIds.filter((e) => e.startsWith("d")).map((e) => e.slice(1)),
  };
}

/**
 * 이 의존성을 더하면 순환이 생기는가 — 그리드 · 드래그에서 의존성을 더하기 전에 바로 알려 줄 때 쓴다.
 * 생기면 순환(새 의존성 포함), 아니면 null. 선행 = 후행이면 작업 하나짜리 순환이다.
 * dependencies 는 이미 비순환이라고 본다 (validateSchedule 를 통과한 입력).
 *
 * tasks(작업의 상위 관계)를 주면 요약 ↔ 하위 내포를 거치는 순환과 조상 · 자손 사이 의존성도 순환으로 찾는다 (DOMAIN.md 4.1).
 * 의존성만으로 도는 순환이 있으면 그것을 먼저 돌려준다.
 */
export function findDependencyCycle(
  dependencies: readonly SchedulerDependency[],
  candidate: Pick<SchedulerDependency, "id" | "predecessorId" | "successorId">,
  tasks?: readonly Pick<SchedulerTask, "id" | "parentId">[],
): { taskIds: string[]; dependencyIds: string[] } | null {
  const depEdges = dependencies.map((d) => ({
    id: d.id,
    from: d.predecessorId,
    to: d.successorId,
  }));
  const newEdge = { id: candidate.id, from: candidate.predecessorId, to: candidate.successorId };
  const cycle = findCycleWithEdge(depEdges, newEdge);
  if (cycle) return { taskIds: cycle.nodeIds, dependencyIds: cycle.edgeIds };
  if (!tasks) return null;

  const parentOf = new Map(tasks.map((t) => [t.id, t.parentId]));
  const summaries = new Set<string>();
  for (const t of tasks) if (t.parentId !== null) summaries.add(t.parentId);
  const split = splitGraph(parentOf, summaries, depEdges);
  const nested = findCycleWithEdge(split.edges, {
    id: `d${newEdge.id}`,
    from: `o${newEdge.from}`,
    to: `i${newEdge.to}`,
  });
  return nested && fromSplitCycle(nested);
}

function endpoints(d: SchedulerDependency): string[] {
  return d.predecessorId === d.successorId ? [d.predecessorId] : [d.predecessorId, d.successorId];
}

/** parentId 순환을 모두 찾는다 — 순환마다 한 번, 가장 작은 id 부터 parentId 를 따라가는 순서 */
function findParentCycles(parentOf: ReadonlyMap<string, string | null>): ScheduleError[] {
  const errors: ScheduleError[] = [];
  // 0 = 아직, 1 = 이번 걸음에서 지나는 중, 2 = 끝남
  const state = new Map<string, number>();
  for (const start of [...parentOf.keys()].sort(cmp)) {
    if (state.get(start)) continue;
    const walk: string[] = [];
    let cur: string | null | undefined = start;
    while (cur !== null && cur !== undefined && parentOf.has(cur) && !state.get(cur)) {
      state.set(cur, 1);
      walk.push(cur);
      cur = parentOf.get(cur);
    }
    if (cur !== null && cur !== undefined && state.get(cur) === 1) {
      const cycle = walk.slice(walk.indexOf(cur));
      let min = 0;
      for (let i = 1; i < cycle.length; i++) if (cycle[i]! < cycle[min]!) min = i;
      errors.push({
        kind: "PARENT_CYCLE",
        taskIds: [...cycle.slice(min), ...cycle.slice(0, min)],
      });
    }
    for (const n of walk) state.set(n, 2);
  }
  return errors;
}
