import { describe, expect, it } from "vitest";

import {
  clampColumnWidth,
  columnStyleVars,
  DEFAULT_COLUMN_WIDTHS,
  fitColumnWidth,
  GRID_TEMPLATE,
  parseColumnWidths,
  totalColumnWidth,
} from "./column-widths";

/** 표 열 너비 조절 (2026-12-01) */

describe("열 너비", () => {
  it("기본 합 = 왼쪽 표 기본 폭 640px", () => {
    expect(totalColumnWidth(DEFAULT_COLUMN_WIDTHS)).toBe(640);
  });

  it("최소 · 최대로 자르고 정수로", () => {
    expect(clampColumnWidth("name", 50)).toBe(120);
    expect(clampColumnWidth("name", 2000)).toBe(800);
    expect(clampColumnWidth("start", 10)).toBe(84);
    expect(clampColumnWidth("owner", 99.6)).toBe(100);
    expect(clampColumnWidth("owner", Number.NaN)).toBe(DEFAULT_COLUMN_WIDTHS.owner);
  });

  it("내용 맞춤 — 가장 넓은 내용 + 여백, 최소 · 최대 안", () => {
    expect(fitColumnWidth("owner", [30, 81.2, 12], 10)).toBe(92);
    expect(fitColumnWidth("owner", [], 10)).toBe(36);
    expect(fitColumnWidth("name", [5000], 10)).toBe(800);
  });

  it("저장 글자 읽기 — 잘못된 값 · 모르는 열은 기본값, 범위 밖은 자른다", () => {
    expect(parseColumnWidths(null)).toEqual(DEFAULT_COLUMN_WIDTHS);
    expect(parseColumnWidths("{깨진")).toEqual(DEFAULT_COLUMN_WIDTHS);
    expect(parseColumnWidths("[1,2]")).toEqual(DEFAULT_COLUMN_WIDTHS);
    const w = parseColumnWidths(JSON.stringify({ name: 300, owner: "x", pred: 1, zzz: 5 }));
    expect(w).toEqual({ ...DEFAULT_COLUMN_WIDTHS, name: 300, pred: 32 });
  });

  it("CSS 변수 · 템플릿 — 이름은 최소 폭 + 남는 폭", () => {
    expect(columnStyleVars(DEFAULT_COLUMN_WIDTHS)["--gantt-col-name"]).toBe("208px");
    expect(
      GRID_TEMPLATE.startsWith("26px minmax(var(--gantt-col-name),1fr) var(--gantt-col-duration)"),
    ).toBe(true);
  });
});
