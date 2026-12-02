"use client";

/**
 * Gantt 편집 상태 — Zustand 스토어 하나.
 * 계산된 상태 · 선택 칸 · 편집 중 값 · 접힘 · 되돌리기 스택 · 보낼 command 큐 · 서버 version.
 * 조작 → command → applyLocal(적용 + 증분 계산) → 바로 그림 → 큐 → 짧게 모아 POST …/commands.
 * 순수 로직은 editor-core.ts · cell-input.ts · keymap.ts 에 있다.
 */
import {
  type GanttCommand,
  type GanttError,
  type GanttState,
  type GanttTask,
  insertBelowSlot,
  outdentCommands,
  predecessorCommands,
  type TaskRow,
} from "@plan/gantt";
import { create } from "zustand";

import { api } from "@/shared/api/api";
import { todayKst } from "@/shared/lib/date";
import { ApiError } from "@/shared/api/http";
import type { GanttPlanDocument, GanttPlanHeader } from "@/shared/api/types";

import {
  durationForEnd,
  parseCategory,
  parseDateInput,
  parseDuration,
  parseNote,
  parseOwner,
  parseProgress,
} from "./cell-input";
import {
  CLIP_COLUMNS,
  type ClipColumn,
  clipColumnIndex,
  clipValue,
  formatTsv,
  type InsertAt,
  parseTsv,
  pasteCommands,
} from "./clipboard";
import {
  applyLocal,
  describeError,
  type EditorView,
  type ErrorLike,
  type HistoryEntry,
  initialView,
  predecessorTexts,
  pushHistory,
  firstChildSlot,
  reconcile,
  takeBatch,
  toWorkingDay,
  visibleRows,
} from "./editor-core";
import {
  clampColumnWidth,
  type ColumnWidths,
  DEFAULT_COLUMN_WIDTHS,
  parseColumnWidths,
} from "./column-widths";
import { fillDownCommands, FILL_COLUMNS, rowFillDownCommands } from "./fill";
import {
  EMPTY_FILTER,
  type FilterSnapshot,
  filterMatches,
  filterVisible,
  isFilterActive,
  searchMatches,
  stepMatch,
  type TaskFilter,
} from "./find-filter";
import { COLUMNS, type ColumnKey } from "./keymap";
import { lateInfo } from "./lateness";
import {
  autoCommands,
  deleteRowsCommands,
  type DropTarget,
  indentRowsCommands,
  insertAboveSlot,
  linkRowsCommands,
  milestoneCommands,
  moveRowsCommands,
  moveRowsStepCommands,
  outdentRowsCommands,
  unlinkRowsCommands,
} from "./row-ops";
import {
  cellRange,
  keysBetween,
  type RowSelect,
  selectedKeys,
  topLevelIds,
  withDescendants,
} from "./selection";
import { unscheduledInfo } from "./unscheduled";

/** 맨 아래 빈 입력 행 */
export const NEW_ROW = "__new__";
/** 이름 칸 Enter 뒤 바로 아래에 여는 새 행 (이름을 넣어야 작업이 생긴다) */
export const DRAFT_ROW = "__draft__";

/** 화면 한 줄 */
export type DisplayRow = (
  | { kind: "task"; key: string; row: TaskRow }
  | { kind: "draft"; key: typeof DRAFT_ROW; depth: number }
  | { kind: "new"; key: typeof NEW_ROW }
) & {
  /** aria-rowindex — 머리글 = 1, 접힌 행까지 센 전체 기준 */
  ariaIndex: number;
};

export interface CellRef {
  key: string;
  col: ColumnKey;
}

export interface Editing extends CellRef {
  value: string;
}

export type SaveStatus = "idle" | "saving" | "saved" | "failed" | "conflict";

export interface Notice {
  id: number;
  message: string;
  /** reload = [최신 내용 불러오기] 버튼을 달고 닫힐 때까지 남는다, undo = [실행 취소] 버튼 */
  action?: "reload" | "undo";
}

/** 저장 모으기 — 마지막 조작 뒤 이만큼 조용하면 보낸다 */
const SAVE_DEBOUNCE_MS = 400;

interface GanttEditorState {
  planId: number | null;
  plan: GanttPlanHeader | null;
  canEdit: boolean;
  view: EditorView | null;
  /** 작업 id → 선행 작업 칸 글자 (view 가 바뀔 때 함께) */
  predText: Map<string, string>;
  /** 작업 id → 작업 */
  taskById: Map<string, GanttTask>;
  /** 마일스톤(기간 0 인 리프)이 하나라도 있는가 — 없으면 마일스톤 레인을 그리지 않는다 (2026-12-01) */
  hasMilestones: boolean;
  /** 공휴일 날짜 → 이름 (타임라인 음영 · 머리글 툴팁) */
  holidayNames: Map<string, string>;
  /** 서버가 아는 상태 (version 기준) */
  confirmed: GanttState | null;
  version: number;
  pending: GanttCommand[];
  inflight: GanttCommand[] | null;
  saveStatus: SaveStatus;
  savedAt: number | null;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  selection: CellRef | null;
  /** Shift 칸 범위의 시작 칸 — 범위 = rangeAnchor ~ selection 사각형 */
  rangeAnchor: CellRef | null;
  /** 행 번호 클릭 · Ctrl+클릭으로 고른 행 */
  rowSelect: RowSelect | null;
  editing: Editing | null;
  /** 바로 아래 새 행 — 이 작업 아래에 연다 */
  draftAfter: string | null;
  /** true = 펼친 요약 작업의 첫 하위로, false = 같은 깊이의 다음 형제(하위 덩어리 뒤) (#15) */
  draftAsChild: boolean;
  /** 편집 중이 아닐 때 Esc 를 눌렀다 — 다음 Tab/Shift+Tab 은 그리드 밖으로 (B2) */
  tabLeavesGrid: boolean;
  /** Tab 으로 옆으로 가기 시작한 칸 — Enter 확정 뒤 다음 줄의 이 열로 돌아온다 (Excel, P0-2) */
  tabOrigin: CellRef | null;
  /** 단축키 패널 (?) */
  helpOpen: boolean;
  /** 우클릭 메뉴 — 화면 좌표. 키보드로 열면 지금 칸 아래 */
  contextMenu: { x: number; y: number } | null;
  /** 비고 편집 상자를 연 작업 (2026-12-01) */
  noteEditor: { taskId: string } | null;
  /** 날짜 칸 달력으로 초점을 옮기라는 요청 (Alt+↓) — "작업 id:열". 달력이 받으면 지운다 (달력이 아직 안 그려졌어도 놓치지 않게) */
  pickerFocus: string | null;
  /** "차트에서 막대 보기" 요청 — 늘 때마다 고른 막대로 차트를 옮긴다 */
  revealRequest: number;
  cellError: (CellRef & { message: string }) | null;
  collapsed: Set<string>;
  /** 마일스톤만 보기 — 마일스톤과 그것을 품은 요약 작업만 (간트 재디자인). 키보드 이동도 보이는 줄만 */
  milestonesOnly: boolean;
  /** 필터 조건 (P1-2) — 브라우저 탭 메모리에만, 다른 일정을 열면 해제 */
  filter: TaskFilter;
  /** 필터를 건 순간의 결과 — 보이는 줄은 이것으로 거른다 (find-filter.ts). 필터가 없으면 null */
  filterSnap: FilterSnapshot | null;
  /** 찾기 (Ctrl+F) — index = 맞는 행 가운데 지금 행 (없으면 −1) */
  find: { open: boolean; query: string; index: number };
  /** 임계 경로 보기 (P1-5, 기본 꺼짐) — 화면에서 계산만 */
  showCritical: boolean;
  /** 표 열 너비 (사용자 전체 하나 — localStorage, column-widths.ts) */
  colWidths: ColumnWidths;
  notice: Notice | null;
  loadError: string | null;

  load: (doc: GanttPlanDocument) => void;
  reload: () => Promise<void>;
  /** extend = Shift+클릭 — 지금 칸에서 이 칸까지 범위 */
  select: (cell: CellRef, opts?: { extend?: boolean }) => void;
  /** 행 번호 클릭 — only = 그 행만, range = Shift (시작 행부터), toggle = Ctrl/⌘ (낱개로 넣고 빼기) */
  selectRow: (key: string, how: "only" | "range" | "toggle") => void;
  /** Shift+방향키 — 범위 · 행 선택 넓히기 */
  extend: (rows: number, cols: number) => void;
  move: (rows: number, cols: number) => void;
  moveEdge: (to: "first" | "last") => void;
  startEdit: (value?: string) => void;
  setEditValue: (value: string) => void;
  cancelEdit: () => void;
  commitEdit: (then: "enter" | "down" | "up" | "none") => void;
  /** Tab / Shift+Tab — 확정 후 옆 칸(고칠 수 없는 칸은 건너뜀, 줄 끝이면 다음 줄 첫 칸) */
  tab: (dir: 1 | -1) => void;
  /** 작업 넣기 — 지금 행 위 · 아래 (고른 것이 없으면 맨 아래). 이름 없는 작업을 만들고 이름 칸 편집으로 */
  insertTask: (where: "above" | "below", opts?: { milestone?: boolean }) => void;
  /** 자동 일정으로 되돌리기 — 고른 행(없으면 지금 행)의 수동 리프 작업 */
  resetToAuto: (ids?: string[]) => void;
  /** 마일스톤으로 (기간 0) — 고른 행의 리프 작업 */
  milestoneRows: () => void;
  /** 연결 끊기 — 고른 행끼리(한 행이면 그 행에 걸린 것 모두) */
  unlinkRows: () => void;
  setHelpOpen: (open: boolean) => void;
  openContextMenu: (at: { x: number; y: number }) => void;
  closeContextMenu: () => void;
  /** 지금 칸의 작업(행 선택이면 첫 행) 비고 편집 상자 — 편집 권한이 있을 때만 */
  openNoteEditor: () => void;
  closeNoteEditor: () => void;
  /** 비고 저장 — 비면 지운다. 해석 오류면 그 문장(상자는 열어 둔다), 저장했거나 그대로면 null */
  saveNote: (taskId: string, text: string) => string | null;
  focusPicker: () => void;
  clearPickerFocus: () => void;
  revealSelected: () => void;
  clearCell: () => void;
  indent: () => void;
  outdent: () => void;
  deleteRow: (taskId: string) => void;
  /** 고른 행(ids 를 주면 그 행들)을 하위까지 지우고 [실행 취소] 알림 — 묻지 않는다 */
  deleteRows: (ids?: string[]) => void;
  /** 고른 리프 작업을 행 순서대로 FS 로 잇는다 */
  linkRows: () => void;
  /** 고른 행을 한 칸 위 · 아래로 (Alt+Shift+↑/↓) */
  moveRows: (delta: -1 | 1) => void;
  /** 끌어 놓기 — ids 를 target 자리로 */
  dropRows: (ids: string[], target: DropTarget) => void;
  /** 고른 칸 · 행 → 클립보드 글자(TSV). 복사할 것이 없으면 null */
  copyText: () => string | null;
  /** 클립보드 글자(TSV)를 지금 칸부터 붙인다 */
  paste: (text: string) => void;
  undo: () => void;
  redo: () => void;
  toggleCollapse: (taskId: string) => void;
  setCollapsed: (taskId: string, collapsed: boolean) => void;
  setMilestonesOnly: (on: boolean) => void;
  /** 필터 걸기 · 바꾸기 — 지금 문서로 다시 거른다. 빈 조건이면 해제 */
  setFilter: (filter: TaskFilter) => void;
  clearFilter: () => void;
  openFind: () => void;
  closeFind: () => void;
  /** 찾는 글자 — 바꾸면 첫 맞는 행으로 */
  setFindQuery: (query: string) => void;
  /** 다음(1) · 이전(−1) 맞는 행으로 — 접힌 상위는 편다 */
  findStep: (dir: 1 | -1) => void;
  setShowCritical: (on: boolean) => void;
  /** Ctrl+D — 고른 칸 범위의 맨 위 값을 아래로. 행 선택이면 채울 수 있는 열 전부(요약 행 빼고) (fill.ts) */
  fillDown: () => void;
  /** 열 너비 — 최소 · 최대로 잘라 저장. 열람 전용에서도 된다(데이터가 아니다) */
  setColWidth: (col: ColumnKey, width: number) => void;
  resetColWidths: () => void;
  /** 브라우저에 저장된 열 너비 읽기 (화면이 처음 그려질 때) */
  restoreColWidths: () => void;
  /** 레인에서 마일스톤으로 — 접힌 상위를 펴고 그 행들을 고른다 (첫 행이 지금 칸) */
  revealRows: (ids: readonly string[]) => void;
  /** [날짜 지정] — 접힌 상위 · 마일스톤만 보기를 풀고 그 작업의 시작 칸을 편집으로 연다 (달력이 뜬다) */
  pickStartDate: (taskId: string) => void;
  flush: () => Promise<void>;
  retry: () => void;
  renamePlan: (name: string) => Promise<void>;
  /** 타임라인 드래그 등 바깥에서 만든 command 묶음을 한 조작으로 적용한다 (Undo 1번에 되돌아감). 실패하면 오류 */
  commit: (commands: GanttCommand[]) => GanttError | null;
  showNotice: (message: string, action?: "reload" | "undo") => void;
  dismissNotice: () => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** 마지막으로 그리드에서 복사한 것 — 같은 글자를 다시 붙이면 자동 작업의 시작일 칸을 건너뛴다 */
let lastCopy: { text: string; autoStartCells: Set<string> } | null = null;
let noticeSeq = 0;
/** 지금 보내는 묶음이 나간 뒤에 한 편집 수 — 400 으로 함께 사라질 때 알린다 (#30) */
let editsDuringFlight = 0;

const newId = () => crypto.randomUUID();

/** 열 너비 저장 키 — 사용자 전체 하나 */
const COL_WIDTHS_KEY = "cmx-gantt-col-widths-v1";

function saveColWidths(widths: ColumnWidths) {
  try {
    localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(widths));
  } catch {
    // 저장소를 못 쓰면 이번 화면에서만
  }
}

function derived(view: EditorView) {
  return {
    view,
    predText: predecessorTexts(view.computed.state, view.rows),
    taskById: new Map(view.computed.state.tasks.map((t) => [t.id, t])),
    hasMilestones: hasMilestoneRow(view),
  };
}

/** 기간 0 인 리프가 있는가 */
function hasMilestoneRow(view: EditorView): boolean {
  const summary = new Set<string>();
  for (const r of view.rows) if (r.isSummary) summary.add(r.taskId);
  return view.computed.state.tasks.some((t) => t.duration === 0 && !summary.has(t.id));
}

/** 줄을 거르는 상태 — 마일스톤만 보기 · 필터 (없으면 모두) */
type RowFilter = { milestonesOnly?: boolean; filterSnap?: FilterSnapshot | null };

/** 필터로 보이는 작업 — 같은 문서 · 같은 필터면 다시 세지 않는다 (displayRows 는 키마다 여러 번 불린다) */
let visibleCache: { view: EditorView; snap: FilterSnapshot; ids: Set<string> } | null = null;
function filterVisibleIds(view: EditorView, snap: FilterSnapshot): Set<string> {
  if (visibleCache && visibleCache.view === view && visibleCache.snap === snap)
    return visibleCache.ids;
  const ids = filterVisible(view.computed.state.tasks, snap);
  visibleCache = { view, snap, ids };
  return ids;
}

/** 마일스톤만 보기 — 마일스톤(기간 0 인 리프)과 그것을 품은 요약 작업만, 순서 그대로 */
function milestoneRowsOnly(view: EditorView, rows: readonly TaskRow[]): TaskRow[] {
  const byId = new Map(view.computed.state.tasks.map((t) => [t.id, t]));
  const keep = new Set<string>();
  for (const r of view.rows) {
    const t = byId.get(r.taskId);
    if (!t || r.isSummary || t.duration !== 0) continue;
    for (
      let id: string | null = t.id;
      id !== null && !keep.has(id);
      id = byId.get(id)?.parentId ?? null
    )
      keep.add(id);
  }
  return rows.filter((r) => keep.has(r.taskId));
}

/** 화면 줄 — 접힘 반영(+ 마일스톤만 보기) + 바로 아래 새 행 + 맨 아래 빈 입력 행(편집 권한이 있을 때) */
export function displayRows(
  s: Pick<GanttEditorState, "view" | "collapsed" | "draftAfter" | "draftAsChild" | "canEdit"> &
    RowFilter,
): DisplayRow[] {
  if (!s.view) return [];
  const all = s.view.rows;
  const open = visibleRows(all, s.collapsed);
  const shown = s.milestonesOnly ? milestoneRowsOnly(s.view, open) : open;
  const keep = s.filterSnap ? filterVisibleIds(s.view, s.filterSnap) : null;
  const rows = keep ? shown.filter((r) => keep.has(r.taskId)) : shown;
  // 새 행이 들어갈 자리 — 전체 행 기준 "이 행 번호 뒤"
  let draftAfterRow: number | null = null;
  let draftDepth = 0;
  if (s.draftAfter !== null) {
    const i = all.findIndex((r) => r.taskId === s.draftAfter);
    if (i >= 0) {
      const asChild = s.draftAsChild && all[i]!.isSummary;
      let end = i;
      if (!asChild) while (end + 1 < all.length && all[end + 1]!.depth > all[i]!.depth) end++;
      draftAfterRow = all[end]!.row;
      draftDepth = all[i]!.depth + (asChild ? 1 : 0);
    }
  }
  const out: DisplayRow[] = [];
  for (const row of rows) {
    if (draftAfterRow !== null && row.row > draftAfterRow && !out.some((o) => o.kind === "draft"))
      out.push({ kind: "draft", key: DRAFT_ROW, depth: draftDepth, ariaIndex: draftAfterRow + 2 });
    out.push({
      kind: "task",
      key: row.taskId,
      row,
      ariaIndex: row.row + 1 + (draftAfterRow !== null && row.row > draftAfterRow ? 1 : 0),
    });
  }
  const hasDraft = draftAfterRow !== null;
  if (hasDraft && !out.some((o) => o.kind === "draft"))
    out.push({ kind: "draft", key: DRAFT_ROW, depth: draftDepth, ariaIndex: draftAfterRow! + 2 });
  if (s.canEdit)
    out.push({ kind: "new", key: NEW_ROW, ariaIndex: all.length + 2 + (hasDraft ? 1 : 0) });
  return out;
}

/** aria-rowcount — 머리글 + 전체 작업(접힌 행 포함) + 새 행 + 빈 입력 행 */
export function ariaRowCount(
  s: Pick<GanttEditorState, "view" | "collapsed" | "draftAfter" | "draftAsChild" | "canEdit"> &
    RowFilter,
): number {
  const items = displayRows(s);
  const tasks = s.view?.rows.length ?? 0;
  return 1 + tasks + items.filter((r) => r.kind !== "task").length;
}

/**
 * 그 칸을 고칠 수 있는가 — 요약 작업은 이름 · 담당 · 구분 · 선행만(나머지는 롤업, 선행은 요약 의존성), 빈 행은 이름만.
 * 리프 작업의 종료일은 고칠 수 있다 — 기간으로 바꿔 저장 (DOMAIN 3장)
 */
export function isEditableCell(
  s: Pick<GanttEditorState, "canEdit" | "view">,
  cell: CellRef,
): boolean {
  if (!s.canEdit) return false;
  if (cell.key === NEW_ROW || cell.key === DRAFT_ROW) return cell.col === "name";
  if (cell.col === "name" || cell.col === "owner" || cell.col === "category" || cell.col === "pred")
    return true;
  const row = s.view?.rows.find((r) => r.taskId === cell.key);
  return !!row && !row.isSummary;
}

/** 행 단위 조작의 대상 — 화면 순서대로 작업 id (selection.ts selectedKeys) */
export function selectedTaskIds(
  s: Pick<
    GanttEditorState,
    | "view"
    | "collapsed"
    | "draftAfter"
    | "draftAsChild"
    | "canEdit"
    | "selection"
    | "rangeAnchor"
    | "rowSelect"
  > &
    RowFilter,
): string[] {
  return selectedKeys(displayRows(s), s.selection, s.rangeAnchor, s.rowSelect);
}

/** 찾기에 맞는 작업 id — 행 순서대로. 필터 · 마일스톤만 보기로 숨은 작업은 빼고, 접힌 작업은 넣는다 */
export function findMatches(
  s: Pick<GanttEditorState, "view" | "find" | "milestonesOnly" | "filterSnap">,
): string[] {
  if (!s.view || !s.find.query.trim()) return [];
  let visible: Set<string> | null = s.filterSnap ? filterVisibleIds(s.view, s.filterSnap) : null;
  if (s.milestonesOnly) {
    const ms = new Set(milestoneRowsOnly(s.view, s.view.rows).map((r) => r.taskId));
    visible = visible ? new Set([...visible].filter((id) => ms.has(id))) : ms;
  }
  return searchMatches(s.view.rows, s.view.computed.state.tasks, s.find.query, visible);
}

/** 필터를 건 순간의 결과 (오늘 KST 기준 — 지연 · 진척 미입력 · 기간) */
function snapshotOf(view: EditorView, filter: TaskFilter): FilterSnapshot {
  const state = view.computed.state;
  const today = todayKst();
  const unscheduled = unscheduledInfo(state, view.rows).leaves;
  const late = lateInfo(state, view.rows, unscheduled, today);
  return {
    matched: filterMatches(
      { tasks: state.tasks, rows: view.rows, unscheduled, late, today },
      filter,
    ),
    known: new Set(state.tasks.map((t) => t.id)),
  };
}

/** 편집을 시작할 때 칸에 들어갈 글자 */
function rawValue(s: GanttEditorState, cell: CellRef): string {
  const t = s.taskById.get(cell.key);
  if (!t) return "";
  switch (cell.col) {
    case "name":
      return t.name;
    case "duration":
      return String(t.duration);
    case "start":
      return t.startDate;
    case "end":
      return t.endDate;
    case "progress":
      return String(t.progress);
    case "pred":
      return s.predText.get(t.id) ?? "";
    case "owner":
      return t.owner ?? "";
    case "category":
      return t.category ?? "";
  }
}

/** 날짜 칸 입력 해석의 기준 — 일정 시작일 · 공휴일 · 칸의 지금 값("+N" 의 기준) */
function dateContext(s: Pick<GanttEditorState, "view">, current: string | null) {
  const state = s.view!.computed.state;
  return { planStartDate: state.startDate, holidays: state.holidays, current };
}

export const useGanttEditor = create<GanttEditorState>()((set, get) => {
  /** 오류 → 사용자 문장 (행 번호로) */
  const describe = (error: ErrorLike) => describeError(error, get().view?.rows ?? []);

  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().flush(), SAVE_DEBOUNCE_MS);
  };

  /** 화면에 적용 + 되돌리기 스택 + 저장 큐. 실패하면 오류를 돌려준다 */
  const run = (commands: GanttCommand[]): GanttError | null => {
    const s = get();
    if (!s.view || !s.canEdit || commands.length === 0) return null;
    const r = applyLocal(s.view, commands);
    if (!r.ok) return r.error;
    set({
      ...derived(r.view),
      undoStack: pushHistory(s.undoStack, { forward: commands, inverse: r.inverse }),
      redoStack: [],
      pending: [...s.pending, ...commands],
      cellError: null,
      // [실행 취소] 알림은 다른 편집을 하면 닫는다 — 눌렀을 때 엉뚱한 편집이 되돌려지지 않게
      notice: s.notice?.action === "undo" ? null : s.notice,
    });
    if (s.inflight) editsDuringFlight++;
    // 마일스톤만 보기에서 보통 작업을 만들면 모두 보기로 — 만든 작업이 바로 숨지 않게
    if (
      s.milestonesOnly &&
      commands.some((c) => c.type === "CreateTask" && (c.duration ?? 1) !== 0)
    ) {
      set({ milestonesOnly: false });
      notify("모든 작업 보기로 돌아왔어요 — 새 작업이 보이게");
    }
    fixSelection();
    scheduleSave();
    return null;
  };

  /** 선택한 작업이 사라졌으면 가까운 줄로 */
  const fixSelection = () => {
    const s = get();
    if (s.rowSelect) {
      const rows = new Set([...s.rowSelect.rows].filter((k) => s.taskById.has(k)));
      if (rows.size !== s.rowSelect.rows.size)
        set({ rowSelect: rows.size > 0 ? { rows, anchor: s.rowSelect.anchor } : null });
    }
    if (!s.selection) return;
    const rows = displayRows(s);
    if (rows.some((r) => r.key === s.selection!.key)) return;
    const first = rows[0];
    set({ selection: first ? { key: first.key, col: s.selection.col } : null, editing: null });
  };

  const notify = (message: string, action?: "reload" | "undo") =>
    set({ notice: { id: ++noticeSeq, message, action } });

  /** 지금 줄에서 위아래로 */
  const moveFrom = (key: string, col: ColumnKey, delta: number) => {
    const rows = displayRows(get());
    const i = rows.findIndex((r) => r.key === key);
    const next = rows[Math.min(rows.length - 1, Math.max(0, (i < 0 ? 0 : i) + delta))];
    if (next) set({ selection: { key: next.key, col } });
  };

  /**
   * 새 작업 만들기 — below = 이 작업 바로 아래(같은 깊이), null = 최상위 맨 뒤.
   * asChild = below(펼친 요약 작업)의 첫 하위로 (#15)
   */
  const createBelow = (below: string | null, name: string, asChild = false): string | null => {
    const s = get();
    if (!s.view) return null;
    const childSlot = asChild && below !== null ? firstChildSlot(s.view, below) : null;
    const sibling = childSlot ? null : insertBelowSlot(s.view.computed.state, below);
    if (sibling && !sibling.ok) {
      notify(describe(sibling.error));
      return null;
    }
    const slot = childSlot ?? sibling;
    if (!slot) return null;
    const taskId = newId();
    const error = run([
      ...slot.prefix,
      { type: "CreateTask", taskId, parentId: slot.parentId, sortKey: slot.sortKey, name },
    ]);
    if (error) {
      notify(describe(error));
      return null;
    }
    return taskId;
  };

  /** 값 칸 확정 → command. 해석 오류면 칸 오류 */
  const commitValue = (task: GanttTask, col: ColumnKey, value: string): boolean => {
    const s = get();
    const fail = (message: string) => {
      set({ cellError: { key: task.id, col, message } });
      return false;
    };
    let commands: GanttCommand[] = [];
    switch (col) {
      case "name":
        if (value !== task.name) commands = [{ type: "UpdateTask", taskId: task.id, name: value }];
        break;
      case "duration": {
        const r = parseDuration(value);
        if (!r.ok) return fail(r.message);
        if (r.value !== task.duration)
          commands = [{ type: "UpdateTask", taskId: task.id, duration: r.value }];
        break;
      }
      case "progress": {
        const r = parseProgress(value);
        if (!r.ok) return fail(r.message);
        if (r.value !== task.progress)
          commands = [{ type: "UpdateTask", taskId: task.id, progress: r.value }];
        break;
      }
      case "start": {
        const r = parseDateInput(value, dateContext(s, task.startDate));
        if (!r.ok) return fail(r.message);
        // 같은 날짜를 다시 넣어도 자동 작업이면 수동으로 바뀐다 (Q1). 수동 작업은 근무일로 맞춘 값이
        // 지금 값과 같으면 건너뛴다 — 주말 · 공휴일을 다시 넣어도 command 가 나가지 않게 (#19)
        const same =
          task.mode === "manual" &&
          toWorkingDay(s.view!.computed.state, r.value) === task.manualStart;
        if (!same) commands = [{ type: "UpdateTask", taskId: task.id, startDate: r.value }];
        break;
      }
      case "end": {
        // 종료일 → 기간 (DOMAIN 3장). 마일스톤에 시작일과 같은 날이면 그대로
        const d = parseDateInput(value, dateContext(s, task.endDate));
        if (!d.ok) return fail(d.message);
        if (task.duration === 0 && d.value === task.startDate) break;
        const r = durationForEnd(task.startDate, d.value, dateContext(s, null));
        if (!r.ok) return fail(r.message);
        if (r.value !== task.duration)
          commands = [{ type: "UpdateTask", taskId: task.id, duration: r.value }];
        break;
      }
      case "pred": {
        const r = predecessorCommands(s.view!.computed.state, s.view!.rows, task.id, value, newId);
        if (!r.ok) return fail(r.error.message);
        commands = r.commands;
        break;
      }
      case "owner": {
        const r = parseOwner(value);
        if (!r.ok) return fail(r.message);
        if (r.value !== (task.owner ?? null))
          commands = [{ type: "UpdateTask", taskId: task.id, owner: r.value }];
        break;
      }
      case "category": {
        const r = parseCategory(value);
        if (!r.ok) return fail(r.message);
        if (r.value !== (task.category ?? null))
          commands = [{ type: "UpdateTask", taskId: task.id, category: r.value }];
        break;
      }
    }
    const error = run(commands);
    if (error) return fail(describe(error));
    return true;
  };

  /** 서버 문서로 처음부터 (접힘 · 선택은 남길 수 있는 만큼 남긴다) */
  const loadDoc = (doc: GanttPlanDocument) => {
    clearTimeout(saveTimer);
    editsDuringFlight = 0;
    const state: GanttState = {
      startDate: doc.plan.startDate,
      holidays: doc.holidays.map((h) => h.date),
      tasks: doc.tasks,
      dependencies: doc.dependencies,
    };
    const init = initialView(state);
    if (!init.ok) {
      set({ loadError: init.error.message, view: null });
      return;
    }
    const prev = get();
    const same = prev.planId === doc.plan.id;
    const ids = new Set(doc.tasks.map((t) => t.id));
    set({
      planId: doc.plan.id,
      plan: doc.plan,
      holidayNames: new Map(doc.holidays.map((h) => [h.date, h.name])),
      canEdit: doc.canEdit,
      ...derived(init.view),
      confirmed: init.view.computed.state,
      version: doc.version,
      pending: [],
      inflight: null,
      saveStatus: "idle",
      savedAt: null,
      undoStack: [],
      redoStack: [],
      selection: same ? prev.selection : null,
      rangeAnchor: null,
      rowSelect: null,
      editing: null,
      draftAfter: null,
      draftAsChild: false,
      tabLeavesGrid: false,
      tabOrigin: null,
      contextMenu: null,
      noteEditor: null,
      cellError: null,
      collapsed: same ? new Set([...prev.collapsed].filter((id) => ids.has(id))) : new Set(),
      // 필터 · 찾기 · 임계 경로는 같은 일정을 다시 불러올 때만 남긴다 (P1-2 — 새로 열면 해제)
      ...(same
        ? {}
        : {
            filter: EMPTY_FILTER,
            filterSnap: null,
            find: { open: false, query: "", index: -1 },
            showCritical: false,
          }),
      notice: same ? prev.notice : null,
      loadError: null,
    });
    fixSelection();
  };

  return {
    planId: null,
    plan: null,
    canEdit: false,
    view: null,
    predText: new Map(),
    taskById: new Map(),
    hasMilestones: false,
    holidayNames: new Map(),
    confirmed: null,
    version: 0,
    pending: [],
    inflight: null,
    saveStatus: "idle",
    savedAt: null,
    undoStack: [],
    redoStack: [],
    selection: null,
    rangeAnchor: null,
    rowSelect: null,
    editing: null,
    draftAfter: null,
    draftAsChild: false,
    tabLeavesGrid: false,
    tabOrigin: null,
    helpOpen: false,
    contextMenu: null,
    noteEditor: null,
    pickerFocus: null,
    revealRequest: 0,
    cellError: null,
    collapsed: new Set(),
    milestonesOnly: false,
    filter: EMPTY_FILTER,
    filterSnap: null,
    find: { open: false, query: "", index: -1 },
    showCritical: false,
    colWidths: { ...DEFAULT_COLUMN_WIDTHS },
    notice: null,
    loadError: null,

    load: loadDoc,

    reload: async () => {
      const id = get().planId;
      if (id === null) return;
      try {
        loadDoc(await api.getGanttPlan(id));
      } catch (e) {
        notify(e instanceof Error ? e.message : "일정을 다시 불러오지 못했어요.");
      }
    },

    select: (cell, opts) => {
      const s = get();
      const extend = !!opts?.extend && s.selection !== null && cell.key !== DRAFT_ROW;
      if (!extend && s.selection?.key === cell.key && s.selection.col === cell.col) {
        if (s.tabLeavesGrid || s.rangeAnchor || s.rowSelect)
          set({ tabLeavesGrid: false, rangeAnchor: null, rowSelect: null });
        return;
      }
      if (s.editing) get().commitEdit("none");
      // 바로 아래 새 행에서 다른 칸으로 나가면 새 행을 닫는다
      const draftAfter = cell.key === DRAFT_ROW ? get().draftAfter : null;
      const now = get();
      set({
        selection: cell,
        draftAfter,
        cellError: null,
        tabLeavesGrid: false,
        tabOrigin: null,
        rangeAnchor: extend ? (now.rangeAnchor ?? now.selection) : null,
        rowSelect: null,
      });
    },

    selectRow: (key, how) => {
      if (get().editing) get().commitEdit("none");
      const s = get();
      const items = displayRows(s);
      if (!items.some((r) => r.key === key && r.kind === "task")) return;
      const col = s.selection?.col ?? "name";
      let rowSelect: RowSelect | null;
      if (how === "range") {
        const cur = s.selection && items.find((r) => r.key === s.selection!.key);
        const anchor = s.rowSelect?.anchor ?? (cur?.kind === "task" ? cur.key : key);
        rowSelect = { rows: new Set(keysBetween(items, anchor, key)), anchor };
      } else if (how === "toggle") {
        // 지금 고른 것(행 선택이 없으면 지금 칸 · 범위의 행)에 넣고 뺀다
        const rows = new Set(
          s.rowSelect ? s.rowSelect.rows : selectedKeys(items, s.selection, s.rangeAnchor, null),
        );
        if (rows.has(key)) rows.delete(key);
        else rows.add(key);
        rowSelect = rows.size > 0 ? { rows, anchor: key } : null;
      } else {
        rowSelect = { rows: new Set([key]), anchor: key };
      }
      set({
        selection: { key, col },
        rowSelect,
        rangeAnchor: null,
        draftAfter: null,
        cellError: null,
        tabLeavesGrid: false,
        tabOrigin: null,
      });
    },

    extend: (rows, cols) => {
      const s = get();
      if (!s.selection || s.selection.key === DRAFT_ROW) return get().move(rows, cols);
      const items = displayRows(s);
      const i = items.findIndex((r) => r.key === s.selection!.key);
      const next = items[Math.min(items.length - 1, Math.max(0, (i < 0 ? 0 : i) + rows))];
      if (!next) return;
      if (s.rowSelect) {
        const anchor = s.rowSelect.anchor;
        set({
          selection: { key: next.key, col: s.selection.col },
          rowSelect: { rows: new Set(keysBetween(items, anchor, next.key)), anchor },
          cellError: null,
        });
        return;
      }
      const ci = COLUMNS.indexOf(s.selection.col);
      const col = COLUMNS[Math.min(COLUMNS.length - 1, Math.max(0, ci + cols))]!;
      set({
        rangeAnchor: s.rangeAnchor ?? s.selection,
        selection: { key: next.key, col },
        cellError: null,
        tabLeavesGrid: false,
      });
    },

    move: (rows, cols) => {
      const s = get();
      if (!s.selection) {
        const first = displayRows(s)[0];
        if (first) set({ selection: { key: first.key, col: "name" } });
        return;
      }
      const ci = COLUMNS.indexOf(s.selection.col);
      const col = COLUMNS[Math.min(COLUMNS.length - 1, Math.max(0, ci + cols))]!;
      const draftAfter = s.selection.key === DRAFT_ROW && rows === 0 ? s.draftAfter : null;
      set({
        cellError: null,
        draftAfter,
        tabLeavesGrid: false,
        tabOrigin: null,
        rangeAnchor: null,
        rowSelect: null,
      });
      moveFrom(s.selection.key, col, rows);
    },

    moveEdge: (to) => {
      const s = get();
      const rows = displayRows(s);
      const target = to === "first" ? rows[0] : rows[rows.length - 1];
      if (target)
        set({
          selection: { key: target.key, col: s.selection?.col ?? "name" },
          cellError: null,
          draftAfter: null,
          tabLeavesGrid: false,
          rangeAnchor: null,
          rowSelect: null,
        });
    },

    startEdit: (value) => {
      const s = get();
      if (!s.selection || !isEditableCell(s, s.selection)) return;
      set({
        editing: { ...s.selection, value: value ?? rawValue(s, s.selection) },
        cellError: null,
        rangeAnchor: null,
        rowSelect: null,
      });
    },

    setEditValue: (value) => {
      const e = get().editing;
      if (e) set({ editing: { ...e, value } });
    },

    cancelEdit: () => {
      const s = get();
      // 바로 아래 새 행에서 Esc = 새 행을 닫고 위 작업으로
      if (s.editing?.key === DRAFT_ROW && s.draftAfter) {
        set({ editing: null, draftAfter: null, selection: { key: s.draftAfter, col: "name" } });
        return;
      }
      // 편집 중이 아니면 Esc = 그리드에서 나갈 수 있는 상태 (다음 Tab 은 브라우저 초점 이동)
      set(
        s.editing
          ? { editing: null, cellError: null }
          : { cellError: null, tabLeavesGrid: true, rangeAnchor: null, rowSelect: null },
      );
    },

    commitEdit: (then) => {
      const s = get();
      const e = s.editing;
      if (!e) return;
      set({ editing: null });

      // 새 행 (맨 아래 빈 행 · 바로 아래 새 행) — 이름이 있어야 작업이 생긴다
      if (e.key === NEW_ROW || e.key === DRAFT_ROW) {
        const below = e.key === DRAFT_ROW ? s.draftAfter : null;
        const asChild = e.key === DRAFT_ROW && s.draftAsChild;
        if (e.value.trim() === "") {
          // 빈 새 행 — 닫고, 새 행 자리의 아래 행(위로 가면 열었던 행)으로
          const rows = displayRows(get());
          const at = rows.findIndex((r) => r.key === DRAFT_ROW);
          const next = then === "up" ? null : rows[at + 1];
          set({ draftAfter: null, draftAsChild: false });
          if (e.key === DRAFT_ROW && below) {
            const key = next && next.key !== DRAFT_ROW ? next.key : below;
            set({ selection: { key, col: "name" } });
          }
          return;
        }
        const taskId = createBelow(below, e.value, asChild);
        set({ draftAfter: null, draftAsChild: false });
        if (!taskId) return;
        if (then === "enter") {
          // 연속 입력 — 방금 만든 작업 바로 아래에 새 행
          set({
            draftAfter: taskId,
            draftAsChild: false,
            selection: { key: DRAFT_ROW, col: "name" },
            editing: { key: DRAFT_ROW, col: "name", value: "" },
          });
        } else if (then === "down") {
          moveFrom(taskId, "name", 1);
        } else if (then === "up") {
          moveFrom(taskId, "name", -1);
        } else {
          set({ selection: { key: taskId, col: e.col } });
        }
        return;
      }

      const task = s.taskById.get(e.key);
      if (!task) return;
      const ok = commitValue(task, e.col, e.value);
      if (!ok) return;
      if (then === "enter" && e.col === "name") {
        // 새 행은 화면에서 바로 아래 — 펼친 요약 작업이면 첫 하위로 (#15)
        const row = get().view?.rows.find((r) => r.taskId === task.id);
        set({
          draftAfter: task.id,
          draftAsChild: !!row?.isSummary && !get().collapsed.has(task.id),
          selection: { key: DRAFT_ROW, col: "name" },
          editing: { key: DRAFT_ROW, col: "name", value: "" },
        });
      } else if (then === "enter") {
        // Tab 으로 옆으로 왔으면 다음 줄의 처음 칸으로 (Excel, P0-2)
        const origin = get().tabOrigin;
        set({ tabOrigin: null });
        moveFrom(task.id, origin?.key === task.id ? origin.col : e.col, 1);
      } else if (then === "down") {
        moveFrom(task.id, e.col, 1);
      } else if (then === "up") {
        moveFrom(task.id, e.col, -1);
      }
    },

    tab: (dir) => {
      let s = get();
      if (!s.selection) return get().move(0, 0);
      const before = s.selection;
      const origin = s.tabOrigin;
      if (s.editing) {
        get().commitEdit("none");
        s = get();
        if (s.editing || s.cellError || !s.selection) return;
      }
      const from = s.selection;
      const rows = displayRows(s);
      let ri = rows.findIndex((r) => r.key === from.key);
      let ci = COLUMNS.indexOf(from.col);
      if (ri < 0) return;
      // 옆 칸 — 고칠 수 없는 칸은 건너뛴다(열람 전용은 칸마다). 줄 끝이면 다음 줄 처음으로
      const ok = (key: string, col: ColumnKey) => !s.canEdit || isEditableCell(s, { key, col });
      for (let guard = 0; guard < rows.length * COLUMNS.length; guard++) {
        ci += dir;
        if (ci >= COLUMNS.length || ci < 0) {
          ri += dir;
          if (ri < 0 || ri >= rows.length) return;
          ci = dir > 0 ? 0 : COLUMNS.length - 1;
        }
        const key = rows[ri]!.key;
        const col = COLUMNS[ci]!;
        if (!ok(key, col)) continue;
        // 줄 안에서 옆으로 가면 처음 칸을 기억 (새 행에서 작업이 생겼으면 그 작업 기준, 열은 Tab 을 누른 칸)
        set({
          selection: { key, col },
          cellError: null,
          rangeAnchor: null,
          rowSelect: null,
          draftAfter: key === DRAFT_ROW ? s.draftAfter : null,
          tabOrigin:
            key !== from.key
              ? null
              : origin?.key === from.key
                ? origin
                : { key: from.key, col: before.col },
        });
        return;
      }
    },

    insertTask: (where, opts) => {
      let s = get();
      if (!s.canEdit || !s.view) return;
      if (s.editing) {
        const wasNew = s.editing.key === DRAFT_ROW || s.editing.key === NEW_ROW;
        if (wasNew && s.editing.value.trim() === "") return;
        get().commitEdit("none");
        s = get();
        if (s.editing || s.cellError) return;
      }
      const key = s.selection?.key ?? null;
      if (key === DRAFT_ROW) return;
      const anchor = key && s.taskById.has(key) ? key : null;
      const state = s.view!.computed.state;
      const slot =
        where === "above" && anchor
          ? insertAboveSlot(state, anchor)
          : insertBelowSlot(state, anchor);
      if (!slot.ok) {
        notify(describe(slot.error));
        return;
      }
      const taskId = newId();
      const error = run([
        ...slot.prefix,
        {
          type: "CreateTask",
          taskId,
          parentId: slot.parentId,
          sortKey: slot.sortKey,
          name: "",
          ...(opts?.milestone ? { duration: 0 } : {}),
        },
      ]);
      if (error) {
        notify(describe(error));
        return;
      }
      set({
        selection: { key: taskId, col: "name" },
        editing: { key: taskId, col: "name", value: "" },
        rangeAnchor: null,
        rowSelect: null,
        draftAfter: null,
        tabOrigin: null,
      });
    },

    resetToAuto: (ids) => {
      const s = get();
      if (!s.canEdit || !s.view || s.editing) return;
      const commands = autoCommands(s.view.computed.state, s.view.rows, ids ?? selectedTaskIds(s));
      if (commands.length === 0) {
        notify("고른 행에 수동 일정인 작업이 없어요.");
        return;
      }
      const error = run(commands);
      if (error) notify(describe(error));
    },

    milestoneRows: () => {
      const s = get();
      if (!s.canEdit || !s.view || s.editing) return;
      const commands = milestoneCommands(s.view.computed.state, s.view.rows, selectedTaskIds(s));
      if (commands.length === 0) return;
      const error = run(commands);
      if (error) notify(describe(error));
    },

    unlinkRows: () => {
      const s = get();
      if (!s.canEdit || !s.view || s.editing) return;
      const commands = unlinkRowsCommands(s.view.computed.state, selectedTaskIds(s));
      if (commands.length === 0) {
        notify("끊을 연결이 없어요.");
        return;
      }
      const error = run(commands);
      if (error) {
        notify(describe(error));
        return;
      }
      notify(`연결 ${commands.length}개를 끊었어요`, "undo");
    },

    setHelpOpen: (open) => set({ helpOpen: open }),
    openContextMenu: (at) => set({ contextMenu: at }),
    closeContextMenu: () => set({ contextMenu: null }),

    openNoteEditor: () => {
      const s = get();
      if (!s.canEdit) return;
      if (s.editing) s.commitEdit("none");
      const key = selectedTaskIds(get())[0] ?? get().selection?.key;
      if (!key || !get().taskById.has(key)) return;
      set({ noteEditor: { taskId: key }, contextMenu: null });
    },

    closeNoteEditor: () => set({ noteEditor: null }),

    saveNote: (taskId, text) => {
      const task = get().taskById.get(taskId);
      if (!task) return null;
      const r = parseNote(text);
      if (!r.ok) return r.message;
      if (r.value !== (task.note ?? null)) {
        const error = run([{ type: "UpdateTask", taskId, note: r.value }]);
        if (error) return describe(error);
      }
      set({ noteEditor: null });
      return null;
    },
    focusPicker: () =>
      set((cur) => ({ pickerFocus: cur.editing ? `${cur.editing.key}:${cur.editing.col}` : null })),
    clearPickerFocus: () => set({ pickerFocus: null }),
    revealSelected: () => set((cur) => ({ revealRequest: cur.revealRequest + 1 })),

    clearCell: () => {
      const s = get();
      const cell = s.selection;
      if (!cell || !isEditableCell(s, cell)) return;
      const task = s.taskById.get(cell.key);
      if (!task) return;
      // 비울 수 있는 값만 — 이름 → "", 선행 작업 · 담당 · 구분 → 없음
      if (
        cell.col === "name" ||
        cell.col === "pred" ||
        cell.col === "owner" ||
        cell.col === "category"
      )
        commitValue(task, cell.col, "");
    },

    indent: () => {
      const s = get();
      const multi = s.editing ? [] : selectedTaskIds(s);
      if (multi.length > 1 && s.view && s.canEdit) {
        const error = run(indentRowsCommands(topLevelIds(s.view.rows, new Set(multi))));
        if (error) notify(describe(error));
        return;
      }
      let id = s.selection?.key;
      if (s.editing) {
        // 확정한 뒤 실행 — 새 행이면 이름이 있어야 작업이 생긴다
        const wasNew = s.editing.key === DRAFT_ROW || s.editing.key === NEW_ROW;
        if (wasNew && s.editing.value.trim() === "") return;
        get().commitEdit("none");
        id = get().selection?.key;
        if (get().editing || get().cellError) return;
        if (wasNew && (id === DRAFT_ROW || id === NEW_ROW)) return;
      }
      if (!id || id === NEW_ROW || id === DRAFT_ROW || !get().canEdit) return;
      const error = run([{ type: "IndentTask", taskId: id }]);
      if (error) notify(describe(error));
    },

    outdent: () => {
      const s = get();
      const multi = s.editing ? [] : selectedTaskIds(s);
      if (multi.length > 1 && s.view && s.canEdit) {
        const top = topLevelIds(s.view.rows, new Set(multi));
        const r = outdentRowsCommands(s.view.computed.state, top);
        const error = r.ok ? run(r.commands) : r.error;
        if (error) notify(describe(error));
        return;
      }
      let id = s.selection?.key;
      if (s.editing) {
        const wasNew = s.editing.key === DRAFT_ROW || s.editing.key === NEW_ROW;
        if (wasNew && s.editing.value.trim() === "") return;
        get().commitEdit("none");
        id = get().selection?.key;
        if (get().editing || get().cellError) return;
      }
      const view = get().view;
      if (!id || id === NEW_ROW || id === DRAFT_ROW || !view || !get().canEdit) return;
      const r = outdentCommands(view.computed.state, id);
      if (!r.ok) {
        notify(describe(r.error));
        return;
      }
      const error = run(r.commands);
      if (error) notify(describe(error));
    },

    deleteRow: (taskId) => {
      const s = get();
      if (!s.canEdit || !s.taskById.has(taskId)) return;
      // 지운 뒤 선택 — 아래 줄(없으면 위 줄)
      const rows = displayRows(s);
      const i = rows.findIndex((r) => r.key === taskId);
      const error = run([{ type: "DeleteTask", taskId }]);
      if (error) {
        notify(describe(error));
        return;
      }
      const after = displayRows(get());
      const next = after[Math.min(i, after.length - 1)];
      set({
        selection: next ? { key: next.key, col: s.selection?.col ?? "name" } : null,
        draftAfter: null,
      });
    },

    deleteRows: (ids) => {
      const s = get();
      if (!s.canEdit || !s.view || s.editing) return;
      const top = topLevelIds(s.view.rows, new Set(ids ?? selectedTaskIds(s)));
      if (top.length === 0) return;
      const removed = withDescendants(s.view.rows, new Set(top)).size;
      const rows = displayRows(s);
      const at = rows.findIndex((r) => r.key === top[0]);
      const error = run(deleteRowsCommands(top));
      if (error) {
        notify(describe(error));
        return;
      }
      const after = displayRows(get());
      const next = after[Math.min(Math.max(0, at), after.length - 1)];
      set({
        selection: next ? { key: next.key, col: s.selection?.col ?? "name" } : null,
        draftAfter: null,
        rangeAnchor: null,
        rowSelect: null,
      });
      const children = removed - top.length;
      notify(
        children > 0
          ? `하위 작업 ${children}개를 포함해 ${removed}행을 지웠어요`
          : `${removed}행을 지웠어요`,
        "undo",
      );
    },

    linkRows: () => {
      const s = get();
      if (!s.canEdit || !s.view || s.editing) return;
      const r = linkRowsCommands(
        s.view.computed.state,
        s.view.rows,
        new Set(selectedTaskIds(s)),
        newId,
      );
      if (r.leaves < 2) {
        notify("이을 작업을 두 개 이상 골라 주세요. 요약 작업은 이을 수 없어요.");
        return;
      }
      if (r.commands.length === 0) {
        notify("이미 순서대로 이어져 있어요.");
        return;
      }
      const error = run(r.commands);
      if (error) {
        notify(describe(error));
        return;
      }
      notify(
        `${r.leaves}개 작업을 순서대로 이었어요` +
          (r.skippedSummaries > 0 ? ` (요약 작업 ${r.skippedSummaries}개는 뺐어요)` : ""),
        "undo",
      );
    },

    moveRows: (delta) => {
      let s = get();
      if (s.editing) {
        if (s.editing.key === DRAFT_ROW || s.editing.key === NEW_ROW) return;
        get().commitEdit("none");
        s = get();
        if (s.editing || s.cellError) return;
      }
      if (!s.canEdit || !s.view) return;
      const top = topLevelIds(s.view.rows, new Set(selectedTaskIds(s)));
      const r = moveRowsStepCommands(s.view.computed.state, top, delta);
      if (!r.ok) {
        notify(describe(r.error));
        return;
      }
      const error = run(r.commands);
      if (error) notify(describe(error));
    },

    dropRows: (ids, target) => {
      const s = get();
      if (!s.canEdit || !s.view) return;
      const top = topLevelIds(s.view.rows, new Set(ids));
      const error = run(
        moveRowsCommands(s.view.computed.state, top, target.parentId, target.beforeId),
      );
      if (error) {
        notify(describe(error));
        return;
      }
      const col = get().selection?.col ?? "name";
      set({
        selection: top[0] ? { key: top[0], col } : get().selection,
        rowSelect: top.length > 0 ? { rows: new Set(top), anchor: top[0]! } : null,
        rangeAnchor: null,
        draftAfter: null,
      });
    },

    copyText: () => {
      const s = get();
      if (!s.view || !s.selection || s.editing) return null;
      const items = displayRows(s);
      let keys: string[];
      let cols: ClipColumn[];
      if (s.rowSelect) {
        keys = selectedTaskIds(s);
        cols = [...CLIP_COLUMNS];
      } else if (s.rangeAnchor) {
        const r = cellRange(items, s.rangeAnchor, s.selection);
        if (!r) return null;
        keys = items
          .slice(r.r0, r.r1 + 1)
          .filter((x) => x.kind === "task")
          .map((x) => x.key);
        cols = COLUMNS.slice(r.c0, r.c1 + 1);
      } else {
        keys = s.taskById.has(s.selection.key) ? [s.selection.key] : [];
        cols = [s.selection.col];
      }
      if (keys.length === 0 || cols.length === 0) return null;
      const summary = new Set(s.view.rows.filter((r) => r.isSummary).map((r) => r.taskId));
      const autoStartCells = new Set<string>();
      const cells = keys.map((key, r) => {
        const t = s.taskById.get(key)!;
        const isSummary = summary.has(key);
        return cols.map((col, c) => {
          if (col === "start" && (isSummary || t.mode === "auto")) autoStartCells.add(`${r},${c}`);
          return clipValue(t, isSummary, col, s.predText.get(key) ?? "");
        });
      });
      const text = formatTsv(cells);
      lastCopy = { text, autoStartCells };
      return text;
    },

    paste: (text) => {
      const s0 = get();
      if (!s0.canEdit || !s0.view || !s0.selection) return;
      if (s0.editing) set({ editing: null });
      const cells = parseTsv(text);
      if (cells.length === 0) return;
      const s = get();
      const view = s.view!;
      const items = displayRows(s);
      // 시작 칸 — 행 선택이면 첫 행의 이름, 범위면 왼쪽 위, 아니면 지금 칸
      let start = s.selection!;
      if (s.rowSelect) {
        const first = items.find((r) => r.kind === "task" && s.rowSelect!.rows.has(r.key));
        if (first) start = { key: first.key, col: "name" };
      } else if (s.rangeAnchor) {
        const r = cellRange(items, s.rangeAnchor, s.selection!);
        if (r) start = { key: items[r.r0]!.key, col: COLUMNS[r.c0]! };
      }
      const startCol = clipColumnIndex(start.col);
      if (startCol < 0) return;
      const at = items.findIndex((r) => r.key === start.key);
      const startItem = items[at];
      if (!startItem) return;
      const targets =
        startItem.kind === "task"
          ? items
              .slice(at)
              .filter((r) => r.kind === "task")
              .map((r) => r.key)
          : [];
      // 행이 모자라면 새 작업을 넣을 자리
      const state = view.computed.state;
      const siblingIndex = (taskId: string) => {
        const t = s.taskById.get(taskId)!;
        return state.tasks
          .filter((x) => x.parentId === t.parentId)
          .sort((a, b) =>
            a.sortKey !== b.sortKey ? (a.sortKey < b.sortKey ? -1 : 1) : a.id < b.id ? -1 : 1,
          )
          .findIndex((x) => x.id === taskId);
      };
      let insertAt: InsertAt;
      if (startItem.kind === "draft" && s.draftAfter && s.taskById.has(s.draftAfter)) {
        const asChild =
          s.draftAsChild && view.rows.some((r) => r.taskId === s.draftAfter && r.isSummary);
        insertAt = asChild
          ? { parentId: s.draftAfter, index: 0 }
          : {
              parentId: s.taskById.get(s.draftAfter)!.parentId,
              index: siblingIndex(s.draftAfter) + 1,
            };
      } else if (targets.length > 0) {
        const last = targets[targets.length - 1]!;
        insertAt = { parentId: s.taskById.get(last)!.parentId, index: siblingIndex(last) + 1 };
      } else {
        insertAt = { parentId: null, index: state.tasks.filter((t) => t.parentId === null).length };
      }
      const r = pasteCommands({
        state,
        targets,
        summaries: new Set(view.rows.filter((x) => x.isSummary).map((x) => x.taskId)),
        insertAt,
        startCol,
        cells,
        makeId: newId,
        autoStartCells:
          lastCopy && lastCopy.text === text.replace(/[\r\n]+$/, "")
            ? lastCopy.autoStartCells
            : undefined,
      });
      if (!r.ok) {
        notify(describe(r.error));
        return;
      }
      if (r.commands.length === 0) {
        notify(
          r.skipped > 0
            ? `붙여 넣을 수 있는 값이 없어요 — ${r.skipped}칸을 읽지 못했어요.`
            : "바뀐 값이 없어요.",
        );
        return;
      }
      const error = run(r.commands);
      if (error) {
        notify(describe(error));
        return;
      }
      // 붙인 곳을 범위로 고른다 — 왼쪽 위가 지금 칸
      const used = [...targets.slice(0, cells.length), ...r.createdIds];
      const width = Math.max(...cells.map((line) => line.length));
      const firstKey = startItem.kind === "task" ? startItem.key : (r.createdIds[0] ?? null);
      const lastKey = used[used.length - 1] ?? firstKey;
      const startColKey: ColumnKey = CLIP_COLUMNS[startCol]!;
      const endColKey: ColumnKey =
        CLIP_COLUMNS[Math.min(CLIP_COLUMNS.length - 1, startCol + width - 1)]!;
      if (firstKey) {
        const wide = lastKey !== firstKey || endColKey !== startColKey;
        set({
          selection: { key: firstKey, col: startColKey },
          rangeAnchor: wide && lastKey ? { key: lastKey, col: endColKey } : null,
          rowSelect: null,
          draftAfter: null,
          draftAsChild: false,
        });
      }
      const created = r.createdIds.length;
      notify(
        `${r.rows}행을 붙여 넣었어요` +
          (created > 0 ? ` (새 작업 ${created}개)` : "") +
          (r.skipped > 0 ? ` · ${r.skipped}칸은 값을 읽지 못해 비워 뒀어요` : ""),
        "undo",
      );
    },

    undo: () => {
      const s = get();
      const entry = s.undoStack[s.undoStack.length - 1];
      if (!entry || !s.view || !s.canEdit || s.editing) return;
      const r = applyLocal(s.view, entry.inverse);
      if (!r.ok) {
        set({ undoStack: [], redoStack: [] });
        notify(`되돌릴 수 없어요: ${describe(r.error)}`);
        return;
      }
      set({
        ...derived(r.view),
        undoStack: s.undoStack.slice(0, -1),
        redoStack: [...s.redoStack, entry],
        pending: [...s.pending, ...entry.inverse],
        cellError: null,
        draftAfter: null,
        notice: s.notice?.action === "undo" ? null : s.notice,
      });
      if (s.inflight) editsDuringFlight++;
      // 지운 것을 되살렸으면 되살아난 작업(묶음이면 맨 위 작업)을 선택한다 — 그리드가 보이게 스크롤한다 (#9)
      const created = entry.inverse.flatMap((c) => (c.type === "CreateTask" ? [c] : []));
      const ids = new Set(created.map((c) => c.taskId));
      const top = created.find((c) => c.parentId === null || !ids.has(c.parentId));
      if (top) set({ selection: { key: top.taskId, col: s.selection?.col ?? "name" } });
      fixSelection();
      scheduleSave();
    },

    redo: () => {
      const s = get();
      const entry = s.redoStack[s.redoStack.length - 1];
      if (!entry || !s.view || !s.canEdit || s.editing) return;
      const r = applyLocal(s.view, entry.forward);
      if (!r.ok) {
        set({ undoStack: [], redoStack: [] });
        notify(`다시 실행할 수 없어요: ${describe(r.error)}`);
        return;
      }
      set({
        ...derived(r.view),
        undoStack: pushHistory(s.undoStack, entry),
        redoStack: s.redoStack.slice(0, -1),
        pending: [...s.pending, ...entry.forward],
        cellError: null,
        draftAfter: null,
        notice: s.notice?.action === "undo" ? null : s.notice,
      });
      if (s.inflight) editsDuringFlight++;
      fixSelection();
      scheduleSave();
    },

    setFilter: (filter) => {
      if (get().editing) get().commitEdit("none");
      const s = get();
      if (!s.view || !isFilterActive(filter)) {
        get().clearFilter();
        return;
      }
      set({
        filter,
        filterSnap: snapshotOf(s.view, filter),
        rangeAnchor: null,
        rowSelect: null,
        find: { ...s.find, index: -1 },
      });
      fixSelection();
    },

    clearFilter: () => {
      set((cur) => ({ filter: EMPTY_FILTER, filterSnap: null, find: { ...cur.find, index: -1 } }));
      fixSelection();
    },

    openFind: () => set((cur) => ({ find: { ...cur.find, open: true } })),
    closeFind: () => set((cur) => ({ find: { ...cur.find, open: false } })),

    setFindQuery: (query) => {
      set((cur) => ({ find: { ...cur.find, query, index: -1 } }));
      if (findMatches(get()).length > 0) get().findStep(1);
    },

    findStep: (dir) => {
      const s = get();
      const matches = findMatches(s);
      const index = stepMatch(Math.min(s.find.index, matches.length - 1), matches.length, dir);
      set({ find: { ...s.find, index } });
      if (index < 0) return;
      const id = matches[index]!;
      if (s.editing) s.commitEdit("none");
      // 접힌 상위를 펴고 그 행의 이름 칸으로 (그리드가 그 줄로 스크롤한다)
      const collapsed = new Set(s.collapsed);
      for (
        let p = s.taskById.get(id)?.parentId ?? null;
        p !== null;
        p = s.taskById.get(p)?.parentId ?? null
      )
        collapsed.delete(p);
      set({
        collapsed,
        selection: { key: id, col: "name" },
        rangeAnchor: null,
        rowSelect: null,
        draftAfter: null,
        cellError: null,
        tabOrigin: null,
      });
    },

    setShowCritical: (on) => set({ showCritical: on }),

    fillDown: () => {
      const s = get();
      if (!s.canEdit || !s.view || !s.selection || s.editing) return;
      const items = displayRows(s);
      const summaries = new Set(s.view.rows.filter((r) => r.isSummary).map((r) => r.taskId));
      let commands: GanttCommand[];
      if (s.rowSelect) {
        // 행 선택 — Excel 처럼 채울 수 있는 열 전부, 요약 행은 건너뛴다
        const keys = selectedTaskIds(s).filter((k) => !summaries.has(k));
        if (keys.length < 2) {
          notify("채울 행을 둘 이상 골라 주세요 (요약 행은 빼고) — 맨 위 행 값이 아래로 채워져요.");
          return;
        }
        commands = rowFillDownCommands({ tasks: s.taskById, summaries, keys }).commands;
      } else {
        let keys: string[] = [];
        let cols: ColumnKey[] = [];
        if (s.rangeAnchor) {
          const r = cellRange(items, s.rangeAnchor, s.selection);
          if (r) {
            keys = items
              .slice(r.r0, r.r1 + 1)
              .filter((x) => x.kind === "task")
              .map((x) => x.key);
            cols = COLUMNS.slice(r.c0, r.c1 + 1);
          }
        }
        if (keys.length < 2) {
          notify(
            "채울 칸을 아래로 넓혀 고른 뒤 눌러 주세요 (Shift+↓) — 맨 위 값이 아래로 채워져요.",
          );
          return;
        }
        if (!cols.some((c) => FILL_COLUMNS.includes(c))) {
          notify("기간 · 시작 · 담당 · 구분 · 진척 열만 채울 수 있어요.");
          return;
        }
        commands = fillDownCommands({ tasks: s.taskById, summaries, keys, cols }).commands;
      }
      if (commands.length === 0) {
        notify("바뀐 값이 없어요.");
        return;
      }
      const error = run(commands);
      if (error) notify(describe(error));
    },

    setColWidth: (col, width) => {
      const colWidths = { ...get().colWidths, [col]: clampColumnWidth(col, width) };
      set({ colWidths });
      saveColWidths(colWidths);
    },

    resetColWidths: () => {
      set({ colWidths: { ...DEFAULT_COLUMN_WIDTHS } });
      try {
        localStorage.removeItem(COL_WIDTHS_KEY);
      } catch {
        // 저장소를 못 쓰면 이번 화면에서만
      }
    },

    restoreColWidths: () => {
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(COL_WIDTHS_KEY);
      } catch {
        raw = null;
      }
      set({ colWidths: parseColumnWidths(raw) });
    },

    setMilestonesOnly: (on) => {
      if (get().editing) get().commitEdit("none");
      set({ milestonesOnly: on, rangeAnchor: null, rowSelect: null });
      fixSelection();
    },

    revealRows: (ids) => {
      if (get().editing) get().commitEdit("none");
      const s = get();
      const found = ids.filter((id) => s.taskById.has(id));
      if (found.length === 0) return;
      const collapsed = new Set(s.collapsed);
      for (const id of found)
        for (
          let p = s.taskById.get(id)!.parentId;
          p !== null;
          p = s.taskById.get(p)?.parentId ?? null
        )
          collapsed.delete(p);
      set({
        collapsed,
        selection: { key: found[0]!, col: "name" },
        rowSelect: { rows: new Set(found), anchor: found[0]! },
        rangeAnchor: null,
        draftAfter: null,
        cellError: null,
        tabLeavesGrid: false,
        tabOrigin: null,
      });
    },

    pickStartDate: (taskId) => {
      const s = get();
      if (!s.canEdit || !s.taskById.has(taskId)) return;
      const collapsed = new Set(s.collapsed);
      for (
        let p = s.taskById.get(taskId)!.parentId;
        p !== null;
        p = s.taskById.get(p)?.parentId ?? null
      )
        collapsed.delete(p);
      set({ collapsed, milestonesOnly: false });
      get().select({ key: taskId, col: "start" });
      get().startEdit();
    },

    toggleCollapse: (taskId) => get().setCollapsed(taskId, !get().collapsed.has(taskId)),

    setCollapsed: (taskId, value) => {
      const s = get();
      const row = s.view?.rows.find((r) => r.taskId === taskId);
      if (!s.view || !row?.isSummary || s.collapsed.has(taskId) === value) return;
      const collapsed = new Set(s.collapsed);
      if (value) collapsed.add(taskId);
      else collapsed.delete(taskId);
      // 접을 때 그 안에 있던 선택 · 새 행은 접은 요약 작업으로 (#24)
      const inside = (key: string | null | undefined) => {
        const i = s.view!.rows.findIndex((r) => r.taskId === key);
        const p = s.view!.rows.indexOf(row);
        if (i <= p) return false;
        for (let k = p + 1; k <= i; k++) if (s.view!.rows[k]!.depth <= row.depth) return false;
        return true;
      };
      const sel = s.selection;
      const selInside =
        value &&
        sel &&
        (inside(sel.key) ||
          (sel.key === DRAFT_ROW && (s.draftAfter === taskId || inside(s.draftAfter))));
      set({
        collapsed,
        ...(selInside ? { selection: { key: taskId, col: sel.col }, editing: null } : {}),
        ...(value && (s.draftAfter === taskId || inside(s.draftAfter))
          ? { draftAfter: null, draftAsChild: false }
          : {}),
      });
      fixSelection();
    },

    flush: async () => {
      const s = get();
      if (s.planId === null || !s.confirmed || s.inflight || s.saveStatus === "conflict") return;
      if (s.pending.length === 0) return;
      clearTimeout(saveTimer);
      const { batch, rest } = takeBatch(s.pending);
      const planId = s.planId;
      set({ inflight: batch, pending: rest, saveStatus: "saving" });
      editsDuringFlight = 0;
      try {
        const result = await api.sendGanttCommands(planId, s.version, batch);
        const now = get();
        if (now.planId !== planId || !now.view || !now.confirmed) return;
        const r = reconcile(now.view, now.confirmed, result, now.pending);
        if (!r.ok) {
          // 서버 상태 위에 남은 편집을 다시 얹을 수 없음 — 서버 문서로 다시 맞춘다
          await get().reload();
          notify(`저장한 내용과 화면을 맞추지 못해 다시 불러왔어요: ${describe(r.error)}`);
          return;
        }
        set({
          ...derived(r.view),
          confirmed: r.confirmed,
          version: result.version,
          inflight: null,
          saveStatus: now.pending.length > 0 ? "saving" : "saved",
          savedAt: Date.now(),
        });
        fixSelection();
        if (get().pending.length > 0) void get().flush();
      } catch (e) {
        if (get().planId !== planId) return;
        const status = e instanceof ApiError ? e.status : 0;
        if (status === 409) {
          set({ saveStatus: "conflict" });
          notify(
            "다른 곳에서 수정된 내용이 있어요. 불러오면 아직 저장하지 못한 편집은 버려집니다.",
            "reload",
          );
          return;
        }
        if (status === 400 || status === 403 || status === 404) {
          const message = e instanceof ApiError ? errorText(e, describe) : "저장하지 못했어요.";
          const lost = editsDuringFlight;
          await get().reload();
          notify(
            `저장하지 못해 서버 내용으로 되돌렸어요 — ${message}` +
              (lost > 0 ? ` · 그 뒤 편집 ${lost}개도 되돌렸어요.` : ""),
          );
          return;
        }
        // 네트워크 · 서버 오류 — 보낸 묶음을 큐 앞에 되돌려 두고 [다시 시도]를 기다린다
        set((cur) => ({
          inflight: null,
          pending: [...batch, ...cur.pending],
          saveStatus: "failed",
        }));
      }
    },

    retry: () => {
      if (get().saveStatus === "failed") set({ saveStatus: "idle" });
      void get().flush();
    },

    renamePlan: async (name) => {
      const s = get();
      const trimmed = name.trim();
      if (s.planId === null || !s.plan || !trimmed || trimmed === s.plan.name) return;
      try {
        const doc = await api.updateGanttPlan(s.planId, { name: trimmed });
        set({ plan: doc.plan });
      } catch (e) {
        notify(e instanceof Error ? e.message : "이름을 바꾸지 못했어요.");
      }
    },

    commit: (commands) => run(commands),
    showNotice: notify,
    dismissNotice: () => set({ notice: null }),
  };
});

/** 400 본문(code · message · taskIds) → 문장 */
function errorText(e: ApiError, describe: (error: ErrorLike) => string): string {
  const b = e.body;
  if (typeof b === "object" && b !== null && "code" in b && typeof b.code === "string") {
    const taskIds =
      "taskIds" in b && Array.isArray(b.taskIds)
        ? b.taskIds.filter((x): x is string => typeof x === "string")
        : undefined;
    const taskId = "taskId" in b && typeof b.taskId === "string" ? b.taskId : undefined;
    return describe({ code: b.code, message: e.message, taskId, taskIds });
  }
  return e.message;
}
