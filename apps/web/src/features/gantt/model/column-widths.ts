/**
 * 표 열 너비 (2026-12-01, 사용자 요청 — 머리글 경계를 끌어 조절) — 순수 함수.
 * 기본 합 640px = 왼쪽 표 기본 폭(gantt-tokens leftPaneW) — 1440px 화면에서 가로 스크롤 없이 모든 열.
 * 줄 번호 칸은 조절하지 않는다(26px 고정 — 이름 칸 sticky 위치가 거기에 맞춰 있다).
 * 이름 칸은 "최소 폭"이다 — 표가 넓으면 남는 폭을 이름 칸이 가진다(grid minmax(이름, 1fr)).
 * 너비는 브라우저에 하나(일정마다가 아니라 사용자 전체) — 읽을 때 값마다 최소/최대로 자른다.
 */
import { COLUMNS, type ColumnKey } from "./keymap";

/** 줄 번호 칸 폭 (고정) */
export const ROW_NUMBER_WIDTH = 26;

export type ColumnWidths = Record<ColumnKey, number>;

/** 기본 폭 — 이름 208 · 기간 42 · 시작 84(핀 자리) · 종료 74 · 선행 36 · 담당 44 · 구분 56 · 진척 70(점 · 28px 막대 · %) */
export const DEFAULT_COLUMN_WIDTHS: ColumnWidths = {
  name: 208,
  duration: 42,
  start: 84,
  end: 74,
  pred: 36,
  owner: 44,
  category: 56,
  progress: 70,
};

/** 열마다 최소 · 최대 — 최소는 내용이 깨지지 않는 값(날짜 "26.11.16 월", 진척 막대 + "100%") */
export const COLUMN_WIDTH_LIMITS: Record<ColumnKey, { min: number; max: number }> = {
  name: { min: 120, max: 800 },
  duration: { min: 36, max: 120 },
  start: { min: 84, max: 160 },
  end: { min: 74, max: 160 },
  pred: { min: 32, max: 240 },
  owner: { min: 36, max: 240 },
  category: { min: 36, max: 200 },
  progress: { min: 64, max: 140 },
};

/** 최소 · 최대로 자른 정수 폭 */
export function clampColumnWidth(col: ColumnKey, width: number): number {
  const { min, max } = COLUMN_WIDTH_LIMITS[col];
  if (!Number.isFinite(width)) return DEFAULT_COLUMN_WIDTHS[col];
  return Math.min(max, Math.max(min, Math.round(width)));
}

/**
 * 내용에 맞춘 폭 (경계 두 번 누르기, Excel 처럼) — 머리글 · 보이는 칸 내용 폭 가운데 가장 넓은 것 + 칸 여백, 최소 · 최대로 자른다.
 * 가상 스크롤이라 그려진(보이는) 행만 잰다
 */
export function fitColumnWidth(
  col: ColumnKey,
  contentWidths: readonly number[],
  padding: number,
): number {
  const widest = contentWidths.reduce((m, w) => (w > m ? w : m), 0);
  return clampColumnWidth(col, Math.ceil(widest + padding));
}

/** 표 전체 최소 폭 — 줄 번호 + 열 폭 합 */
export function totalColumnWidth(widths: ColumnWidths): number {
  return COLUMNS.reduce((sum, c) => sum + widths[c], ROW_NUMBER_WIDTH);
}

/** 저장된 글자(JSON) → 폭. 모르는 열 · 잘못된 값은 기본값, 범위 밖은 자른다 */
export function parseColumnWidths(raw: string | null): ColumnWidths {
  const out: ColumnWidths = { ...DEFAULT_COLUMN_WIDTHS };
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof data !== "object" || data === null) return out;
  for (const c of COLUMNS) {
    const v: unknown = (data as Record<string, unknown>)[c];
    if (typeof v === "number" && Number.isFinite(v)) out[c] = clampColumnWidth(c, v);
  }
  return out;
}

/** 열 폭 CSS 변수 이름 — 끄는 동안에는 이 변수 하나만 바꾼다 (행 1,000개를 다시 그리지 않게) */
export const columnVar = (col: ColumnKey) => `--gantt-col-${col}`;

/** grid-template-columns — 줄 번호 고정, 이름은 최소 폭 + 남는 폭, 나머지는 CSS 변수 */
export const GRID_TEMPLATE = [
  `${ROW_NUMBER_WIDTH}px`,
  ...COLUMNS.map((c) =>
    c === "name" ? `minmax(var(${columnVar(c)}),1fr)` : `var(${columnVar(c)})`,
  ),
].join(" ");

/** 폭 → 표 바깥 상자의 style 변수 */
export function columnStyleVars(widths: ColumnWidths): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of COLUMNS) out[columnVar(c)] = `${widths[c]}px`;
  return out;
}

/** 표 최소 폭 CSS — 열 변수 합 (끄는 중에도 변수만 바꾸면 가로 스크롤 폭이 따라온다) */
export const GRID_MIN_WIDTH_CSS = `calc(${ROW_NUMBER_WIDTH}px + ${COLUMNS.map((c) => `var(${columnVar(c)})`).join(" + ")})`;
