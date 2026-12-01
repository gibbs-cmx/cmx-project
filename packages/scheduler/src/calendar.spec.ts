import { describe, expect, it } from "vitest";

import { createWorkCalendar, isValidDate, type WorkCalendar } from "./calendar";

function cal(startDate: string, holidays: string[] = []): WorkCalendar {
  const r = createWorkCalendar(startDate, holidays);
  if (!r.ok) throw new Error(`캘린더 생성 실패: ${r.error.value}`);
  return r.calendar;
}

/** 하루씩 세는 느린 기준 구현 — 빠른 식과 맞는지 비교용 */
function slowIndex(startDate: string, holidays: string[], date: string): number {
  const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
  const hol = new Set(holidays.map(day));
  const working = (d: number) => {
    const wd = (((d + 4) % 7) + 7) % 7;
    return wd !== 0 && wd !== 6 && !hol.has(d);
  };
  let origin = day(startDate);
  while (!working(origin)) origin++;
  let d = day(date);
  while (!working(d)) d++;
  let idx = 0;
  if (d >= origin) for (let x = origin; x < d; x++) idx += working(x) ? 1 : 0;
  else for (let x = d; x < origin; x++) idx -= working(x) ? 1 : 0;
  return idx;
}

describe("isValidDate", () => {
  it("YYYY-MM-DD 형식의 실제 날짜만 받는다", () => {
    expect(isValidDate("2026-11-16")).toBe(true);
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2026-13-01")).toBe(false);
    expect(isValidDate("2026-1-1")).toBe(false);
    expect(isValidDate("2026-11-16T00:00")).toBe(false);
    expect(isValidDate("0050-01-01")).toBe(false);
  });
});

describe("createWorkCalendar", () => {
  it("잘못된 날짜는 오류로 돌려준다", () => {
    expect(createWorkCalendar("2026-02-30", [])).toEqual({
      ok: false,
      error: { kind: "INVALID_DATE", value: "2026-02-30" },
    });
    expect(createWorkCalendar("2026-11-16", ["2026/12/25"])).toEqual({
      ok: false,
      error: { kind: "INVALID_DATE", value: "2026/12/25" },
    });
  });

  it("DOMAIN.md 2.1 예시 — 2026-11-16(월) 시작, 기간 5 = 11-16 ~ 11-20, 뒤의 FS 작업은 11-23", () => {
    const c = cal("2026-11-16");
    expect(c.originDate).toBe("2026-11-16");
    expect(c.toDate(0)).toBe("2026-11-16");
    expect(c.endDate(0, 5)).toBe("2026-11-20");
    expect(c.toDate(5)).toBe("2026-11-23");
  });

  it("주말을 건너뛴다", () => {
    const c = cal("2026-11-16");
    expect(c.toIndex("2026-11-20")).toBe(4); // 금
    expect(c.toIndex("2026-11-21")).toBe(5); // 토 → 월
    expect(c.toIndex("2026-11-22")).toBe(5); // 일 → 월
    expect(c.toIndex("2026-11-23")).toBe(5); // 월
    expect(c.isWorkingDay("2026-11-21")).toBe(false);
    expect(c.isWorkingDay("2026-11-23")).toBe(true);
  });

  it("시작일이 비근무일이면 그 뒤 첫 근무일이 인덱스 0 이다", () => {
    const c = cal("2026-11-14"); // 토
    expect(c.originDate).toBe("2026-11-16");
    expect(c.toIndex("2026-11-14")).toBe(0);
    expect(c.toIndex("2026-11-16")).toBe(0);

    // 토요일 시작 + 월요일 공휴일 → 화요일
    expect(cal("2026-11-14", ["2026-11-16"]).originDate).toBe("2026-11-17");
  });

  it("공휴일 · 연휴를 건너뛴다", () => {
    // 2026 추석 연휴 9/24(목) · 9/25(금) · 9/26(토), 대체공휴일 9/28(월)
    const holidays = ["2026-09-24", "2026-09-25", "2026-09-26", "2026-09-28"];
    const c = cal("2026-09-21", holidays); // 월
    expect(c.toIndex("2026-09-23")).toBe(2); // 수
    expect(c.toIndex("2026-09-24")).toBe(3); // 연휴 → 9/29(화)
    expect(c.toDate(3)).toBe("2026-09-29");
    expect(c.endDate(0, 4)).toBe("2026-09-29");
    expect(c.isWorkingDay("2026-09-28")).toBe(false);
  });

  it("음수 인덱스 — 일정 시작일보다 앞", () => {
    const c = cal("2026-11-16", ["2026-11-12"]); // 11/12(목) 공휴일
    expect(c.toIndex("2026-11-13")).toBe(-1); // 금
    expect(c.toIndex("2026-11-12")).toBe(-1); // 공휴일 → 11/13
    expect(c.toIndex("2026-11-11")).toBe(-2); // 수
    expect(c.toIndex("2026-11-08")).toBe(-4); // 일 → 11/9(월)
    expect(c.toDate(-1)).toBe("2026-11-13");
    expect(c.toDate(-2)).toBe("2026-11-11");
    expect(c.toDate(-5)).toBe("2026-11-06");
  });

  it("화면 종료일 — 마일스톤은 시작일, 기간이 있으면 마지막 근무일", () => {
    const c = cal("2026-11-16");
    expect(c.endDate(3, 0)).toBe("2026-11-19");
    expect(c.endDate(3, 1)).toBe("2026-11-19");
    expect(c.endDate(3, 3)).toBe("2026-11-23");
  });

  it("주말과 겹치는 공휴일 · 중복 공휴일은 셈에 영향이 없다", () => {
    const a = cal("2026-11-16", ["2026-11-21", "2026-11-25", "2026-11-25"]);
    const b = cal("2026-11-16", ["2026-11-25"]);
    for (const d of ["2026-11-24", "2026-11-26", "2026-12-31", "2026-10-01"]) {
      expect(a.toIndex(d)).toBe(b.toIndex(d));
    }
  });

  it("정수가 아닌 인덱스 · 잘못된 날짜는 RangeError", () => {
    const c = cal("2026-11-16");
    expect(() => c.toDate(1.5)).toThrow(RangeError);
    expect(() => c.toIndex("2026-11-31")).toThrow(RangeError);
  });

  it("수년 범위 — 하루씩 센 값과 같고, 왕복 변환이 맞다", () => {
    const holidays = [
      "2026-01-01",
      "2026-02-16",
      "2026-02-17",
      "2026-02-18",
      "2026-03-02",
      "2026-05-05",
      "2026-05-25",
      "2026-06-03",
      "2026-08-17",
      "2026-09-24",
      "2026-09-25",
      "2026-10-05",
      "2026-10-09",
      "2026-12-25",
      "2027-01-01",
      "2027-02-08",
      "2027-02-09",
      "2027-03-01",
      "2027-05-05",
      "2027-05-13",
      "2027-08-16",
      "2027-09-14",
      "2027-09-15",
      "2027-09-16",
      "2027-10-04",
      "2027-10-11",
      "2027-12-27",
    ];
    const start = "2026-11-16";
    const c = cal(start, holidays);
    const base = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 365 * 4; i += 3) {
      const d = new Date(base + i * 864e5).toISOString().slice(0, 10);
      const idx = c.toIndex(d);
      expect(idx).toBe(slowIndex(start, holidays, d));
      const back = c.toDate(idx);
      if (c.isWorkingDay(d)) expect(back).toBe(d);
      else expect(back > d).toBe(true);
      expect(c.toIndex(back)).toBe(idx);
    }
  });

  it("먼 인덱스도 변환한다", () => {
    const c = cal("2026-11-16");
    expect(c.toIndex(c.toDate(100_000))).toBe(100_000);
    expect(c.toIndex(c.toDate(-100_000))).toBe(-100_000);
    expect(c.toDate(260)).toBe("2027-11-15"); // 52주 = 260 근무일
  });
});
