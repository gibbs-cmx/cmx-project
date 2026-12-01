/**
 * 계산 연결 — 상태(날짜) → @plan/scheduler 입력(근무일 인덱스) → 계산값(날짜 · calcDuration · calcProgress) · 위반.
 * 서버는 항상 전체 계산(computeState), 화면은 command 뒤에 증분 계산(recomputeState)을 쓴다.
 */

import {
  createWorkCalendar,
  isValidDate,
  reschedule,
  schedule,
  type ScheduleError,
  type ScheduleInput,
  type ScheduleResult,
  type WorkCalendar,
} from "@plan/scheduler";

import { calendarError, invalidStateError } from "./messages";
import type { ComputeResult, ComputedState, GanttError, GanttState, GanttTask } from "./types";

/** 상태의 캘린더 (일정 시작일 + 공휴일) */
export function calendarOf(
  state: Pick<GanttState, "startDate" | "holidays">,
): { ok: true; calendar: WorkCalendar } | { ok: false; error: GanttError } {
  const r = createWorkCalendar(state.startDate, state.holidays);
  return r.ok ? r : { ok: false, error: calendarError(r.error.value) };
}

/** 상태 → 스케줄러 입력. manualStart 는 manual 작업에서만 인덱스로 바꾼다 */
export function toSchedulerInput(state: GanttState, calendar: WorkCalendar): ScheduleInput {
  return {
    tasks: state.tasks.map((t) => ({
      id: t.id,
      parentId: t.parentId,
      mode: t.mode,
      manualStart:
        t.mode === "manual" && t.manualStart !== null ? calendar.toIndex(t.manualStart) : null,
      duration: t.duration,
      progress: t.progress,
    })),
    dependencies: state.dependencies.map((d) => ({
      id: d.id,
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      type: d.type,
      lag: d.lag,
    })),
  };
}

/** 상태 전체를 계산해 계산값 · 위반을 채운다 */
export function computeState(state: GanttState): ComputeResult {
  const cal = calendarOf(state);
  if (!cal.ok) return cal;
  const invalid = manualStartProblem(state);
  if (invalid) return { ok: false, error: invalid };
  return finish(state, cal.calendar, schedule(toSchedulerInput(state, cal.calendar)));
}

/**
 * 증분 계산 — prev(적용 전 상태의 계산 결과)를 바탕으로 changedTaskIds(applyCommand(s) 결과)에서 닿는 작업만 다시 계산한다.
 * 결과는 computeState(next) 와 같다. 일정 시작일 · 공휴일이 바뀌었으면 전체 계산을 한다.
 */
export function recomputeState(
  prev: ComputedState,
  next: GanttState,
  changedTaskIds: Iterable<string>,
): ComputeResult {
  if (!sameCalendar(prev.state, next)) return computeState(next);
  const cal = calendarOf(next);
  if (!cal.ok) return cal;
  const invalid = manualStartProblem(next);
  if (invalid) return { ok: false, error: invalid };
  return finish(
    next,
    cal.calendar,
    reschedule(toSchedulerInput(next, cal.calendar), prev.schedule, changedTaskIds),
  );
}

/** 스케줄러 결과를 날짜로 바꿔 상태에 채운다. 계산값이 그대로인 작업은 같은 객체를 쓴다 */
function finish(state: GanttState, calendar: WorkCalendar, result: ScheduleResult): ComputeResult {
  if (!result.ok) return { ok: false, error: invalidStateError(result.errors) };
  const out = result.tasks;
  const violations: [string, string[]][] = [];
  const tasks = state.tasks.map((t): GanttTask => {
    const s = out.get(t.id)!;
    if (s.violations.length > 0) violations.push([t.id, s.violations]);
    const calcDuration = s.end - s.start;
    const startDate = calendar.toDate(s.start);
    const endDate = calendar.endDate(s.start, calcDuration);
    if (
      t.startDate === startDate &&
      t.endDate === endDate &&
      t.calcDuration === calcDuration &&
      t.calcProgress === s.progress
    ) {
      return t;
    }
    return { ...t, startDate, endDate, calcDuration, calcProgress: s.progress };
  });
  return {
    ok: true,
    state: { ...state, tasks },
    // id 가 "__proto__" 여도 자기 속성이 되도록 fromEntries 로 만든다
    violations: Object.fromEntries(violations),
    schedule: out,
  };
}

function sameCalendar(a: GanttState, b: GanttState): boolean {
  if (a.startDate !== b.startDate || a.holidays.length !== b.holidays.length) return false;
  return a.holidays.every((h, i) => h === b.holidays[i]);
}

/** manual 작업의 manualStart 가 없거나 날짜 형식이 아니면 계산할 수 없다 (저장된 데이터가 깨졌을 때) */
function manualStartProblem(state: GanttState): GanttError | null {
  for (const t of state.tasks) {
    if (t.mode !== "manual") continue;
    if (t.manualStart === null || !isValidDate(t.manualStart)) {
      const e: ScheduleError = { kind: "INVALID_TASK_FIELD", taskId: t.id, field: "manualStart" };
      return invalidStateError([e]);
    }
  }
  return null;
}
