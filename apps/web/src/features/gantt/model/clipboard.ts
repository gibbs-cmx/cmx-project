/**
 * 복사 · 붙여넣기 — 탭으로 나뉜 글자(TSV, Excel 과 같은 형식) ↔ 칸. 순수 함수 (React · DOM 없음).
 * 값 해석은 칸 입력과 같은 규칙(cell-input.ts · 선행 작업 표기)을 쓴다. 못 읽은 칸은 건너뛰고 수를 센다.
 *
 * 열은 그리드 순서 그대로(CLIP_COLUMNS = COLUMNS) — 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 구분 · 진척.
 * Excel 의 [이름 · 기간 · 시작] 표를 이름 칸에 붙이면 그대로 맞는다. 종료일은 붙여도 건너뛴다(오류 아님) —
 * 기간 · 시작과 함께 오면 어느 쪽을 따를지 모호해서다(칸 입력에서는 종료일 → 기간, DOMAIN 3장).
 */
import {
  applyCommands,
  type CreateTaskCommand,
  type GanttCommand,
  type GanttError,
  type GanttState,
  type GanttTask,
  isStorableText,
  predecessorCommands,
  sortKeysBetween,
  taskRows,
  type UpdateTaskCommand,
} from "@plan/gantt";

import {
  parseCategory,
  parseDuration,
  parseOwner,
  parseProgress,
  parseStartDate,
} from "./cell-input";
import { COLUMNS, type ColumnKey } from "./keymap";

/** 복사 · 붙여넣기 열 순서 — 그리드 열과 같다 */
export const CLIP_COLUMNS = COLUMNS;
export type ClipColumn = ColumnKey;

/** 그리드 열 → 붙여넣기 시작 열 번호 */
export function clipColumnIndex(col: ColumnKey): number {
  return CLIP_COLUMNS.indexOf(col);
}

const NAME_MAX = 200;

// ── TSV ─────────────────────────────────────────────────────────────────

/**
 * TSV → 칸. Excel 처럼 따옴표로 감싼 칸(안에 탭 · 줄바꿈 · "" 가 든 것)을 푼다.
 * 줄바꿈은 \r\n · \n · \r 모두. 맨 끝의 빈 줄은 버린다
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let quoted = false;
  let atCellStart = true;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && atCellStart) {
      quoted = true;
      atCellStart = false;
      i++;
      continue;
    }
    if (ch === "\t") {
      row.push(cell);
      cell = "";
      atCellStart = true;
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      atCellStart = true;
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += ch;
    atCellStart = false;
    i++;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c === "")) rows.pop();
  return rows;
}

/** 칸 → TSV. 탭 · 줄바꿈 · 따옴표가 든 칸은 따옴표로 감싼다 (Excel 이 읽는 형식) */
export function formatTsv(cells: readonly (readonly string[])[]): string {
  const quote = (c: string) => (/[\t\n\r"]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c);
  return cells.map((row) => row.map(quote).join("\t")).join("\n");
}

// ── 복사 ────────────────────────────────────────────────────────────────

/** 복사할 때 칸 값 — 다시 붙여 넣을 수 있는 글자 (기간 · 진척률은 숫자, 날짜는 YYYY-MM-DD) */
export function clipValue(
  task: GanttTask,
  isSummary: boolean,
  col: ClipColumn,
  predText: string,
): string {
  switch (col) {
    case "name":
      return task.name;
    case "duration":
      return String(isSummary ? task.calcDuration : task.duration);
    case "start":
      return task.startDate;
    case "end":
      return task.endDate;
    case "progress":
      return String(isSummary ? task.calcProgress : task.progress);
    case "pred":
      // 요약 작업에도 선행이 있다 (요약 의존성, DOMAIN 4.1 2026-12-01)
      return predText;
    case "owner":
      return task.owner ?? "";
    case "category":
      return task.category ?? "";
  }
}

// ── 붙여넣기 ────────────────────────────────────────────────────────────

/** 행이 모자랄 때 새 작업을 넣을 자리 — parentId 아래 index 번째 형제 앞 */
export interface InsertAt {
  parentId: string | null;
  index: number;
}

export interface PasteInput {
  /** 계산된 상태 */
  state: GanttState;
  /** 덮어쓸 기존 작업 — 붙여넣기 시작 행부터 화면 순서대로 (요약 작업 포함) */
  targets: readonly string[];
  /** 요약 작업 id (이름만 고칠 수 있다) */
  summaries: ReadonlySet<string>;
  /** 모자란 행을 새로 만들 자리 */
  insertAt: InsertAt;
  /** 붙여넣기 시작 열 (CLIP_COLUMNS 번호) */
  startCol: number;
  cells: readonly (readonly string[])[];
  makeId: () => string;
  /**
   * 그리드에서 복사한 것을 다시 붙일 때 — 자동 작업의 시작일이던 칸("행,열")은 건너뛴다
   * (붙이면 수동 일정으로 바뀌기 때문). Excel 에서 온 글자면 비어 있다
   */
  autoStartCells?: ReadonlySet<string>;
}

export type PasteResult =
  | {
      ok: true;
      commands: GanttCommand[];
      /** 값을 넣은 행 수 (새 작업 포함) */
      rows: number;
      /** 새로 만든 작업 id — 화면 순서대로 */
      createdIds: string[];
      /** 읽지 못해 건너뛴 칸 수 */
      skipped: number;
    }
  | { ok: false; error: GanttError };

type CellValues = {
  name?: string;
  duration?: number;
  progress?: number;
  startDate?: string;
  owner?: string;
  category?: string;
};

/**
 * 붙여넣기 → command 묶음. 기존 행은 UpdateTask 하나로(바뀐 값만), 모자란 행은 CreateTask 로(값을 함께).
 * 선행 작업은 모든 행이 생긴 뒤 화면 행 번호로 해석한다. 하나라도 규칙에 걸리면 그 칸만 건너뛴다
 */
export function pasteCommands(input: PasteInput): PasteResult {
  const { state, targets, summaries, cells, startCol, makeId } = input;
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  let skipped = 0;

  const created: string[] = [];
  const values: (CellValues & { taskId: string | null; pred?: string })[] = [];

  cells.forEach((line, r) => {
    const target = r < targets.length ? targets[r]! : null;
    const summary = target !== null && summaries.has(target);
    const v: CellValues & { taskId: string | null; pred?: string } = { taskId: target };
    line.forEach((raw, c) => {
      const col = CLIP_COLUMNS[startCol + c];
      const text = raw.trim();
      if (!col || col === "end") return; // 열이 없거나 계산값 — 건너뛰되 오류로 세지 않는다
      if (col === "name") {
        // 이름은 앞뒤 공백까지 그대로, 줄바꿈은 공백으로. 빈 칸은 기존 이름을 지우지 않는다
        const name = raw.replace(/[\r\n]+/g, " ");
        if (name.trim() === "") return;
        if (name.length > NAME_MAX || !isStorableText(name)) skipped++;
        else v.name = name;
        return;
      }
      if (text === "") return;
      if (col === "owner") {
        // 담당은 요약 작업에도 (이름처럼). 빈 칸은 지우지 않는다
        const p = parseOwner(text);
        if (p.ok && p.value !== null) v.owner = p.value;
        else skipped++;
        return;
      }
      if (col === "category") {
        // 구분도 담당처럼 요약 작업에도
        const p = parseCategory(text);
        if (p.ok && p.value !== null) v.category = p.value;
        else skipped++;
        return;
      }
      if (col === "pred") {
        // 선행도 요약 작업에 걸 수 있다 (요약 의존성) — 해석은 모든 행이 생긴 뒤
        v.pred = text;
        return;
      }
      if (summary) {
        skipped++; // 요약 작업의 값은 하위에서 계산된다
        return;
      }
      if (col === "duration") {
        const p = parseDuration(text);
        if (p.ok) v.duration = p.value;
        else skipped++;
      } else if (col === "progress") {
        const p = parseProgress(text);
        if (p.ok) v.progress = p.value;
        else skipped++;
      } else if (col === "start") {
        if (input.autoStartCells?.has(`${r},${c}`)) return;
        const p = parseStartDate(text, state.startDate);
        if (p.ok) v.startDate = p.value;
        else skipped++;
      }
    });
    values.push(v);
  });

  // 1) 새 작업 — 빈 줄은 만들지 않는다
  const extra = values.filter((v) => v.taskId === null);
  const want = extra.filter(
    (v) =>
      v.name !== undefined ||
      v.duration !== undefined ||
      v.progress !== undefined ||
      v.startDate !== undefined ||
      v.owner !== undefined ||
      v.category !== undefined ||
      v.pred !== undefined,
  );
  const commands: GanttCommand[] = [];
  if (want.length > 0) {
    const slot = slotKeys(state, input.insertAt, want.length);
    commands.push(...slot.prefix);
    want.forEach((v, i) => {
      const taskId = makeId();
      v.taskId = taskId;
      created.push(taskId);
      const c: CreateTaskCommand = {
        type: "CreateTask",
        taskId,
        parentId: input.insertAt.parentId,
        sortKey: slot.keys[i]!,
        name: v.name ?? "",
      };
      if (v.duration !== undefined) c.duration = v.duration;
      if (v.progress !== undefined) c.progress = v.progress;
      if (v.owner !== undefined) c.owner = v.owner;
      if (v.category !== undefined) c.category = v.category;
      if (v.startDate !== undefined) {
        c.mode = "manual";
        c.manualStart = v.startDate;
      }
      commands.push(c);
    });
  }

  // 2) 기존 작업 — 바뀐 값만 한 command 로
  const createdSet = new Set(created);
  for (const v of values) {
    if (v.taskId === null || createdSet.has(v.taskId)) continue;
    const t = byId.get(v.taskId);
    if (!t) continue;
    const u: UpdateTaskCommand = { type: "UpdateTask", taskId: t.id };
    if (v.name !== undefined && v.name !== t.name) u.name = v.name;
    if (v.duration !== undefined && v.duration !== t.duration) u.duration = v.duration;
    if (v.progress !== undefined && v.progress !== t.progress) u.progress = v.progress;
    if (v.owner !== undefined && v.owner !== t.owner) u.owner = v.owner;
    if (v.category !== undefined && v.category !== t.category) u.category = v.category;
    // 시작일은 같은 날짜여도 넣는다 — 자동 작업이면 수동이 된다 (칸 입력과 같다, Q1)
    if (v.startDate !== undefined && !(t.mode === "manual" && t.manualStart === v.startDate))
      u.startDate = v.startDate;
    if (Object.keys(u).length > 2) commands.push(u);
  }

  const applied = applyCommands(state, commands);
  if (!applied.ok) return applied;

  // 3) 선행 작업 — 모든 행이 생긴 뒤의 행 번호로. 한꺼번에 안 되면 칸마다 따로 (걸리는 칸만 건너뛴다)
  const preds = values.filter((v): v is typeof v & { taskId: string; pred: string } =>
    Boolean(v.taskId && v.pred !== undefined),
  );
  if (preds.length > 0) {
    const rows = taskRows(applied.state);
    const perCell: GanttCommand[][] = [];
    for (const v of preds) {
      const r = predecessorCommands(applied.state, rows, v.taskId, v.pred, makeId);
      if (!r.ok) skipped++;
      else if (r.commands.length > 0) perCell.push(r.commands);
    }
    const all = perCell.flat();
    if (applyCommands(applied.state, all).ok) {
      commands.push(...all);
    } else {
      let working = applied.state;
      for (const cmds of perCell) {
        const r = applyCommands(working, cmds);
        if (!r.ok) {
          skipped++;
          continue;
        }
        working = r.state;
        commands.push(...cmds);
      }
    }
  }

  return { ok: true, commands, rows: values.length, createdIds: created, skipped };
}

/** parentId 아래 index 번째 앞에 count 개를 넣을 키 — 키가 다했으면 형제 키를 다시 매기는 MoveTask 를 앞에 */
function slotKeys(
  state: Pick<GanttState, "tasks">,
  at: InsertAt,
  count: number,
): { prefix: GanttCommand[]; keys: string[] } {
  const siblings = state.tasks
    .filter((t) => t.parentId === at.parentId)
    .sort((a, b) =>
      a.sortKey !== b.sortKey ? (a.sortKey < b.sortKey ? -1 : 1) : a.id < b.id ? -1 : 1,
    );
  try {
    return {
      prefix: [],
      keys: sortKeysBetween(
        siblings[at.index - 1]?.sortKey ?? null,
        siblings[at.index]?.sortKey ?? null,
        count,
      ),
    };
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  // 다시 매기기 — 지금 키보다 모두 큰 새 키로 형제 + 빈자리를 함께
  const last = siblings.reduce<string | null>(
    (m, t) => (m === null || t.sortKey > m ? t.sortKey : m),
    null,
  );
  const keys = sortKeysBetween(last, null, siblings.length + count);
  const slot = keys.slice(at.index, at.index + count);
  const rest = [...keys.slice(0, at.index), ...keys.slice(at.index + count)];
  return {
    prefix: siblings.map((t, i) => ({
      type: "MoveTask",
      taskId: t.id,
      parentId: at.parentId,
      sortKey: rest[i]!,
    })),
    keys: slot,
  };
}
