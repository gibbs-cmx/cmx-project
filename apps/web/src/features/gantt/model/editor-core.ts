/**
 * 편집 화면의 순수 로직 — 로컬 적용 · 되돌리기 · 서버 응답 맞추기 · 오류 문장 (React · 네트워크 없음).
 * 스토어(store.ts)가 이 함수들을 부른다. 규칙 자체는 @plan/gantt 가 정본이다.
 */
import {
  applyCommands,
  type ComputedState,
  computeState,
  formatPredecessors,
  type GanttCommand,
  type GanttDependency,
  type GanttError,
  type GanttState,
  type GanttTask,
  type PredecessorEntry,
  type MoveTaskCommand,
  recomputeState,
  rekeyCommands,
  sortKeyBetween,
  type TaskRow,
  taskRows,
} from "@plan/gantt";
import { createWorkCalendar } from "@plan/scheduler";

import type { GanttCommandsResult } from "@/shared/api/types";

/** 화면이 그리는 것 — 계산된 상태 + 행 순서 */
export interface EditorView {
  computed: ComputedState;
  rows: TaskRow[];
}

export type LocalApply =
  { ok: true; view: EditorView; inverse: GanttCommand[] } | { ok: false; error: GanttError };

/** 서버가 준 문서(계산값 포함)로 처음 상태를 만든다. violations 는 계산 결과를 쓴다 */
export function initialView(
  state: GanttState,
): { ok: true; view: EditorView } | { ok: false; error: GanttError } {
  const c = computeState(state);
  if (!c.ok) return c;
  return { ok: true, view: toView(c) };
}

function toView(c: ComputedState): EditorView {
  const computed: ComputedState = {
    state: c.state,
    violations: c.violations,
    schedule: c.schedule,
  };
  return { computed, rows: taskRows(computed.state) };
}

/** command 묶음을 화면 상태에 적용하고 증분 계산한다 (낙관적 UI) */
export function applyLocal(view: EditorView, commands: readonly GanttCommand[]): LocalApply {
  const applied = applyCommands(view.computed.state, commands);
  if (!applied.ok) return applied;
  const c = recomputeState(view.computed, applied.state, applied.changedTaskIds);
  if (!c.ok) return c;
  return { ok: true, view: toView(c), inverse: applied.inverse };
}

// ── 되돌리기 ────────────────────────────────────────────────────────────

/** 사용자 조작 하나 = 한 항목. forward 로 다시 하고 inverse 로 되돌린다 */
export interface HistoryEntry {
  forward: GanttCommand[];
  inverse: GanttCommand[];
}

/** 되돌리기 스택 상한 — 오래된 것부터 버린다 */
export const HISTORY_LIMIT = 200;

export function pushHistory(stack: readonly HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const next = [...stack, entry];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

// ── 저장 큐 ─────────────────────────────────────────────────────────────

/** 한 번에 보내는 command 상한 — 서버 DTO 상한(500)과 같다 */
export const SEND_LIMIT = 500;

/**
 * 한 번에 보내는 command 들의 JSON 크기 상한(바이트) — 서버 JSON 본문 상한(Nest 기본 100KB)보다 작게.
 * 긴 이름을 여러 줄 붙여 넣으면 500개가 안 되어도 100KB 를 넘는다
 */
export const SEND_BYTES = 90_000;

const utf8 = new TextEncoder();

/** 보낼 큐에서 이번에 보낼 묶음을 떼어 낸다 — 개수 · 크기 상한 안에서 (하나는 늘 보낸다) */
export function takeBatch(pending: readonly GanttCommand[]): {
  batch: GanttCommand[];
  rest: GanttCommand[];
} {
  let n = 0;
  let bytes = 0;
  for (; n < pending.length && n < SEND_LIMIT; n++) {
    const b = utf8.encode(JSON.stringify(pending[n])).length + 1;
    if (n > 0 && bytes + b > SEND_BYTES) break;
    bytes += b;
  }
  return { batch: pending.slice(0, n), rest: pending.slice(n) };
}

// ── 서버 응답 맞추기 ────────────────────────────────────────────────────

function sameTask(a: GanttTask, b: GanttTask): boolean {
  return (
    a.parentId === b.parentId &&
    a.sortKey === b.sortKey &&
    a.name === b.name &&
    a.mode === b.mode &&
    a.duration === b.duration &&
    a.progress === b.progress &&
    a.manualStart === b.manualStart &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    a.calcDuration === b.calcDuration &&
    a.calcProgress === b.calcProgress
  );
}

function sameDependency(a: GanttDependency, b: GanttDependency): boolean {
  return (
    a.predecessorId === b.predecessorId &&
    a.successorId === b.successorId &&
    a.type === b.type &&
    a.lag === b.lag
  );
}

/** 서버가 아는 상태에 응답(바뀐 것 · 지운 것)을 덮는다. 그대로인 행은 같은 객체를 쓴다 */
export function patchState(base: GanttState, r: GanttCommandsResult): GanttState {
  const tasks = new Map(base.tasks.map((t) => [t.id, t]));
  for (const id of r.removedTaskIds) tasks.delete(id);
  for (const t of r.tasks) tasks.set(t.id, t);
  const deps = new Map(base.dependencies.map((d) => [d.id, d]));
  for (const id of r.removedDependencyIds) deps.delete(id);
  for (const d of r.dependencies) deps.set(d.id, d);
  return { ...base, tasks: [...tasks.values()], dependencies: [...deps.values()] };
}

/** 화면 상태가 서버 상태와 같은가 (작업 · 의존성 값 전부) */
function sameContent(local: GanttState, server: GanttState): boolean {
  if (local.tasks.length !== server.tasks.length) return false;
  if (local.dependencies.length !== server.dependencies.length) return false;
  const tasks = new Map(local.tasks.map((t) => [t.id, t]));
  for (const t of server.tasks) {
    const l = tasks.get(t.id);
    if (!l || (l !== t && !sameTask(l, t))) return false;
  }
  const deps = new Map(local.dependencies.map((d) => [d.id, d]));
  for (const d of server.dependencies) {
    const l = deps.get(d.id);
    if (!l || (l !== d && !sameDependency(l, d))) return false;
  }
  return true;
}

export type Reconciled =
  | {
      ok: true;
      /** 서버가 아는 상태 (새 version 기준) */
      confirmed: GanttState;
      view: EditorView;
      /** 서버 값이 화면과 달라 서버 값으로 바꿨는가 */
      corrected: boolean;
    }
  | { ok: false; error: GanttError };

/**
 * 저장 성공 응답으로 화면을 맞춘다 (서버 결과가 정답).
 * - 아직 안 보낸 command(pending)가 없고 화면이 서버와 같으면 화면 상태를 그대로 쓴다 (다시 계산하지 않는다)
 * - 다르면 서버 상태에서 다시 계산하고, pending 을 그 위에 다시 적용한다
 */
export function reconcile(
  view: EditorView,
  confirmedBefore: GanttState,
  result: GanttCommandsResult,
  pending: readonly GanttCommand[],
): Reconciled {
  const confirmed = patchState(confirmedBefore, result);
  if (pending.length === 0 && sameContent(view.computed.state, confirmed)) {
    const computed = { ...view.computed, violations: result.violations };
    return {
      ok: true,
      confirmed: view.computed.state,
      view: { computed, rows: view.rows },
      corrected: false,
    };
  }
  const base = computeState(confirmed);
  if (!base.ok) return base;
  if (pending.length === 0) return { ok: true, confirmed, view: toView(base), corrected: true };
  const again = applyLocal(toView(base), pending);
  if (!again.ok) return again;
  return {
    ok: true,
    confirmed,
    view: again.view,
    corrected: !sameContent(view.computed.state, again.view.computed.state),
  };
}

// ── 그리기 도우미 ───────────────────────────────────────────────────────

/** 작업 id → 선행 작업 칸 글자 (한 번에 — 행마다 의존성 전체를 훑지 않게) */
export function predecessorTexts(state: GanttState, rows: readonly TaskRow[]): Map<string, string> {
  const rowOf = new Map(rows.map((r) => [r.taskId, r.row]));
  const entries = new Map<string, PredecessorEntry[]>();
  for (const d of state.dependencies) {
    const row = rowOf.get(d.predecessorId);
    if (row === undefined) continue;
    const list = entries.get(d.successorId);
    const e = { row, type: d.type, lag: d.lag };
    if (list) list.push(e);
    else entries.set(d.successorId, [e]);
  }
  const out = new Map<string, string>();
  for (const [id, list] of entries)
    out.set(id, formatPredecessors(list.sort((a, b) => a.row - b.row)));
  return out;
}

/** 접힌 작업의 하위를 뺀 화면 행 (행 번호는 그대로 — 접힌 행도 센다) */
export function visibleRows(rows: readonly TaskRow[], collapsed: ReadonlySet<string>): TaskRow[] {
  if (collapsed.size === 0) return rows.slice();
  const out: TaskRow[] = [];
  let hideDeeperThan = Infinity;
  for (const r of rows) {
    if (r.depth > hideDeeperThan) continue;
    hideDeeperThan = Infinity;
    out.push(r);
    if (r.isSummary && collapsed.has(r.taskId)) hideDeeperThan = r.depth;
  }
  return out;
}

/** 그 작업의 하위 작업 수 (손자까지) */
export function descendantCount(rows: readonly TaskRow[], taskId: string): number {
  const i = rows.findIndex((r) => r.taskId === taskId);
  if (i < 0) return 0;
  let n = 0;
  for (let j = i + 1; j < rows.length && rows[j]!.depth > rows[i]!.depth; j++) n++;
  return n;
}

/**
 * 사용자에게 보일 오류 문장 — 도메인 문장의 "이름 없는 작업"은 알아볼 수 없으니 행 번호로 바꾼다.
 * 순환(taskIds)은 "3행 → 5행 → 3행"
 */
/** 오류 문장에 쓰는 값 — 서버 400 본문도 같은 모양이다 (code 는 문자열 그대로) */
export interface ErrorLike {
  code: string;
  message: string;
  taskId?: string;
  taskIds?: string[];
}

export function describeError(error: ErrorLike, rows: readonly TaskRow[]): string {
  const rowOf = new Map(rows.map((r) => [r.taskId, r.row]));
  const at = (id: string) => {
    const row = rowOf.get(id);
    return row === undefined ? "?행" : `${row}행`;
  };
  if (error.code === "DEPENDENCY_CYCLE" && error.taskIds && error.taskIds.length > 0) {
    const path = [...error.taskIds, error.taskIds[0]!].map(at).join(" → ");
    return `의존성이 순환합니다: ${path}`;
  }
  if (error.taskId && error.message.includes("이름 없는 작업"))
    return error.message.replaceAll("이름 없는 작업", `${at(error.taskId)} 작업`);
  return error.message;
}

// ── 새 행 자리 · 날짜 ───────────────────────────────────────────────────

/**
 * 펼친 요약 작업의 첫 하위 자리 — 화면에서 바로 아래에 새 행을 열 때 (#15).
 * 첫 하위보다 앞 키가 다했으면(RangeError) 형제 키를 다시 매기는 MoveTask 를 앞에 붙인다
 */
export function firstChildSlot(
  view: EditorView,
  parentId: string,
): { parentId: string; sortKey: string; prefix: MoveTaskCommand[] } | null {
  const i = view.rows.findIndex((r) => r.taskId === parentId);
  const first = view.rows[i + 1];
  if (i < 0 || !first || first.depth !== view.rows[i]!.depth + 1) return null;
  const state = view.computed.state;
  const firstKey = state.tasks.find((t) => t.id === first.taskId)!.sortKey;
  try {
    return { parentId, sortKey: sortKeyBetween(null, firstKey), prefix: [] };
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const prefix = rekeyCommands(state, parentId);
    const rekeyed = prefix.find((c) => c.taskId === first.taskId)?.sortKey ?? firstKey;
    return { parentId, sortKey: sortKeyBetween(null, rekeyed), prefix };
  }
}

/** 그 날짜를 근무일로 맞춘 값 (비근무일이면 그 뒤 첫 근무일) — 수동 시작일 비교용 (#19) */
export function toWorkingDay(
  state: Pick<GanttState, "startDate" | "holidays">,
  date: string,
): string {
  const cal = createWorkCalendar(state.startDate, state.holidays);
  if (!cal.ok) return date;
  return cal.calendar.toDate(cal.calendar.toIndex(date));
}
