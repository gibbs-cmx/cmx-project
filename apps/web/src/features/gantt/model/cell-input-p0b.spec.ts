import { describe, expect, it } from "vitest";

import {
  durationForEnd,
  formatShortDate,
  parseDateInput,
  parseDuration,
  parseOwner,
  parseStartDate,
} from "./cell-input";

/** UX 개선 2차 — 짧은 입력(P0-7) · 종료일 → 기간(P1-6, DOMAIN 3장) · 담당(P1-1) · 짧은 날짜 표시(P0-1) */

// 일정 2026-11-16(월) 시작, 11-25(수) 공휴일
const CAL = { planStartDate: "2026-11-16", holidays: ["2026-11-25"] };

describe("기간 — 주 단위", () => {
  it.each([
    ["2주", 10],
    ["1w", 5],
    ["3 W", 15],
    ["3d", 3],
    ["0주", 0],
  ])("%s → %d", (text, value) => {
    expect(parseDuration(text)).toEqual({ ok: true, value });
  });

  it("주로 적어도 상한(10,000일)을 넘으면 오류", () => {
    expect(parseDuration("2001주").ok).toBe(false);
    expect(parseDuration("2000주")).toEqual({ ok: true, value: 10000 });
  });
});

describe("날짜 짧은 입력", () => {
  const ctx = { ...CAL, current: "2026-11-20" };

  it("숫자 4자리 = 월일 (M/D 와 같은 해 규칙)", () => {
    expect(parseDateInput("1207", ctx)).toEqual({ ok: true, value: "2026-12-07" });
    expect(parseDateInput("0105", ctx)).toEqual({ ok: true, value: "2027-01-05" });
    expect(parseDateInput("1301", ctx).ok).toBe(false);
  });

  it("화면에 보이는 모양 26-12-02 그대로도 된다", () => {
    expect(parseDateInput("26-12-02", ctx)).toEqual({ ok: true, value: "2026-12-02" });
    expect(parseDateInput("26-02-30", ctx).ok).toBe(false);
  });

  it("+N · -N = 지금 값에서 근무일 N일 뒤 · 앞 (주말 · 공휴일을 건너뛴다)", () => {
    // 11-20(금) + 1 = 11-23(월), + 3 = 11-26(목) — 11-25 공휴일
    expect(parseDateInput("+1", ctx)).toEqual({ ok: true, value: "2026-11-23" });
    expect(parseDateInput("+3", ctx)).toEqual({ ok: true, value: "2026-11-26" });
    expect(parseDateInput("-5", ctx)).toEqual({ ok: true, value: "2026-11-13" });
    expect(parseDateInput("+0", ctx)).toEqual({ ok: true, value: "2026-11-20" });
  });

  it("지금 값이 없으면 +N 은 오류", () => {
    expect(parseDateInput("+3", { ...CAL, current: null }).ok).toBe(false);
  });

  it("예전 입력도 그대로 — YYYY-MM-DD · M/D", () => {
    expect(parseDateInput("2026-12-01", ctx)).toEqual({ ok: true, value: "2026-12-01" });
    expect(parseDateInput("12/7", ctx)).toEqual({ ok: true, value: "2026-12-07" });
  });

  it.each(["12", "12345", "+", "+a", "26-1-5", "내일"])("%s 는 오류", (text) => {
    expect(parseDateInput(text, ctx).ok).toBe(false);
  });

  it("붙여넣기에 쓰는 parseStartDate 도 4자리 · 26-12-02 를 읽는다 (+N 은 지금 값이 없어 안 됨)", () => {
    expect(parseStartDate("1207", "2026-11-16")).toEqual({ ok: true, value: "2026-12-07" });
    expect(parseStartDate("26-12-02", "2026-11-16")).toEqual({ ok: true, value: "2026-12-02" });
    expect(parseStartDate("+3", "2026-11-16").ok).toBe(false);
  });
});

describe("종료일 → 기간 (DOMAIN 3장)", () => {
  it("양 끝 포함 근무일 수", () => {
    expect(durationForEnd("2026-11-16", "2026-11-20", CAL)).toEqual({ ok: true, value: 5 });
    expect(durationForEnd("2026-11-16", "2026-11-16", CAL)).toEqual({ ok: true, value: 1 });
    // 11-25 공휴일 · 주말을 건너뛴다: 11-23(월) ~ 11-27(금) = 4
    expect(durationForEnd("2026-11-23", "2026-11-27", CAL)).toEqual({ ok: true, value: 4 });
  });

  it("비근무일 종료일은 그 앞 근무일까지 (토요일 → 금요일)", () => {
    expect(durationForEnd("2026-11-16", "2026-11-21", CAL)).toEqual({ ok: true, value: 5 });
    expect(durationForEnd("2026-11-16", "2026-11-22", CAL)).toEqual({ ok: true, value: 5 });
    // 공휴일 11-25 → 11-24 까지
    expect(durationForEnd("2026-11-23", "2026-11-25", CAL)).toEqual({ ok: true, value: 2 });
  });

  it("시작일보다 앞이면 오류 (그 앞 근무일이 시작일보다 앞인 경우 포함)", () => {
    expect(durationForEnd("2026-11-18", "2026-11-17", CAL).ok).toBe(false);
    // 11-23(월) 시작, 11-22(일) → 그 앞 근무일 11-20(금) — 시작보다 앞
    expect(durationForEnd("2026-11-23", "2026-11-22", CAL).ok).toBe(false);
  });

  it("상한(10,000일)을 넘으면 오류", () => {
    expect(durationForEnd("2026-11-16", "2070-01-01", CAL).ok).toBe(false);
  });
});

describe("담당 입력", () => {
  it("앞뒤 공백을 지우고, 비면 없음(null)", () => {
    expect(parseOwner("  HW 파트 ")).toEqual({ ok: true, value: "HW 파트" });
    expect(parseOwner("   ")).toEqual({ ok: true, value: null });
    expect(parseOwner("")).toEqual({ ok: true, value: null });
  });

  it("40자를 넘거나 저장할 수 없는 글자면 오류", () => {
    expect(parseOwner("가".repeat(40))).toEqual({ ok: true, value: "가".repeat(40) });
    expect(parseOwner("가".repeat(41)).ok).toBe(false);
    expect(parseOwner("a\u0000").ok).toBe(false);
  });
});

describe("짧은 날짜 표시", () => {
  it("26.12.02 + 요일", () => {
    // 간트 재디자인 — 표시 모양 "26-12-02" → "26.12.02" (입력 해석은 그대로)
    expect(formatShortDate("2026-12-02")).toEqual({ text: "26.12.02", weekday: "수" });
    expect(formatShortDate("2027-01-03")).toEqual({ text: "27.01.03", weekday: "일" });
  });
});
