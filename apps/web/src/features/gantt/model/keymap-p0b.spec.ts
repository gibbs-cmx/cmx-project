import { describe, expect, it } from "vitest";

import { type ColumnKey, COLUMNS, decideKey, type KeyInput } from "./keymap";

/** UX 개선 2차 — 열 순서 · 들여쓰기 키 · 넣기 · 단축키 패널 · 달력 · 메뉴 키 */

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...mods,
});
const ctx = (editing: boolean, column: ColumnKey = "name", canEdit = true) => ({
  editing,
  column,
  canEdit,
});

describe("열 순서 (P0-1)", () => {
  it("이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 진척 — 모드 · WBS 없음", () => {
    // 2026-12-01: 담당 뒤에 구분
    expect(COLUMNS).toEqual([
      "name",
      "duration",
      "start",
      "end",
      "pred",
      "owner",
      "category",
      "progress",
    ]);
  });
});

describe("들여쓰기 · 내어쓰기 = Alt+Shift+→/← (P0-2)", () => {
  const right = key("ArrowRight", { altKey: true, shiftKey: true });
  const left = key("ArrowLeft", { altKey: true, shiftKey: true });

  it("편집 중이 아니면 바로, 편집 중이면 확정 뒤 (스토어가 확정한다)", () => {
    expect(decideKey(right, ctx(false))).toEqual({ type: "indent" });
    expect(decideKey(left, ctx(false))).toEqual({ type: "outdent" });
    expect(decideKey(right, ctx(true))).toEqual({ type: "indent" });
    expect(decideKey(left, ctx(true, "duration"))).toEqual({ type: "outdent" });
  });

  it("이름 칸에서도 접기 · 펴기(Alt+←/→)보다 먼저", () => {
    expect(decideKey(right, ctx(false, "name"))).toEqual({ type: "indent" });
    expect(decideKey(key("ArrowRight", { altKey: true }), ctx(false, "name"))).toEqual({
      type: "expand",
    });
  });

  it("행 옮기기(Alt+Shift+↑/↓)와 겹치지 않는다, 열람 전용은 없음", () => {
    expect(decideKey(key("ArrowUp", { altKey: true, shiftKey: true }), ctx(false))).toEqual({
      type: "moveRows",
      delta: -1,
    });
    expect(decideKey(right, ctx(false, "name", false))).toEqual({ type: "none" });
    expect(decideKey(left, ctx(false, "name", false))).toEqual({ type: "none" });
  });
});

describe("작업 넣기 (P0-6)", () => {
  it("Insert = 위에, Ctrl/⌘+Enter = 아래에 (편집 중이면 확정 뒤), 열람 전용은 없음", () => {
    expect(decideKey(key("Insert"), ctx(false))).toEqual({ type: "insertAbove" });
    expect(decideKey(key("Enter", { ctrlKey: true }), ctx(false))).toEqual({
      type: "insertBelow",
    });
    expect(decideKey(key("Enter", { metaKey: true }), ctx(true))).toEqual({ type: "insertBelow" });
    expect(decideKey(key("Insert"), ctx(false, "name", false))).toEqual({ type: "none" });
    expect(decideKey(key("Enter", { ctrlKey: true }), ctx(false, "name", false))).toEqual({
      type: "none",
    });
  });
});

describe("단축키 패널 · 메뉴 (P0-6)", () => {
  it("? = 단축키 패널 (편집 중이 아닐 때, 열람 전용도)", () => {
    expect(decideKey(key("?", { shiftKey: true }), ctx(false))).toEqual({ type: "help" });
    expect(decideKey(key("?"), ctx(false, "start", false))).toEqual({ type: "help" });
    // 편집 중이면 글자
    expect(decideKey(key("?", { shiftKey: true }), ctx(true))).toEqual({ type: "none" });
  });

  it("Shift+F10 · 메뉴 키 = 우클릭 메뉴 (열람 전용도 — 복사 · 막대 보기가 있다)", () => {
    expect(decideKey(key("F10", { shiftKey: true }), ctx(false))).toEqual({ type: "menu" });
    expect(decideKey(key("ContextMenu"), ctx(false, "name", false))).toEqual({ type: "menu" });
  });
});

describe("날짜 칸 달력 (P0-7)", () => {
  it("편집 중 시작 · 종료 칸에서 Alt+↓ = 달력으로 초점", () => {
    const altDown = key("ArrowDown", { altKey: true });
    expect(decideKey(altDown, ctx(true, "start"))).toEqual({ type: "openPicker" });
    expect(decideKey(altDown, ctx(true, "end"))).toEqual({ type: "openPicker" });
    // 다른 칸 · 편집 중이 아니면 아니다
    expect(decideKey(altDown, ctx(true, "duration"))).not.toEqual({ type: "openPicker" });
    expect(decideKey(altDown, ctx(false, "start"))).not.toEqual({ type: "openPicker" });
  });
});
