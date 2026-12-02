/**
 * 증분 계산 — 바뀐 작업(과 그 하위)에서 의존성으로 닿는 후행 작업(요약이면 그 하위)과 상위 요약 작업만 다시 계산한다 (DOMAIN.md 4.3장).
 * 결과는 같은 입력의 전체 계산(schedule)과 같아야 한다.
 */

import { buildIndex, computeTask, dependentsOf, descendantsOf, orderEdges } from "./compute";
import { topologicalSort } from "./graph";
import type { ScheduleInput, ScheduleOutput, ScheduleResult, ScheduledTask } from "./types";
import { validateSchedule } from "./validate";

/**
 * 이전 결과를 바탕으로 다시 계산한다. 입력은 전체 계산과 똑같이 먼저 검증한다.
 *
 * changedTaskIds 에 넣을 것 — **계산 입력이 바뀐 작업**:
 * - 자기 값(mode · manualStart · duration · progress · parentId)이 바뀐 작업, 새로 만든 작업
 * - 들어오는 의존성이 더해지거나 빠지거나 바뀐(타입 · lag) 후행 작업
 * - 직속 하위 작업이 생기거나 빠진 작업 (작업을 옮기거나 지웠을 때 옛 상위 · 새 상위)
 * 지운 작업의 id 는 넣어도 되고 빼도 된다 (무시). 지운 작업에 걸려 있던 의존성의 후행 작업은 위 규칙대로 넣는다.
 * 이전 결과에 없는 작업은 넣지 않아도 바뀐 것으로 본다.
 *
 * 다시 계산하지 않은 작업은 이전 결과의 객체를 그대로 쓴다.
 *
 * @example
 * const next = reschedule(nextInput, prev.tasks, ["t3"]);
 */
export function reschedule(
  input: ScheduleInput,
  previous: ScheduleOutput,
  changedTaskIds: Iterable<string>,
): ScheduleResult {
  const errors = validateSchedule(input);
  if (errors.length > 0) return { ok: false, errors };

  const index = buildIndex(input);

  // 다시 계산할 작업 = 바뀐 작업에서 (선행 → 후행, 하위 → 상위) 로 닿는 모든 작업
  const affected = new Set<string>();
  const stack: string[] = [];
  const mark = (id: string): void => {
    if (!affected.has(id) && index.tasks.has(id)) {
      affected.add(id);
      stack.push(id);
    }
  };
  // 바뀐 작업의 하위도 — 요약에 걸린 선행 조건 · 상위가 바뀌면 하위 리프의 조건이 바뀐다
  for (const id of changedTaskIds) {
    mark(id);
    if (index.tasks.has(id)) for (const d of descendantsOf(index, id)) mark(d);
  }
  for (const id of index.tasks.keys()) if (!previous.has(id)) mark(id);
  while (stack.length > 0) {
    for (const next of dependentsOf(index, stack.pop()!)) mark(next);
  }

  const ids = [...affected];
  const order = topologicalSort(ids, orderEdges(index, ids))!;
  const fresh = new Map<string, ScheduledTask>();
  const lookup = (id: string): ScheduledTask => fresh.get(id) ?? previous.get(id)!;
  for (const id of order) fresh.set(id, computeTask(index, id, lookup));

  const result = new Map<string, ScheduledTask>();
  for (const id of index.tasks.keys()) result.set(id, fresh.get(id) ?? previous.get(id)!);
  return { ok: true, tasks: result };
}
