/**
 * 타임라인 드래그 → command 결정 — 순수 함수 (React · DOM 없음). 규칙은 DOMAIN.md Q7 (2026-11-18 추천안):
 * - 막대 몸통 이동 → UpdateTask startDate (자동 작업은 수동으로 바뀐다 — 그리드에서 시작일을 넣을 때와 같은 command)
 * - 오른쪽 끝 → UpdateTask duration (모드 그대로, 최소 1일). 왼쪽 끝 크기 조절은 없다
 * - 연결점 → AddDependency (끝 연결점 = FS, 시작 연결점 = SS, lag 0)
 * - 진척 끝 → UpdateTask progress (5% 단위, Shift = 1%, UX 개선 P1-8 일부). 기간이 있는 리프 작업만
 * - 요약 작업은 옮기거나 늘일 수 없고 연결만 (요약 의존성, DOMAIN 4.1 2026-12-01 수정안). 마일스톤은 이동 · 연결만
 * 막대는 달력 날짜로 움직이고(하루 단위 snap), 비근무일은 도메인이 다음 근무일로 맞춘다 (Q5).
 */
import type { GanttCommand, GanttState, GanttTask, TaskRow } from "@plan/gantt";
import { createWorkCalendar, findDependencyCycle } from "@plan/scheduler";

import { dateOf, dayNumber } from "./timeline";

export const DRAG_KINDS = ["move", "resize", "progress", "link-start", "link-end"] as const;
export type DragKind = (typeof DRAG_KINDS)[number];

/** 손잡이 속성(data-handle) 값이 드래그 종류인가 */
export function isDragKind(value: unknown): value is DragKind {
  return typeof value === "string" && (DRAG_KINDS as readonly string[]).includes(value);
}

/** 클릭과 드래그를 가르는 거리(px) */
export const DRAG_THRESHOLD = 4;

/** 이 작업 막대에서 할 수 있는 드래그 */
export function allowedDrags(
  row: Pick<TaskRow, "isSummary">,
  task: Pick<GanttTask, "duration">,
): DragKind[] {
  if (row.isSummary) return ["link-start", "link-end"];
  if (task.duration === 0) return ["move", "link-start", "link-end"];
  return ["move", "resize", "progress", "link-start", "link-end"];
}

/** 끈 거리(px) → 날 수 (가까운 날로 snap) */
export const daysFromDx = (dx: number, px: number) => Math.round(dx / px);

/**
 * 이동 — 시작일을 days 만큼 옮긴 command. 자동 작업은 0일이어도 command (놓았을 때만 부른다 — 클릭은 드래그가 아니다).
 * 수동 작업은 근무일로 맞춘 새 시작일이 지금 값과 같으면 빈 목록 (normalize = 근무일로 맞추기, #19 와 같은 기준)
 */
export function moveCommands(
  task: GanttTask,
  days: number,
  normalize: (date: string) => string = (d) => d,
): GanttCommand[] {
  const startDate = dateOf(dayNumber(task.startDate) + days);
  if (task.mode === "manual" && normalize(startDate) === task.manualStart) return [];
  return [{ type: "UpdateTask", taskId: task.id, startDate }];
}

/**
 * 기간 조절 — 종료일을 days 만큼 옮겼을 때의 새 기간(근무일 수). 놓은 날이 비근무일이면 그 앞 근무일까지로 센다.
 * 최소 1일. 그대로면 빈 목록
 */
export function resizeCommands(
  state: Pick<GanttState, "startDate" | "holidays">,
  task: GanttTask,
  days: number,
): GanttCommand[] {
  const cal = createWorkCalendar(state.startDate, state.holidays);
  if (!cal.ok) return [];
  const c = cal.calendar;
  const start = c.toIndex(task.startDate);
  // 새 종료일 다음 날의 인덱스 − 1 = 새 종료일 이하의 마지막 근무일
  const end = c.toIndex(dateOf(dayNumber(task.endDate) + days + 1)) - 1;
  const duration = Math.max(1, end - start + 1);
  if (duration === task.duration) return [];
  return [{ type: "UpdateTask", taskId: task.id, duration }];
}

/** 연결 command — 끝 연결점에서 시작했으면 FS, 시작 연결점이면 SS */
export function linkCommand(
  kind: "link-start" | "link-end",
  fromId: string,
  toId: string,
  dependencyId: string,
): GanttCommand {
  return {
    type: "AddDependency",
    dependencyId,
    predecessorId: fromId,
    successorId: toId,
    dependencyType: kind === "link-end" ? "FS" : "SS",
    lag: 0,
  };
}

/**
 * 연결할 수 없는 이유 (걸 수 있으면 null) — 연결 중에 대상을 흐리게 하고, 놓았을 때 토스트로 알린다.
 * 규칙은 DOMAIN 4.1 (2026-12-01 수정안) — 요약 작업도 선행 · 후행이 될 수 있다. 막는 것:
 * 자기 자신 · 자기 조상 · 자손(요약 ↔ 자기 하위) · 이미 연결된 쌍(어느 방향이든) · 순환(요약 ↔ 하위 내포를 거치는 것 포함 — 서버와 같은 검사)
 */
export function linkProblem(
  state: {
    tasks: readonly Pick<GanttTask, "id" | "parentId">[];
    dependencies: GanttState["dependencies"];
  },
  fromId: string,
  toId: string,
): string | null {
  if (fromId === toId) return "자기 자신과는 연결할 수 없어요.";
  const parentOf = new Map(state.tasks.map((t) => [t.id, t.parentId]));
  const isAncestor = (a: string, b: string) => {
    for (let p = parentOf.get(b) ?? null; p !== null; p = parentOf.get(p) ?? null)
      if (p === a) return true;
    return false;
  };
  if (isAncestor(fromId, toId) || isAncestor(toId, fromId))
    return "상위 작업과 그 하위 작업 사이에는 의존성을 걸 수 없어요 — 요약 작업의 날짜는 하위에서 계산돼요.";
  for (const d of state.dependencies) {
    if (
      (d.predecessorId === fromId && d.successorId === toId) ||
      (d.predecessorId === toId && d.successorId === fromId)
    )
      return "이미 연결된 작업이에요.";
  }
  const cycle = findDependencyCycle(
    state.dependencies,
    { id: "\u0000new", predecessorId: fromId, successorId: toId },
    state.tasks,
  );
  return cycle ? "연결하면 의존성이 순환해요." : null;
}

/** 막대 왼쪽에서 떨어진 거리(px) → 진척률. step(5 · 1) 단위로 반올림, 0~100 으로 자른다 */
export function progressFromX(dx: number, width: number, step: 5 | 1): number {
  if (width <= 0) return 0;
  const raw = (dx / width) * 100;
  return Math.min(100, Math.max(0, Math.round(raw / step) * step));
}

/** 진척률 command — 그대로면 빈 목록 */
export function progressCommands(
  task: Pick<GanttTask, "id" | "progress">,
  progress: number,
): GanttCommand[] {
  return progress === task.progress ? [] : [{ type: "UpdateTask", taskId: task.id, progress }];
}

/** 끄는 중 툴팁 — "11-20 ~ 11-26 · 5일" (마일스톤은 날짜 하나) */
export function dragLabel(task: Pick<GanttTask, "startDate" | "endDate" | "calcDuration">): string {
  const md = (d: string) => `${d.slice(5, 7)}-${d.slice(8, 10)}`;
  if (task.calcDuration === 0) return `${md(task.startDate)} · 마일스톤`;
  return `${md(task.startDate)} ~ ${md(task.endDate)} · ${task.calcDuration}일`;
}
