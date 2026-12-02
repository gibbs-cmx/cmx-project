/**
 * 요약 카드 값 (간트 재디자인, 지시서 5장) — 순수 함수.
 * ① 프로젝트 기간 ② 다음 마일스톤 ③ 이번 주 진행 중 ④ 확인 필요(진척 미입력). 날짜는 "YYYY-MM-DD" 문자열 비교 · UTC 날 번호.
 */
import type { GanttTask, TaskRow } from "@plan/gantt";

import { type MilestoneItem, type NextMilestones, nextMilestones } from "./milestones";
import { milestoneKindOf, type TaskTone, type TaskType, taskKindOf } from "./task-kind";
import { dateOf, dayNumber, weekdayOf } from "./timeline";

/** 마일스톤(기간 0 인 리프)을 행 순서로 — 종류 · 상위 작업 이름과 함께 */
export function collectMilestones(
  tasks: readonly GanttTask[],
  rows: readonly TaskRow[],
): MilestoneItem[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: MilestoneItem[] = [];
  for (const r of rows) {
    const t = byId.get(r.taskId);
    if (!t || r.isSummary || t.duration !== 0) continue;
    const kind = milestoneKindOf(t);
    out.push({
      id: t.id,
      name: t.name,
      date: t.startDate,
      type: kind.tone,
      ...(kind.category !== null ? { category: kind.category } : {}),
      groupName: t.parentId ? (byId.get(t.parentId)?.name ?? "") : "",
    });
  }
  return out;
}

/** 진척 미입력 — 시작일이 오늘이거나 지났는데 0% 인 리프 (요약 · 일정 미정 제외) */
export function needsProgressInput(
  task: Pick<GanttTask, "startDate" | "progress">,
  ctx: { isSummary: boolean; unscheduled: boolean; today: string },
): boolean {
  return !ctx.isSummary && !ctx.unscheduled && task.progress === 0 && task.startDate <= ctx.today;
}

export interface PlanSummary {
  period: { start: string; end: string; days: number; tasks: number; done: number };
  next: NextMilestones | null;
  /** 종류별 — 이름 추측 종류(ES → PP → UI/UX → SW → 기타) 다음에 구분 값(많은 것부터). label 은 구분 값일 때만 */
  thisWeek: { count: number; byType: { type: TaskTone; label?: string; count: number }[] };
  needsProgress: number;
}

const TYPE_ORDER: TaskType[] = ["ES", "PP", "UX", "SW", "DEFAULT"];

export function planSummary(input: {
  tasks: readonly GanttTask[];
  rows: readonly TaskRow[];
  planStartDate: string;
  today: string;
  unscheduled: ReadonlySet<string>;
}): PlanSummary {
  const { tasks, rows, planStartDate, today, unscheduled } = input;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const t0 = dayNumber(today);
  const monday = dateOf(t0 - ((weekdayOf(t0) + 6) % 7));
  const sunday = dateOf(dayNumber(monday) + 6);

  let start = planStartDate;
  let end = planStartDate;
  let leaves = 0;
  let done = 0;
  let needsProgress = 0;
  // 키 = 이름 추측이면 종류, 구분이면 "c:" + 소문자 값
  const week = new Map<string, { type: TaskTone; label?: string; count: number; at: number }>();
  for (const r of rows) {
    const t = byId.get(r.taskId);
    if (!t) continue;
    if (t.startDate < start) start = t.startDate;
    if (t.endDate > end) end = t.endDate;
    if (r.isSummary) continue;
    leaves++;
    if (t.progress === 100) done++;
    const open = unscheduled.has(t.id);
    if (needsProgressInput(t, { isSummary: false, unscheduled: open, today })) needsProgress++;
    if (
      !open &&
      t.duration > 0 &&
      t.progress < 100 &&
      t.startDate <= sunday &&
      t.endDate >= monday
    ) {
      const kind = taskKindOf(t);
      const key = kind.category === null ? kind.tone : `c:${kind.category.toLowerCase()}`;
      const e = week.get(key);
      if (e) e.count++;
      else
        week.set(key, {
          type: kind.tone,
          ...(kind.category !== null ? { label: kind.category } : {}),
          count: 1,
          at: week.size,
        });
    }
  }
  const guessed = TYPE_ORDER.flatMap((type) => {
    const e = week.get(type);
    return e ? [e] : [];
  });
  const byCategory = [...week.entries()]
    .filter(([k]) => k.startsWith("c:"))
    .map(([, e]) => e)
    .sort((a, b) => b.count - a.count || a.at - b.at);
  const byType = [...guessed, ...byCategory].map(({ type, label, count }) =>
    label === undefined ? { type, count } : { type, label, count },
  );
  return {
    period: { start, end, days: dayNumber(end) - dayNumber(start) + 1, tasks: leaves, done },
    next: nextMilestones(collectMilestones(tasks, rows), today),
    thisWeek: { count: byType.reduce((n, x) => n + x.count, 0), byType },
    needsProgress,
  };
}
