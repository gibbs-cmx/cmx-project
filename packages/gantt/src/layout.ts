/**
 * 화면 편집 도우미 — 상태를 보고 MoveTask 묶음 · 새 자리(parentId · sortKey)를 만들어 준다. 순수 함수.
 * 새 command 종류는 없다: 화면은 돌려받은 command 를 applyCommands 에 넣고, Undo 는 그 결과의 inverse 로 한다.
 *
 * sortKey 가 255자에 닿아 sortKeyBetween 이 RangeError 를 던지면, 그 형제 묶음의 키를 다시 매기는 MoveTask 를
 * 앞에(prefix) 붙여 돌려준다 — 그래서 이 도우미들은 키 때문에 예외를 던지지 않는다.
 */

import { compareSiblings } from "./rows";
import { sortKeyBetween, sortKeysBetween } from "./sort-key";
import type { GanttCommand, GanttError, GanttState, GanttTask, MoveTaskCommand } from "./types";

type Result<T> = ({ ok: true } & T) | { ok: false; error: GanttError };

function siblingsOf(
  state: Pick<GanttState, "tasks">,
  parentId: string | null,
  exclude: ReadonlySet<string> = new Set(),
): GanttTask[] {
  return state.tasks
    .filter((t) => t.parentId === parentId && !exclude.has(t.id))
    .sort(compareSiblings);
}

/**
 * 형제 묶음의 키를 모두 다시 매기는 MoveTask 묶음 (순서는 그대로). 새 키는 지금 키들과 겹치지 않는 범위에서 고른다
 * (맨 뒤 키보다 크게, 안 되면 맨 앞 키보다 작게) — 하나씩 적용하는 동안 DUPLICATE_SORT_KEY 가 나지 않는다.
 * extraSlots 개의 빈자리를 at 위치(형제 번호, 그 앞에)에 비워 둘 수 있다 — 그 자리의 키를 slotKeys 로 돌려준다.
 */
function rekey(
  parentId: string | null,
  siblings: readonly GanttTask[],
  at = siblings.length,
  extraSlots = 0,
): { commands: MoveTaskCommand[]; slotKeys: string[] } {
  const n = siblings.length + extraSlots;
  const first = siblings[0]?.sortKey ?? null;
  const last = siblings[siblings.length - 1]?.sortKey ?? null;
  let keys: string[];
  try {
    keys = sortKeysBetween(last, null, n);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    keys = sortKeysBetween(null, first, n); // 이것도 안 되면 RangeError — 키 공간이 양쪽 다 다한 경우뿐
  }
  const slotKeys = keys.slice(at, at + extraSlots);
  const rest = [...keys.slice(0, at), ...keys.slice(at + extraSlots)];
  const commands = siblings.map((t, i): MoveTaskCommand => ({
    type: "MoveTask",
    taskId: t.id,
    parentId,
    sortKey: rest[i]!,
  }));
  return { commands, slotKeys };
}

/**
 * parentId 아래 형제(exclude 제외) 중 at 번째 앞에 count 개를 넣을 키. 키가 다했으면 형제 키를 다시 매기는 prefix 와 함께.
 */
function slotsAt(
  state: Pick<GanttState, "tasks">,
  parentId: string | null,
  at: number,
  count: number,
  exclude: ReadonlySet<string> = new Set(),
): { prefix: MoveTaskCommand[]; keys: string[] } {
  const siblings = siblingsOf(state, parentId, exclude);
  try {
    const keys = sortKeysBetween(
      siblings[at - 1]?.sortKey ?? null,
      siblings[at]?.sortKey ?? null,
      count,
    );
    return { prefix: [], keys };
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const r = rekey(parentId, siblings, at, count);
    return { prefix: r.commands, keys: r.slotKeys };
  }
}

function taskNotFound(taskId: string): GanttError {
  return { code: "TASK_NOT_FOUND", message: "작업을 찾을 수 없습니다. 새로고침해 주세요.", taskId };
}

/**
 * 내어쓰기 (DOMAIN 5.1, Q6) — 상위 작업 바로 뒤의 형제가 되고, 그 뒤에 있던 형제들은 내어쓴 작업의 하위로
 * (기존 하위 뒤에 순서대로) 들어간다. 화면 행 순서는 그대로다.
 * 최상위 작업이면 NO_PARENT. 내어쓴 작업에 의존성이 있고 뒤 형제가 있으면 요약 의존성이 된다 (Q2, 2026-12-01 수정안).
 * 그 결과 조상 · 자손 사이 의존성이나 순환이 생기면 적용할 때 HIERARCHY_DEPENDENCY · DEPENDENCY_CYCLE 로 막힌다.
 */
export function outdentCommands(
  state: Pick<GanttState, "tasks">,
  taskId: string,
): Result<{ commands: GanttCommand[] }> {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, error: taskNotFound(taskId) };
  if (task.parentId === null) {
    return {
      ok: false,
      error: { code: "NO_PARENT", message: "최상위 작업은 내어쓸 수 없습니다.", taskId },
    };
  }
  const parent = state.tasks.find((t) => t.id === task.parentId);
  if (!parent) return { ok: false, error: taskNotFound(task.parentId) };

  // 1) 상위의 바로 뒤 — 상위의 형제 묶음에서 상위 다음 자리
  const uncles = siblingsOf(state, parent.parentId);
  const place = slotsAt(state, parent.parentId, uncles.findIndex((t) => t.id === parent.id) + 1, 1);
  const commands: GanttCommand[] = [
    ...place.prefix,
    { type: "MoveTask", taskId, parentId: parent.parentId, sortKey: place.keys[0]! },
  ];

  // 2) 뒤 형제들 → 내어쓴 작업의 기존 하위 뒤에 순서대로
  const siblings = siblingsOf(state, parent.id);
  const following = siblings.slice(siblings.findIndex((t) => t.id === taskId) + 1);
  if (following.length > 0) {
    const children = siblingsOf(state, taskId);
    const tail = slotsAt(state, taskId, children.length, following.length);
    commands.push(
      ...tail.prefix,
      ...following.map((t, i): MoveTaskCommand => ({
        type: "MoveTask",
        taskId: t.id,
        parentId: taskId,
        sortKey: tail.keys[i]!,
      })),
    );
  }
  return { ok: true, commands };
}

/**
 * 어떤 행 바로 아래에 새 작업을 넣을 자리 — 그 행과 같은 상위, 그 행 바로 뒤 형제
 * (그 행이 펼친 요약 작업이어도 첫 하위가 아니라 같은 깊이의 다음 형제다).
 * belowTaskId = null 이면 최상위 맨 뒤. 화면은 `[...prefix, CreateTask{ parentId, sortKey, … }]` 를 적용한다.
 */
export function insertBelowSlot(
  state: Pick<GanttState, "tasks">,
  belowTaskId: string | null,
): Result<{ parentId: string | null; sortKey: string; prefix: GanttCommand[] }> {
  if (belowTaskId === null) {
    const roots = siblingsOf(state, null);
    const s = slotsAt(state, null, roots.length, 1);
    return { ok: true, parentId: null, sortKey: s.keys[0]!, prefix: s.prefix };
  }
  const row = state.tasks.find((t) => t.id === belowTaskId);
  if (!row) return { ok: false, error: taskNotFound(belowTaskId) };
  const siblings = siblingsOf(state, row.parentId);
  const s = slotsAt(state, row.parentId, siblings.findIndex((t) => t.id === row.id) + 1, 1);
  return { ok: true, parentId: row.parentId, sortKey: s.keys[0]!, prefix: s.prefix };
}

/**
 * 형제 키 다시 매기기 — parentId(최상위는 null) 아래 하위들의 sortKey 를 짧은 새 키로 바꾸는 MoveTask 묶음 (순서 그대로).
 * sortKeyBetween 이 RangeError 를 던졌을 때 화면이 쓴다. (이 파일의 다른 도우미는 스스로 붙여 준다)
 */
export function rekeyCommands(
  state: Pick<GanttState, "tasks">,
  parentId: string | null,
): MoveTaskCommand[] {
  return rekey(parentId, siblingsOf(state, parentId)).commands;
}
