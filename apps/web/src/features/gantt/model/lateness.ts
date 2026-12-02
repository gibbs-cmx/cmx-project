/**
 * 지연 표시 (UX 개선 P1-4) — 순수 함수. 뜻은 DOMAIN.md 3장 "지연" (2026-12-01 수정안):
 * 오늘(KST) 기준으로, 종료일이 지났는데 진척 < 100 = 지연(N 근무일), 시작일이 오늘이거나 지났는데 진척 0 = 시작 지연(진척 미입력).
 * 화면 계산만 — 저장하지 않는다. 요약 작업은 지연이 아니라 하위 지연 수를 보인다. 일정 미정(unscheduled.ts)은 빼고 센다.
 */
import type { GanttTask, TaskRow } from "@plan/gantt";
import { createWorkCalendar, type WorkCalendar } from "@plan/scheduler";

import { needsProgressInput } from "./plan-summary";
import { dateOf, dayNumber } from "./timeline";

/** 종료일 다음 날부터 오늘까지(양 끝 포함)의 근무일 수 — 0 이면 아직 지연이 아니다 (금요일 끝 → 주말은 0, 월요일 1) */
export function lateDays(endDate: string, today: string, calendar: WorkCalendar): number {
  if (today <= endDate) return 0;
  // toIndex(d) = 기준일부터 d 앞까지의 근무일 수 (비근무일은 다음 근무일과 같다) → 차이 = (end, today] 의 근무일 수
  const next = (d: string) => dateOf(dayNumber(d) + 1);
  return Math.max(0, calendar.toIndex(next(today)) - calendar.toIndex(next(endDate)));
}

export interface LateInfo {
  /** 리프 작업 id → 지연 근무일 (종료일이 지났는데 진척 < 100) */
  finish: Map<string, number>;
  /** 시작 지연 (시작일이 오늘이거나 지났는데 진척 0) — 끝 지연인 작업은 뺀다 */
  start: Set<string>;
  /** 요약 작업 id → 하위(모든 깊이) 리프 가운데 끝 지연 수 (0 이면 없다) */
  summaryCount: Map<string, number>;
}

export function lateInfo(
  state: { startDate: string; holidays: readonly string[]; tasks: readonly GanttTask[] },
  rows: readonly TaskRow[],
  unscheduled: ReadonlySet<string>,
  today: string,
): LateInfo {
  const finish = new Map<string, number>();
  const start = new Set<string>();
  const summaryCount = new Map<string, number>();
  const cal = createWorkCalendar(state.startDate, state.holidays);
  if (!cal.ok) return { finish, start, summaryCount };
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  for (const r of rows) {
    if (r.isSummary) continue;
    const t = byId.get(r.taskId);
    if (!t || unscheduled.has(t.id)) continue;
    const days = t.progress < 100 ? lateDays(t.endDate, today, cal.calendar) : 0;
    if (days > 0) {
      finish.set(t.id, days);
      for (let p = t.parentId; p !== null; p = byId.get(p)?.parentId ?? null)
        summaryCount.set(p, (summaryCount.get(p) ?? 0) + 1);
    } else if (needsProgressInput(t, { isSummary: false, unscheduled: false, today })) {
      start.add(t.id);
    }
  }
  return { finish, start, summaryCount };
}
