import { describe, expect, it } from "vitest";

import { FLOAT_COLUMN_WIDTH, gridPaneWidth, savedGridWidth, SPLIT_LIMITS } from "./split-width";

/** 표 | 차트 경계 폭 — 임계 경로(여유 열)를 켜도 이름 칸 폭이 그대로 (2026-12-01) */

const WIDE = 1600;

describe("왼쪽 표 폭", () => {
  it("저장 폭이 없으면 기본 640", () => {
    expect(gridPaneWidth(null, false, WIDE)).toBe(640);
  });

  it("여유 열이 보이면 기본 폭 + 48", () => {
    expect(FLOAT_COLUMN_WIDTH).toBe(48);
    expect(gridPaneWidth(null, true, WIDE)).toBe(688);
  });

  it("사용자가 끌어 정한 폭이 있으면 그 폭 + 48, 끄면 그 폭 그대로", () => {
    expect(gridPaneWidth(800, true, WIDE)).toBe(848);
    expect(gridPaneWidth(800, false, WIDE)).toBe(800);
  });

  it("차트가 최소 폭보다 좁아지면 그때만 표 폭을 줄인다 (이름 칸에서 빠진다)", () => {
    const max = 1000 - SPLIT_LIMITS.minTimeline - SPLIT_LIMITS.splitter;
    expect(gridPaneWidth(640, true, 1000)).toBe(max);
    expect(gridPaneWidth(640, false, 1000)).toBe(640);
  });

  it("최소 폭 아래로는 줄지 않는다 · 정수", () => {
    expect(gridPaneWidth(100, false, WIDE)).toBe(SPLIT_LIMITS.minGrid);
    expect(gridPaneWidth(700.6, false, WIDE)).toBe(701);
  });

  it("화면 폭을 아직 모르면(0) 1200 으로 친다", () => {
    expect(gridPaneWidth(2000, false, 0)).toBe(1200 - 320 - 6);
  });
});

describe("끈 폭 → 저장 폭", () => {
  it("여유 열이 보일 때 끈 폭은 48 을 빼고 저장한다 — 끄면 이름 칸 폭이 같다", () => {
    expect(savedGridWidth(900, true)).toBe(852);
    expect(gridPaneWidth(savedGridWidth(900, true), true, WIDE)).toBe(900);
    expect(savedGridWidth(900, false)).toBe(900);
  });

  it("저장 폭도 최소 폭 아래로는 안 된다", () => {
    expect(savedGridWidth(300, true)).toBe(SPLIT_LIMITS.minGrid);
  });
});
