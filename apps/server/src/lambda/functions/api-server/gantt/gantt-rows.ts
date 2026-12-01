/**
 * Gantt 저장 행 ↔ 도메인 값 변환, 달라진 행 고르기, 목록 요약 — 순수 함수 (NestJS 금지, Prisma 는 타입만).
 */
import type { GanttDependency, GanttTask } from "@plan/gantt";
import type {
  GanttDependency as GanttDependencyRow,
  GanttTask as GanttTaskRow,
} from "@prisma/client";

import { formatDate } from "../common/date";

export function rowToTask(row: GanttTaskRow): GanttTask {
  return {
    id: row.id,
    parentId: row.parentId,
    sortKey: row.sortKey,
    name: row.name,
    // DB 에는 이 모듈만 쓴다 — auto / manual 말고는 들어가지 않는다
    mode: row.mode === "manual" ? "manual" : "auto",
    duration: row.duration,
    progress: row.progress,
    manualStart: row.manualStart ? formatDate(row.manualStart) : null,
    startDate: formatDate(row.startDate),
    endDate: formatDate(row.endDate),
    calcDuration: row.calcDuration,
    calcProgress: row.calcProgress,
  };
}

export function rowToDependency(row: GanttDependencyRow): GanttDependency {
  return {
    id: row.id,
    predecessorId: row.predecessorId,
    successorId: row.successorId,
    type: row.type === "SS" ? "SS" : "FS",
    lag: row.lag,
  };
}

export function sameTask(a: GanttTask, b: GanttTask): boolean {
  return (
    a.parentId === b.parentId &&
    a.sortKey === b.sortKey &&
    a.name === b.name &&
    a.mode === b.mode &&
    a.duration === b.duration &&
    a.progress === b.progress &&
    a.manualStart === b.manualStart &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    a.calcDuration === b.calcDuration &&
    a.calcProgress === b.calcProgress
  );
}

export function sameDependency(a: GanttDependency, b: GanttDependency): boolean {
  return (
    a.predecessorId === b.predecessorId &&
    a.successorId === b.successorId &&
    a.type === b.type &&
    a.lag === b.lag
  );
}

export interface RowDiff<T> {
  /** 새로 생긴 것 */
  created: T[];
  /** 값이 달라진 것 (after 의 값) */
  updated: T[];
  /** 없어진 것의 id */
  removedIds: string[];
}

/** 저장된 행(before)과 계산 결과(after)를 id 로 맞춰 달라진 것만 고른다. 결과는 id 순 */
export function diffById<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
  same: (a: T, b: T) => boolean,
): RowDiff<T> {
  const old = new Map(before.map((r) => [r.id, r]));
  const next = new Set(after.map((r) => r.id));
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const created: T[] = [];
  const updated: T[] = [];
  for (const r of after) {
    const prev = old.get(r.id);
    if (!prev) created.push(r);
    else if (!same(prev, r)) updated.push(r);
  }
  const removedIds = before
    .filter((r) => !next.has(r.id))
    .map((r) => r.id)
    .sort();
  return { created: created.sort(byId), updated: updated.sort(byId), removedIds };
}

/** 목록용 요약 — 최상위 작업들로 전체 기간 · 진척률 (DOMAIN 5.2 롤업과 같은 규칙) */
export interface PlanSpan {
  start: string | null;
  end: string | null;
  /** 작업이 없으면 null */
  progress: number | null;
}

export function planSpan(
  topTasks: readonly Pick<GanttTask, "startDate" | "endDate" | "calcDuration" | "calcProgress">[],
): PlanSpan {
  if (topTasks.length === 0) return { start: null, end: null, progress: null };
  let start = topTasks[0].startDate;
  let end = topTasks[0].endDate;
  let weight = 0;
  let weighted = 0;
  let plain = 0;
  for (const t of topTasks) {
    if (t.startDate < start) start = t.startDate;
    if (t.endDate > end) end = t.endDate;
    weight += t.calcDuration;
    weighted += t.calcDuration * t.calcProgress;
    plain += t.calcProgress;
  }
  // 기간 합이 0 이면(마일스톤만) 단순 평균
  const progress = Math.round(weight > 0 ? weighted / weight : plain / topTasks.length);
  return { start, end, progress };
}
