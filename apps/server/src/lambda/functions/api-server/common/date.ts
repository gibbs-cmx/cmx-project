/**
 * 날짜 문자열 ↔ Date (UTC 자정) — 입출력 경계에서만 쓴다. lab-system packages/shared/src/week.ts 와 같은 규칙
 */

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const DATE_MESSAGE = "날짜는 YYYY-MM-DD 형식이어야 합니다";

/** "YYYY-MM-DD" → Date (UTC 자정) */
export function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Date(UTC 자정 기준) → "YYYY-MM-DD" */
export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
