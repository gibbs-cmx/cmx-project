import { describe, expect, it } from "vitest";

import {
  milestoneKindOf,
  milestoneTypeOf,
  paletteToneOf,
  taskKindOf,
  taskTypeOf,
} from "./task-kind";

/** 간트 재디자인 — 작업 종류 · 마일스톤 종류 (이름 기반, 지시서 1장) */

describe("작업 종류", () => {
  it.each([
    ["ES", "ES"],
    ["es 1차", "ES"],
    ["PP", "PP"],
    ["PP Build", "PP"],
    ["UI/UX", "UX"],
    ["UIUX 시안", "UX"],
    ["Mobile UI/UX", "UX"],
    ["SW Development", "SW"],
    ["Firmware Development", "SW"],
    ["앱 SW 개발", "SW"],
    ["Phase 1 Integration", "DEFAULT"],
    ["1st QC", "DEFAULT"],
    ["", "DEFAULT"],
  ])("%s → %s", (name, type) => {
    expect(taskTypeOf(name)).toBe(type);
  });

  it("단어 경계 — ESD · PPT 는 ES · PP 가 아니다", () => {
    expect(taskTypeOf("ESD 시험")).toBe("DEFAULT");
    expect(taskTypeOf("PPT 작성")).toBe("DEFAULT");
  });

  it("앞의 규칙이 먼저 — ES 로 시작하면 SW 가 있어도 ES", () => {
    expect(taskTypeOf("ES SW 검증")).toBe("ES");
  });
});

describe("마일스톤 종류", () => {
  it("PP 로 시작하면 PP, 아니면 TS", () => {
    expect(milestoneTypeOf("PP Sample Ready")).toBe("PP");
    expect(milestoneTypeOf("pp 샘플")).toBe("PP");
    expect(milestoneTypeOf("Test Sample Ready")).toBe("TS");
    expect(milestoneTypeOf("양산 승인")).toBe("TS");
    expect(milestoneTypeOf("")).toBe("TS");
  });
});

/** 구분(category) 우선 — 막대 색을 사용자가 정한다 (2026-12-01) */
describe("구분으로 정하는 종류", () => {
  it("구분이 비면 이름 추측 그대로", () => {
    expect(taskKindOf({ name: "ES 1차" })).toEqual({ tone: "ES", label: "ES", category: null });
    expect(taskKindOf({ name: "ES 1차", category: "  " }).tone).toBe("ES");
    expect(milestoneKindOf({ name: "PP Sample Ready" })).toMatchObject({ tone: "PP" });
  });

  it("기존 종류 이름과 맞으면 그 색 — 대소문자 · 공백 무시, 이름 추측보다 먼저", () => {
    expect(taskKindOf({ name: "ES 1차", category: "sw" })).toEqual({
      tone: "SW",
      label: "sw",
      category: "sw",
    });
    expect(taskKindOf({ name: "x", category: " UI/UX " }).tone).toBe("UX");
    expect(taskKindOf({ name: "x", category: "기타" }).tone).toBe("DEFAULT");
    expect(milestoneKindOf({ name: "PP 샘플", category: "Test Sample" }).tone).toBe("TS");
    expect(milestoneKindOf({ name: "양산", category: "pp sample" }).tone).toBe("PP");
  });

  it("그 밖의 값은 팔레트 8색 중 하나 — 같은 값이면 언제나 같은 색, 이름과 상관없다", () => {
    const a = taskKindOf({ name: "회로 설계", category: "HW" });
    const b = taskKindOf({ name: "ES 기구", category: "hw " });
    expect(a.tone).toMatch(/^C[0-7]$/);
    expect(b.tone).toBe(a.tone);
    expect(a.label).toBe("HW");
    expect(paletteToneOf("HW")).toBe(paletteToneOf("HW"));
    expect(milestoneKindOf({ name: "PP", category: "HW" }).tone).toBe(a.tone);
  });

  it("여러 값이 팔레트에 고르게 퍼진다 (8색 중 6색 이상)", () => {
    const values = [
      "HW",
      "기구",
      "QA",
      "인증",
      "금형",
      "양산",
      "디자인",
      "회로",
      "FW",
      "앱",
      "서버",
      "구매",
    ];
    expect(new Set(values.map(paletteToneOf)).size).toBeGreaterThanOrEqual(6);
  });
});
