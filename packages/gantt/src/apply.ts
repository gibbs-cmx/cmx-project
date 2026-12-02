/**
 * command 적용 — 순수 함수 (DOMAIN.md 3 · 4.1 · 5.1 · 7장). 입력 상태는 바꾸지 않는다.
 *
 * 성공하면 새 상태 + 되돌리는 command(공개 command 만으로) + 계산 입력이 바뀐 작업 id(recomputeState 용).
 * 묶음은 하나라도 실패하면 전체 실패 — 몇 번째 command 인지(commandIndex)를 오류에 담는다.
 *
 * **넘기는 상태는 계산된 상태(computeState 결과)여야 한다.** "mode 만 manual" 은 상태의 계산된 시작일을 쓰기 때문이다
 * (저장된 계산값이 옛 캘린더 기준일 수 있으니 서버도 DB 상태를 먼저 computeState 한 뒤 넘긴다).
 *
 * 묶음 안에서는 작업용 사본(Draft)에 차례로 적용하고 마지막에 한 번 상태로 만든다.
 * 새 상태의 계산값(startDate · endDate · calcDuration · calcProgress)은 옛 값일 수 있다 — computeState 로 채운다.
 * 묶음 안에서 앞선 command 로 계산값이 낡은 뒤 "mode 만 manual" 이 오면 그 자리에서 다시 계산한다.
 */

import {
  findDependencyCycle,
  findDependencyStructureError,
  type WorkCalendar,
} from "@plan/scheduler";

import { checkCommand } from "./check";
import { calendarOf, computeState } from "./compute";
import { label } from "./messages";
import { compareSiblings } from "./rows";
import { isValidSortKey, sortKeyBetween } from "./sort-key";
import type {
  AddDependencyCommand,
  ApplyResult,
  CreateTaskCommand,
  GanttCommand,
  GanttDependency,
  GanttError,
  GanttState,
  GanttTask,
  MoveTaskCommand,
  UpdateDependencyCommand,
  UpdateTaskCommand,
} from "./types";

/** 최상위 작업의 children 키 — 유효한 id 는 빈 문자열이 될 수 없다 */
const ROOT = "";

class Draft {
  readonly tasks: Map<string, GanttTask>;
  readonly deps: Map<string, GanttDependency>;
  /** 상위 id(최상위는 ROOT) → 직속 하위 id */
  readonly children = new Map<string, Set<string>>();
  /** 작업 id → 그 작업에 걸린(선행 · 후행) 의존성 id */
  readonly taskDeps = new Map<string, Set<string>>();
  readonly changed = new Set<string>();
  /** 계산값이 낡았는가 */
  dirty = false;
  private calendar: WorkCalendar | null = null;

  constructor(readonly base: GanttState) {
    this.tasks = new Map(base.tasks.map((t) => [t.id, t]));
    this.deps = new Map(base.dependencies.map((d) => [d.id, d]));
    for (const t of base.tasks) addTo(this.children, t.parentId ?? ROOT, t.id);
    for (const d of base.dependencies) this.linkDep(d);
  }

  toState(): GanttState {
    return { ...this.base, tasks: [...this.tasks.values()], dependencies: [...this.deps.values()] };
  }

  isSummary(id: string): boolean {
    return (this.children.get(id)?.size ?? 0) > 0;
  }

  /** 형제 목록 (순서대로) */
  siblings(parentId: string | null): GanttTask[] {
    return [...(this.children.get(parentId ?? ROOT) ?? [])]
      .map((id) => this.tasks.get(id)!)
      .sort(compareSiblings);
  }

  /** 날짜를 근무일로 맞춘다 (비근무일 → 그 뒤 첫 근무일, Q5) */
  normalizeDate(date: string): string | GanttError {
    if (this.calendar === null) {
      const cal = calendarOf(this.base);
      if (!cal.ok) return cal.error;
      this.calendar = cal.calendar;
    }
    return this.calendar.toDate(this.calendar.toIndex(date));
  }

  /** 계산값을 지금 상태로 다시 채운다 */
  refresh(): GanttError | null {
    const r = computeState(this.toState());
    if (!r.ok) return r.error;
    for (const t of r.state.tasks) this.tasks.set(t.id, t);
    this.dirty = false;
    return null;
  }

  setParent(task: GanttTask, parentId: string | null, sortKey: string): void {
    this.children.get(task.parentId ?? ROOT)?.delete(task.id);
    addTo(this.children, parentId ?? ROOT, task.id);
    this.tasks.set(task.id, { ...task, parentId, sortKey });
  }

  linkDep(d: GanttDependency): void {
    addTo(this.taskDeps, d.predecessorId, d.id);
    addTo(this.taskDeps, d.successorId, d.id);
  }

  unlinkDep(d: GanttDependency): void {
    this.taskDeps.get(d.predecessorId)?.delete(d.id);
    this.taskDeps.get(d.successorId)?.delete(d.id);
  }
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/** command 하나 적용 */
export function applyCommand(state: GanttState, command: GanttCommand): ApplyResult {
  const r = applyCommands(state, [command]);
  if (r.ok) return r;
  const { commandIndex: _, ...error } = r.error;
  return { ok: false, error };
}

/** command 묶음 적용 — 전부 되거나 전부 안 된다. inverse 는 묶음 전체를 되돌리는 순서로 준다 */
export function applyCommands(state: GanttState, commands: readonly GanttCommand[]): ApplyResult {
  const draft = new Draft(state);
  let inverse: GanttCommand[] = [];
  for (let i = 0; i < commands.length; i++) {
    const r = applyOne(draft, commands[i]!);
    if (!Array.isArray(r)) return { ok: false, error: { ...r, commandIndex: i } };
    inverse = [...r, ...inverse];
  }
  return { ok: true, state: draft.toState(), inverse, changedTaskIds: [...draft.changed] };
}

/** 성공하면 되돌리는 command 목록, 실패하면 오류 */
function applyOne(draft: Draft, command: GanttCommand): GanttCommand[] | GanttError {
  const invalid = checkCommand(command);
  if (invalid) return invalid;
  switch (command.type) {
    case "CreateTask":
      return createTask(draft, command);
    case "UpdateTask":
      return updateTask(draft, command);
    case "MoveTask":
      return moveTask(draft, command);
    case "IndentTask":
      return indentTask(draft, command.taskId);
    case "DeleteTask":
      return deleteTask(draft, command.taskId);
    case "AddDependency":
      return addDependency(draft, command);
    case "UpdateDependency":
      return updateDependency(draft, command);
    case "RemoveDependency":
      return removeDependency(draft, command.dependencyId);
  }
}

// ── 작업 ─────────────────────────────────────────────────

function taskNotFound(taskId: string): GanttError {
  return { code: "TASK_NOT_FOUND", message: "작업을 찾을 수 없습니다. 새로고침해 주세요.", taskId };
}

/** 상위로 둘 수 있는가 — 있어야 한다. 의존성이 걸린 작업도 상위가 될 수 있다 (Q2, 2026-12-01 수정안) */
function checkParent(draft: Draft, parentId: string | null): GanttError | null {
  if (parentId === null) return null;
  const parent = draft.tasks.get(parentId);
  if (!parent) {
    return {
      code: "PARENT_NOT_FOUND",
      message: "상위 작업을 찾을 수 없습니다. 새로고침해 주세요.",
      taskId: parentId,
    };
  }
  return null;
}

/**
 * 옮긴 뒤 의존성 구조가 깨졌는가 — 조상 · 자손 사이 의존성, 요약 ↔ 하위 내포를 거치는 순환 (DOMAIN.md 4.1).
 * 일정 전체를 검사한다 (의존성이 하나도 없으면 건너뛴다).
 */
function checkMovedStructure(draft: Draft, taskId: string): GanttError | null {
  if (draft.deps.size === 0) return null;
  const task = draft.tasks.get(taskId)!;
  const error = findDependencyStructureError([...draft.tasks.values()], [...draft.deps.values()]);
  if (!error) return null;
  if (error.kind === "HIERARCHY_DEPENDENCY") {
    const anc = draft.tasks.get(error.ancestorId);
    const desc = draft.tasks.get(error.descendantId);
    return {
      code: "HIERARCHY_DEPENDENCY",
      message: `옮기면 ${label(anc)}이(가) ${label(desc)}의 상위 작업이 되는데 둘 사이에 의존성이 있어 옮길 수 없습니다. 먼저 의존성을 지워 주세요.`,
      taskId: task.id,
      dependencyId: error.dependencyId,
    };
  }
  if (error.kind === "DEPENDENCY_CYCLE") {
    return {
      code: "DEPENDENCY_CYCLE",
      message: `옮기면 의존성이 순환합니다: ${cycleNames(draft, error.taskIds)}`,
      taskId: task.id,
      taskIds: error.taskIds,
    };
  }
  return null;
}

function cycleNames(draft: Draft, taskIds: readonly string[]): string {
  return [...taskIds, taskIds[0]!].map((id) => label(draft.tasks.get(id))).join(" → ");
}

/** a 가 b 의 (모든 깊이의) 상위인가 */
function isAncestorOf(draft: Draft, a: string, b: string): boolean {
  for (
    let p = draft.tasks.get(b)?.parentId ?? null;
    p !== null;
    p = draft.tasks.get(p)?.parentId ?? null
  ) {
    if (p === a) return true;
  }
  return false;
}

function checkSortKey(
  draft: Draft,
  parentId: string | null,
  sortKey: string,
  selfId: string,
): GanttError | null {
  for (const id of draft.children.get(parentId ?? ROOT) ?? []) {
    if (id !== selfId && draft.tasks.get(id)!.sortKey === sortKey) {
      return {
        code: "DUPLICATE_SORT_KEY",
        message: "같은 위치에 이미 작업이 있습니다. 새로고침해 주세요.",
        taskId: selfId,
      };
    }
  }
  return null;
}

function createTask(draft: Draft, c: CreateTaskCommand): GanttCommand[] | GanttError {
  if (draft.tasks.has(c.taskId)) {
    return { code: "DUPLICATE_TASK_ID", message: "이미 있는 작업 id 입니다.", taskId: c.taskId };
  }
  const problem =
    checkParent(draft, c.parentId) ?? checkSortKey(draft, c.parentId, c.sortKey, c.taskId);
  if (problem) return problem;

  const mode = c.mode ?? "auto";
  let manualStart: string | null = null;
  if (mode === "manual") {
    const d = draft.normalizeDate(c.manualStart!);
    if (typeof d !== "string") return d;
    manualStart = d;
  }
  const duration = c.duration ?? 1;
  const progress = c.progress ?? 0;
  // 계산값은 계산 전까지의 임시값
  const placeholder = manualStart ?? draft.base.startDate;
  const task: GanttTask = {
    id: c.taskId,
    parentId: c.parentId,
    sortKey: c.sortKey,
    name: c.name ?? "",
    mode,
    duration,
    progress,
    manualStart,
    startDate: placeholder,
    endDate: placeholder,
    calcDuration: duration,
    calcProgress: progress,
  };
  if (c.owner) task.owner = c.owner;
  if (c.note) task.note = c.note;
  if (c.category) task.category = c.category;
  draft.tasks.set(task.id, task);
  addTo(draft.children, c.parentId ?? ROOT, task.id);
  draft.changed.add(task.id);
  if (c.parentId !== null) draft.changed.add(c.parentId);
  draft.dirty = true;
  return [{ type: "DeleteTask", taskId: task.id }];
}

function updateTask(draft: Draft, c: UpdateTaskCommand): GanttCommand[] | GanttError {
  let task = draft.tasks.get(c.taskId);
  if (!task) return taskNotFound(c.taskId);
  const scheduling =
    c.mode !== undefined ||
    c.duration !== undefined ||
    c.progress !== undefined ||
    c.startDate !== undefined;
  if (scheduling && draft.isSummary(task.id)) {
    return {
      code: "SUMMARY_TASK_FIELD",
      message: `${label(task)}은(는) 요약 작업이라 모드 · 시작일 · 기간 · 진척률을 직접 고칠 수 없습니다. 하위 작업에서 계산됩니다.`,
      taskId: task.id,
    };
  }

  // manual 로 바꾸는 순간의 계산된 시작일이 필요한데 앞선 command 로 낡았으면 먼저 다시 계산한다
  const toManualNow = c.startDate === undefined && c.mode === "manual" && task.mode === "auto";
  if (toManualNow && draft.dirty) {
    const e = draft.refresh();
    if (e) return e;
    task = draft.tasks.get(c.taskId)!;
  }

  const inverse: UpdateTaskCommand = { type: "UpdateTask", taskId: task.id };
  const next: GanttTask = { ...task };
  if (c.name !== undefined) {
    inverse.name = task.name;
    next.name = c.name;
  }
  if (c.duration !== undefined) {
    inverse.duration = task.duration;
    next.duration = c.duration;
  }
  if (c.progress !== undefined) {
    inverse.progress = task.progress;
    next.progress = c.progress;
  }
  if (c.owner !== undefined) {
    // 담당은 계산에 쓰지 않는다 — dirty 로 만들지 않는다
    inverse.owner = task.owner ?? null;
    if (c.owner === null) delete next.owner;
    else next.owner = c.owner;
  }
  if (c.note !== undefined) {
    // 비고도 계산에 쓰지 않는다
    inverse.note = task.note ?? null;
    if (c.note === null) delete next.note;
    else next.note = c.note;
  }
  if (c.category !== undefined) {
    // 구분도 계산에 쓰지 않는다
    inverse.category = task.category ?? null;
    if (c.category === null) delete next.category;
    else next.category = c.category;
  }
  if (c.mode !== undefined || c.startDate !== undefined) {
    // 되돌리기: auto 였으면 auto 로, manual 이었으면 그 시작일로 (시작일을 주면 manual 이 된다)
    if (task.mode === "auto") inverse.mode = "auto";
    else inverse.startDate = task.manualStart!;

    if (c.startDate !== undefined) {
      const d = draft.normalizeDate(c.startDate);
      if (typeof d !== "string") return d;
      next.mode = "manual";
      next.manualStart = d;
    } else if (c.mode === "auto") {
      next.mode = "auto";
      next.manualStart = null;
    } else if (toManualNow) {
      next.mode = "manual";
      next.manualStart = task.startDate;
    }
  }
  draft.tasks.set(task.id, next);
  draft.changed.add(task.id);
  if (scheduling) draft.dirty = true;
  return [inverse];
}

/** 옮기기 공통 — 자기 자신 · 하위로는 못 간다 */
function moveTo(
  draft: Draft,
  task: GanttTask,
  parentId: string | null,
  sortKey: string,
): GanttCommand[] | GanttError {
  for (let p = parentId; p !== null; p = draft.tasks.get(p)?.parentId ?? null) {
    if (p === task.id) {
      return {
        code: "INVALID_PARENT",
        message: "작업을 자기 자신이나 자기 하위 작업 아래로 옮길 수 없습니다.",
        taskId: task.id,
      };
    }
  }
  const problem =
    (parentId === task.parentId ? null : checkParent(draft, parentId)) ??
    checkSortKey(draft, parentId, sortKey, task.id);
  if (problem) return problem;

  const inverse: MoveTaskCommand = {
    type: "MoveTask",
    taskId: task.id,
    parentId: task.parentId,
    sortKey: task.sortKey,
  };
  draft.setParent(task, parentId, sortKey);
  // 묶음이 실패하면 draft 를 버리므로 되돌리지 않아도 된다
  const broken = parentId === task.parentId ? null : checkMovedStructure(draft, task.id);
  if (broken) return broken;
  draft.changed.add(task.id);
  if (task.parentId !== null) draft.changed.add(task.parentId);
  if (parentId !== null) draft.changed.add(parentId);
  draft.dirty = true;
  return [inverse];
}

function moveTask(draft: Draft, c: MoveTaskCommand): GanttCommand[] | GanttError {
  const task = draft.tasks.get(c.taskId);
  if (!task) return taskNotFound(c.taskId);
  return moveTo(draft, task, c.parentId, c.sortKey);
}

function indentTask(draft: Draft, taskId: string): GanttCommand[] | GanttError {
  const task = draft.tasks.get(taskId);
  if (!task) return taskNotFound(taskId);
  const siblings = draft.siblings(task.parentId);
  const at = siblings.findIndex((t) => t.id === taskId);
  const above = siblings[at - 1];
  if (!above) {
    return {
      code: "NO_PREVIOUS_SIBLING",
      message: "바로 위에 같은 수준의 작업이 없어 들여쓸 수 없습니다.",
      taskId,
    };
  }
  const children = draft.siblings(above.id);
  const last = children[children.length - 1];
  if (last && !isValidSortKey(last.sortKey)) {
    return { code: "INVALID_STATE", message: "저장된 작업 순서 값이 올바르지 않습니다.", taskId };
  }
  return moveTo(draft, task, above.id, sortKeyBetween(last?.sortKey ?? null, null));
}

function deleteTask(draft: Draft, taskId: string): GanttCommand[] | GanttError {
  const root = draft.tasks.get(taskId);
  if (!root) return taskNotFound(taskId);

  // 하위 작업까지 — 되살릴 때 상위가 먼저 생기도록 깊이 우선(전위) 순서
  const order: GanttTask[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const t = stack.pop()!;
    order.push(t);
    stack.push(...draft.siblings(t.id).reverse());
  }
  const gone = new Set(order.map((t) => t.id));
  const depIds = new Set<string>();
  for (const t of order) for (const id of draft.taskDeps.get(t.id) ?? []) depIds.add(id);
  const deps = [...depIds].sort().map((id) => draft.deps.get(id)!);

  const inverse: GanttCommand[] = [
    ...order.map((t): CreateTaskCommand => ({
      type: "CreateTask",
      taskId: t.id,
      parentId: t.parentId,
      sortKey: t.sortKey,
      name: t.name,
      mode: t.mode,
      duration: t.duration,
      progress: t.progress,
      manualStart: t.mode === "manual" ? t.manualStart : null,
      ...(t.owner ? { owner: t.owner } : {}),
      ...(t.note ? { note: t.note } : {}),
      ...(t.category ? { category: t.category } : {}),
    })),
    ...deps.map((d): AddDependencyCommand => ({
      type: "AddDependency",
      dependencyId: d.id,
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      dependencyType: d.type,
      lag: d.lag,
    })),
  ];

  for (const d of deps) {
    draft.unlinkDep(d);
    draft.deps.delete(d.id);
    if (!gone.has(d.successorId)) draft.changed.add(d.successorId);
  }
  for (const t of order) {
    draft.tasks.delete(t.id);
    draft.children.delete(t.id);
    draft.taskDeps.delete(t.id);
  }
  draft.children.get(root.parentId ?? ROOT)?.delete(root.id);
  if (root.parentId !== null) draft.changed.add(root.parentId);
  draft.dirty = true;
  return inverse;
}

// ── 의존성 ───────────────────────────────────────────────

function addDependency(draft: Draft, c: AddDependencyCommand): GanttCommand[] | GanttError {
  if (draft.deps.has(c.dependencyId)) {
    return {
      code: "DUPLICATE_DEPENDENCY_ID",
      message: "이미 있는 의존성 id 입니다.",
      dependencyId: c.dependencyId,
    };
  }
  const pred = draft.tasks.get(c.predecessorId);
  if (!pred) return taskNotFound(c.predecessorId);
  const succ = draft.tasks.get(c.successorId);
  if (!succ) return taskNotFound(c.successorId);
  if (pred.id === succ.id) {
    return {
      code: "SELF_DEPENDENCY",
      message: "작업을 자기 자신의 선행 작업으로 둘 수 없습니다.",
      taskId: pred.id,
    };
  }
  // 요약 작업에도 걸 수 있다 — 자기 조상 · 자손과는 안 된다 (DOMAIN.md 4.1, 2026-12-01 수정안)
  for (const [anc, desc] of [
    [pred, succ],
    [succ, pred],
  ] as const) {
    if (isAncestorOf(draft, anc.id, desc.id)) {
      return {
        code: "HIERARCHY_DEPENDENCY",
        message: `${label(anc)}은(는) ${label(desc)}의 상위 작업이라 서로 의존성을 걸 수 없습니다.`,
        taskId: desc.id,
      };
    }
  }
  for (const id of draft.taskDeps.get(pred.id) ?? []) {
    const d = draft.deps.get(id)!;
    if (d.predecessorId === pred.id && d.successorId === succ.id) {
      return {
        code: "DUPLICATE_DEPENDENCY_PAIR",
        message: `${label(pred)} → ${label(succ)} 의존성이 이미 있습니다.`,
        dependencyId: d.id,
      };
    }
  }
  const cycle = findDependencyCycle(
    [...draft.deps.values()],
    { id: c.dependencyId, predecessorId: pred.id, successorId: succ.id },
    [...draft.tasks.values()],
  );
  if (cycle) {
    return {
      code: "DEPENDENCY_CYCLE",
      message: `의존성이 순환합니다: ${cycleNames(draft, cycle.taskIds)}`,
      taskIds: cycle.taskIds,
    };
  }

  const dep: GanttDependency = {
    id: c.dependencyId,
    predecessorId: pred.id,
    successorId: succ.id,
    type: c.dependencyType,
    lag: c.lag,
  };
  draft.deps.set(dep.id, dep);
  draft.linkDep(dep);
  draft.changed.add(succ.id);
  draft.dirty = true;
  return [{ type: "RemoveDependency", dependencyId: dep.id }];
}

function dependencyNotFound(dependencyId: string): GanttError {
  return {
    code: "DEPENDENCY_NOT_FOUND",
    message: "의존성을 찾을 수 없습니다. 새로고침해 주세요.",
    dependencyId,
  };
}

function updateDependency(draft: Draft, c: UpdateDependencyCommand): GanttCommand[] | GanttError {
  const dep = draft.deps.get(c.dependencyId);
  if (!dep) return dependencyNotFound(c.dependencyId);
  const inverse: UpdateDependencyCommand = { type: "UpdateDependency", dependencyId: dep.id };
  const next: GanttDependency = { ...dep };
  if (c.dependencyType !== undefined) {
    inverse.dependencyType = dep.type;
    next.type = c.dependencyType;
  }
  if (c.lag !== undefined) {
    inverse.lag = dep.lag;
    next.lag = c.lag;
  }
  draft.deps.set(dep.id, next);
  draft.changed.add(dep.successorId);
  draft.dirty = true;
  return [inverse];
}

function removeDependency(draft: Draft, dependencyId: string): GanttCommand[] | GanttError {
  const dep = draft.deps.get(dependencyId);
  if (!dep) return dependencyNotFound(dependencyId);
  draft.unlinkDep(dep);
  draft.deps.delete(dep.id);
  draft.changed.add(dep.successorId);
  draft.dirty = true;
  return [
    {
      type: "AddDependency",
      dependencyId: dep.id,
      predecessorId: dep.predecessorId,
      successorId: dep.successorId,
      dependencyType: dep.type,
      lag: dep.lag,
    },
  ];
}
