/**
 * 일정 미정 판별 (간트 재디자인, 지시서 3장 — 2026-12-01 좁힘) — 순수 함수. 화면 표시만 바꾼다(데이터는 그대로).
 *
 * 날짜가 비어 있는 것이 아니다 — 모든 작업에는 날짜가 있다. 엑셀에서 옮기면서 날짜를 못 받은 작업은
 * 기본값(자동 일정 · 기간 1 · 진척 0)이라 일정 시작일 하루짜리 막대가 된다. 이런 **자리표시 값**을 "일정 미정"으로 본다:
 *
 * - 리프 작업 (요약 · 마일스톤이 아니다 — 기간이 정확히 1), 자동 일정, 진척 0
 * - 선행도 후행도 없다 — **조상 요약 작업에 걸린 의존성도 포함** (요약 의존성이 있으면 하위의 날짜가 정해진다, DOMAIN 4.1)
 * - 시작 = 일정 시작일 (근무일 인덱스 0)
 * - 그리고 **둘레에 날짜가 정해진 작업이 있다** — 같은 상위 아래 형제 가운데 날짜가 정해진 것(자리표시가 아닌 것)이 있거나,
 *   일정에 수동 작업이 하나라도 있을 때. 새로 만든 작업도 위 값과 같아 구별할 수 없으므로, 전부 자동으로 짜는 일정
 *   (아직 의존성 · 기간을 안 넣은 새 일정)에서는 미정 표시를 띄우지 않는다.
 *
 * 형제가 "날짜가 정해졌다" = 리프면 위 자리표시 조건(둘레 조건 빼고)에 들지 않는 것, 요약이면 롤업이 일정 시작일 하루짜리가 아닌 것.
 */
import type { GanttTask, TaskRow } from "@plan/gantt";
import { createWorkCalendar } from "@plan/scheduler";

export interface UnscheduledInfo {
  /** 일정 미정 리프 작업 id */
  leaves: Set<string>;
  /** 하위 리프가 하나 이상이고 모두 미정인 요약 작업 id */
  groups: Set<string>;
  /** 차트에 [날짜 지정] 버튼을 그릴 줄 — 미정 묶음의 맨 위 줄과 묶음에 들지 않은 미정 리프. count = 미정 작업 수, firstId = 행 순서 첫 작업 */
  anchors: Map<string, { count: number; firstId: string }>;
}

export function unscheduledInfo(
  state: {
    startDate: string;
    holidays: readonly string[];
    tasks: readonly GanttTask[];
    dependencies: readonly { predecessorId: string; successorId: string }[];
  },
  rows: readonly TaskRow[],
): UnscheduledInfo {
  const linked = new Set<string>();
  for (const d of state.dependencies) {
    linked.add(d.predecessorId);
    linked.add(d.successorId);
  }
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;
  const cal = createWorkCalendar(state.startDate, state.holidays);
  const planStart = cal.ok ? cal.calendar.toDate(0) : state.startDate;
  const summaries = new Set<string>();
  for (const r of rows) if (r.isSummary) summaries.add(r.taskId);

  /** 자기나 조상 요약에 의존성이 걸렸는가 */
  const linkedUp = (id: string) => {
    for (let p: string | null = id; p !== null; p = parentOf(p)) if (linked.has(p)) return true;
    return false;
  };
  /** 자리표시 값인가 (둘레 조건 빼고) */
  const placeholder = (t: GanttTask) =>
    !summaries.has(t.id) &&
    t.mode === "auto" &&
    t.duration === 1 &&
    t.progress === 0 &&
    t.startDate === planStart &&
    !linkedUp(t.id);
  /** 날짜가 정해진 형제인가 */
  const settled = (t: GanttTask) =>
    summaries.has(t.id) ? !(t.startDate === planStart && t.calcDuration === 1) : !placeholder(t);

  const hasManual = state.tasks.some((t) => !summaries.has(t.id) && t.mode === "manual");
  // 상위(없으면 최상위)마다 날짜가 정해진 형제가 있는가
  const settledUnder = new Set<string | null>();
  if (!hasManual) for (const t of state.tasks) if (settled(t)) settledUnder.add(t.parentId);

  const leaves = new Set<string>();
  for (const r of rows) {
    const t = byId.get(r.taskId);
    if (t && placeholder(t) && (hasManual || settledUnder.has(t.parentId))) leaves.add(t.id);
  }

  // 요약 작업마다 하위 리프 수 · 미정 수 · 첫 미정 리프 — 행은 미리 순서(깊이 우선)라 뒤에서부터 부모로 올린다
  const stats = new Map<string, { total: number; open: number; firstId: string | null }>();
  for (const r of rows) {
    if (r.isSummary) continue;
    const open = leaves.has(r.taskId);
    for (let p = parentOf(r.taskId); p !== null; p = parentOf(p)) {
      const s = stats.get(p) ?? { total: 0, open: 0, firstId: null };
      s.total++;
      if (open) {
        s.open++;
        s.firstId ??= r.taskId;
      }
      stats.set(p, s);
    }
  }
  const groups = new Set<string>();
  for (const [id, s] of stats) if (s.total > 0 && s.open === s.total) groups.add(id);

  const anchors = new Map<string, { count: number; firstId: string }>();
  for (const r of rows) {
    const parent = parentOf(r.taskId);
    if (parent !== null && groups.has(parent)) continue; // 바깥 묶음 줄이 대신한다
    if (groups.has(r.taskId)) {
      const s = stats.get(r.taskId)!;
      anchors.set(r.taskId, { count: s.open, firstId: s.firstId! });
    } else if (leaves.has(r.taskId)) {
      anchors.set(r.taskId, { count: 1, firstId: r.taskId });
    }
  }
  return { leaves, groups, anchors };
}
