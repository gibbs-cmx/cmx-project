/**
 * 입력 검증 — 계산 전에 걸러야 하는 것 (DOMAIN.md 3 · 4.1 · 5.1장). 예외를 던지지 않고 오류 목록을 돌려준다.
 * @plan/gantt 의 command 검사가 이 함수를 그대로 쓴다.
 */

import { cmp, findCycle, findCycleWithEdge, type Edge } from "./graph";
import type { ScheduleError, ScheduleInput, SchedulerDependency } from "./types";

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
  errors.push(...findParentCycles(parentOf));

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
      } else if (summaries.has(taskId)) {
        errors.push({ kind: "SUMMARY_DEPENDENCY", dependencyId: d.id, taskId });
      }
    }
    if (d.predecessorId === d.successorId) {
      errors.push({ kind: "SELF_DEPENDENCY", dependencyId: d.id, taskId: d.predecessorId });
      continue;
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
  }
  return errors;
}

/**
 * 이 의존성을 더하면 순환이 생기는가 — 그리드 · 드래그에서 의존성을 더하기 전에 바로 알려 줄 때 쓴다.
 * 생기면 순환(새 의존성 포함), 아니면 null. 선행 = 후행이면 작업 하나짜리 순환이다.
 * dependencies 는 이미 비순환이라고 본다 (validateSchedule 를 통과한 입력).
 */
export function findDependencyCycle(
  dependencies: readonly SchedulerDependency[],
  candidate: Pick<SchedulerDependency, "id" | "predecessorId" | "successorId">,
): { taskIds: string[]; dependencyIds: string[] } | null {
  const cycle = findCycleWithEdge(
    dependencies.map((d) => ({ id: d.id, from: d.predecessorId, to: d.successorId })),
    { id: candidate.id, from: candidate.predecessorId, to: candidate.successorId },
  );
  return cycle && { taskIds: cycle.nodeIds, dependencyIds: cycle.edgeIds };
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
