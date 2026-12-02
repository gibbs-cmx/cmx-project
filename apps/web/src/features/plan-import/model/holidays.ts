/**
 * 엑셀 가져오기 — 공휴일. 미리보기와 만든 뒤 다시 계산이 같은 함수(interpretWithHolidays)를 쓴다. 순수 함수.
 * 미리보기는 GET /holidays 로 파일의 날짜 범위만 받고, 만들 때는 새 일정 문서의 holidays(전체)를 쓴다 — 출처가 같은 표라
 * 범위 안 날짜의 해석은 같다.
 */
import { createWorkCalendar } from "@plan/scheduler";

import type { ColumnMapping, SheetRows } from "./columns";
import { cellDate, type ImportPlan, type InterpretOptions, interpretRows } from "./interpret";

/** 서버 GET /holidays 의 범위 상한 (apps/server holiday-range.ts 와 같다) */
const MAX_YEARS = 5;

/**
 * 공휴일을 불러올 범위 — 머리글 아래 시작 · 종료 열에서 읽을 수 있는 날짜의 가장 이른 날 ~ 가장 늦은 날.
 * 날짜가 없으면 null(부를 필요 없음), 5년을 넘으면 "all"(범위 없이 전체)
 */
export function holidayQueryOf(
  rows: SheetRows,
  headerIndex: number,
  mapping: ColumnMapping,
): { from: string; to: string } | "all" | null {
  const cols = [mapping.start, mapping.end].filter((c): c is number => c !== undefined);
  let from: string | null = null;
  let to: string | null = null;
  for (let i = headerIndex + 1; i < rows.length; i++) {
    for (const c of cols) {
      const v = cellDate(rows[i]![c]);
      if (v === null || v === "bad") continue;
      if (from === null || v < from) from = v;
      if (to === null || v > to) to = v;
    }
  }
  if (from === null || to === null) return null;
  const f = new Date(`${from}T00:00:00.000Z`);
  const limit = new Date(Date.UTC(f.getUTCFullYear() + MAX_YEARS, f.getUTCMonth(), f.getUTCDate()));
  return to >= limit.toISOString().slice(0, 10) ? "all" : { from, to };
}

/**
 * 공휴일을 쉬는 날로 넣어 해석 — 미리보기 · 만든 뒤 다시 계산 공용.
 * 캘린더 기준일은 해석에 영향이 없어(근무일 인덱스 차이만 쓴다) 고정값. 공휴일 날짜가 틀리면 Error
 */
export function interpretWithHolidays(
  rows: SheetRows,
  headerIndex: number,
  mapping: ColumnMapping,
  holidays: readonly string[],
  options: InterpretOptions,
): ImportPlan {
  const cal = createWorkCalendar("2000-01-03", holidays);
  if (!cal.ok) throw new Error(`근무일 달력을 만들지 못했어요: ${cal.error.value}`);
  return interpretRows(rows, headerIndex, mapping, cal.calendar, options);
}

/** 쉬는 날 보정 수 — 시작을 다음 근무일로 옮긴 작업 · 종료를 앞 근무일까지로 센 작업 */
export function shiftedCounts(plan: ImportPlan): { start: number; end: number } {
  let start = 0;
  let end = 0;
  for (const x of plan.issues) {
    if (x.kind === "startShifted") start++;
    else if (x.kind === "endShifted") end++;
  }
  return { start, end };
}
