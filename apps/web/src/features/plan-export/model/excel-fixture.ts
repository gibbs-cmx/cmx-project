/**
 * Excel 내보내기 테스트용 가상 일정 (테스트에서만 쓴다). 실제 일정 내용은 쓰지 않는다.
 * 시작 2026-11-30(월), 12-25(금) 공휴일.
 *
 * 1 설계 (요약)
 *   1.1 요구사항 — 자동 3일, 100%
 *   1.2 상세 설계 — 자동 5일, 37%, 선행 1.1
 *   1.3 설계 검토 — 마일스톤, 선행 1.2
 * 2 개발 (요약)
 *   2.1 펌웨어 (요약)
 *     2.1.1 드라이버 — 수동 12-21 시작 5일(공휴일 낌), 담당 · 구분 · 비고
 *     2.1.2 통합 — 자동 2일, 선행 2.1.1 · 1.3
 * 3 출시 — 마일스톤, 선행 2 (요약 선행)
 */
import {
  computeState,
  type GanttDependency,
  type GanttState,
  type GanttTask,
  sortKeysBetween,
} from "@plan/gantt";

export const START = "2026-11-30";
export const HOLIDAYS = ["2026-12-25"];

type Spec = Pick<GanttTask, "id" | "parentId" | "name" | "mode" | "duration" | "progress"> &
  Partial<Pick<GanttTask, "manualStart" | "owner" | "note" | "category">>;

const SPECS: Spec[] = [
  { id: "a", parentId: null, name: "설계", mode: "auto", duration: 1, progress: 0 },
  { id: "a1", parentId: "a", name: "요구사항", mode: "auto", duration: 3, progress: 100 },
  { id: "a2", parentId: "a", name: "상세 설계", mode: "auto", duration: 5, progress: 37 },
  { id: "a3", parentId: "a", name: "설계 검토", mode: "auto", duration: 0, progress: 0 },
  { id: "b", parentId: null, name: "개발", mode: "auto", duration: 1, progress: 0 },
  { id: "b1", parentId: "b", name: "펌웨어", mode: "auto", duration: 1, progress: 0 },
  {
    id: "b1x",
    parentId: "b1",
    name: "드라이버",
    mode: "manual",
    manualStart: "2026-12-21",
    duration: 5,
    progress: 50,
    owner: "HW팀",
    category: "HW",
    note: "산출물: 회로도\n둘째 줄",
  },
  { id: "b1y", parentId: "b1", name: "통합", mode: "auto", duration: 2, progress: 0 },
  { id: "c", parentId: null, name: "출시", mode: "auto", duration: 0, progress: 0 },
];

const DEPS: GanttDependency[] = [
  { id: "d1", predecessorId: "a1", successorId: "a2", type: "FS", lag: 0 },
  { id: "d2", predecessorId: "a2", successorId: "a3", type: "FS", lag: 0 },
  { id: "d3", predecessorId: "b1x", successorId: "b1y", type: "FS", lag: 0 },
  { id: "d4", predecessorId: "a3", successorId: "b1y", type: "FS", lag: 0 },
  { id: "d5", predecessorId: "b", successorId: "c", type: "FS", lag: 0 },
];

/** 계산까지 끝난 상태 — extraDeps 로 SS · lag 의존성을 더할 수 있다 */
export function fixtureState(extraDeps: GanttDependency[] = []): GanttState {
  // 형제마다 sortKey (배열 순서대로)
  const byParent = new Map<string | null, Spec[]>();
  for (const s of SPECS) byParent.set(s.parentId, [...(byParent.get(s.parentId) ?? []), s]);
  const keyOf = new Map<string, string>();
  for (const list of byParent.values()) {
    const keys = sortKeysBetween(null, null, list.length);
    list.forEach((s, i) => keyOf.set(s.id, keys[i]!));
  }
  const tasks: GanttTask[] = SPECS.map((s) => ({
    ...s,
    sortKey: keyOf.get(s.id)!,
    manualStart: s.manualStart ?? null,
    startDate: START,
    endDate: START,
    calcDuration: s.duration,
    calcProgress: s.progress,
  }));
  const r = computeState({
    startDate: START,
    holidays: HOLIDAYS,
    tasks,
    dependencies: [...DEPS, ...extraDeps],
  });
  if (!r.ok) throw new Error(`가상 일정 계산 실패: ${r.error.message}`);
  return r.state;
}
