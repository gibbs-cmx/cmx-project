/**
 * 그리드 키보드 — 키 하나가 무슨 조작인지 정한다 (순수 함수, 스프레드시트 관례).
 * 실제 실행은 스토어가 한다. 편집 중 방향키 좌우 · Ctrl+Z 는 글자 입력칸의 기본 동작에 맡긴다.
 */

/**
 * 그리드 열 — 화면 순서 (MS Project 기본: 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 진척). 행 번호는 선택하지 않는다.
 * UX 개선 2차(P0-1): "모드" 열을 없앴다(수동 일정은 시작일 칸의 핀), WBS 열은 그리지 않는다.
 * 2026-12-01: 담당 뒤에 "구분"(category — 막대 색 · 범례) 열. 비고(note)는 열이 아니다(쪽지 아이콘 · 편집 상자)
 */
export const COLUMNS = [
  "name",
  "duration",
  "start",
  "end",
  "pred",
  "owner",
  "category",
  "progress",
] as const;
export type ColumnKey = (typeof COLUMNS)[number];

export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** IME 조합 중 (한글 입력) — 이때의 Enter · 방향키는 조합 확정용이라 무시한다 */
  isComposing: boolean;
}

export interface KeyContext {
  editing: boolean;
  column: ColumnKey;
  canEdit: boolean;
  /** 편집 중이 아닐 때 Esc 를 눌렀다 — Tab/Shift+Tab 은 브라우저 초점 이동 (그리드에서 나가기) */
  tabLeavesGrid?: boolean;
  /** 지금 칸이 작업 줄인가 — 빈 입력 행 · 바로 아래 새 행이면 false (글자를 치면 이름 편집이 시작돼야 한다). 생략 = true */
  taskRow?: boolean;
}

export type KeyAction =
  | { type: "move"; rows: number; cols: number }
  /** Tab / Shift+Tab — 옆 칸 · 앞 칸 (편집 중이면 확정 뒤, 줄 끝에서는 다음 줄 첫 칸) */
  | { type: "tab"; dir: 1 | -1 }
  /** Shift+방향키 — 칸 범위 · 행 선택을 넓힌다 */
  | { type: "extend"; rows: number; cols: number }
  /** Alt+Shift+↑/↓ — 고른 행을 위 · 아래로 옮긴다 */
  | { type: "moveRows"; delta: -1 | 1 }
  /** Ctrl+F2 — 고른 행을 순서대로 연결 (MS Project 와 같은 키) */
  | { type: "linkRows" }
  | { type: "moveEdge"; to: "first" | "last" }
  | { type: "startEdit" }
  /** enter = Enter 확정 (이름 칸이면 아래에 새 행), down · up = 확정 후 이동 */
  | { type: "commit"; then: "enter" | "down" | "up" }
  | { type: "cancel" }
  | { type: "indent" }
  | { type: "outdent" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" }
  | { type: "deleteRow" }
  /** Insert — 지금 행 위에 작업 넣기, Ctrl+Enter — 아래에 */
  | { type: "insertAbove" }
  | { type: "insertBelow" }
  /** ? — 단축키 패널 */
  | { type: "help" }
  /** Shift+F10 · 메뉴 키 — 우클릭 메뉴 */
  | { type: "menu" }
  /** 편집 중 날짜 칸 Alt+↓ — 달력으로 초점 */
  | { type: "openPicker" }
  /** M — 고른 행(리프)을 마일스톤으로 (기간 0, 간트 재디자인) */
  | { type: "milestone" }
  /** Shift+F2 — 비고 편집 상자 (Excel 의 메모 편집 키, 2026-12-01) */
  | { type: "note" }
  /** Ctrl+D — 고른 칸 범위의 맨 위 값을 아래로 채우기 (Excel, UX 개선 P1-7) */
  | { type: "fillDown" }
  /** 이름 칸 Alt+← / Alt+→ — 요약 작업 접기 / 펴기 */
  | { type: "collapse" }
  | { type: "expand" }
  | { type: "none" };

const NONE: KeyAction = { type: "none" };

/** Alt+Shift+방향키 — ↑/↓ 행 옮기기, →/← 들여쓰기 · 내어쓰기 (MS Project 키). 아니면 null */
function altShiftArrow(e: KeyInput): KeyAction | null {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === "ArrowUp" || e.key === "ArrowDown")
    return { type: "moveRows", delta: e.key === "ArrowUp" ? -1 : 1 };
  if (e.key === "ArrowRight") return { type: "indent" };
  if (e.key === "ArrowLeft") return { type: "outdent" };
  return null;
}

export function decideKey(e: KeyInput, ctx: KeyContext): KeyAction {
  if (e.isComposing || e.key === "Process") return NONE;
  const mod = e.ctrlKey || e.metaKey;

  if (ctx.editing) {
    // Enter = 확정 (이름 칸이면 스토어가 아래에 새 행을 연다), Esc = 취소, Tab = 확정 후 옆 칸
    if (e.key === "Enter" && mod && !e.altKey) return { type: "insertBelow" };
    if (e.key === "Enter" && !mod && !e.altKey) return { type: "commit", then: "enter" };
    if (e.key === "Escape") return { type: "cancel" };
    if (e.key === "Tab") return { type: "tab", dir: e.shiftKey ? -1 : 1 };
    // Alt+Shift+방향키 = 확정 후 행 옮기기 · 들여쓰기 · 내어쓰기
    const structural = altShiftArrow(e);
    if (structural) return structural;
    // 날짜 칸 Alt+↓ = 달력으로
    if (
      e.altKey &&
      !e.shiftKey &&
      e.key === "ArrowDown" &&
      (ctx.column === "start" || ctx.column === "end")
    )
      return { type: "openPicker" };
    // 위아래 방향키 = 확정 후 이동 (좌우는 글자 안에서)
    if (e.key === "ArrowUp" && !mod) return { type: "commit", then: "up" };
    if (e.key === "ArrowDown" && !mod) return { type: "commit", then: "down" };
    return NONE;
  }

  // 되돌리기 — 편집 중이 아닐 때만 (편집 중이면 글자 입력칸의 되돌리기)
  if (mod && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === "z") return ctx.canEdit ? (e.shiftKey ? { type: "redo" } : { type: "undo" }) : NONE;
    if (k === "y") return ctx.canEdit ? { type: "redo" } : NONE;
    if (k === "d") return ctx.canEdit ? { type: "fillDown" } : NONE;
    if (e.key === "Delete" || e.key === "Backspace")
      return ctx.canEdit ? { type: "deleteRow" } : NONE;
    if (e.key === "F2") return ctx.canEdit ? { type: "linkRows" } : NONE;
    if (e.key === "Enter") return ctx.canEdit ? { type: "insertBelow" } : NONE;
    if (e.key === "ArrowUp") return { type: "moveEdge", to: "first" };
    if (e.key === "ArrowDown") return { type: "moveEdge", to: "last" };
    return NONE;
  }

  // Alt+Shift+방향키 = 행 옮기기 · 들여쓰기 · 내어쓰기 — 접기 · 펴기(Alt+←/→)보다 먼저 본다
  const structural = altShiftArrow(e);
  if (structural) return ctx.canEdit ? structural : NONE;

  // 이름 칸 Alt+← / Alt+→ = 접기 / 펴기 (열람 전용에서도)
  if (e.altKey && ctx.column === "name" && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
    return { type: e.key === "ArrowLeft" ? "collapse" : "expand" };

  // ? = 단축키 패널, Shift+F10 · 메뉴 키 = 우클릭 메뉴 (열람 전용도)
  if (e.key === "?" && !e.altKey) return { type: "help" };
  if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") return { type: "menu" };

  // Shift+F2 = 비고 편집 (작업 줄에서만)
  if (e.key === "F2" && e.shiftKey && !e.altKey)
    return ctx.canEdit && ctx.taskRow !== false ? { type: "note" } : NONE;

  // M = 마일스톤으로 (간트 재디자인). 작업 줄에서만 — 빈 입력 행에서는 이름의 첫 글자다
  if ((e.key === "m" || e.key === "M") && !e.altKey)
    return ctx.canEdit && ctx.taskRow !== false ? { type: "milestone" } : NONE;

  // Shift+방향키 = 선택 넓히기 (열람 전용도 — 복사할 수 있게)
  if (e.shiftKey && !e.altKey) {
    if (e.key === "ArrowUp") return { type: "extend", rows: -1, cols: 0 };
    if (e.key === "ArrowDown") return { type: "extend", rows: 1, cols: 0 };
    if (e.key === "ArrowLeft") return { type: "extend", rows: 0, cols: -1 };
    if (e.key === "ArrowRight") return { type: "extend", rows: 0, cols: 1 };
  }

  switch (e.key) {
    case "ArrowUp":
      return { type: "move", rows: -1, cols: 0 };
    case "ArrowDown":
      return { type: "move", rows: 1, cols: 0 };
    case "ArrowLeft":
      return { type: "move", rows: 0, cols: -1 };
    case "ArrowRight":
      return { type: "move", rows: 0, cols: 1 };
    case "Home":
      return { type: "move", rows: 0, cols: -COLUMNS.length };
    case "End":
      return { type: "move", rows: 0, cols: COLUMNS.length };
    case "Tab":
      // Esc 뒤에는 브라우저 초점 이동 — 그리드에서 나간다. 아니면 옆 칸 (Excel · MS Project, P0-2)
      if (ctx.tabLeavesGrid) return NONE;
      return { type: "tab", dir: e.shiftKey ? -1 : 1 };
    case "Insert":
      return ctx.canEdit ? { type: "insertAbove" } : NONE;
    case "Enter":
    case "F2":
      return ctx.canEdit ? { type: "startEdit" } : NONE;
    case "Delete":
    case "Backspace":
      return ctx.canEdit ? { type: "clear" } : NONE;
    case "Escape":
      return { type: "cancel" };
    default:
      return NONE;
  }
}
