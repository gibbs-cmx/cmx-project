/** 테스트 전용 도우미 — 공개 API 가 아니다 */

import { applyCommands } from "./apply";
import { computeState } from "./compute";
import type {
  AddDependencyCommand,
  ApplyResult,
  ComputedState,
  GanttCommand,
  GanttError,
  GanttState,
  GanttTask,
} from "./types";

/** 2026-11-16(월) 시작, 11-25(수) 공휴일 */
export const EMPTY: GanttState = {
  startDate: "2026-11-16",
  holidays: ["2026-11-25"],
  tasks: [],
  dependencies: [],
};

/** 성공 결과만 — 실패면 테스트를 깨뜨린다 */
export function applied(r: ApplyResult): Extract<ApplyResult, { ok: true }> {
  if (!r.ok) throw new Error(`적용 실패: ${JSON.stringify(r.error)}`);
  return r;
}

export function failed(r: ApplyResult): GanttError {
  if (r.ok) throw new Error("실패해야 하는데 성공했다");
  return r.error;
}

export function computed(state: GanttState): ComputedState {
  const r = computeState(state);
  if (!r.ok) throw new Error(`계산 실패: ${JSON.stringify(r.error)}`);
  return r;
}

/** command 를 적용하고 계산한 상태 */
export function build(commands: GanttCommand[], base: GanttState = EMPTY): GanttState {
  return computed(applied(applyCommands(base, commands)).state).state;
}

export function taskOf(state: GanttState, id: string): GanttTask {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`작업 없음: ${id}`);
  return t;
}

/** 최상위에 auto 작업 만들기 */
export function create(
  taskId: string,
  sortKey: string,
  over: Partial<Extract<GanttCommand, { type: "CreateTask" }>> = {},
): GanttCommand {
  return { type: "CreateTask", taskId, parentId: null, sortKey, ...over };
}

export function link(
  predecessorId: string,
  successorId: string,
  dependencyType: "FS" | "SS" = "FS",
  lag = 0,
): AddDependencyCommand {
  return {
    type: "AddDependency",
    dependencyId: `${predecessorId}_${successorId}`,
    predecessorId,
    successorId,
    dependencyType,
    lag,
  };
}

/** 비교용 — 작업 · 의존성을 id 순으로 */
export function normalized(state: GanttState): GanttState {
  const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    ...state,
    tasks: [...state.tasks].sort(byId),
    dependencies: [...state.dependencies].sort(byId),
  };
}
