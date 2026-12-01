/** 화면 행 순서와 WBS 번호 — 저장하지 않고 그릴 때 계산한다 (DOMAIN.md 5.1장) */

import type { GanttTask } from "./types";

/** 화면 한 행 */
export interface TaskRow {
  taskId: string;
  /** 화면 행 번호 (1부터, 접힌 행도 센다) — 선행 작업 표기에 쓴다 */
  row: number;
  /** 최상위 = 0 */
  depth: number;
  /** "1", "1.2", "1.2.3" */
  wbs: string;
  isSummary: boolean;
}

/** 형제 순서 — sortKey 순, 같으면 id 순 (문자열 코드 단위 비교) */
export function compareSiblings(
  a: Pick<GanttTask, "id" | "sortKey">,
  b: Pick<GanttTask, "id" | "sortKey">,
): number {
  if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 행 순서(깊이 우선, 형제는 sortKey 순)와 WBS 번호.
 * 상위를 따라 최상위에 닿지 않는 작업(없는 상위 · 상위 순환 — 깨진 데이터)은 빠진다.
 */
export function taskRows(state: { tasks: readonly GanttTask[] }): TaskRow[] {
  const children = new Map<string | null, GanttTask[]>();
  for (const t of state.tasks) {
    const list = children.get(t.parentId);
    if (list) list.push(t);
    else children.set(t.parentId, [t]);
  }
  for (const list of children.values()) list.sort(compareSiblings);

  const rows: TaskRow[] = [];
  // 반복 깊이 우선 — 스택에 (작업, 깊이, WBS) 를 거꾸로 넣는다
  const stack: { task: GanttTask; depth: number; wbs: string }[] = [];
  const pushChildren = (parentId: string | null, depth: number, prefix: string): void => {
    const list = children.get(parentId) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      stack.push({ task: list[i]!, depth, wbs: prefix + String(i + 1) });
    }
  };
  pushChildren(null, 0, "");
  while (stack.length > 0) {
    const { task, depth, wbs } = stack.pop()!;
    const isSummary = children.has(task.id);
    rows.push({ taskId: task.id, row: rows.length + 1, depth, wbs, isSummary });
    if (isSummary) pushChildren(task.id, depth + 1, wbs + ".");
  }
  return rows;
}
