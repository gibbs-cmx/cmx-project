/**
 * 전체 여유일(total float) · 임계 경로 (P1-5) — 규칙은 DOMAIN.md 4.4 (2026-12-01 수정안).
 *
 * 앞에서부터 계산한 결과(schedule)를 받아 뒤에서부터(늦은 시작 · 늦은 끝) 계산한다. 저장하지 않는 화면용 값이다.
 * - 프로젝트 끝 F = 리프 end 의 최댓값. 후행이 없는 리프의 늦은 끝 = F
 * - FS: 선행의 늦은 끝 ≤ 후행의 늦은 시작 − lag / SS: 선행의 늦은 시작 ≤ 후행의 늦은 시작 − lag
 * - 요약이 후행이면 그 요약의 늦은 시작 = 하위 리프 늦은 시작의 최솟값 (조건이 하위 리프 전부에 걸리므로)
 * - 요약이 선행이면 FS 는 하위 리프 전부가, SS 는 요약의 시작을 정하는 리프(이른 시작이 요약 시작과 같은 것)만 묶인다
 * - 수동 작업도 같은 식으로 센다(제자리에 있는 그 날짜가 이른 시작). 선행 조건을 어기면 선행의 여유가 음수가 된다
 * - 여유 = 늦은 끝 − 이른 끝. 요약 작업의 여유 = 하위 리프 여유의 최솟값
 * 임계 작업 = 여유 ≤ 0.
 */

import { topologicalSort, type Edge } from "./graph";
import type { ScheduleOutput, SchedulerDependency, SchedulerTask } from "./types";

export interface FloatResult {
  /** 프로젝트 끝 (근무일 인덱스, 반열린 끝). 작업이 없으면 0 */
  finish: number;
  /** 작업 id → 전체 여유일 (근무일). 0 이하 = 임계 */
  float: Map<string, number>;
}

/**
 * 전체 여유일. input 은 검증을 통과한 것(schedule 이 ok 였던 입력), out 은 그 계산 결과여야 한다.
 * O(작업 + 의존성 × 깊이) — 1,000 작업에서 몇 ms.
 */
export function totalFloat(
  input: {
    tasks: readonly Pick<SchedulerTask, "id" | "parentId">[];
    dependencies: readonly SchedulerDependency[];
  },
  out: ScheduleOutput,
): FloatResult {
  const parentOf = new Map<string, string | null>();
  const children = new Map<string, string[]>();
  for (const t of input.tasks) {
    parentOf.set(t.id, t.parentId);
    if (t.parentId !== null) push(children, t.parentId, t.id);
  }
  const outgoing = new Map<string, SchedulerDependency[]>();
  for (const d of input.dependencies) push(outgoing, d.predecessorId, d);

  const ids = input.tasks.map((t) => t.id);
  const leaves = ids.filter((id) => !children.has(id));
  if (leaves.length === 0) return { finish: 0, float: new Map() };

  let finish = -Infinity;
  for (const id of leaves) finish = Math.max(finish, out.get(id)!.end);

  // 모든 깊이의 하위 (요약마다 한 번)
  const descCache = new Map<string, string[]>();
  const descendants = (id: string): string[] => {
    const hit = descCache.get(id);
    if (hit) return hit;
    const list: string[] = [];
    for (const c of children.get(id) ?? []) list.push(c, ...descendants(c));
    descCache.set(id, list);
    return list;
  };

  // 앞 계산과 같은 순서 그래프(선행 → 후행 · 후행의 하위 전부, 하위 → 상위)를 거꾸로 돈다 —
  // 리프를 계산할 때 그 리프(와 조상)의 후행(과 그 하위 리프)은 이미 끝나 있다
  const edges: Edge[] = [];
  for (const d of input.dependencies) {
    edges.push({ id: "", from: d.predecessorId, to: d.successorId });
    for (const c of descendants(d.successorId))
      edges.push({ id: "", from: d.predecessorId, to: c });
  }
  for (const t of input.tasks)
    if (t.parentId !== null) edges.push({ id: "", from: t.id, to: t.parentId });
  const order = topologicalSort(ids, edges);
  if (!order) throw new Error("totalFloat: 순환이 있는 입력 — schedule 이 ok 였던 입력만 넣는다");

  const lateStart = new Map<string, number>();
  // 요약의 늦은 시작 = 하위 리프의 최솟값 (필요할 때 한 번 — 그때는 하위가 모두 끝나 있다)
  const summaryLS = new Map<string, number>();
  const lsOf = (id: string): number => {
    if (!children.has(id)) return lateStart.get(id)!;
    const hit = summaryLS.get(id);
    if (hit !== undefined) return hit;
    let m = Infinity;
    for (const c of descendants(id)) if (!children.has(c)) m = Math.min(m, lateStart.get(c)!);
    summaryLS.set(id, m);
    return m;
  };

  const float = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    if (children.has(id)) continue;
    const me = out.get(id)!;
    const dur = me.end - me.start;
    let lf = finish;
    // 자기 · 조상에서 나가는 의존성
    for (let p: string | null = id; p !== null; p = parentOf.get(p) ?? null) {
      const deps = outgoing.get(p);
      if (!deps) continue;
      const binding = p === id || out.get(p)!.start === me.start;
      for (const d of deps) {
        const ls = lsOf(d.successorId);
        if (d.type === "FS") lf = Math.min(lf, ls - d.lag);
        else if (binding) lf = Math.min(lf, ls - d.lag + dur);
      }
    }
    lateStart.set(id, lf - dur);
    float.set(id, lf - me.end);
  }
  for (const id of children.keys()) {
    let m = Infinity;
    for (const c of descendants(id)) if (!children.has(c)) m = Math.min(m, float.get(c)!);
    float.set(id, m);
  }
  return { finish, float };
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
