/**
 * 근무일 캘린더 — 날짜("YYYY-MM-DD") ↔ 근무일 인덱스. 규칙은 DOMAIN.md 2장.
 *
 * - 비근무일 = 토 · 일 + 공휴일
 * - 인덱스 0 = 일정 시작일(비근무일이면 그 뒤 첫 근무일), 앞쪽은 음수
 * - 비근무일 → 그 뒤 첫 근무일의 인덱스
 *
 * 하루씩 세지 않는다: "기준 월요일부터 날 n 앞까지의 평일 수"를 식으로 구하고 공휴일은 이분 탐색으로 뺀다.
 * 날짜 문자열 ↔ 날 번호(1970-01-01 = 0) 변환에만 내장 Date.UTC 를 쓴다.
 */

const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" → 날 번호. 형식이 틀리거나 없는 날짜(2월 30일 등) · 0100년 이전이면 null */
function parseDay(date: string): number | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return ms / MS_PER_DAY;
}

/** 날 번호 → "YYYY-MM-DD" */
function formatDay(day: number): string {
  const dt = new Date(day * MS_PER_DAY);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** "YYYY-MM-DD" 형식의 실제 날짜인가 (0100년 이후) */
export function isValidDate(date: string): boolean {
  return parseDay(date) !== null;
}

/** 요일 — 0 = 일 … 6 = 토. 1970-01-01 은 목요일 */
function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/** 기준 월요일(1970-01-05 = 날 4)부터 날 n 앞까지의 평일 수. n 이 앞이면 음수 — 차이만 쓴다 */
function weekdaysBefore(n: number): number {
  const k = n - 4;
  const weeks = Math.floor(k / 7);
  return weeks * 5 + Math.min(k - weeks * 7, 5);
}

/** 정렬된 배열에서 x 보다 작은 원소 수 */
function countBelow(sorted: readonly number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 근무일 캘린더 — createWorkCalendar 로 만든다 */
export interface WorkCalendar {
  /** 인덱스 0 의 날짜 — 일정 시작일, 비근무일이었으면 그 뒤 첫 근무일 */
  readonly originDate: string;
  /** 날짜 → 근무일 인덱스. 비근무일이면 그 뒤 첫 근무일의 인덱스. 형식이 틀리면 RangeError (경계에서 isValidDate 로 거른다) */
  toIndex(date: string): number;
  /** 근무일 인덱스 → 날짜 (항상 근무일). 정수가 아니면 RangeError */
  toDate(index: number): string;
  /** 근무일인가. 형식이 틀리면 RangeError */
  isWorkingDay(date: string): boolean;
  /** 화면 종료일 — duration > 0 이면 date(start + duration − 1), 0(마일스톤)이면 date(start) */
  endDate(start: number, duration: number): string;
}

export type CreateCalendarResult =
  | { ok: true; calendar: WorkCalendar }
  | { ok: false; error: { kind: "INVALID_DATE"; value: string } };

/**
 * 근무일 캘린더를 만든다.
 * @param startDate 일정 시작일 "YYYY-MM-DD"
 * @param holidays 공휴일 "YYYY-MM-DD" 목록 (순서 · 중복 · 주말과 겹침 상관없음)
 */
export function createWorkCalendar(
  startDate: string,
  holidays: readonly string[],
): CreateCalendarResult {
  const startDay = parseDay(startDate);
  if (startDay === null) return { ok: false, error: { kind: "INVALID_DATE", value: startDate } };

  const holidaySet = new Set<number>();
  for (const h of holidays) {
    const day = parseDay(h);
    if (day === null) return { ok: false, error: { kind: "INVALID_DATE", value: h } };
    const wd = weekdayOf(day);
    // 주말과 겹치는 공휴일은 이미 비근무일이라 셈에서 뺀다
    if (wd !== 0 && wd !== 6) holidaySet.add(day);
  }
  const sortedHolidays = [...holidaySet].sort((a, b) => a - b);

  const isWorking = (day: number): boolean => {
    const wd = weekdayOf(day);
    return wd !== 0 && wd !== 6 && !holidaySet.has(day);
  };

  let originDay = startDay;
  while (!isWorking(originDay)) originDay++;

  // rank(day) = 기준점부터 day 앞까지의 근무일 수 (단조 증가, 하루에 최대 1 증가)
  const rank = (day: number): number => weekdaysBefore(day) - countBelow(sortedHolidays, day);
  const originRank = rank(originDay);

  // 인덱스 = originDay 부터 day 앞까지의 근무일 수(앞쪽이면 음수). 비근무일은 그 뒤 첫 근무일과 같은 값이 된다
  const indexOfDay = (day: number): number => rank(day) - originRank;

  const requireDay = (date: string): number => {
    const day = parseDay(date);
    if (day === null) throw new RangeError(`잘못된 날짜: ${date}`);
    return day;
  };

  const dayOfIndex = (index: number): number => {
    if (!Number.isInteger(index)) throw new RangeError(`근무일 인덱스는 정수여야 한다: ${index}`);
    // 답 = indexOfDay(d + 1) > index 인 가장 작은 d. 근무일 비율(5/7)로 어림한 뒤 범위를 넓혀 이분 탐색
    const exceeds = (d: number): boolean => indexOfDay(d + 1) > index;
    const guess = originDay + Math.floor((index * 7) / 5);
    let lo = guess;
    let hi = guess;
    let step = 8;
    while (exceeds(lo)) {
      lo -= step;
      step *= 2;
    }
    step = 8;
    while (!exceeds(hi)) {
      hi += step;
      step *= 2;
    }
    // exceeds(lo) = false, exceeds(hi) = true
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (exceeds(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };

  const calendar: WorkCalendar = {
    originDate: formatDay(originDay),
    toIndex: (date) => indexOfDay(requireDay(date)),
    toDate: (index) => formatDay(dayOfIndex(index)),
    isWorkingDay: (date) => isWorking(requireDay(date)),
    endDate: (start, duration) =>
      formatDay(dayOfIndex(duration > 0 ? start + duration - 1 : start)),
  };
  return { ok: true, calendar };
}
