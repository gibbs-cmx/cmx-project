import { describe, expect, it } from "vitest";

import { notePreview, parseCategory, parseNote } from "./cell-input";
import { decideKey, type KeyInput } from "./keymap";

/** 구분 칸 · 비고 편집 상자 입력 (2026-12-01) */

const key = (k: string, o: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

describe("구분 입력", () => {
  it("앞뒤 공백 지우기 · 비면 없음 · 20자까지", () => {
    expect(parseCategory("  HW ")).toEqual({ ok: true, value: "HW" });
    expect(parseCategory("   ")).toEqual({ ok: true, value: null });
    expect(parseCategory("가".repeat(20))).toEqual({ ok: true, value: "가".repeat(20) });
    expect(parseCategory("가".repeat(21)).ok).toBe(false);
    expect(parseCategory("a\u0000").ok).toBe(false);
  });
});

describe("비고 입력", () => {
  it("줄바꿈은 그대로(\\r\\n → \\n), 앞뒤 빈 줄은 지운다, 비면 없음", () => {
    expect(parseNote("\n 1. 검토\r\n2. 시제품 \n\n")).toEqual({
      ok: true,
      value: "1. 검토\n2. 시제품",
    });
    expect(parseNote(" \n ")).toEqual({ ok: true, value: null });
  });

  it("2000자까지, 넘으면 지금 글자 수와 함께 오류", () => {
    expect(parseNote("가".repeat(2000)).ok).toBe(true);
    const r = parseNote("가".repeat(2001));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("2001자");
  });

  it("툴팁 앞부분 — 줄을 ' · ' 로 잇고 길면 말줄임", () => {
    expect(notePreview("1. 검토\n\n2. 시제품")).toBe("1. 검토 · 2. 시제품");
    expect(notePreview("가".repeat(100), 10)).toBe(`${"가".repeat(10)}…`);
  });
});

describe("Shift+F2 = 비고 편집", () => {
  const ctx = { editing: false, column: "name" as const, canEdit: true };
  it("작업 줄 · 편집 권한이 있을 때만", () => {
    expect(decideKey(key("F2", { shiftKey: true }), ctx)).toEqual({ type: "note" });
    expect(decideKey(key("F2", { shiftKey: true }), { ...ctx, canEdit: false })).toEqual({
      type: "none",
    });
    expect(decideKey(key("F2", { shiftKey: true }), { ...ctx, taskRow: false })).toEqual({
      type: "none",
    });
    // F2 (Shift 없이) 는 그대로 편집 시작
    expect(decideKey(key("F2"), ctx)).toEqual({ type: "startEdit" });
  });
});
