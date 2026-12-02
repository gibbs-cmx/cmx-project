"use client";

import { Menu } from "@base-ui/react/menu";
import type { GanttTask } from "@plan/gantt";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  MoreHorizontal,
  Pin,
  StickyNote,
  TriangleAlert,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { todayKst } from "@/shared/lib/date";
import { cn } from "@/shared/lib/utils";

import { formatDuration, formatShortDate, notePreview } from "../model/cell-input";
import {
  columnStyleVars,
  columnVar,
  GRID_TEMPLATE,
  ROW_NUMBER_WIDTH,
  GRID_MIN_WIDTH_CSS,
} from "../model/column-widths";
import { criticalInfo, floatLabel } from "../model/critical";
import { FLOAT_COLUMN_WIDTH } from "../model/split-width";
import { highlightParts } from "../model/find-filter";
import { COLUMNS, type ColumnKey, decideKey } from "../model/keymap";
import { lateInfo } from "../model/lateness";
import { dDayLabel, type LaneLegendItem, laneLegend, nextMilestones } from "../model/milestones";
import { collectMilestones, needsProgressInput } from "../model/plan-summary";
import {
  categoryOf,
  type Kind,
  milestoneKindOf,
  type MilestoneTone,
  taskKindOf,
} from "../model/task-kind";
import { unscheduledInfo } from "../model/unscheduled";
import { type DropTarget, dropTarget } from "../model/row-ops";
import { cellRange, selectedKeys, topLevelIds, withDescendants } from "../model/selection";
import {
  ariaRowCount,
  DRAFT_ROW,
  type DisplayRow,
  displayRows,
  isEditableCell,
  NEW_ROW,
  selectedTaskIds,
  useGanttEditor,
} from "../model/store";
import { DatePicker } from "./date-picker";
import {
  focusGridCell,
  HeaderContextMenu,
  MENU_POPUP_CLASS,
  MenuEntries,
  menuEntries,
} from "./gantt-menu";
import { ColumnResizeHandle } from "./column-resizers";
import { DATE_HEADER_HEIGHT, GANTT_SIZE, MILESTONE_COLOR, TASK_TYPE_COLOR } from "./gantt-tokens";

/**
 * Gantt 그리드 — 줄 번호 | 작업 이름(WBS 번호 + 이름) | 기간 | 시작 | 종료 | 선행 | 담당 | 진척 (MS Project 기본 순서, UX 개선 2차 P0-1).
 * "모드" 열은 없다 — 수동 일정은 시작 칸의 핀.
 * WBS 번호(1, 1.1 …)는 이름 앞에 작게 (간트 재디자인). 맨 앞 열은 **줄 번호**로 남긴다 — 선행 칸이 줄 번호로 적히기 때문이다(DOMAIN 6장).
 * 머리글 = 열 이름(50px) + 마일스톤 레인 왼쪽(60px, 마일스톤 수 · 다음 D-day · 범례) — 타임라인 머리글과 같은 높이.
 * 행 가상화(TanStack Virtual), 머리글 고정. 스크롤 상자는 바깥(편집 화면)이 준다 — 나중에 오른쪽 타임라인과 세로 스크롤을 함께 쓴다.
 * 가로로 밀려도 행 번호 · 작업 이름 칸은 왼쪽에 붙어 있다 (sticky — 배경은 줄 색을 물려받아 밑으로 지나가는 칸을 가린다).
 * 선택 칸에는 늘 글자 입력칸이 하나 있어 키보드 · 한글 입력(IME)을 받는다. 편집 중이 아니면 투명하다.
 */

/** 행 높이 — Gantt 편집 화면 토큰 rowH 36 (간트 재디자인, A안 30 → 36) */
export const ROW_HEIGHT = GANTT_SIZE.rowH;
/** 머리글 높이 — 열 이름 50(= 타임라인 달 28 + 주 22) + 마일스톤 레인 60. 마일스톤이 없는 일정은 레인을 그리지 않는다 (2026-12-01) */
export const headerHeightOf = (hasMilestones: boolean) =>
  DATE_HEADER_HEIGHT + (hasMilestones ? GANTT_SIZE.milestoneLaneH : 0);

/** 왼쪽 고정 칸 — 줄 번호(0 부터) · 이름(줄 번호 칸 뒤). z 는 편집 입력칸(10) · 칸 말풍선(20) 사이, 머리글(30) 아래 */
const STICKY_ROW_NUM = "sticky left-0 z-[15] bg-inherit";
const STICKY_NAME = "sticky left-[26px] z-[15] bg-inherit";
/** 끌어 옮길 때 깊이 계산 — 줄 번호 칸 폭, 이름 칸에서 글자가 시작하는 곳(여백 8 + 접기 단추 22), 한 단계 들여쓰기 */
const ROW_NUM_WIDTH = ROW_NUMBER_WIDTH;
const NAME_TEXT_INSET = 8 + 19;
const DEPTH_INDENT = 12;
/**
 * 여유 열 (임계 경로 보기일 때 맨 뒤에 붙는다 — 열 너비 조절 · 키 이동 대상이 아니다).
 * 보통은 왼쪽 표가 그만큼 넓어져 이름 칸 폭이 그대로다(split-width). 차트 최소 폭 때문에 표를 못 넓힐 때만
 * 이름 칸의 최소 폭에서 떼어 온다 — 그래서 켜도 가로 스크롤이 생기지 않는다
 */
const FLOAT_COL_WIDTH = FLOAT_COLUMN_WIDTH;
const FLOAT_TEMPLATE =
  GRID_TEMPLATE.replace(
    `minmax(var(${columnVar("name")}),1fr)`,
    `minmax(calc(var(${columnVar("name")}) - ${FLOAT_COL_WIDTH}px),1fr)`,
  ) + ` ${FLOAT_COL_WIDTH}px`;

/** 끄는 중 (ref — 포인터 위치) */
interface RowDragState {
  ids: string[];
  moving: Set<string>;
  clientX: number;
  clientY: number;
}

/** 끄는 중 화면에 그리는 것 */
interface RowDragShow {
  ids: string[];
  moving: Set<string>;
  /** 선을 긋는 화면 줄 번호 (그 줄 위에) */
  line: number;
  target: DropTarget;
  label: string;
}

/** "12행 아래 · 「시제품 제작」의 하위" */
function dropLabel(
  s: Pick<ReturnType<typeof useGanttEditor.getState>, "view" | "taskById">,
  t: DropTarget,
): string {
  const rowOf = (id: string) => s.view?.rows.find((r) => r.taskId === id)?.row;
  const where = t.aboveId ? `${rowOf(t.aboveId) ?? "?"}행 아래` : "맨 위";
  if (t.parentId === null) return `${where} · 최상위`;
  const name = s.taskById.get(t.parentId)?.name;
  return `${where} · ${name ? `「${name}」` : `${rowOf(t.parentId) ?? "?"}행`}의 하위`;
}

const HEADERS: { label: string; title?: string; align?: "right" }[] = [
  // 줄 번호 — 선행 칸의 숫자가 가리키는 번호 (WBS 번호는 이름 앞)
  { label: "줄", title: "줄 번호 — 선행 칸에 적는 번호" },
  { label: "작업 이름", title: "WBS 번호 · 작업 이름" },
  { label: "기간", title: "기간(근무일)", align: "right" },
  { label: "시작" },
  { label: "종료" },
  { label: "선행", title: "선행 작업 — 줄 번호로 적는다 (예: 3, 3FS+2, 5SS-1)" },
  { label: "담당" },
  { label: "구분", title: "구분 — 막대 색 · 범례 (같은 글자 = 같은 색, 비우면 이름에서 추측)" },
  { label: "진척", align: "right" },
];

/** 키보드로 우클릭 메뉴 열기 (Shift+F10 · 메뉴 키) — 지금 칸 아래 */
function openMenuAtActiveCell() {
  const cell = document.querySelector<HTMLElement>(
    "[data-gantt-grid] [role=gridcell][aria-selected=true]",
  );
  const r = cell?.getBoundingClientRect();
  if (r) useGanttEditor.getState().openContextMenu({ x: r.left, y: r.bottom });
}

/**
 * 편집 중 Home · End · 좌우 방향키 — 커서가 이미 끝에 있으면 브라우저가 키를 바깥 스크롤 상자로 넘겨 그리드가 스크롤된다.
 * 커서 이동은 직접 하고 기본 동작을 막는다
 */
function keepCaretKeysInside(e: React.KeyboardEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  const len = el.value.length;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  if ((e.key === "Home" || e.key === "End") && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    const to = e.key === "Home" ? 0 : len;
    if (e.shiftKey) el.setSelectionRange(Math.min(to, start), Math.max(to, end));
    else el.setSelectionRange(to, to);
    return;
  }
  if (e.shiftKey || start !== end) return;
  if ((e.key === "ArrowLeft" && start === 0) || (e.key === "ArrowRight" && end === len))
    e.preventDefault();
}

/** 선택 칸의 키 — keymap.ts 가 정하고 스토어가 실행한다 */
function onCellKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
  const s = useGanttEditor.getState();
  const sel = s.selection;
  if (!sel) return;
  const action = decideKey(
    {
      key: e.key,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      isComposing: e.nativeEvent.isComposing,
    },
    {
      editing: !!s.editing,
      column: sel.col,
      canEdit: s.canEdit,
      tabLeavesGrid: s.tabLeavesGrid,
      taskRow: sel.key !== NEW_ROW && sel.key !== DRAFT_ROW,
    },
  );
  if (action.type === "none") {
    if (s.editing) keepCaretKeysInside(e);
    return;
  }
  e.preventDefault();
  switch (action.type) {
    case "move":
      s.move(action.rows, action.cols);
      break;
    case "tab":
      s.tab(action.dir);
      break;
    case "insertAbove":
    case "insertBelow":
      s.insertTask(action.type === "insertAbove" ? "above" : "below");
      break;
    case "help":
      s.setHelpOpen(true);
      break;
    case "menu":
      if (s.editing) s.commitEdit("none");
      openMenuAtActiveCell();
      break;
    case "openPicker":
      s.focusPicker();
      break;
    case "extend":
      s.extend(action.rows, action.cols);
      break;
    case "moveRows":
      s.moveRows(action.delta);
      break;
    case "linkRows":
      s.linkRows();
      break;
    case "note":
      s.openNoteEditor();
      break;
    case "milestone":
      // 요약 작업 · 이미 마일스톤이면 아무것도 하지 않는다 (되돌리기는 실행 취소)
      s.milestoneRows();
      break;
    case "fillDown":
      s.fillDown();
      break;
    case "moveEdge":
      s.moveEdge(action.to);
      break;
    case "startEdit":
      s.startEdit();
      break;
    case "commit":
      s.commitEdit(action.then);
      break;
    case "cancel":
      s.cancelEdit();
      break;
    case "indent":
      s.indent();
      break;
    case "outdent":
      s.outdent();
      break;
    case "undo":
      s.undo();
      break;
    case "redo":
      s.redo();
      break;
    case "clear":
      s.clearCell();
      break;
    case "deleteRow":
      s.deleteRows();
      break;
    case "collapse":
    case "expand":
      if (sel.key !== NEW_ROW && sel.key !== DRAFT_ROW)
        s.setCollapsed(sel.key, action.type === "collapse");
      break;
  }
}

/**
 * 선택 칸의 입력칸 — 편집 중이 아니면 투명(값 "")이고, 글자를 치면(IME 조합 시작 포함) 그 글자로 편집이 시작된다.
 * 편집 시작 · 끝에도 같은 요소를 쓴다 (한글 조합이 끊기지 않게)
 */
function ActiveInput({
  label,
  editingValue,
  editable,
  align,
}: {
  label: string;
  editingValue: string | null;
  editable: boolean;
  align?: "right";
}) {
  const ref = useRef<HTMLInputElement>(null);
  const editing = editingValue !== null;

  // 처음 그려질 때 초점 — 다른 곳(머리 입력칸 등)에 있는 초점은 빼앗지 않는다 (스크롤로 다시 그려질 때)
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.closest("[data-gantt-grid]"))
      ref.current?.focus({ preventScroll: true });
  }, []);

  // 편집이 시작되면 커서를 끝으로, 끝나면 칸에 초점을 남긴다
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (editing && document.activeElement !== el) el.focus({ preventScroll: true });
    if (editing) {
      const n = el.value.length;
      el.setSelectionRange(n, n);
    }
  }, [editing]);

  return (
    <input
      ref={ref}
      aria-label={label}
      readOnly={!editable}
      value={editingValue ?? ""}
      autoComplete="off"
      spellCheck={false}
      onKeyDown={onCellKeyDown}
      onCompositionStart={() => {
        const s = useGanttEditor.getState();
        if (!s.editing && editable) s.startEdit("");
      }}
      onChange={(e) => {
        const s = useGanttEditor.getState();
        if (s.editing) s.setEditValue(e.target.value);
        else if (editable) s.startEdit(e.target.value);
      }}
      onCopy={(e) => {
        // 편집 중이면 글자 입력칸의 복사 그대로, 아니면 고른 칸 · 행을 TSV 로
        if (useGanttEditor.getState().editing) return;
        const text = useGanttEditor.getState().copyText();
        if (text === null) return;
        e.preventDefault();
        e.clipboardData.setData("text/plain", text);
      }}
      onPaste={(e) => {
        // 여러 칸(탭 · 줄바꿈)이거나 편집 중이 아니면 그리드 붙여넣기. 편집 중 한 줄은 글자 입력칸에
        const s = useGanttEditor.getState();
        const text = e.clipboardData.getData("text/plain");
        const multi = /[\t\n\r]/.test(text.replace(/[\r\n]+$/, ""));
        if (s.editing && !multi) return;
        e.preventDefault();
        if (s.canEdit) s.paste(text);
      }}
      onBlur={(e) => {
        // 그리드 밖으로 초점이 나가면 확정 (칸 사이 이동은 select 가 확정한다). 날짜 칸 달력으로 가는 것은 밖이 아니다
        const next = e.relatedTarget;
        if (next instanceof Element && next.closest("[data-gantt-grid],[data-gantt-popup]")) return;
        if (useGanttEditor.getState().editing) useGanttEditor.getState().commitEdit("none");
      }}
      className={cn(
        "absolute inset-0 h-full w-full border-0 px-2 text-[13px] outline-none",
        align === "right" && "text-right",
        editing
          ? "z-10 bg-white text-ink shadow-[inset_0_0_0_2px_var(--color-cobalt)]"
          : "cursor-default bg-transparent text-transparent caret-transparent",
      )}
    />
  );
}

interface RowProps {
  item: DisplayRow;
  task: GanttTask | undefined;
  pred: string;
  /** 선행 칸에 마우스를 올리면 — "3행 「ES」" (줄 번호가 무엇을 가리키는지) */
  predTitle: string;
  activeCol: ColumnKey | null;
  editingValue: string | null;
  error: string | null;
  violation: string | null;
  collapsed: boolean;
  canEdit: boolean;
  top: number;
  /** 행 번호로 고른 행 */
  rowSelected: boolean;
  /** 고른 범위에 든 행 (행 선택 · 칸 범위) */
  inRange: boolean;
  /** 칸 범위의 열 번호(COLUMNS) — 범위 밖이면 −1 */
  rangeC0: number;
  rangeC1: number;
  /** 끌어 옮기는 중인 행 */
  dimmed: boolean;
  /** 마일스톤이면 종류 (아니면 null) */
  milestone: Kind<MilestoneTone> | null;
  /** 일정 미정 (자리표시 값 — 표의 날짜는 "—") */
  unscheduled: boolean;
  /** 요약 작업의 하위 작업(리프) 수 */
  leafCount: number;
  /** 시작일이 지났는데 진척 0% */
  needsProgress: boolean;
  /** 끝 지연 근무일 (리프, 0 = 아님) — 종료 칸 옆 주황 점 (P1-4) */
  lateDays: number;
  /** 요약 작업의 하위 끝 지연 수 (P1-4) */
  lateCount: number;
  /** 찾는 글자 — 이름 · 담당 · 구분의 맞는 부분을 강조 (찾기 칸이 열렸을 때만, P1-2) */
  findQuery: string | null;
  /** 전체 여유일 — 임계 경로 보기일 때만 (아니면 null, P1-5) */
  float: number | null;
  onRowNumberDown: (e: React.MouseEvent, key: string) => void;
  onRowContextMenu: (e: React.MouseEvent, key: string) => void;
}

const COL_LABEL: Record<ColumnKey, string> = {
  name: "작업 이름",
  duration: "기간",
  start: "시작일",
  end: "종료일",
  pred: "선행 작업",
  owner: "담당",
  category: "구분",
  progress: "진척률",
};

/** 짧은 날짜 + 요일 — "26.12.02 수" (간트 재디자인 — 표시만, 입력 · 복사는 YYYY-MM-DD 그대로) */
function ShortDate({ date, className }: { date: string; className?: string }) {
  const d = formatShortDate(date);
  return (
    <span className={cn("flex items-baseline whitespace-nowrap", className)} title={date}>
      <span className="num text-[12px]">{d.text}</span>
      {/* 요일 — muted(4.83:1). faint 는 정보 글자에 쓰지 않는다 */}
      <span className="ml-[2px] text-[10px] font-normal text-gantt-text-muted">{d.weekday}</span>
    </span>
  );
}

/** 구분 칸 — 색 점 + 글자 (막대 · 다이아몬드와 같은 색) */
function CategoryChip({
  task,
  milestone,
  query,
}: {
  task: GanttTask;
  milestone: Kind<MilestoneTone> | null;
  query: string | null;
}) {
  const kind = milestone ?? taskKindOf(task);
  const color = milestone
    ? MILESTONE_COLOR[milestone.tone].fill
    : TASK_TYPE_COLOR[taskKindOf(task).tone].stroke;
  return (
    <span className="flex min-w-0 items-center gap-1" title={kind.label}>
      <span
        aria-hidden="true"
        className="size-[7px] flex-none rounded-full"
        style={{ background: color }}
      />
      <span className="truncate text-[12px]">
        <Marked text={kind.label} query={query} />
      </span>
    </span>
  );
}

/** 지연 점 — 종료 칸 오른쪽 위 작은 주황 점 + "2일 지연" (P1-4). 날짜 글자도 주황 — 칸 폭(74px)에 점 자리가 없어 모서리에 둔다 */
function LateDot({ days }: { days: number }) {
  return (
    <span
      role="img"
      aria-label={`${days}일 지연`}
      title={`${days}일 지연 — 종료일이 지났는데 진척이 100%가 아니에요`}
      className="absolute top-[7px] right-[3px] size-[6px] rounded-full bg-gantt-warn"
    />
  );
}

/** 표의 마일스톤 표시 — 작은 다이아몬드(9px), 색은 마일스톤 종류 */
function MilestoneIcon({ kind }: { kind: Kind<MilestoneTone> }) {
  const c = MILESTONE_COLOR[kind.tone];
  return (
    <span
      role="img"
      aria-label={`마일스톤 (${kind.label})`}
      className="mr-1.5 size-[7px] flex-none rotate-45 rounded-[1px]"
      style={{ background: c.fill, boxShadow: `0 0 0 1px ${c.stroke}` }}
    />
  );
}

/** 찾는 글자를 강조한 글자 (mark 토큰) — 찾기가 꺼졌으면 그대로 */
function Marked({ text, query }: { text: string; query: string | null }) {
  if (!query) return <>{text}</>;
  return (
    <>
      {highlightParts(text, query).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-[2px] bg-mark text-inherit">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

const GridRow = memo(function GridRow({
  item,
  task,
  pred,
  predTitle,
  activeCol,
  editingValue,
  error,
  violation,
  collapsed,
  canEdit,
  top,
  rowSelected,
  inRange,
  rangeC0,
  rangeC1,
  dimmed,
  milestone,
  unscheduled,
  leafCount,
  needsProgress,
  lateDays,
  lateCount,
  findQuery,
  float,
  onRowNumberDown,
  onRowContextMenu,
}: RowProps) {
  const isTask = item.kind === "task";
  const row = isTask ? item.row : null;
  const summary = !!row?.isSummary;
  const depth = item.kind === "task" ? item.row.depth : item.kind === "draft" ? item.depth : 0;

  const cell = (col: ColumnKey, content: React.ReactNode, className?: string, align?: "right") => {
    const active = activeCol === col;
    const editable = isEditableCell(useGanttEditor.getState(), { key: item.key, col });
    const hasError = active && error !== null;
    const ci = COLUMNS.indexOf(col);
    const ranged = !active && ci >= rangeC0 && ci <= rangeC1;
    return (
      <div
        role="gridcell"
        aria-selected={active}
        data-col={col}
        onMouseDown={(e) => {
          // 오른쪽 단추도 초점을 옮기지 않는다 — 그리드 자체로 초점이 가면 선택 줄로 스크롤해 우클릭한 줄이 어긋난다
          if (e.button !== 0) {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
            return;
          }
          // 초점은 선택 칸의 입력칸이 갖는다 — 칸을 눌러도 초점이 body 로 빠지지 않게 (편집 중 입력칸 안 클릭은 그대로)
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
          const s = useGanttEditor.getState();
          // Shift = 지금 칸부터 범위, Ctrl/⌘ = 그 행을 낱개로 넣고 빼기
          if ((e.ctrlKey || e.metaKey) && item.kind === "task") s.selectRow(item.key, "toggle");
          else s.select({ key: item.key, col }, { extend: e.shiftKey });
        }}
        onDoubleClick={() => useGanttEditor.getState().startEdit()}
        className={cn(
          "relative flex h-full min-w-0 items-center px-1 text-[13px] whitespace-nowrap",
          // 세로 칸 선은 이름 칸 뒤에만. 선택된 이름 칸은 아래 줄 이름 칸(같은 z, 뒤에 그려짐)보다 위 — 오류 말풍선이 가리지 않게
          col === "name" &&
            cn(
              "border-r border-gantt-border pr-1.5 pl-2",
              active ? cn(STICKY_NAME, "z-[25]") : STICKY_NAME,
            ),
          align === "right" && "justify-end",
          ranged && "bg-info-line/45",
          active && "shadow-[inset_0_0_0_2px_var(--color-cobalt)]",
          hasError && "bg-bad-bg shadow-[inset_0_0_0_2px_var(--color-bad)]",
          className,
        )}
      >
        {editingValue === null || !active ? content : null}
        {active && (
          <ActiveInput
            label={`${row ? `${row.row}행 ` : ""}${COL_LABEL[col]}`}
            editingValue={editingValue}
            editable={editable}
            align={align}
          />
        )}
        {hasError && (
          <span
            role="alert"
            className={cn(
              "absolute top-full z-20 mt-1 w-max max-w-[320px] rounded-lg bg-ink px-3 py-2 text-[12px] leading-snug font-medium whitespace-normal text-white shadow-[0_6px_16px_rgba(16,24,40,0.18)]",
              // 오른쪽 칸은 말풍선을 오른쪽에 맞춘다 (그리드 밖으로 잘리지 않게)
              col === "progress" || col === "owner" || col === "category" || col === "pred"
                ? "right-0"
                : "left-0",
            )}
          >
            {error}
          </span>
        )}
      </div>
    );
  };

  const muted = "text-gantt-text-muted";
  // 요약 행의 숫자 · 날짜 — sub / 500 (굵은 이름 옆에서 흐려 보이지 않게)
  const sumNum = "font-medium text-gantt-text-sub";
  const progress = task ? (summary ? task.calcProgress : task.progress) : 0;
  const dash = <span className={muted}>—</span>;

  return (
    <div
      role="row"
      aria-rowindex={item.ariaIndex}
      className={cn(
        "absolute right-0 left-0 grid border-b border-gantt-row-line bg-white text-gantt-text",
        // 그룹(요약) 행 · 마일스톤 행 바탕 (간트 재디자인). 위반 · 선택 바탕이 뒤에 와서 이긴다
        summary && "bg-gantt-group-row",
        milestone && "bg-gantt-ms-row",
        violation !== null && "bg-warn-bg",
        (activeCol !== null || inRange) && "bg-info-bg",
        dimmed && "opacity-40",
      )}
      style={{
        top,
        height: ROW_HEIGHT,
        gridTemplateColumns: float !== null ? FLOAT_TEMPLATE : GRID_TEMPLATE,
      }}
      onContextMenu={(e) => onRowContextMenu(e, item.key)}
    >
      {/* 줄 번호(누르면 행 선택 · 끌면 옮기기) + 고른 행에만 ⋯ 메뉴 (번호를 누르면 메뉴가 아니라 선택이 되게) */}
      <div
        role="gridcell"
        aria-selected={rowSelected}
        onMouseDown={(e) => {
          if (e.button !== 0) e.preventDefault(); // 우클릭도 초점을 옮기지 않는다 (위와 같다)
          if (!row || e.button !== 0) return;
          if (e.target instanceof Element && e.target.closest("button")) return;
          onRowNumberDown(e, item.key);
        }}
        data-col="row"
        className={cn(
          "group flex h-full items-center justify-end pr-1",
          STICKY_ROW_NUM,
          row && "cursor-default select-none",
          rowSelected && "bg-info-line",
        )}
      >
        {row && canEdit && (
          <GripVertical
            aria-hidden="true"
            className="absolute -left-0.5 size-3.5 cursor-grab text-faint opacity-0 group-hover:opacity-100"
          />
        )}
        {row && (
          <span
            className={cn(
              "num text-[11px]",
              rowSelected
                ? "font-semibold text-info-fg group-focus-within:invisible group-hover:invisible group-has-[[data-popup-open]]:invisible"
                : muted,
            )}
          >
            {row.row}
          </span>
        )}
        {row && canEdit && rowSelected && (
          <Menu.Root
            onOpenChange={(open) => {
              if (!open) focusGridCell();
            }}
          >
            <Menu.Trigger
              aria-label={`${row.row}행 메뉴`}
              tabIndex={-1}
              className="absolute inset-y-1.5 right-0 flex w-6 items-center justify-center rounded-md text-sub opacity-0 outline-none group-hover:opacity-100 hover:bg-track focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-cobalt data-popup-open:opacity-100"
            >
              <MoreHorizontal className="size-4" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
                <Menu.Popup aria-label="행 메뉴" finalFocus={false} className={MENU_POPUP_CLASS}>
                  {/* 메뉴는 고른 행에만 나오므로 우클릭 메뉴와 같은 항목 (UX 개선 2차) */}
                  <MenuEntries entries={menuEntries()} />
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>

      {cell(
        "name",
        <span className="flex min-w-0 items-center" style={{ paddingLeft: depth * DEPTH_INDENT }}>
          {summary ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${task?.name ? `「${task.name}」` : `${row?.row ?? ""}행 작업`} ${collapsed ? "펴기" : "접기"}`}
              aria-expanded={!collapsed}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={() => useGanttEditor.getState().toggleCollapse(item.key)}
              className="mr-px flex size-[18px] flex-none items-center justify-center rounded text-gantt-text-sub hover:bg-track"
            >
              {collapsed ? (
                <ChevronRight className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          ) : (
            <span className="w-[19px] flex-none" />
          )}
          {/* WBS 번호 — 표시만 (저장하지 않는다, DOMAIN 5.1). 선행 칸은 줄 번호다 */}
          {row && (
            <span className="num mr-1 flex-none text-[10.5px] text-gantt-text-muted">
              {row.wbs}
            </span>
          )}
          {task && milestone && <MilestoneIcon kind={milestone} />}
          {item.kind === "new" ? (
            <span className="text-faint">새 작업 이름을 입력…</span>
          ) : item.kind === "draft" ? (
            <span className="text-faint">새 작업 이름…</span>
          ) : task && task.name ? (
            <span
              className={cn(
                "truncate",
                summary && (depth === 0 ? "font-bold" : "font-semibold"),
                milestone && "font-semibold",
              )}
              title={task.name}
            >
              <Marked text={task.name} query={findQuery} />
            </span>
          ) : (
            <span className={muted}>이름 없음</span>
          )}
          {task?.note && (
            <span
              role="img"
              aria-label={`비고: ${notePreview(task.note, 200)}`}
              title={task.note}
              className="ml-1 flex flex-none items-center text-gantt-text-muted"
            >
              <StickyNote className="size-3" strokeWidth={1.8} />
            </span>
          )}
          {summary && leafCount > 0 && (
            <span
              title={`하위 작업 ${leafCount}개`}
              className="num ml-1.5 flex-none rounded-full bg-track px-1.5 text-[10.5px] leading-[16px] font-medium text-gantt-text-sub"
            >
              {leafCount}
            </span>
          )}
          {summary && lateCount > 0 && (
            // 이름 칸이 좁아 "지연" 글자 대신 주황 점 + 수 (툴팁 · 읽기 프로그램은 "하위 작업 N개 지연")
            <span
              role="img"
              aria-label={`하위 작업 ${lateCount}개 지연`}
              title={`하위 작업 ${lateCount}개가 지연 — 종료일이 지났는데 100%가 아니에요`}
              className="num ml-1 flex flex-none items-center gap-[3px] rounded-full bg-warn-bg px-1.5 text-[10.5px] leading-[16px] font-semibold text-warn-fg"
            >
              <span aria-hidden="true" className="size-[5px] rounded-full bg-gantt-warn" />
              {lateCount}
            </span>
          )}
        </span>,
      )}

      {cell(
        "duration",
        task ? (
          // 마일스톤은 "0일"(지시서 2-1) — 단위를 칸에 붙인다
          <span
            className={cn("num", summary ? sumNum : task.duration === 0 && muted)}
            title={formatDuration(summary ? task.calcDuration : task.duration)}
          >
            {summary ? task.calcDuration : task.duration}일
          </span>
        ) : null,
        "pl-0",
        "right",
      )}

      {cell(
        "start",
        task ? (
          unscheduled ? (
            <span title="일정 미정 — 날짜를 정하지 않은 작업">{dash}</span>
          ) : (
            <span className="flex min-w-0 items-center gap-px" title={violation ?? undefined}>
              {/* 수동 일정 = 핀 (모드 열 대신, P0-1). 선행 조건을 어기면 핀 자리에 경고 — 어기는 것은 수동 작업뿐이다 */}
              {violation ? (
                <TriangleAlert aria-label={violation} className="size-3 flex-none text-warn" />
              ) : (
                !summary &&
                task.mode === "manual" && (
                  // 작고 옅게 — 엑셀에서 옮긴 일정은 거의 다 수동이라 핀이 기본값처럼 많다
                  <Pin
                    aria-label="수동 일정"
                    className="size-[10px] flex-none text-faint"
                    strokeWidth={1.8}
                  />
                )
              )}
              <ShortDate
                date={task.startDate}
                className={summary ? sumNum : task.mode === "auto" ? muted : undefined}
              />
            </span>
          )
        ) : null,
      )}

      {cell(
        "end",
        // 마일스톤은 비운다(지시서 2-1), 일정 미정은 "—"
        task && !milestone ? (
          unscheduled ? (
            dash
          ) : (
            <>
              <ShortDate
                date={task.endDate}
                className={summary ? sumNum : lateDays > 0 ? "text-warn-fg" : undefined}
              />
              {lateDays > 0 && <LateDot days={lateDays} />}
            </>
          )
        ) : // 마일스톤은 종료 칸이 비어 있으니 점만
        task && milestone && lateDays > 0 ? (
          <LateDot days={lateDays} />
        ) : null,
      )}

      {cell(
        "pred",
        // 빈 칸은 비운다 — "—" 를 쓰지 않는다 (DESIGN.md Gantt 표 예외)
        // 요약 작업에도 선행이 있다 (요약 의존성, DOMAIN 4.1 2026-12-01)
        task && pred ? (
          <span className="num truncate text-[12px]" title={predTitle}>
            {pred}
          </span>
        ) : null,
      )}

      {cell(
        "owner",
        task?.owner ? (
          <span className="truncate" title={task.owner}>
            <Marked text={task.owner} query={findQuery} />
          </span>
        ) : null,
      )}

      {cell(
        "category",
        task && categoryOf(task) ? (
          <CategoryChip task={task} milestone={milestone} query={findQuery} />
        ) : null,
      )}

      {cell(
        "progress",
        // 28px 미니 막대 + n% (지시서 6장). 시작일이 지났는데 0% 면 앞에 앰버 점
        task ? (
          <span className="flex items-center whitespace-nowrap">
            {needsProgress && (
              <span
                role="img"
                aria-label="시작일이 지났지만 진척 0%"
                title="시작일이 지났지만 진척 0%"
                className="mr-[3px] size-[7px] flex-none rounded-full bg-gantt-warn"
              />
            )}
            {/* 작은 진척 막대 — 장식, 수치는 옆 글자 */}
            <span
              aria-hidden="true"
              className="h-1 w-7 flex-none overflow-hidden rounded-sm bg-gantt-border"
            >
              <span className="block h-full bg-gantt-primary" style={{ width: `${progress}%` }} />
            </span>
            <span
              className={cn(
                "num w-[26px] text-right text-[11px]",
                progress === 0 ? muted : summary ? sumNum : undefined,
              )}
            >
              {progress}%
            </span>
          </span>
        ) : null,
        "pl-0 pr-1.5",
        "right",
      )}

      {/* 여유 (임계 경로 보기일 때만, P1-5) — 고를 수 없는 읽기 칸 */}
      {float !== null && (
        <div
          role="gridcell"
          className="flex h-full items-center justify-end pr-2 text-[11px]"
          title={
            float <= 0
              ? "임계 작업 — 늦어지면 끝나는 날이 밀려요"
              : `${float}근무일 늦어져도 끝나는 날이 그대로예요`
          }
        >
          {task && (
            <span
              className={cn(
                "num",
                float <= 0 ? "font-semibold text-bad-fg" : "text-gantt-text-muted",
              )}
            >
              {floatLabel(float)}
            </span>
          )}
        </div>
      )}
    </div>
  );
});

/** 레인 왼쪽 — "◆ 마일스톤 · 8개 · 다음 D-90" + 범례 (그리드 머리글 아래 60px, 타임라인 레인과 같은 높이) */
function LaneSummary({
  count,
  next,
  legend,
}: {
  count: number;
  /** 다음 마일스톤 D-day 와 종류 (남은 것이 없으면 null) */
  next: { dDay: number; type: MilestoneTone } | null;
  /** 범례 — 구분 값마다, 구분이 없으면 "마일스톤" 하나 (milestones.ts laneLegend) */
  legend: LaneLegendItem[];
}) {
  return (
    <div
      aria-hidden="true"
      className="sticky left-0 flex w-full flex-col justify-center gap-1 border-b border-gantt-border bg-gantt-ms-lane px-3"
      style={{ height: GANTT_SIZE.milestoneLaneH }}
    >
      <span className="flex items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap text-gantt-text">
        <span
          className="size-[8px] rotate-45 rounded-[1px]"
          style={{
            background: MILESTONE_COLOR.TS.fill,
            boxShadow: `0 0 0 1px ${MILESTONE_COLOR.TS.stroke}`,
          }}
        />
        마일스톤
        <span className="font-normal text-gantt-text-muted">·</span>
        <span className="num">{count}개</span>
        {next !== null && (
          <>
            <span className="font-normal text-gantt-text-muted">·</span>
            <span className="font-normal text-gantt-text-sub">
              다음{" "}
              <b className="num font-semibold" style={{ color: MILESTONE_COLOR[next.type].text }}>
                {dDayLabel(next.dDay)}
              </b>
            </span>
          </>
        )}
      </span>
      {legend.length > 0 && (
        <span className="flex min-w-0 items-center gap-3 overflow-hidden text-[11px] whitespace-nowrap text-gantt-text-muted">
          {legend.map((l) => (
            <span key={l.label} className="flex items-center gap-1.5">
              <span
                className="size-[7px] flex-none rotate-45 rounded-[1px]"
                style={{
                  background: MILESTONE_COLOR[l.type].fill,
                  boxShadow: `0 0 0 1px ${MILESTONE_COLOR[l.type].stroke}`,
                }}
              />
              {l.label}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

export function GanttGrid({ scrollElement }: { scrollElement: HTMLDivElement | null }) {
  const view = useGanttEditor((s) => s.view);
  const collapsed = useGanttEditor((s) => s.collapsed);
  const draftAfter = useGanttEditor((s) => s.draftAfter);
  const draftAsChild = useGanttEditor((s) => s.draftAsChild);
  const canEdit = useGanttEditor((s) => s.canEdit);
  const taskById = useGanttEditor((s) => s.taskById);
  const predText = useGanttEditor((s) => s.predText);
  const selection = useGanttEditor((s) => s.selection);
  const editing = useGanttEditor((s) => s.editing);
  const cellError = useGanttEditor((s) => s.cellError);
  const rangeAnchor = useGanttEditor((s) => s.rangeAnchor);
  const rowSelect = useGanttEditor((s) => s.rowSelect);
  const milestonesOnly = useGanttEditor((s) => s.milestonesOnly);
  const hasMilestones = useGanttEditor((s) => s.hasMilestones);
  const colWidths = useGanttEditor((s) => s.colWidths);
  const filterSnap = useGanttEditor((s) => s.filterSnap);
  const findQuery = useGanttEditor((s) =>
    s.find.open && s.find.query.trim() ? s.find.query : null,
  );
  const showCritical = useGanttEditor((s) => s.showCritical);
  const headerH = headerHeightOf(hasMilestones);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const today = todayKst();

  const items = useMemo(
    () =>
      displayRows({
        view,
        collapsed,
        draftAfter,
        draftAsChild,
        canEdit,
        milestonesOnly,
        filterSnap,
      }),
    [view, collapsed, draftAfter, draftAsChild, canEdit, milestonesOnly, filterSnap],
  );
  const rowCount = useMemo(
    () =>
      ariaRowCount({
        view,
        collapsed,
        draftAfter,
        draftAsChild,
        canEdit,
        milestonesOnly,
        filterSnap,
      }),
    [view, collapsed, draftAfter, draftAsChild, canEdit, milestonesOnly, filterSnap],
  );
  // 지연 (P1-4) · 여유 (P1-5) — 문서가 바뀔 때만
  const late = useMemo(() => {
    if (!view) return null;
    const open = unscheduledInfo(view.computed.state, view.rows).leaves;
    return lateInfo(view.computed.state, view.rows, open, today);
  }, [view, today]);
  const floats = useMemo(
    () => (showCritical && view ? criticalInfo(view).float : null),
    [showCritical, view],
  );

  // 표시용 파생값 (간트 재디자인) — 일정 미정 · 하위 작업 수 · 마일스톤 종류 · 레인 요약. 문서가 바뀔 때만
  const derived = useMemo(() => {
    if (!view) return null;
    const state = view.computed.state;
    const open = unscheduledInfo(state, view.rows);
    const byId = new Map(state.tasks.map((t) => [t.id, t]));
    const leafCount = new Map<string, number>();
    for (const r of view.rows) {
      if (r.isSummary) continue;
      for (
        let p = byId.get(r.taskId)?.parentId ?? null;
        p !== null;
        p = byId.get(p)?.parentId ?? null
      )
        leafCount.set(p, (leafCount.get(p) ?? 0) + 1);
    }
    const milestones = collectMilestones(state.tasks, view.rows);
    // 선행 칸 툴팁 — "3행 「ES」 (FS)" 줄마다
    const rowOf = new Map(view.rows.map((r) => [r.taskId, r.row]));
    const predTitle = new Map<string, string[]>();
    for (const d of state.dependencies) {
      const n = rowOf.get(d.predecessorId);
      if (n === undefined) continue;
      const lag = d.lag === 0 ? "" : d.lag > 0 ? `+${d.lag}일` : `${d.lag}일`;
      const line = `${n}행 「${byId.get(d.predecessorId)?.name || "이름 없음"}」 ${d.type}${lag}`;
      predTitle.set(d.successorId, [...(predTitle.get(d.successorId) ?? []), line]);
    }
    return { open, leafCount, milestones, predTitle };
  }, [view]);
  const laneNext = useMemo(() => {
    const n = derived ? nextMilestones(derived.milestones, today) : null;
    return n ? { dDay: n.dDay, type: n.items[0]!.type } : null;
  }, [derived, today]);

  // 고른 범위 — 칸 범위(줄 · 열 번호)와 행 단위 조작 대상
  const range = useMemo(
    () => (rangeAnchor && selection ? cellRange(items, rangeAnchor, selection) : null),
    [items, rangeAnchor, selection],
  );
  const picked = useMemo(
    () => new Set(selectedKeys(items, selection, rangeAnchor, rowSelect)),
    [items, selection, rangeAnchor, rowSelect],
  );

  /** 위반 툴팁 — 작업 id → "선행 작업 3행보다 먼저 시작합니다" */
  const violationText = useMemo(() => {
    const out = new Map<string, string>();
    if (!view) return out;
    const rowOf = new Map(view.rows.map((r) => [r.taskId, r.row]));
    const depById = new Map(view.computed.state.dependencies.map((d) => [d.id, d]));
    for (const [taskId, depIds] of Object.entries(view.computed.violations)) {
      const rows = depIds
        .map((id) => depById.get(id))
        .map((d) => (d ? rowOf.get(d.predecessorId) : undefined))
        .filter((r): r is number => r !== undefined)
        .sort((a, b) => a - b);
      out.set(taskId, `선행 작업 ${rows.map((r) => `${r}행`).join(", ")}보다 먼저 시작합니다`);
    }
    return out;
  }, [view]);

  // ── 행 끌어 옮기기 (P0-5) ────────────────────────────────────────────
  const [rowDrag, setRowDrag] = useState<RowDragShow | null>(null);
  // 머리글 우클릭 메뉴 (열 너비 기본값으로)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number } | null>(null);
  // 브라우저에 저장된 열 너비 — 처음 그릴 때 한 번
  useEffect(() => {
    useGanttEditor.getState().restoreColWidths();
  }, []);
  const dragRef = useRef<RowDragState | null>(null);
  const showRef = useRef<RowDragShow | null>(null);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  /** 포인터 위치 → 놓을 자리 (줄 사이 · 깊이) */
  const locate = useCallback(
    (d: RowDragState) => {
      const s = useGanttEditor.getState();
      const body = bodyRef.current;
      const grid = gridRef.current;
      if (!s.view || !body || !grid || !scrollElement) return;
      const list = itemsRef.current;
      const y = d.clientY - body.getBoundingClientRect().top;
      const gapAt = Math.max(0, Math.min(list.length, Math.round(y / ROW_HEIGHT)));
      // 작업 줄 기준 사이 번호 (빈 입력 행 · 새 행은 세지 않는다)
      const taskRows = list.flatMap((x) => (x.kind === "task" ? [x.row] : []));
      let gap = 0;
      for (let i = 0; i < gapAt; i++) if (list[i]!.kind === "task") gap++;
      // 깊이 = 이름 칸 글자 시작에서 오른쪽으로 18px 마다 한 단계 (이름 칸은 가로로 밀려도 왼쪽에 붙어 있다)
      const nameLeft = Math.max(
        scrollElement.getBoundingClientRect().left + ROW_NUM_WIDTH,
        grid.getBoundingClientRect().left + ROW_NUM_WIDTH,
      );
      const want = (d.clientX - nameLeft - NAME_TEXT_INSET) / DEPTH_INDENT;
      const target = dropTarget(taskRows, d.moving, gap, want);
      // 선은 그 사이(작업 줄 gap 번째 앞)에 — 화면 줄 번호로
      let line = -1;
      let seen = 0;
      for (let i = 0; i < list.length && line < 0; i++) {
        if (list[i]!.kind !== "task") continue;
        if (seen === gap) line = i;
        seen++;
      }
      if (line < 0) line = list.findLastIndex((x) => x.kind === "task") + 1;
      const show = { ids: d.ids, moving: d.moving, line, target, label: dropLabel(s, target) };
      showRef.current = show;
      setRowDrag(show);
    },
    [scrollElement],
  );

  const onRowNumberDown = useCallback(
    (e: React.MouseEvent, key: string) => {
      e.preventDefault(); // 초점은 선택 칸의 입력칸에 남긴다
      const s = useGanttEditor.getState();
      if (e.shiftKey) s.selectRow(key, "range");
      else if (e.ctrlKey || e.metaKey) s.selectRow(key, "toggle");
      // 이미 고른 여러 행 가운데 하나를 누르면 끌 수 있게 선택을 두고, 끌지 않고 놓으면 그 행만
      const keepForDrag = !!s.rowSelect && s.rowSelect.rows.size > 1 && s.rowSelect.rows.has(key);
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !keepForDrag) s.selectRow(key, "only");
      if (e.shiftKey || e.ctrlKey || e.metaKey) return;
      if (!s.canEdit) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let frame = 0;
      const tick = () => {
        const d = dragRef.current;
        const el = scrollElement;
        if (d && el) {
          const r = el.getBoundingClientRect();
          const dy = d.clientY < r.top + headerH + 24 ? -12 : d.clientY > r.bottom - 24 ? 12 : 0;
          if (dy) {
            el.scrollTop += dy;
            locate(d);
          }
        }
        frame = requestAnimationFrame(tick);
      };
      const finish = (commit: boolean) => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("keydown", onKey, true);
        cancelAnimationFrame(frame);
        const show = showRef.current;
        dragRef.current = null;
        showRef.current = null;
        setRowDrag(null);
        if (commit && show) useGanttEditor.getState().dropRows(show.ids, show.target);
      };
      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          started = true;
          const now = useGanttEditor.getState();
          if (!now.view) return finish(false);
          const pickedNow = selectedTaskIds(now);
          const ids = topLevelIds(
            now.view.rows,
            new Set(pickedNow.includes(key) ? pickedNow : [key]),
          );
          dragRef.current = {
            ids,
            moving: withDescendants(now.view.rows, new Set(ids)),
            clientX: ev.clientX,
            clientY: ev.clientY,
          };
          frame = requestAnimationFrame(tick);
        }
        const d = dragRef.current;
        if (!d) return;
        d.clientX = ev.clientX;
        d.clientY = ev.clientY;
        locate(d);
      };
      const onUp = () => {
        finish(started);
        if (!started && keepForDrag) useGanttEditor.getState().selectRow(key, "only");
      };
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape") return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        finish(false);
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("keydown", onKey, true);
    },
    [locate, scrollElement, headerH],
  );

  /**
   * 우클릭 — 고른 행 안이면 선택을 두고, 아니면 그 칸(행 번호면 그 행)을 고른 뒤 메뉴 (P0-6).
   * 편집 중이던 칸은 확정한다 (select 가 확정)
   */
  const onRowContextMenu = useCallback((e: React.MouseEvent, key: string) => {
    e.preventDefault();
    const s = useGanttEditor.getState();
    const col =
      e.target instanceof Element ? e.target.closest("[data-col]")?.getAttribute("data-col") : null;
    if (!selectedTaskIds(s).includes(key)) {
      if (col === "row") s.selectRow(key, "only");
      else
        s.select({
          key,
          col: (COLUMNS as readonly string[]).includes(col ?? "") ? (col as ColumnKey) : "name",
        });
    } else if (s.editing) {
      s.commitEdit("none");
    }
    s.openContextMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    scrollMargin: headerH,
  });

  // 선택한 줄이 고정 머리글 아래에 온전히 보이게 (B1) — 가상화의 scrollToIndex 는 sticky 머리글을 빼지 않아 직접 한다.
  // 행 i 의 위치(스크롤 상자 기준) = 머리글 + i × 행 높이, 보이는 범위 = [scrollTop + 머리글, scrollTop + 높이]
  const selectedIndex = selection ? items.findIndex((r) => r.key === selection.key) : -1;
  useEffect(() => {
    const el = scrollElement;
    if (selectedIndex < 0 || !el) return;
    const top = headerH + selectedIndex * ROW_HEIGHT;
    if (top < el.scrollTop + headerH) el.scrollTop = top - headerH;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, [selection, selectedIndex, scrollElement, headerH]);

  // 선택 칸이 가로로도 보이게 — 왼쪽 고정 칸(행 번호 · 이름) 밑에 숨지 않게, 오른쪽 끝 너머로 나가지 않게.
  // 칸 위치는 그려진 DOM 에서 읽는다 (이름 칸 폭이 그리드 폭에 따라 늘어난다). 줄이 아직 안 그려졌으면 건너뛴다
  useEffect(() => {
    const el = scrollElement;
    if (!el || !selection || selection.col === "name") return;
    const cell = el.querySelector<HTMLElement>("[role=gridcell][aria-selected=true]");
    const row = cell?.parentElement;
    if (!cell || !row) return;
    const fixed =
      (row.children[0] as HTMLElement).offsetWidth + (row.children[1] as HTMLElement).offsetWidth;
    const left = cell.offsetLeft;
    const right = left + cell.offsetWidth;
    if (left < el.scrollLeft + fixed) el.scrollLeft = left - fixed;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [selection, scrollElement]);

  // 그리드의 Tab 정지점 (B2) — 선택 칸의 입력칸이 그려져 있으면 그것이 정지점, 아니면 그리드 자체.
  // 그리드에 초점이 오면 선택이 없을 때 첫 칸을 고르고, 있으면 그 줄로 스크롤해 입력칸이 초점을 받게 한다
  const virtualItems = virtualizer.getVirtualItems();
  const activeRendered = selectedIndex >= 0 && virtualItems.some((v) => v.index === selectedIndex);
  const onGridFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const s = useGanttEditor.getState();
    if (!s.selection) s.move(0, 0);
    else if (scrollElement && selectedIndex >= 0)
      scrollElement.scrollTop = selectedIndex * ROW_HEIGHT;
  };

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label="작업 목록"
      aria-rowcount={rowCount}
      aria-multiselectable
      data-gantt-grid
      tabIndex={activeRendered ? -1 : 0}
      onFocus={onGridFocus}
      className="min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-cobalt focus-visible:ring-inset"
      style={{
        minWidth: GRID_MIN_WIDTH_CSS,
        ...columnStyleVars(colWidths),
      }}
    >
      <div className="sticky top-0 z-30" style={{ height: headerH }}>
        <div
          role="row"
          aria-rowindex={1}
          className="grid border-b border-gantt-border bg-white text-gantt-text-sub"
          style={{
            height: DATE_HEADER_HEIGHT,
            gridTemplateColumns: floats ? FLOAT_TEMPLATE : GRID_TEMPLATE,
          }}
        >
          {HEADERS.map((h, i) => (
            <div
              key={i}
              role="columnheader"
              title={h.title}
              onContextMenu={(e) => {
                e.preventDefault();
                setHeaderMenu({ x: e.clientX, y: e.clientY });
              }}
              className={cn(
                "relative flex min-w-0 items-center px-1 text-[12px] font-semibold whitespace-nowrap",
                h.align === "right" && "justify-end",
                i === 0 &&
                  cn(STICKY_ROW_NUM, "justify-end text-[11px] font-medium text-gantt-text-muted"),
                i === 1 && cn(STICKY_NAME, "border-r border-gantt-border pl-2"),
                i === HEADERS.length - 1 && "pr-1.5",
              )}
            >
              <span className="truncate">{h.label}</span>
              {i > 0 && (
                <ColumnResizeHandle
                  col={COLUMNS[i - 1]!}
                  label={h.label}
                  last={i === HEADERS.length - 1}
                />
              )}
            </div>
          ))}
          {floats && (
            <div
              role="columnheader"
              title="전체 여유일 — 이만큼 늦어져도 일정 끝이 그대로 (0 이하 = 임계 작업)"
              className="flex items-center justify-end pr-2 text-[12px] font-semibold whitespace-nowrap text-bad-fg"
            >
              여유
            </div>
          )}
        </div>
        {hasMilestones && (
          <LaneSummary
            count={derived?.milestones.length ?? 0}
            next={laneNext}
            legend={derived ? laneLegend(derived.milestones) : []}
          />
        )}
      </div>
      <div ref={bodyRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualItems.map((v) => {
          const item = items[v.index]!;
          const active = selection?.key === item.key ? selection.col : null;
          const inCellRange = !!range && v.index >= range.r0 && v.index <= range.r1;
          const isPicked = picked.has(item.key);
          const task = item.kind === "task" ? taskById.get(item.key) : undefined;
          const summary = item.kind === "task" && item.row.isSummary;
          const open = !!task && !!derived?.open.leaves.has(task.id);
          return (
            <GridRow
              key={item.key}
              item={item}
              task={task}
              pred={task ? (predText.get(task.id) ?? "") : ""}
              predTitle={task ? (derived?.predTitle.get(task.id)?.join("\n") ?? "") : ""}
              milestone={task && !summary && task.duration === 0 ? milestoneKindOf(task) : null}
              unscheduled={open || (!!task && !!derived?.open.groups.has(task.id))}
              leafCount={task ? (derived?.leafCount.get(task.id) ?? 0) : 0}
              needsProgress={
                !!task && needsProgressInput(task, { isSummary: summary, unscheduled: open, today })
              }
              lateDays={task ? (late?.finish.get(task.id) ?? 0) : 0}
              lateCount={task && summary ? (late?.summaryCount.get(task.id) ?? 0) : 0}
              findQuery={findQuery}
              float={floats ? (task ? (floats.get(task.id) ?? 0) : 0) : null}
              activeCol={active}
              editingValue={active && editing && editing.key === item.key ? editing.value : null}
              error={
                cellError && cellError.key === item.key && cellError.col === active
                  ? cellError.message
                  : null
              }
              violation={task ? (violationText.get(task.id) ?? null) : null}
              collapsed={collapsed.has(item.key)}
              canEdit={canEdit}
              top={v.start - headerH}
              rowSelected={!!rowSelect?.rows.has(item.key)}
              inRange={inCellRange || (!!rowSelect && isPicked)}
              rangeC0={inCellRange ? range.c0 : -1}
              rangeC1={inCellRange ? range.c1 : -1}
              dimmed={!!rowDrag?.moving.has(item.key)}
              onRowNumberDown={onRowNumberDown}
              onRowContextMenu={onRowContextMenu}
            />
          );
        })}
        {rowDrag && (
          <>
            {/* 놓일 자리 — 선 + 깊이 동그라미 + 안내 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-0 z-40 h-0.5 bg-cobalt"
              style={{
                top: rowDrag.line * ROW_HEIGHT - 1,
                left: ROW_NUM_WIDTH + NAME_TEXT_INSET + rowDrag.target.depth * DEPTH_INDENT,
              }}
            >
              <span className="absolute -top-1 -left-2.5 size-2.5 rounded-full border-2 border-cobalt bg-white" />
            </div>
            <div
              role="status"
              className="pointer-events-none absolute z-40 rounded-md bg-ink px-2 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-[0_4px_12px_rgba(16,24,40,0.2)]"
              style={{
                top: rowDrag.line * ROW_HEIGHT + 6,
                left: ROW_NUM_WIDTH + NAME_TEXT_INSET + rowDrag.target.depth * DEPTH_INDENT + 12,
              }}
            >
              {rowDrag.label}
            </div>
          </>
        )}
      </div>
      <DatePicker />
      <HeaderContextMenu at={headerMenu} onClose={() => setHeaderMenu(null)} />
    </div>
  );
}
