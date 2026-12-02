/**
 * 일정 계산 — forward pass(리프 작업) + 롤업(요약 작업). 규칙은 DOMAIN.md 4 · 5.2장.
 * 전체 계산(schedule)과 증분 계산(reschedule, incremental.ts)이 같은 작업별 계산 함수를 쓴다.
 */

import { cmp, topologicalSort, type Edge } from "./graph";
import type {
  ScheduleInput,
  ScheduleOutput,
  ScheduleResult,
  ScheduledTask,
  SchedulerDependency,
  SchedulerTask,
} from "./types";
import { validateSchedule } from "./validate";

/** 계산에 쓰는 색인 — 검증을 통과한 입력에서만 만든다 */
export interface ScheduleIndex {
  tasks: Map<string, SchedulerTask>;
  /** 상위 id → 직속 하위 id (id 순) */
  children: Map<string, string[]>;
  /** 후행 id → 들어오는 의존성 (id 순) */
  incoming: Map<string, SchedulerDependency[]>;
  /** 선행 id → 후행 id 목록 */
  successors: Map<string, string[]>;
}

export function buildIndex(input: ScheduleInput): ScheduleIndex {
  const tasks = new Map<string, SchedulerTask>();
  const children = new Map<string, string[]>();
  const incoming = new Map<string, SchedulerDependency[]>();
  const successors = new Map<string, string[]>();
  for (const t of input.tasks) {
    tasks.set(t.id, t);
    if (t.parentId !== null) push(children, t.parentId, t.id);
  }
  for (const d of input.dependencies) {
    push(incoming, d.successorId, d);
    push(successors, d.predecessorId, d.successorId);
  }
  for (const list of children.values()) list.sort(cmp);
  for (const list of incoming.values()) list.sort((a, b) => cmp(a.id, b.id));
  return { tasks, children, incoming, successors };
}

/**
 * 계산 순서를 정하는 간선 — 선행 → 후행(과 후행이 요약이면 그 하위 전부), 하위 → 상위.
 * 요약에 걸린 선행 조건은 하위 리프에 걸리므로 하위도 선행 뒤에 계산해야 한다. 검증된 입력이면 비순환이다
 */
export function dependentsOf(index: ScheduleIndex, id: string): string[] {
  const result: string[] = [];
  for (const succ of index.successors.get(id) ?? []) {
    result.push(succ);
    result.push(...descendantsOf(index, succ));
  }
  const parentId = index.tasks.get(id)?.parentId;
  if (parentId != null) result.push(parentId);
  return result;
}

/** 모든 깊이의 하위 작업 id (자기 자신 제외) */
export function descendantsOf(index: ScheduleIndex, id: string): string[] {
  const result: string[] = [];
  const stack = [...(index.children.get(id) ?? [])];
  while (stack.length > 0) {
    const cid = stack.pop()!;
    result.push(cid);
    stack.push(...(index.children.get(cid) ?? []));
  }
  return result;
}

/**
 * 작업 하나를 계산한다. 계산에 필요한 선행 · 하위 작업의 결과는 lookup 으로 이미 얻을 수 있어야 한다.
 */
export function computeTask(
  index: ScheduleIndex,
  id: string,
  lookup: (id: string) => ScheduledTask,
): ScheduledTask {
  const childIds = index.children.get(id);
  return childIds ? rollup(id, childIds, lookup) : computeLeaf(index, id, lookup);
}

/**
 * 리프 작업 — auto 는 max(0, 선행 조건), manual 은 정한 start 를 유지하고 어긴 의존성을 적는다.
 * 선행 조건 = 자기에게 걸린 의존성 + 모든 조상 요약 작업에 걸린 의존성 (DOMAIN.md 4.1)
 */
function computeLeaf(
  index: ScheduleIndex,
  id: string,
  lookup: (id: string) => ScheduledTask,
): ScheduledTask {
  const task = index.tasks.get(id)!;
  const deps = [...(index.incoming.get(id) ?? [])];
  for (let p = task.parentId; p !== null; p = index.tasks.get(p)!.parentId) {
    deps.push(...(index.incoming.get(p) ?? []));
  }
  deps.sort((a, b) => cmp(a.id, b.id));
  const required = deps.map((d) => {
    const pred = lookup(d.predecessorId);
    return (d.type === "FS" ? pred.end : pred.start) + d.lag;
  });

  if (task.mode === "manual") {
    const start = task.manualStart!;
    const violations = deps.filter((_, i) => start < required[i]!).map((d) => d.id);
    return { id, start, end: start + task.duration, progress: task.progress, violations };
  }
  const start = Math.max(0, ...required);
  return { id, start, end: start + task.duration, progress: task.progress, violations: [] };
}

/** 요약 작업 — start · end 는 하위의 최소 · 최대, 진척률은 직속 하위의 duration 가중 평균 (합이 0 이면 단순 평균) */
function rollup(
  id: string,
  childIds: readonly string[],
  lookup: (id: string) => ScheduledTask,
): ScheduledTask {
  let start = Infinity;
  let end = -Infinity;
  let weighted = 0;
  let totalDuration = 0;
  let plain = 0;
  for (const cid of childIds) {
    const c = lookup(cid);
    if (c.start < start) start = c.start;
    if (c.end > end) end = c.end;
    const duration = c.end - c.start;
    weighted += c.progress * duration;
    totalDuration += duration;
    plain += c.progress;
  }
  const progress =
    totalDuration > 0 ? Math.round(weighted / totalDuration) : Math.round(plain / childIds.length);
  return { id, start, end, progress, violations: [] };
}

/**
 * 전체 계산. 입력을 먼저 검증하고, 오류가 있으면 계산하지 않고 오류를 돌려준다.
 *
 * @example
 * const r = schedule({ tasks, dependencies });
 * if (r.ok) r.tasks.get("t1"); // { id, start, end, progress, violations }
 */
export function schedule(input: ScheduleInput): ScheduleResult {
  const errors = validateSchedule(input);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, tasks: computeAll(buildIndex(input)) };
}

/** 검증된 입력의 전체 계산 */
export function computeAll(index: ScheduleIndex): ScheduleOutput {
  const ids = [...index.tasks.keys()];
  const order = topologicalSort(ids, orderEdges(index, ids))!;
  const result = new Map<string, ScheduledTask>();
  const lookup = (id: string): ScheduledTask => result.get(id)!;
  for (const id of order) result.set(id, computeTask(index, id, lookup));
  return result;
}

/** ids 사이의 계산 순서 간선 (ids 밖으로 나가는 간선은 topologicalSort 가 무시한다) */
export function orderEdges(index: ScheduleIndex, ids: readonly string[]): Edge[] {
  const edges: Edge[] = [];
  for (const from of ids) {
    for (const to of dependentsOf(index, from)) edges.push({ id: "", from, to });
  }
  return edges;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
