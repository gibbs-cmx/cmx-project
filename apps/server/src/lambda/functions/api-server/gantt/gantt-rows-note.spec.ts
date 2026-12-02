import type { GanttTask } from "@plan/gantt";
import type { GanttTask as GanttTaskRow } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { diffById, rowToTask, sameTask } from "./gantt-rows";

/** 비고(note) 저장 — DOMAIN.md 3장 (2026-12-01 수정안). DB 는 null, 도메인 값은 필드 없음 */

const base: GanttTask = {
  id: "a",
  parentId: null,
  sortKey: "a",
  name: "a",
  mode: "auto",
  duration: 1,
  progress: 0,
  manualStart: null,
  startDate: "2026-11-16",
  endDate: "2026-11-16",
  calcDuration: 1,
  calcProgress: 0,
};

function row(note: string | null): GanttTaskRow {
  const d = new Date(Date.UTC(2026, 10, 16));
  return {
    planId: 1,
    id: "a",
    parentId: null,
    sortKey: "a",
    name: "a",
    mode: "auto",
    duration: 1,
    progress: 0,
    manualStart: null,
    owner: null,
    note,
    category: null,
    startDate: d,
    endDate: d,
    calcDuration: 1,
    calcProgress: 0,
    createdAt: d,
    updatedAt: d,
  };
}

describe("비고 저장 행", () => {
  it("DB null → 필드 없음, 값이 있으면 그대로", () => {
    expect(rowToTask(row(null))).toEqual(base);
    expect("note" in rowToTask(row(null))).toBe(false);
    expect(rowToTask(row("산출물: 회로도\n검토 완료")).note).toBe("산출물: 회로도\n검토 완료");
  });

  it("비고만 달라져도 바뀐 행 — 적기 · 고치기 · 지우기", () => {
    const withNote = { ...base, note: "PM" };
    expect(sameTask(base, withNote)).toBe(false);
    expect(sameTask(withNote, { ...base, note: "QA" })).toBe(false);
    expect(sameTask(withNote, base)).toBe(false);
    expect(sameTask(withNote, { ...base, note: "PM" })).toBe(true);
    expect(diffById([base], [withNote], sameTask).updated).toEqual([withNote]);
  });
});
