import { describe, expect, it } from "vitest";

import { decideKey, type KeyInput } from "./keymap";

/** UX 개선 P1 — Ctrl+D 채우기 (P1-7). Ctrl+F 찾기는 편집 화면 전체에서 받는다(gantt-editor) */

const key = (k: string, o: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

describe("Ctrl+D = 아래로 채우기", () => {
  it("편집 권한이 있고 편집 중이 아닐 때", () => {
    expect(
      decideKey(key("d", { ctrlKey: true }), { editing: false, column: "owner", canEdit: true }),
    ).toEqual({ type: "fillDown" });
    expect(
      decideKey(key("D", { metaKey: true }), { editing: false, column: "owner", canEdit: true }),
    ).toEqual({ type: "fillDown" });
  });
  it("열람 전용 · 편집 중에는 아무것도 하지 않는다", () => {
    expect(
      decideKey(key("d", { ctrlKey: true }), { editing: false, column: "owner", canEdit: false })
        .type,
    ).toBe("none");
    expect(
      decideKey(key("d", { ctrlKey: true }), { editing: true, column: "owner", canEdit: true })
        .type,
    ).toBe("none");
  });
});
