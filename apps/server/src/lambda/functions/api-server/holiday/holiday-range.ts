/**
 * 공휴일 조회 범위 검사 — 순수 함수 (NestJS import 금지).
 * from · to 는 함께 주거나 함께 생략(전체). 양 끝 포함, from ≤ to, 길이는 최대 5년(to < from + 5년)
 */

export const HOLIDAY_RANGE_MAX_YEARS = 5;

/** "YYYY-MM-DD" 가 실제 날짜면 UTC 밀리초, 아니면 null (형식은 DTO 가 먼저 본다) */
function toTime(value: string): number | null {
  const t = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== value) return null;
  return t;
}

/** 범위가 틀리면 사용자에게 보일 문장, 맞으면 null */
export function holidayRangeError(from: string | undefined, to: string | undefined): string | null {
  if (from === undefined && to === undefined) return null;
  if (from === undefined || to === undefined)
    return "from 과 to 는 함께 주거나 함께 생략해야 합니다";
  const a = toTime(from);
  const b = toTime(to);
  if (a === null || b === null) return "없는 날짜입니다";
  if (a > b) return "from 은 to 보다 앞이거나 같아야 합니다";
  const start = new Date(a);
  // 2월 29일 + 5년 = 3월 1일 (Date.UTC 가 넘친 날을 다음 달로 넘긴다)
  const limit = Date.UTC(
    start.getUTCFullYear() + HOLIDAY_RANGE_MAX_YEARS,
    start.getUTCMonth(),
    start.getUTCDate(),
  );
  if (b >= limit) return `조회 범위는 최대 ${HOLIDAY_RANGE_MAX_YEARS}년입니다`;
  return null;
}
