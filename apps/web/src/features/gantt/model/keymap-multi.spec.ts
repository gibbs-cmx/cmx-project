import { describe, expect, it } from "vitest";

import { decideKey, type KeyInput } from "./keymap";

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...mods,
});
const ctx = (editing: boolean, canEdit = true) => ({ editing, column: "name" as const, canEdit });

describe("여러 행 키", () => {
  it("Shift+방향키 = 선택 넓히기 (열람 전용도)", () => {
    expect(decideKey(key("ArrowDown", { shiftKey: true }), ctx(false))).toEqual({
      type: "extend",
      rows: 1,
      cols: 0,
    });
    expect(decideKey(key("ArrowLeft", { shiftKey: true }), ctx(false, false))).toEqual({
      type: "extend",
      rows: 0,
      cols: -1,
    });
  });

  it("Alt+Shift+↑/↓ = 행 옮기기 (편집 중이면 확정 후), 열람 전용은 없음", () => {
    const up = key("ArrowUp", { altKey: true, shiftKey: true });
    expect(decideKey(up, ctx(false))).toEqual({ type: "moveRows", delta: -1 });
    expect(decideKey(key("ArrowDown", { altKey: true, shiftKey: true }), ctx(true))).toEqual({
      type: "moveRows",
      delta: 1,
    });
    expect(decideKey(up, ctx(false, false))).toEqual({ type: "none" });
  });

  it("Ctrl/Cmd+F2 = 순서대로 연결, Ctrl+C · V 는 브라우저 복사 · 붙여넣기에 맡긴다", () => {
    expect(decideKey(key("F2", { ctrlKey: true }), ctx(false))).toEqual({ type: "linkRows" });
    expect(decideKey(key("F2", { metaKey: true }), ctx(false, false))).toEqual({ type: "none" });
    expect(decideKey(key("c", { ctrlKey: true }), ctx(false))).toEqual({ type: "none" });
    expect(decideKey(key("v", { metaKey: true }), ctx(false))).toEqual({ type: "none" });
  });
});
