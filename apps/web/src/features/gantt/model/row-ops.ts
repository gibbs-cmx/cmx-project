/**
 * 여러 행 조작 → command 묶음 — 순수 함수 (React · 네트워크 없음).
 * 들여쓰기 · 내어쓰기 · 삭제 · 순서대로 연결 · 옮기기(끌어 놓기 · Alt+Shift+↑/↓).
 * 새 command 종류는 없다 — 돌려준 묶음을 스토어가 한 번에 적용하므로 실행 취소도 한 번이다.
 * 규칙(요약 작업 의존성 · 순환 · 의존성 걸린 작업 아래로 넣기)은 적용할 때 @plan/gantt 가 막는다.
 */
import {
  applyCommands,
  type GanttCommand,
  type GanttError,
  type GanttState,
  type GanttTask,
  insertBelowSlot,
  type MoveTaskCommand,
  outdentCommands,
  rekeyCommands,
  sortKeyBetween,
  sortKeysBetween,
  type TaskRow,
} from "@plan/gantt";

type Result<T> = ({ ok: true } & T) | { ok: false; error: GanttError };

/** 형제 순서 — sortKey 순, 같으면 id 순 (@plan/gantt rows.ts 와 같다) */
function compareSiblings(a: GanttTask, b: GanttTask): number {
  if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function childrenOf(state: Pick<GanttState, "tasks">, parentId: string | null): GanttTask[] {
  return state.tasks.filter((t) => t.parentId === parentId).sort(compareSiblings);
}

/** 들여쓰기 — 위에서부터 차례로 (앞 행이 들어간 요약 작업 밑으로 뒤 행이 이어 들어간다) */
export function indentRowsCommands(ids: readonly string[]): GanttCommand[] {
  return ids.map((taskId) => ({ type: "IndentTask", taskId }));
}

/**
 * 내어쓰기 — 위에서부터 차례로. 앞 행을 내어쓴 뒤의 상태로 다음 행의 command 를 만든다
 * (뒤 형제가 내어쓴 작업의 하위로 들어가는 규칙 — DOMAIN 5.1)
 */
export function outdentRowsCommands(
  state: GanttState,
  ids: readonly string[],
): Result<{ commands: GanttCommand[] }> {
  let working = state;
  const commands: GanttCommand[] = [];
  for (const id of ids) {
    const r = outdentCommands(working, id);
    if (!r.ok) return r;
    const applied = applyCommands(working, r.commands);
    if (!applied.ok) return applied;
    working = applied.state;
    commands.push(...r.commands);
  }
  return { ok: true, commands };
}

export function deleteRowsCommands(ids: readonly string[]): GanttCommand[] {
  return ids.map((taskId) => ({ type: "DeleteTask", taskId }));
}

/**
 * 순서대로 연결 — 고른 리프 작업을 행 순서대로 FS(lag 0) 사슬로 잇는다. 요약 작업은 건너뛴다(의존성을 걸 수 없다).
 * 이미 같은 방향으로 이어진 쌍은 그대로 둔다. 이을 쌍이 없으면 빈 묶음
 */
export function linkRowsCommands(
  state: Pick<GanttState, "dependencies">,
  rows: readonly TaskRow[],
  ids: ReadonlySet<string>,
  makeId: () => string,
): { commands: GanttCommand[]; leaves: number; skippedSummaries: number } {
  const picked = rows.filter((r) => ids.has(r.taskId));
  const leaves = picked.filter((r) => !r.isSummary).map((r) => r.taskId);
  const existing = new Set(state.dependencies.map((d) => `${d.predecessorId}>${d.successorId}`));
  const commands: GanttCommand[] = [];
  for (let i = 1; i < leaves.length; i++) {
    const pred = leaves[i - 1]!;
    const succ = leaves[i]!;
    if (existing.has(`${pred}>${succ}`)) continue;
    commands.push({
      type: "AddDependency",
      dependencyId: makeId(),
      predecessorId: pred,
      successorId: succ,
      dependencyType: "FS",
      lag: 0,
    });
  }
  return { commands, leaves: leaves.length, skippedSummaries: picked.length - leaves.length };
}

/**
 * 옮기기 — ids(행 순서, 상위가 함께 골라지지 않은 것만)를 parentId 아래 beforeId 앞(null = 맨 뒤)에 이어서 둔다.
 * 하위는 따라간다. 자리가 그대로면 빈 묶음. 키가 다했거나 옮기는 작업의 지금 키와 겹치면 그 형제 키를 모두 다시 매긴다
 */
export function moveRowsCommands(
  state: Pick<GanttState, "tasks">,
  ids: readonly string[],
  parentId: string | null,
  beforeId: string | null,
): MoveTaskCommand[] {
  const moving = new Set(ids);
  const all = childrenOf(state, parentId);
  const rest = all.filter((t) => !moving.has(t.id));
  const at = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
  if (at < 0) return [];
  const order = [...rest.slice(0, at).map((t) => t.id), ...ids, ...rest.slice(at).map((t) => t.id)];
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  const unchanged =
    ids.every((id) => byId.get(id)?.parentId === parentId) &&
    order.length === all.length &&
    order.every((id, i) => id === all[i]!.id);
  if (unchanged) return [];

  const move = (taskId: string, sortKey: string): MoveTaskCommand => ({
    type: "MoveTask",
    taskId,
    parentId,
    sortKey,
  });
  const currentKeys = new Set(all.map((t) => t.sortKey));
  try {
    const keys = sortKeysBetween(
      rest[at - 1]?.sortKey ?? null,
      rest[at]?.sortKey ?? null,
      ids.length,
    );
    // 옮기는 작업이 같은 형제 안에 있으면 그 지금 키와 겹칠 수 있다 — 겹치면 다시 매긴다
    const clash = keys.some((k, i) => currentKeys.has(k) && byId.get(ids[i]!)?.sortKey !== k);
    if (!clash) return ids.map((id, i) => move(id, keys[i]!));
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  // 다시 매기기 — 지금 키들보다 모두 크게(안 되면 모두 작게) 새 키를 골라 하나씩 적용해도 겹치지 않게
  const sorted = [...currentKeys].sort();
  let keys: string[];
  try {
    keys = sortKeysBetween(sorted[sorted.length - 1] ?? null, null, order.length);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    keys = sortKeysBetween(null, sorted[0] ?? null, order.length);
  }
  return order.map((id, i) => move(id, keys[i]!));
}

/**
 * 한 칸 위 · 아래로 (Alt+Shift+↑/↓) — 고른 작업들이 같은 상위 아래에 있어야 한다.
 * 위로 = 가장 위 작업의 바로 위 형제 앞으로, 아래로 = 가장 아래 작업의 바로 아래 형제 뒤로. 더 갈 곳이 없으면 빈 묶음
 */
export function moveRowsStepCommands(
  state: Pick<GanttState, "tasks">,
  ids: readonly string[],
  delta: -1 | 1,
): Result<{ commands: MoveTaskCommand[] }> {
  if (ids.length === 0) return { ok: true, commands: [] };
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  const parentId = byId.get(ids[0]!)?.parentId ?? null;
  if (ids.some((id) => (byId.get(id)?.parentId ?? null) !== parentId)) {
    return {
      ok: false,
      error: {
        code: "INVALID_COMMAND",
        message: "같은 단계(같은 상위 작업 아래)의 행만 함께 옮길 수 있어요.",
      },
    };
  }
  const moving = new Set(ids);
  const all = childrenOf(state, parentId);
  const positions = ids.map((id) => all.findIndex((t) => t.id === id));
  if (delta < 0) {
    const first = Math.min(...positions);
    let k = first - 1;
    while (k >= 0 && moving.has(all[k]!.id)) k--;
    if (k < 0) return { ok: true, commands: [] };
    return { ok: true, commands: moveRowsCommands(state, ids, parentId, all[k]!.id) };
  }
  const last = Math.max(...positions);
  let k = last + 1;
  while (k < all.length && moving.has(all[k]!.id)) k++;
  if (k >= all.length) return { ok: true, commands: [] };
  // 아래 형제 뒤 = 그다음의 옮기지 않는 형제 앞 (없으면 맨 뒤)
  let n = k + 1;
  while (n < all.length && moving.has(all[n]!.id)) n++;
  return {
    ok: true,
    commands: moveRowsCommands(state, ids, parentId, n < all.length ? all[n]!.id : null),
  };
}

// ── 끌어 놓을 자리 ──────────────────────────────────────────────────────

/** 놓을 자리 — parentId 아래 beforeId 앞(null = 맨 뒤), 깊이 depth */
export interface DropTarget {
  parentId: string | null;
  beforeId: string | null;
  depth: number;
  /** 놓을 자리 위 행(옮기는 행 제외) — 안내 문장용. 맨 위면 null */
  aboveId: string | null;
}

/** 놓을 수 있는 깊이 범위 — 사이 gap(화면 작업 줄 기준 0..n)에서. 옮기는 행과 그 하위는 없는 것으로 본다 */
export function dropDepthRange(
  rows: readonly TaskRow[],
  movingSubtree: ReadonlySet<string>,
  gap: number,
): {
  min: number;
  max: number;
  above: TaskRow | null;
  below: TaskRow | null;
  rest: TaskRow[];
  at: number;
} {
  const rest: TaskRow[] = [];
  let at = 0;
  rows.forEach((r, i) => {
    if (movingSubtree.has(r.taskId)) return;
    if (i < gap) at++;
    rest.push(r);
  });
  const above = rest[at - 1] ?? null;
  const below = rest[at] ?? null;
  const min = below ? below.depth : 0;
  // 위 행의 하위가 바로 아래에 펼쳐져 있으면 그 첫 하위 자리까지, 아니면 위 행과 같은 깊이까지 (리프를 요약 작업으로 만들지 않는다)
  const max = above ? (below && below.depth > above.depth ? below.depth : above.depth) : 0;
  return { min, max: Math.max(min, max), above, below, rest, at };
}

/**
 * 화면 작업 줄(rows, 접힌 하위 제외)의 gap 번째 사이에 depth 깊이로 놓을 자리.
 * 깊이는 놓을 수 있는 범위로 맞춘다. 옮길 수 없는 자리(옮기는 행 자신의 안)는 생기지 않는다 — 그 행들을 뺀 줄로 계산한다
 */
export function dropTarget(
  rows: readonly TaskRow[],
  movingSubtree: ReadonlySet<string>,
  gap: number,
  wantDepth: number,
): DropTarget {
  const { min, max, above, below, rest, at } = dropDepthRange(rows, movingSubtree, gap);
  const depth = Math.min(max, Math.max(min, Math.round(wantDepth)));
  // 상위 = 위 행에서 거슬러 올라가 처음 만나는 depth − 1 깊이의 행
  let parentId: string | null = null;
  if (depth > 0) {
    for (let k = at - 1; k >= 0; k--) {
      if (rest[k]!.depth === depth - 1) {
        parentId = rest[k]!.taskId;
        break;
      }
    }
  }
  const beforeId = below && below.depth === depth ? below.taskId : null;
  return { parentId, beforeId, depth, aboveId: above?.taskId ?? null };
}

// ── 도구 막대 · 우클릭 메뉴 (UX 개선 2차, P0-6) ─────────────────────────────

/**
 * 어떤 행 바로 위에 새 작업을 넣을 자리 — 그 행과 같은 상위, 그 행 바로 앞 형제(앞 형제의 하위 덩어리 뒤).
 * 화면은 `[...prefix, CreateTask{ parentId, sortKey }]` 를 적용한다
 */
export function insertAboveSlot(
  state: Pick<GanttState, "tasks">,
  taskId: string,
): Result<{ parentId: string | null; sortKey: string; prefix: GanttCommand[] }> {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) {
    return {
      ok: false,
      error: {
        code: "TASK_NOT_FOUND",
        message: "작업을 찾을 수 없습니다. 새로고침해 주세요.",
        taskId,
      },
    };
  }
  const siblings = childrenOf(state, task.parentId);
  const prev = siblings[siblings.findIndex((t) => t.id === taskId) - 1];
  // 앞 형제가 있으면 "그 형제 바로 아래"와 같은 자리
  if (prev) return insertBelowSlot(state, prev.id);
  try {
    return {
      ok: true,
      parentId: task.parentId,
      sortKey: sortKeyBetween(null, task.sortKey),
      prefix: [],
    };
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const prefix = rekeyCommands(state, task.parentId);
    const rekeyed = prefix.find((c) => c.taskId === taskId)?.sortKey ?? task.sortKey;
    return { ok: true, parentId: task.parentId, sortKey: sortKeyBetween(null, rekeyed), prefix };
  }
}

/**
 * 연결 끊기 — 여러 행이면 고른 작업끼리 걸린 의존성, 한 행이면 그 작업에 걸린 의존성 모두 (MS Project 와 같다)
 */
export function unlinkRowsCommands(
  state: Pick<GanttState, "dependencies">,
  ids: readonly string[],
): GanttCommand[] {
  const set = new Set(ids);
  const hit =
    set.size === 1
      ? (a: string, b: string) => set.has(a) || set.has(b)
      : (a: string, b: string) => set.has(a) && set.has(b);
  return state.dependencies
    .filter((d) => hit(d.predecessorId, d.successorId))
    .map((d) => ({ type: "RemoveDependency", dependencyId: d.id }));
}

/** 고른 리프 작업 (화면 순서) */
function leavesOf(
  state: Pick<GanttState, "tasks">,
  rows: readonly TaskRow[],
  ids: readonly string[],
): GanttTask[] {
  const set = new Set(ids);
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  return rows.filter((r) => set.has(r.taskId) && !r.isSummary).map((r) => byId.get(r.taskId)!);
}

/** 마일스톤으로 (기간 0) — 고른 리프 작업 가운데 기간이 0 이 아닌 것 */
export function milestoneCommands(
  state: Pick<GanttState, "tasks">,
  rows: readonly TaskRow[],
  ids: readonly string[],
): GanttCommand[] {
  return leavesOf(state, rows, ids)
    .filter((t) => t.duration !== 0)
    .map((t) => ({ type: "UpdateTask", taskId: t.id, duration: 0 }));
}

/** 자동 일정으로 되돌리기 — 고른 리프 작업 가운데 수동인 것 */
export function autoCommands(
  state: Pick<GanttState, "tasks">,
  rows: readonly TaskRow[],
  ids: readonly string[],
): GanttCommand[] {
  return leavesOf(state, rows, ids)
    .filter((t) => t.mode === "manual")
    .map((t) => ({ type: "UpdateTask", taskId: t.id, mode: "auto" }));
}
