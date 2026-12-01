/** 오류 만들기 — message 는 사용자에게 그대로 보이는 한글 문장이다 */

import type { ScheduleError } from "@plan/scheduler";

import type { GanttError, GanttTask } from "./types";

/** 메시지 속 작업 이름 — 「이름」, 이름이 비었으면 "이름 없는 작업" */
export function label(task: Pick<GanttTask, "name"> | undefined): string {
  return task && task.name.trim() !== "" ? `「${task.name}」` : "이름 없는 작업";
}

export function invalidCommand(field: string | undefined, message: string): GanttError {
  return field === undefined
    ? { code: "INVALID_COMMAND", message }
    : { code: "INVALID_COMMAND", message, field };
}

export function calendarError(value: string): GanttError {
  return {
    code: "INVALID_CALENDAR",
    message: `일정의 날짜 형식이 올바르지 않습니다: ${value}`,
  };
}

export function invalidStateError(errors: readonly ScheduleError[]): GanttError {
  const first = errors[0];
  const error: GanttError = {
    code: "INVALID_STATE",
    message: "저장된 일정 데이터가 규칙에 맞지 않아 계산할 수 없습니다. 관리자에게 알려 주세요.",
  };
  if (first && "taskId" in first) error.taskId = first.taskId;
  if (first && "dependencyId" in first) error.dependencyId = first.dependencyId;
  if (first && "taskIds" in first) error.taskIds = first.taskIds;
  return error;
}
