/**
 * 아래로 채우기 (Ctrl+D, UX 개선 P1-7) — 순수 함수. Excel 처럼 고른 범위의 맨 위 값을 아래 행에 넣는다.
 * 채우는 열: 기간 · 시작 · 담당 · 구분 · 진척 (이름 · 종료 · 선행은 채우지 않는다).
 * - 요약 작업에는 기간 · 시작 · 진척을 넣지 않는다(롤업). 담당 · 구분은 넣는다(요약에도 적는 값, DOMAIN 3장)
 * - 맨 위가 요약 작업이면 보이는 값(롤업 기간 · 진척)을 내린다. 빈 값(담당 · 구분 없음)도 그대로 채운다(지운다)
 * - 시작은 날짜를 넣는다 — 자동 작업은 수동이 된다(Q1). 이미 같은 날짜인 행은 건너뛴다
 * 행 번호로 여러 행을 고른 때(rowFillDownCommands)는 Excel 처럼 채울 수 있는 열 전부를, 요약 행은 빼고 채운다.
 * 묶음 하나로 store.run 에 넣어 실행 취소 한 번에 되돌아간다.
 */
import type { GanttCommand, GanttTask } from "@plan/gantt";

import type { ColumnKey } from "./keymap";

export const FILL_COLUMNS: readonly ColumnKey[] = [
  "duration",
  "start",
  "owner",
  "category",
  "progress",
];

export function fillDownCommands(input: {
  tasks: ReadonlyMap<string, GanttTask>;
  summaries: ReadonlySet<string>;
  /** 범위의 작업 행 — 화면 순서대로 (맨 위가 원본) */
  keys: readonly string[];
  cols: readonly ColumnKey[];
}): { commands: GanttCommand[] } {
  const { tasks, summaries, keys, cols } = input;
  const commands: GanttCommand[] = [];
  const src = keys.length > 0 ? tasks.get(keys[0]!) : undefined;
  if (!src || keys.length < 2) return { commands };
  const srcSummary = summaries.has(src.id);
  for (const col of cols) {
    if (!FILL_COLUMNS.includes(col)) continue;
    for (const key of keys.slice(1)) {
      const t = tasks.get(key);
      if (!t) continue;
      const summary = summaries.has(key);
      switch (col) {
        case "owner": {
          const v = src.owner ?? null;
          if (v !== (t.owner ?? null)) commands.push({ type: "UpdateTask", taskId: key, owner: v });
          break;
        }
        case "category": {
          const v = src.category ?? null;
          if (v !== (t.category ?? null))
            commands.push({ type: "UpdateTask", taskId: key, category: v });
          break;
        }
        case "duration": {
          const v = srcSummary ? src.calcDuration : src.duration;
          if (!summary && v !== t.duration)
            commands.push({ type: "UpdateTask", taskId: key, duration: v });
          break;
        }
        case "progress": {
          const v = srcSummary ? src.calcProgress : src.progress;
          if (!summary && v !== t.progress)
            commands.push({ type: "UpdateTask", taskId: key, progress: v });
          break;
        }
        case "start": {
          const v = src.startDate;
          const same = t.mode === "manual" ? t.manualStart === v : t.startDate === v;
          if (!summary && !same) commands.push({ type: "UpdateTask", taskId: key, startDate: v });
          break;
        }
      }
    }
  }
  return { commands };
}

/** 행 선택 채우기 — 요약 행을 빼고(원본도 맨 위 세부 작업) 채울 수 있는 열 전부 */
export function rowFillDownCommands(input: {
  tasks: ReadonlyMap<string, GanttTask>;
  summaries: ReadonlySet<string>;
  /** 고른 행 — 화면 순서대로 */
  keys: readonly string[];
}): { commands: GanttCommand[] } {
  const { tasks, summaries, keys } = input;
  return fillDownCommands({
    tasks,
    summaries,
    keys: keys.filter((k) => !summaries.has(k)),
    cols: FILL_COLUMNS,
  });
}
