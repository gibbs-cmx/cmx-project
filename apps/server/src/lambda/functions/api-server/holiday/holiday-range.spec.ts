import { describe, expect, it } from "vitest";

import { holidayRangeError } from "./holiday-range";

describe("공휴일 조회 범위", () => {
  it("둘 다 없으면 전체 — 오류 없음", () => {
    expect(holidayRangeError(undefined, undefined)).toBeNull();
  });

  it("한쪽만 있으면 오류", () => {
    expect(holidayRangeError("2026-12-01", undefined)).toContain("함께");
    expect(holidayRangeError(undefined, "2026-12-31")).toContain("함께");
  });

  it("없는 날짜 · 뒤집힌 범위는 오류, 같은 날은 된다", () => {
    expect(holidayRangeError("2026-02-30", "2026-03-31")).toContain("없는 날짜");
    expect(holidayRangeError("2026-12-01", "2026-13-01")).toContain("없는 날짜");
    expect(holidayRangeError("2026-12-31", "2026-12-01")).toContain("앞");
    expect(holidayRangeError("2026-12-01", "2026-12-01")).toBeNull();
  });

  it("5년까지 — from + 5년 바로 앞날까지 된다 (윤일은 3월 1일로)", () => {
    expect(holidayRangeError("2026-03-02", "2031-03-01")).toBeNull();
    expect(holidayRangeError("2026-03-01", "2031-03-01")).toContain("5년");
    expect(holidayRangeError("2028-02-29", "2033-02-28")).toBeNull();
    expect(holidayRangeError("2028-02-29", "2033-03-01")).toContain("5년");
  });
});
