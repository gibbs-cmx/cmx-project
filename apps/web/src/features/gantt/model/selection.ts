/**
 * 여러 행 · 칸 범위 선택 — 순수 함수 (React 없음).
 * 선택은 세 가지가 겹친다: 지금 칸(selection) + 칸 범위의 시작 칸(rangeAnchor, Shift) + 행 선택(rowSelect, 행 번호 클릭 · Ctrl).
 * 행 단위 조작(들여쓰기 · 삭제 · 연결 · 옮기기)은 selectedKeys 가 고른 작업에 한꺼번에 한다.
 */
import type { TaskRow } from "@plan/gantt";

import { COLUMNS, type ColumnKey } from "./keymap";

export interface CellPos {
  key: string;
  col: ColumnKey;
}

/** 행 번호로 고른 행 — anchor = Shift 범위의 시작 행 */
export interface RowSelect {
  rows: ReadonlySet<string>;
  anchor: string;
}

/** 화면 줄 하나 — 작업 줄만 kind "task" */
export interface KeyedItem {
  key: string;
  kind: string;
}

/** 칸 범위 — 화면 줄 번호(0부터) · 열 번호(COLUMNS) 모두 양 끝 포함 */
export interface CellRange {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** 화면 줄 a ~ b 사이(양 끝 포함, 순서 무관)의 작업 줄 키 — 화면 순서대로 */
export function keysBetween(items: readonly KeyedItem[], a: string, b: string): string[] {
  const i = items.findIndex((x) => x.key === a);
  const j = items.findIndex((x) => x.key === b);
  if (i < 0 || j < 0) return [];
  const out: string[] = [];
  for (let k = Math.min(i, j); k <= Math.max(i, j); k++)
    if (items[k]!.kind === "task") out.push(items[k]!.key);
  return out;
}

/** 시작 칸 ~ 지금 칸의 사각형 (둘 중 하나가 화면에 없으면 null) */
export function cellRange(
  items: readonly KeyedItem[],
  anchor: CellPos,
  focus: CellPos,
): CellRange | null {
  const i = items.findIndex((x) => x.key === anchor.key);
  const j = items.findIndex((x) => x.key === focus.key);
  if (i < 0 || j < 0) return null;
  const a = COLUMNS.indexOf(anchor.col);
  const b = COLUMNS.indexOf(focus.col);
  return { r0: Math.min(i, j), r1: Math.max(i, j), c0: Math.min(a, b), c1: Math.max(a, b) };
}

/**
 * 행 단위 조작의 대상 — 화면 순서대로 작업 키.
 * 행 선택이 있으면 그 행들, 칸 범위가 있으면 범위에 걸친 행들, 아니면 지금 칸의 행 하나 (빈 입력 행 · 새 행은 빠진다)
 */
export function selectedKeys(
  items: readonly KeyedItem[],
  selection: CellPos | null,
  rangeAnchor: CellPos | null,
  rowSelect: RowSelect | null,
): string[] {
  if (rowSelect)
    return items.filter((x) => x.kind === "task" && rowSelect.rows.has(x.key)).map((x) => x.key);
  if (!selection) return [];
  if (rangeAnchor) {
    const r = cellRange(items, rangeAnchor, selection);
    if (r) {
      const out: string[] = [];
      for (let k = r.r0; k <= r.r1; k++) if (items[k]!.kind === "task") out.push(items[k]!.key);
      return out;
    }
  }
  const item = items.find((x) => x.key === selection.key);
  return item?.kind === "task" ? [item.key] : [];
}

/**
 * 고른 작업 가운데 상위가 함께 골라지지 않은 것만 — 행 순서대로.
 * 요약 작업을 고르면 하위는 따라가므로(들여쓰기 · 옮기기 · 삭제) 하위를 따로 다루지 않는다
 */
export function topLevelIds(rows: readonly TaskRow[], ids: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let insideDepth = Infinity;
  for (const r of rows) {
    if (r.depth > insideDepth) continue;
    insideDepth = Infinity;
    if (ids.has(r.taskId)) {
      out.push(r.taskId);
      insideDepth = r.depth;
    }
  }
  return out;
}

/** 고른 작업과 그 하위 전부 */
export function withDescendants(rows: readonly TaskRow[], ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  let insideDepth = Infinity;
  for (const r of rows) {
    if (r.depth > insideDepth) {
      out.add(r.taskId);
      continue;
    }
    insideDepth = Infinity;
    if (ids.has(r.taskId)) {
      out.add(r.taskId);
      insideDepth = r.depth;
    }
  }
  return out;
}
