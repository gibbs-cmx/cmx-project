import { describe, expect, it } from "vitest";

import { decideKey, type KeyInput } from "./keymap";

/** 간트 재디자인 — M = 고른 행을 마일스톤으로 (지시서 2-4) */

const key = (k: string, o: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});
const ctx = { editing: false, column: "name" as const, canEdit: true };

describe("M 단축키", () => {
  it("편집 중이 아닌 작업 줄에서 M · m = 마일스톤으로 (어느 열에서나)", () => {
    expect(decideKey(key("m"), ctx)).toEqual({ type: "milestone" });
    expect(decideKey(key("M", { shiftKey: true }), ctx)).toEqual({ type: "milestone" });
    expect(decideKey(key("m"), { ...ctx, column: "duration" })).toEqual({ type: "milestone" });
  });

  it("편집 중이면 글자다", () => {
    expect(decideKey(key("m"), { ...ctx, editing: true })).toEqual({ type: "none" });
  });

  it("열람 전용 · 빈 입력 행(이름을 치는 줄)에서는 아무것도 하지 않는다 — 빈 행은 글자로 편집이 시작된다", () => {
    expect(decideKey(key("m"), { ...ctx, canEdit: false })).toEqual({ type: "none" });
    expect(decideKey(key("m"), { ...ctx, taskRow: false })).toEqual({ type: "none" });
  });

  it("Ctrl · Alt 와 함께면 아니다, 한글 조합 중(ㅡ)도 아니다", () => {
    expect(decideKey(key("m", { ctrlKey: true }), ctx)).toEqual({ type: "none" });
    expect(decideKey(key("m", { altKey: true }), ctx)).toEqual({ type: "none" });
    expect(decideKey(key("ㅡ"), ctx)).toEqual({ type: "none" });
    expect(decideKey(key("m", { isComposing: true }), ctx)).toEqual({ type: "none" });
  });
});
