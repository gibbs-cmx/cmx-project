/**
 * 그리드 칸 입력 해석 · 표시 글자 — 순수 함수 (React 없음).
 * 규칙: 기간 0 이상 정수("5" · "5일" · "5d" · "2주" · "2w"), 진척률 0~100("50" · "50%"),
 * 날짜 "YYYY-MM-DD" · "M/D" · "MMDD"(1207) · "YY-MM-DD"(화면 모양) · "+N" / "-N"(지금 값에서 근무일 N일 뒤 · 앞),
 * 담당 자유 글자 1~40자(비면 없음). 종료일 → 기간은 DOMAIN.md 3장.
 */
import {
  CATEGORY_MAX_LENGTH,
  isStorableText,
  NOTE_MAX_LENGTH,
  OWNER_MAX_LENGTH,
} from "@plan/gantt";
import { createWorkCalendar, isValidDate } from "@plan/scheduler";

/** 기간 상한 — @plan/gantt 의 검증(0~10,000)과 같다 */
const DURATION_MAX = 10_000;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

const durationTooLong = (): ParseResult<number> => ({
  ok: false,
  message: `기간은 ${DURATION_MAX.toLocaleString()}일까지 쓸 수 있어요.`,
});

/** 기간 — 일(5 · 5일 · 5d) 또는 주(2주 · 2w = 근무일 5일씩) */
export function parseDuration(text: string): ParseResult<number> {
  const m = /^(\d+)\s*(일|d|주|w)?$/i.exec(text.trim());
  if (!m) return { ok: false, message: "기간은 0 이상의 정수로 적어 주세요. 예: 5, 5일, 2주" };
  const unit = (m[2] ?? "").toLowerCase();
  const value = Number(m[1]) * (unit === "주" || unit === "w" ? 5 : 1);
  if (value > DURATION_MAX) return durationTooLong();
  return { ok: true, value };
}

export function parseProgress(text: string): ParseResult<number> {
  const m = /^(\d+)\s*%?$/.exec(text.trim());
  const value = m ? Number(m[1]) : NaN;
  if (!m || value > 100) return { ok: false, message: "진척률은 0~100 사이 정수로 적어 주세요." };
  return { ok: true, value };
}

const pad = (n: number) => String(n).padStart(2, "0");

const DATE_HINT = "날짜는 2026-12-07 · 12/7 · 1207 · +3 처럼 적어 주세요.";

/** 월 · 일 → 일정 시작일의 해. 일정 시작일보다 앞이거나 올해에 없는 날(2/29)이면 다음 해 */
function monthDay(month: number, day: number, planStartDate: string): string | null {
  const md = `${pad(month)}-${pad(day)}`;
  const year = Number(planStartDate.slice(0, 4));
  let value = `${year}-${md}`;
  if (!isValidDate(value) || value < planStartDate) value = `${year + 1}-${md}`;
  return isValidDate(value) ? value : null;
}

/** 절대 날짜만 — "YYYY-MM-DD" · "YY-MM-DD" · "M/D" · "MMDD". 못 읽으면 null */
function absoluteDate(t: string, planStartDate: string): string | null {
  const short = /^(\d{1,2})\/(\d{1,2})$/.exec(t) ?? /^(\d{2})(\d{2})$/.exec(t);
  if (short) return monthDay(Number(short[1]), Number(short[2]), planStartDate);
  const yy = /^(\d{2})-(\d{2})-(\d{2})$/.exec(t);
  if (yy) {
    const value = `20${yy[1]}-${yy[2]}-${yy[3]}`;
    return isValidDate(value) ? value : null;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && isValidDate(t) ? t : null;
}

/**
 * 시작일 — "2026-11-16" 그대로 · "11/16" · "1116" → 일정 시작일의 해. M/D 가 일정 시작일보다 앞이면 다음 해로 본다
 * (2026-11 에 시작하는 일정에서 "1/5" = 2027-01-05). "YYYY-MM-DD" 로 직접 넣은 과거 날짜는 그대로 받는다.
 * 지금 값이 없어 "+N" 은 읽지 않는다 (붙여넣기용) — 칸 입력은 parseDateInput
 */
export function parseStartDate(text: string, planStartDate: string): ParseResult<string> {
  const value = absoluteDate(text.trim(), planStartDate);
  return value ? { ok: true, value } : { ok: false, message: DATE_HINT };
}

export interface DateInputContext {
  planStartDate: string;
  holidays: readonly string[];
  /** 칸의 지금 값 — "+N" · "-N" 의 기준 */
  current: string | null;
}

/** 날짜 칸 입력 — parseStartDate 의 모양 + "+N" · "-N"(지금 값에서 근무일 N일 뒤 · 앞) */
export function parseDateInput(text: string, ctx: DateInputContext): ParseResult<string> {
  const t = text.trim();
  const rel = /^([+-])\s*(\d{1,4})$/.exec(t);
  if (rel) {
    const cal = createWorkCalendar(ctx.planStartDate, ctx.holidays);
    if (!ctx.current || !isValidDate(ctx.current) || !cal.ok)
      return { ok: false, message: DATE_HINT };
    const n = Number(rel[2]) * (rel[1] === "-" ? -1 : 1);
    return { ok: true, value: cal.calendar.toDate(cal.calendar.toIndex(ctx.current) + n) };
  }
  return parseStartDate(t, ctx.planStartDate);
}

/**
 * 종료일 → 기간 (DOMAIN.md 3장) — 시작일부터 종료일까지(양 끝 포함) 근무일 수.
 * 종료일이 비근무일이면 그 앞 첫 근무일까지. 시작일보다 앞이면 오류
 */
export function durationForEnd(
  startDate: string,
  endDate: string,
  cal: { planStartDate: string; holidays: readonly string[] },
): ParseResult<number> {
  const c = createWorkCalendar(cal.planStartDate, cal.holidays);
  if (!c.ok || !isValidDate(startDate) || !isValidDate(endDate))
    return { ok: false, message: DATE_HINT };
  const start = c.calendar.toIndex(startDate);
  // 비근무일 → toIndex 는 그 뒤 첫 근무일이라, 하나 앞이 "그 앞 첫 근무일"
  const end = c.calendar.toIndex(endDate) - (c.calendar.isWorkingDay(endDate) ? 0 : 1);
  const value = end - start + 1;
  if (value < 1) return { ok: false, message: "종료일은 시작일보다 앞일 수 없어요." };
  if (value > DURATION_MAX) return durationTooLong();
  return { ok: true, value };
}

/** 담당 — 앞뒤 공백을 지우고 비면 null(없음). 40자까지 */
export function parseOwner(text: string): ParseResult<string | null> {
  const t = text.trim();
  if (t === "") return { ok: true, value: null };
  if (t.length > OWNER_MAX_LENGTH)
    return { ok: false, message: `담당은 ${OWNER_MAX_LENGTH}자까지 쓸 수 있어요.` };
  if (!isStorableText(t)) return { ok: false, message: "담당에 넣을 수 없는 글자가 있어요." };
  return { ok: true, value: t };
}

/** 구분 — 앞뒤 공백을 지우고 비면 null(없음). 20자까지 (막대 색 · 범례, task-kind.ts) */
export function parseCategory(text: string): ParseResult<string | null> {
  const t = text.trim();
  if (t === "") return { ok: true, value: null };
  if (t.length > CATEGORY_MAX_LENGTH)
    return { ok: false, message: `구분은 ${CATEGORY_MAX_LENGTH}자까지 쓸 수 있어요.` };
  if (!isStorableText(t)) return { ok: false, message: "구분에 넣을 수 없는 글자가 있어요." };
  return { ok: true, value: t };
}

/** 비고 — 앞뒤 빈 줄 · 공백을 지우고 비면 null(없음). 줄바꿈은 그대로(\r\n → \n), 2000자까지 */
export function parseNote(text: string): ParseResult<string | null> {
  const t = text.replace(/\r\n?/g, "\n").trim();
  if (t === "") return { ok: true, value: null };
  if (t.length > NOTE_MAX_LENGTH)
    return {
      ok: false,
      message: `비고는 ${NOTE_MAX_LENGTH}자까지 쓸 수 있어요 (지금 ${t.length}자).`,
    };
  if (!isStorableText(t)) return { ok: false, message: "비고에 넣을 수 없는 글자가 있어요." };
  return { ok: true, value: t };
}

/** 툴팁용 비고 앞부분 — 줄바꿈은 " · ", max 자 넘으면 말줄임 */
export function notePreview(note: string, max = 80): string {
  const one = note
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .join(" · ");
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/** 기간 표시 — 0 = "마일스톤" (칸에는 짧게 "0일"을 쓰고 이 글자는 설명 · 읽어 주기에) */
export function formatDuration(days: number): string {
  return days === 0 ? "마일스톤" : `${days}일`;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/**
 * 짧은 날짜 표시 — "2026-12-02" → { text: "26.12.02", weekday: "수" } (간트 재디자인 "26.11.16 월", 지시서 5장).
 * 표시만 — 칸 입력 · 복사 · 붙여넣기는 "YYYY-MM-DD" 와 짧은 입력 그대로
 */
export function formatShortDate(date: string): { text: string; weekday: string } {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
  return { text: date.slice(2).replaceAll("-", "."), weekday };
}
