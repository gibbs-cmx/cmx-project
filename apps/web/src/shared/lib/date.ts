/** 오늘 날짜 "YYYY-MM-DD" — KST 기준 (DOMAIN.md 2.1, 오늘 선 · 새 일정 기본 시작일) */
export function todayKst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
