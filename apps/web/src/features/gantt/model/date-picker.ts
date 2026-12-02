/**
 * 날짜 칸 달력 계산 — 순수 함수 (React 없음). 화면은 ui/date-picker.tsx.
 * 월요일 시작 6주(42칸), 쉬는 날 = 토 · 일 + 공휴일. 날짜는 "YYYY-MM-DD", 안에서는 UTC 날 번호.
 */
import { dateOf, dayNumber, weekdayOf } from "./timeline";

export interface DayCell {
  date: string;
  day: number;
  /** 보고 있는 달의 날인가 (앞뒤 달 칸은 흐리게) */
  inMonth: boolean;
  /** 쉬는 날 — 주말 · 공휴일 */
  off: boolean;
  /** 공휴일 이름 (아니면 null) */
  holiday: string | null;
}

export function monthOf(date: string): { year: number; month: number } {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 그 달의 달력 칸 42개 — 첫 주 월요일부터 */
export function monthGrid(
  year: number,
  month: number,
  holidays: ReadonlyMap<string, string>,
): DayCell[] {
  const first = dayNumber(`${year}-${pad(month)}-01`);
  const lead = (weekdayOf(first) + 6) % 7; // 월요일 = 0
  return Array.from({ length: 42 }, (_, i) => {
    const n = first - lead + i;
    const date = dateOf(n);
    const wd = weekdayOf(n);
    const holiday = holidays.get(date) ?? null;
    return {
      date,
      day: Number(date.slice(8, 10)),
      inMonth: Number(date.slice(5, 7)) === month,
      off: wd === 0 || wd === 6 || holiday !== null,
      holiday,
    };
  });
}

/** 날 이동 (달을 넘는다) */
export function addDays(date: string, days: number): string {
  return dateOf(dayNumber(date) + days);
}

/** 달 이동 — 그 달에 없는 날(1/31 → 2월)이면 그 달 끝 날 */
export function addMonths(date: string, months: number): string {
  const { year, month } = monthOf(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(Number(date.slice(8, 10)), last))}`;
}
