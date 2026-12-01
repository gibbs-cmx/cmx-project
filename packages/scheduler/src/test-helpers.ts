/** 테스트 전용 도우미 — 공개 API 가 아니다 (index.ts 에서 내보내지 않는다) */

import type {
  DependencyType,
  ScheduleOutput,
  ScheduleResult,
  ScheduledTask,
  SchedulerDependency,
  SchedulerTask,
} from "./types";

/** auto 리프 작업 (기본: 최상위, 기간 1, 진척률 0) */
export function task(id: string, over: Partial<SchedulerTask> = {}): SchedulerTask {
  return { id, parentId: null, mode: "auto", manualStart: null, duration: 1, progress: 0, ...over };
}

/** manual 리프 작업 */
export function manual(
  id: string,
  start: number,
  over: Partial<SchedulerTask> = {},
): SchedulerTask {
  return task(id, { mode: "manual", manualStart: start, ...over });
}

/** 의존성 — id 는 "선행>후행" */
export function dep(
  predecessorId: string,
  successorId: string,
  type: DependencyType = "FS",
  lag = 0,
): SchedulerDependency {
  return { id: `${predecessorId}>${successorId}`, predecessorId, successorId, type, lag };
}

/** 성공 결과의 작업 표 — 실패면 테스트를 깨뜨린다 */
export function ok(r: ScheduleResult): ScheduleOutput {
  if (!r.ok) throw new Error(`계산 실패: ${JSON.stringify(r.errors)}`);
  return r.tasks;
}

/** 결과를 id 순 배열로 — 입력 순서와 상관없이 비교하기 위해 */
export function sorted(out: ScheduleOutput): ScheduledTask[] {
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** start · end 만 */
export function span(out: ScheduleOutput, id: string): [number, number] {
  const t = out.get(id)!;
  return [t.start, t.end];
}
