/**
 * 미리보기 공휴일 — 날짜 범위 · 같은 해석 함수 · 쉬는 날 보정 수 (가상의 시트)
 * 2026-12-25(금) 공휴일 가정, 12-26·27 은 주말
 */
import { describe, expect, it } from "vitest";

import type { Cell, ColumnMapping } from "./columns";
import { holidayQueryOf, interpretWithHolidays, shiftedCounts } from "./holidays";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const SHEET: Cell[][] = [
  ["제목", d("2020-01-01"), null],
  ["이름", "시작", "종료"],
  ["설계", d("2026-12-24"), d("2026-12-25")],
  ["구현", d("2026-12-25"), "2027-01-08"],
  ["검토", null, null],
  ["틀린 날짜", "모름", 5],
];
const MAP: ColumnMapping = { name: 0, start: 1, end: 2 };

describe("공휴일 조회 범위", () => {
  it("머리글 아래 시작 · 종료 열의 읽을 수 있는 날짜 중 가장 이른 날 ~ 가장 늦은 날", () => {
    // 머리글 위 제목 줄의 날짜 · 못 읽는 칸은 보지 않는다
    expect(holidayQueryOf(SHEET, 1, MAP)).toEqual({ from: "2026-12-24", to: "2027-01-08" });
  });

  it("날짜가 하나도 없으면 null (부를 필요 없음)", () => {
    expect(holidayQueryOf(SHEET, 1, { name: 0 })).toBeNull();
    expect(
      holidayQueryOf(
        [
          ["이름", "시작"],
          ["가", null],
        ],
        0,
        { name: 0, start: 1 },
      ),
    ).toBeNull();
  });

  it("5년을 넘으면 전체 ('all')", () => {
    const rows: Cell[][] = [
      ["이름", "시작"],
      ["가", d("2026-03-02")],
      ["나", d("2031-03-01")],
    ];
    expect(holidayQueryOf(rows, 0, { name: 0, start: 1 })).toEqual({
      from: "2026-03-02",
      to: "2031-03-01",
    });
    rows.push(["다", d("2031-03-02")]);
    expect(holidayQueryOf(rows, 0, { name: 0, start: 1 })).toBe("all");
  });
});

describe("공휴일로 해석 · 보정 수", () => {
  const opts = { milestoneMode: "none" as const };

  it("주말만이면 공휴일 날짜를 근무일로 센다", () => {
    const plan = interpretWithHolidays(SHEET, 1, MAP, [], opts);
    expect(shiftedCounts(plan)).toEqual({ start: 0, end: 0 });
    expect(plan.tasks[0]).toMatchObject({ manualStart: "2026-12-24", duration: 2 });
  });

  it("공휴일을 주면 시작은 다음 근무일, 종료는 앞 근무일까지 — 보정 수가 는다", () => {
    const plan = interpretWithHolidays(SHEET, 1, MAP, ["2026-12-25"], opts);
    expect(shiftedCounts(plan)).toEqual({ start: 1, end: 1 });
    expect(plan.tasks[0]).toMatchObject({ manualStart: "2026-12-24", duration: 1 });
    expect(plan.tasks[1]).toMatchObject({ manualStart: "2026-12-28", duration: 10 });
  });

  it("공휴일이 범위 밖에만 있어도 결과가 같다 (범위로 받은 공휴일 = 전체 공휴일)", () => {
    const some = interpretWithHolidays(SHEET, 1, MAP, ["2026-12-25"], opts);
    const all = interpretWithHolidays(
      SHEET,
      1,
      MAP,
      ["2026-10-09", "2026-12-25", "2031-03-03"],
      opts,
    );
    expect(all).toEqual(some);
  });

  it("잘못된 공휴일 날짜면 오류", () => {
    expect(() => interpretWithHolidays(SHEET, 1, MAP, ["2026/12/25"], opts)).toThrow();
  });
});
