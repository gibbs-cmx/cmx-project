import { describe, expect, it } from "vitest";

import { type ColumnKey, decideKey, type KeyInput } from "./keymap";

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

describe("편집 중이 아닐 때", () => {
  it("방향키 = 칸 이동", () => {
    expect(decideKey(key("ArrowDown"), ctx(false))).toEqual({ type: "move", rows: 1, cols: 0 });
    expect(decideKey(key("ArrowLeft"), ctx(false))).toEqual({ type: "move", rows: 0, cols: -1 });
  });

  // UX 개선 2차(사용자 승인): "모드" 열이 없어졌다 — Space 는 어느 칸에서나 글자 입력으로 편집을 시작한다
  it("Enter · F2 = 편집 시작, Space 는 글자 입력에 맡긴다", () => {
    expect(decideKey(key("Enter"), ctx(false))).toEqual({ type: "startEdit" });
    expect(decideKey(key("F2"), ctx(false))).toEqual({ type: "startEdit" });
    expect(decideKey(key("Enter"), ctx(false, "start"))).toEqual({ type: "startEdit" });
    expect(decideKey(key(" "), ctx(false, "name"))).toEqual({ type: "none" });
    expect(decideKey(key(" "), ctx(false, "duration"))).toEqual({ type: "none" });
  });

  // UX 개선 2차(사용자 승인 P0-2): Tab = 옆 칸 (Excel · MS Project). 들여쓰기는 Alt+Shift+→
  it("Tab / Shift+Tab = 옆 칸 / 앞 칸", () => {
    expect(decideKey(key("Tab"), ctx(false))).toEqual({ type: "tab", dir: 1 });
    expect(decideKey(key("Tab", { shiftKey: true }), ctx(false))).toEqual({ type: "tab", dir: -1 });
  });

  it("Ctrl/Cmd+Z · Y · Shift+Z = 되돌리기 · 다시 실행", () => {
    expect(decideKey(key("z", { ctrlKey: true }), ctx(false))).toEqual({ type: "undo" });
    expect(decideKey(key("z", { metaKey: true }), ctx(false))).toEqual({ type: "undo" });
    expect(decideKey(key("y", { ctrlKey: true }), ctx(false))).toEqual({ type: "redo" });
    expect(decideKey(key("Z", { metaKey: true, shiftKey: true }), ctx(false))).toEqual({
      type: "redo",
    });
  });

  it("Delete = 비우기, Ctrl/Cmd+Delete = 행 삭제", () => {
    expect(decideKey(key("Delete"), ctx(false))).toEqual({ type: "clear" });
    expect(decideKey(key("Backspace"), ctx(false))).toEqual({ type: "clear" });
    expect(decideKey(key("Delete", { ctrlKey: true }), ctx(false))).toEqual({ type: "deleteRow" });
    expect(decideKey(key("Backspace", { metaKey: true }), ctx(false))).toEqual({
      type: "deleteRow",
    });
  });

  it("열람 전용 — 이동만 되고 편집 · 되돌리기 · 들여쓰기는 없음. Tab 은 옆 칸으로", () => {
    const ro = ctx(false, "name", false);
    expect(decideKey(key("ArrowUp"), ro)).toEqual({ type: "move", rows: -1, cols: 0 });
    for (const k of [
      key("Enter"),
      key("F2"),
      key(" "),
      key("Delete"),
      key("Backspace"),
      key("Delete", { ctrlKey: true }),
      key("z", { ctrlKey: true }),
      key("y", { ctrlKey: true }),
    ])
      expect(decideKey(k, ro)).toEqual({ type: "none" });
    expect(decideKey(key(" "), ctx(false, "start", false))).toEqual({ type: "none" });
    expect(decideKey(key("Tab"), ro)).toEqual({ type: "tab", dir: 1 });
    expect(decideKey(key("Tab", { shiftKey: true }), ro)).toEqual({ type: "tab", dir: -1 });
  });

  it("Ctrl/Cmd+↑/↓ = 맨 위 · 맨 아래, Home/End = 행의 첫 · 끝 칸", () => {
    expect(decideKey(key("ArrowUp", { ctrlKey: true }), ctx(false))).toEqual({
      type: "moveEdge",
      to: "first",
    });
    expect(decideKey(key("ArrowDown", { metaKey: true }), ctx(false))).toEqual({
      type: "moveEdge",
      to: "last",
    });
    // 열 수 = 8 (2026-12-01 구분 열)
    expect(decideKey(key("Home"), ctx(false))).toEqual({ type: "move", rows: 0, cols: -8 });
    expect(decideKey(key("End"), ctx(false))).toEqual({ type: "move", rows: 0, cols: 8 });
  });

  it("Ctrl+Shift+Z = 다시 실행, 편집 중이 아닐 때 Esc = 그리드에서 나갈 준비(cancel)", () => {
    expect(decideKey(key("Z", { ctrlKey: true, shiftKey: true }), ctx(false))).toEqual({
      type: "redo",
    });
    expect(decideKey(key("Escape"), ctx(false))).toEqual({ type: "cancel" });
  });

  it("Esc 뒤 Tab / Shift+Tab 은 브라우저 초점 이동 (편집 · 열람 둘 다)", () => {
    const leaving = { ...ctx(false), tabLeavesGrid: true };
    expect(decideKey(key("Tab"), leaving)).toEqual({ type: "none" });
    expect(decideKey(key("Tab", { shiftKey: true }), leaving)).toEqual({ type: "none" });
    expect(decideKey(key("Tab"), { ...ctx(false, "name", false), tabLeavesGrid: true })).toEqual({
      type: "none",
    });
    // 다른 키는 그대로
    expect(decideKey(key("ArrowDown"), leaving)).toEqual({ type: "move", rows: 1, cols: 0 });
  });

  it("이름 칸 Alt+← / Alt+→ = 접기 / 펴기 (열람 전용도), 다른 칸에서는 이동", () => {
    expect(decideKey(key("ArrowLeft", { altKey: true }), ctx(false))).toEqual({ type: "collapse" });
    expect(decideKey(key("ArrowRight", { altKey: true }), ctx(false, "name", false))).toEqual({
      type: "expand",
    });
    expect(decideKey(key("ArrowLeft", { altKey: true }), ctx(false, "duration"))).toEqual({
      type: "move",
      rows: 0,
      cols: -1,
    });
  });
});

describe("편집 중", () => {
  it("Enter = 확정(enter), Esc = 취소, ↑/↓ = 확정 후 이동", () => {
    expect(decideKey(key("Enter"), ctx(true))).toEqual({ type: "commit", then: "enter" });
    expect(decideKey(key("Escape"), ctx(true))).toEqual({ type: "cancel" });
    expect(decideKey(key("ArrowDown"), ctx(true))).toEqual({ type: "commit", then: "down" });
    expect(decideKey(key("ArrowUp"), ctx(true))).toEqual({ type: "commit", then: "up" });
  });

  it("좌우 · Home · End · Ctrl+Z 는 글자 입력칸에 맡긴다", () => {
    for (const k of [key("ArrowLeft"), key("ArrowRight"), key("Home"), key("End")])
      expect(decideKey(k, ctx(true))).toEqual({ type: "none" });
    expect(decideKey(key("z", { ctrlKey: true }), ctx(true))).toEqual({ type: "none" });
  });

  // UX 개선 2차(사용자 승인 P0-2): 편집 중 Tab = 확정 뒤 옆 칸
  it("Tab 은 확정 뒤 옆 칸 · 앞 칸", () => {
    expect(decideKey(key("Tab"), ctx(true))).toEqual({ type: "tab", dir: 1 });
    expect(decideKey(key("Tab", { shiftKey: true }), ctx(true))).toEqual({ type: "tab", dir: -1 });
  });

  it("한글 조합 중 키는 무시", () => {
    expect(decideKey(key("Enter", { isComposing: true }), ctx(true))).toEqual({ type: "none" });
    expect(decideKey(key("Process"), ctx(false))).toEqual({ type: "none" });
  });
});
