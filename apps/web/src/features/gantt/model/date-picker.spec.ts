import { describe, expect, it } from "vitest";

import { addDays, addMonths, monthGrid, monthOf } from "./date-picker";

/** 날짜 칸 달력 (P0-7) — 월요일 시작 6주, 쉬는 날 · 공휴일 표시, 키보드 이동 */

describe("달 칸", () => {
  const holidays = new Map([["2026-12-25", "성탄절"]]);
  const cells = monthGrid(2026, 12, holidays);

  it("월요일부터 6주 42칸 — 앞뒤 달 날짜로 채운다", () => {
    expect(cells).toHaveLength(42);
    // 2026-12-01 은 화요일 → 첫 칸은 11-30(월)
    expect(cells[0]).toMatchObject({ date: "2026-11-30", inMonth: false, day: 30 });
    expect(cells[1]).toMatchObject({ date: "2026-12-01", inMonth: true, day: 1 });
    expect(cells[41]!.date).toBe("2027-01-10");
  });

  it("주말 · 공휴일은 쉬는 날, 공휴일은 이름까지", () => {
    const at = (d: string) => cells.find((c) => c.date === d)!;
    expect(at("2026-12-05")).toMatchObject({ off: true, holiday: null }); // 토
    expect(at("2026-12-25")).toMatchObject({ off: true, holiday: "성탄절" });
    expect(at("2026-12-07")).toMatchObject({ off: false, holiday: null });
  });
});

describe("이동", () => {
  it("날 · 주 이동은 달을 넘는다", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-12-03", -7)).toBe("2026-11-26");
  });

  it("달 이동은 그 달에 없는 날이면 끝 날로", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-12-15", -1)).toBe("2026-11-15");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });

  it("monthOf — 년 · 월", () => {
    expect(monthOf("2026-12-07")).toEqual({ year: 2026, month: 12 });
  });
});
