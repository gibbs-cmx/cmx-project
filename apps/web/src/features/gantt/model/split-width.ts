/**
 * 표 | 차트 경계 폭 — 순수 함수 (2026-12-01).
 * 임계 경로 보기의 "여유" 열(48px)이 보이면 왼쪽 표를 그만큼 넓혀 이름 칸 폭이 그대로이게 한다.
 * 저장하는 폭은 여유 열을 뺀 폭이다 — 켜고 끄며 끌어도 끄면 원래 표 폭으로 돌아온다.
 * 차트가 최소 폭보다 좁아질 때만 표 폭이 줄고, 그만큼 이름 칸에서 빠진다(그리드 FLOAT_TEMPLATE).
 */

/** 왼쪽 표 기본 폭 — 열 기본 폭 합 (gantt-tokens leftPaneW 와 같다) */
const DEFAULT_GRID_WIDTH = 640;
/** 화면 폭을 아직 모를 때 */
const FALLBACK_CONTAINER = 1200;

export const SPLIT_LIMITS = { minGrid: 280, minTimeline: 320, splitter: 6 } as const;

/** 여유 열 폭 (임계 경로 보기일 때 맨 뒤) */
export const FLOAT_COLUMN_WIDTH = 48;

/** 지금 화면 폭에 맞춰 자른 정수 표 폭 */
function clampGrid(width: number, containerWidth: number): number {
  const max =
    (containerWidth || FALLBACK_CONTAINER) - SPLIT_LIMITS.minTimeline - SPLIT_LIMITS.splitter;
  return Math.round(Math.max(SPLIT_LIMITS.minGrid, Math.min(width, max)));
}

/** 보이는 표 폭 — 저장 폭(없으면 기본) + 여유 열, 화면 폭에 맞춰 자른다 */
export function gridPaneWidth(
  saved: number | null,
  floatColumn: boolean,
  containerWidth: number,
): number {
  const base = saved ?? DEFAULT_GRID_WIDTH;
  return clampGrid(base + (floatColumn ? FLOAT_COLUMN_WIDTH : 0), containerWidth);
}

/** 끌거나 키로 옮긴 보이는 폭 → 저장 폭 (여유 열 폭을 뺀다) */
export function savedGridWidth(paneWidth: number, floatColumn: boolean): number {
  return Math.round(
    Math.max(SPLIT_LIMITS.minGrid, paneWidth - (floatColumn ? FLOAT_COLUMN_WIDTH : 0)),
  );
}

/** 끄는 중 · 키 이동의 보이는 폭 (화면 폭에 맞춰 자른다) */
export function clampPaneWidth(width: number, containerWidth: number): number {
  return clampGrid(width, containerWidth);
}
