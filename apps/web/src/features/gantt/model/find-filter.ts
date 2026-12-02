/**
 * 찾기 · 필터 (UX 개선 P1-2) — 순수 함수. 상태는 스토어가 들고(브라우저 탭 메모리 — 새로 열면 해제), 화면 줄은 displayRows 가 거른다.
 *
 * 필터: 담당(여러 개) · 구분(여러 개) · 상태(진행 중 / 지연 / 완료 / 진척 미입력) · 기간(이번 주 · 이번 달 · 날짜 범위).
 * - 한 조건 안의 여러 값은 "또는", 조건끼리는 "그리고"
 * - 담당 · 구분은 요약 작업도 맞을 수 있다(요약에도 적는 값). 상태 · 기간은 리프만 본다(요약은 하위에서 정해진다)
 * - 보이는 행 = 맞는 작업 + 그 상위 전부. Excel 자동 필터처럼 **건 순간의 결과를 고정**한다 — 필터 중 고쳐서 조건에서 벗어나도
 *   행이 사라지지 않고, 필터 중 새로 만든 작업도 보인다. 필터를 바꾸면 다시 거른다
 * 찾기: 이름 · 담당 · 구분 · 비고에서 대소문자 무시, 행 순서대로.
 */
import type { GanttTask, TaskRow } from "@plan/gantt";

import type { LateInfo } from "./lateness";
import { needsProgressInput } from "./plan-summary";
import { dateOf, dayNumber, weekdayOf } from "./timeline";

export const STATUS_KEYS = ["inProgress", "late", "done", "noProgress"] as const;
export type StatusKey = (typeof STATUS_KEYS)[number];

export const STATUS_LABEL: Record<StatusKey, string> = {
  inProgress: "진행 중",
  late: "지연",
  done: "완료",
  noProgress: "진척 미입력",
};

export type PeriodFilter =
  { kind: "week" } | { kind: "month" } | { kind: "range"; from: string; to: string };

export interface TaskFilter {
  /** 담당 — "" = 담당 없음. 비면 조건 없음 */
  owners: readonly string[];
  /** 구분 — "" = 구분 없음. 대소문자 무시 */
  categories: readonly string[];
  statuses: readonly StatusKey[];
  period: PeriodFilter | null;
}

export const EMPTY_FILTER: TaskFilter = { owners: [], categories: [], statuses: [], period: null };

export function isFilterActive(f: TaskFilter): boolean {
  return (
    f.owners.length > 0 || f.categories.length > 0 || f.statuses.length > 0 || f.period !== null
  );
}

/** 기간 → 날짜 범위(양 끝 포함). 이번 주 = 월 ~ 일 */
export function periodRange(p: PeriodFilter, today: string): { from: string; to: string } {
  if (p.kind === "range") return p.from <= p.to ? p : { from: p.to, to: p.from };
  const d = dayNumber(today);
  if (p.kind === "week") {
    const monday = d - ((weekdayOf(d) + 6) % 7);
    return { from: dateOf(monday), to: dateOf(monday + 6) };
  }
  const first = `${today.slice(0, 7)}-01`;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const nextFirst = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { from: first, to: dateOf(dayNumber(nextFirst) - 1) };
}

/** 기간 칩 글자 */
export function periodLabel(p: PeriodFilter): string {
  if (p.kind === "week") return "이번 주";
  if (p.kind === "month") return "이번 달";
  return `${p.from} ~ ${p.to}`;
}

export interface FilterInput {
  tasks: readonly GanttTask[];
  rows: readonly TaskRow[];
  unscheduled: ReadonlySet<string>;
  late: LateInfo;
  today: string;
}

const lower = (s: string) => s.toLowerCase();

/** 필터에 맞는 작업 id */
export function filterMatches(input: FilterInput, f: TaskFilter): Set<string> {
  const { tasks, rows, unscheduled, late, today } = input;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const owners = new Set(f.owners);
  const categories = new Set(f.categories.map(lower));
  const statuses = new Set(f.statuses);
  const range = f.period ? periodRange(f.period, today) : null;
  const out = new Set<string>();
  for (const r of rows) {
    const t = byId.get(r.taskId);
    if (!t) continue;
    if (owners.size > 0 && !owners.has(t.owner ?? "")) continue;
    if (categories.size > 0 && !categories.has(lower(t.category ?? ""))) continue;
    if (statuses.size > 0 || range) {
      if (r.isSummary) continue;
      const open = unscheduled.has(t.id);
      if (statuses.size > 0) {
        const hit =
          (statuses.has("inProgress") && t.progress > 0 && t.progress < 100) ||
          (statuses.has("late") && late.finish.has(t.id)) ||
          (statuses.has("done") && t.progress === 100) ||
          (statuses.has("noProgress") &&
            needsProgressInput(t, { isSummary: false, unscheduled: open, today }));
        if (!hit) continue;
      }
      if (range && (open || t.startDate > range.to || t.endDate < range.from)) continue;
    }
    out.add(t.id);
  }
  return out;
}

/** 건 순간의 결과 — matched = 맞은 작업, known = 그때 있던 작업 전부 (그 뒤에 생긴 작업은 보인다) */
export interface FilterSnapshot {
  matched: ReadonlySet<string>;
  known: ReadonlySet<string>;
}

/** 보이는 작업 id — 맞은 작업 · 새로 생긴 작업 + 그 상위 전부 */
export function filterVisible(
  tasks: readonly Pick<GanttTask, "id" | "parentId">[],
  snap: FilterSnapshot,
): Set<string> {
  const parentOf = new Map(tasks.map((t) => [t.id, t.parentId]));
  const out = new Set<string>();
  for (const t of tasks) {
    if (!snap.matched.has(t.id) && snap.known.has(t.id)) continue;
    for (let id: string | null = t.id; id !== null && !out.has(id); id = parentOf.get(id) ?? null)
      out.add(id);
  }
  return out;
}

export interface FilterOption {
  /** "" = 없음 */
  value: string;
  count: number;
}

/** 고를 값 — 담당 · 구분마다 작업 수 (많은 것부터, 같으면 글자 순, "없음"은 맨 뒤). 구분은 대소문자 무시로 묶고 처음 본 글자로 */
export function filterOptions(tasks: readonly GanttTask[]): {
  owners: FilterOption[];
  categories: FilterOption[];
} {
  const owners = new Map<string, FilterOption>();
  const categories = new Map<string, FilterOption>();
  const add = (map: Map<string, FilterOption>, key: string, value: string) => {
    const e = map.get(key);
    if (e) e.count++;
    else map.set(key, { value, count: 1 });
  };
  for (const t of tasks) {
    add(owners, t.owner ?? "", t.owner ?? "");
    add(categories, lower(t.category ?? ""), t.category ?? "");
  }
  const order = (list: FilterOption[]) =>
    list.sort((a, b) =>
      a.value === "" || b.value === ""
        ? Number(a.value === "") - Number(b.value === "")
        : b.count - a.count || a.value.localeCompare(b.value, "ko"),
    );
  return { owners: order([...owners.values()]), categories: order([...categories.values()]) };
}

// ── 찾기 ────────────────────────────────────────────────────────────────

/** 찾는 글자 — 앞뒤 공백을 지우고 소문자 */
export const normalizeQuery = (q: string) => q.trim().toLowerCase();

/** 이름 · 담당 · 구분 · 비고에서 찾은 작업 id — 행 순서대로. visible 을 주면 그 안에서만 */
export function searchMatches(
  rows: readonly TaskRow[],
  tasks: readonly GanttTask[],
  query: string,
  visible?: ReadonlySet<string> | null,
): string[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: string[] = [];
  for (const r of rows) {
    if (visible && !visible.has(r.taskId)) continue;
    const t = byId.get(r.taskId);
    if (!t) continue;
    if (
      lower(t.name).includes(q) ||
      (t.owner && lower(t.owner).includes(q)) ||
      (t.category && lower(t.category).includes(q)) ||
      (t.note && lower(t.note).includes(q))
    )
      out.push(t.id);
  }
  return out;
}

/** 다음(1) · 이전(−1) 맞는 행 번호 — 끝에서 돌아간다. 없으면 −1 */
export function stepMatch(index: number, count: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  if (index < 0) return dir > 0 ? 0 : count - 1;
  return (((index + dir) % count) + count) % count;
}

/** 글자를 맞는 부분 · 아닌 부분으로 (대소문자 무시). 소문자로 바꿔 길이가 달라지는 글자가 있으면 강조하지 않는다 */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const q = normalizeQuery(query);
  const low = lower(text);
  if (!q || low.length !== text.length) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) {
    if (i > at) out.push({ text: text.slice(at, i), hit: false });
    out.push({ text: text.slice(i, i + q.length), hit: true });
    at = i + q.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out.length > 0 ? out : [{ text, hit: false }];
}
