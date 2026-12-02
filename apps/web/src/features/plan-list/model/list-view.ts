/**
 * 일정 목록 — 같은 시간축 · 막대 위치 · D-day · 정렬. 순수 함수 (P1-13, 목업 docs/design/plans.reference.html `list`).
 * 날짜는 "YYYY-MM-DD" 문자열, 위치는 축 폭에 대한 비율(0~1). 축은 달력 날 기준(목록은 근무일 계산이 필요 없다)
 */

/** 이 파일이 쓰는 목록 한 줄의 값 (GanttPlanSummary 의 일부) */
export interface ListPlan {
  id: number;
  name: string;
  spanStart: string | null;
  spanEnd: string | null;
  progress: number | null;
  nextMilestone: { name: string; date: string } | null;
  updatedAt: string;
}

export interface AxisTick {
  /** 달 시작 위치 (0~1) */
  x: number;
  /** "26.07" — 글자가 겹치지 않게 몇 달마다만, 나머지는 null(선만) */
  label: string | null;
}

export interface ListAxis {
  /** 축 처음(달 1일) · 끝(다음 달 1일, 포함 안 함) */
  start: string;
  end: string;
  ticks: AxisTick[];
  /** 오늘 위치 (0~1) */
  today: number;
}

const DAY = 86_400_000;
const dayNumber = (d: string) =>
  Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / DAY;
const pad = (n: number) => String(n).padStart(2, "0");

/** 그 날이 든 달의 1일에서 n달 뒤 1일 */
function monthStart(d: string, addMonths = 0): string {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + addMonths;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${pad(mm + 1)}-01`;
}

/** 축이 오늘에서 벗어나는 한도(최대 18달) — 아주 긴 일정 하나 때문에 모든 막대가 가늘어지지 않게. 넘치는 막대는 잘린다 */
const PAST_MONTHS = 6;
const FUTURE_MONTHS = 12;
/** 눈금 글자 최대 개수 */
const MAX_LABELS = 5;

/** 모든 일정(작업이 있는 것)의 처음 ~ 끝 + 오늘을 담는 달 경계 축 */
export function listAxis(plans: readonly ListPlan[], today: string): ListAxis {
  let lo = today;
  let hi = today;
  let any = false;
  for (const p of plans) {
    if (p.spanStart === null || p.spanEnd === null) continue;
    any = true;
    if (p.spanStart < lo) lo = p.spanStart;
    if (p.spanEnd > hi) hi = p.spanEnd;
  }
  let start = any ? monthStart(lo) : monthStart(today, -1);
  let end = any ? monthStart(hi, 1) : monthStart(today, 5);
  const minStart = monthStart(today, -PAST_MONTHS);
  const maxEnd = monthStart(today, FUTURE_MONTHS);
  if (start < minStart) start = minStart;
  if (end > maxEnd) end = maxEnd;

  const s = dayNumber(start);
  const span = dayNumber(end) - s;
  const months: string[] = [];
  for (let m = start; m < end; m = monthStart(m, 1)) months.push(m);
  const step = Math.max(1, Math.ceil(months.length / MAX_LABELS));
  const ticks = months.map((m, i) => ({
    x: (dayNumber(m) - s) / span,
    label: i % step === 0 ? `${m.slice(2, 4)}.${m.slice(5, 7)}` : null,
  }));
  return { start, end, ticks, today: clamp01((dayNumber(today) + 0.5 - s) / span) };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export interface ListBar {
  left: number;
  width: number;
  /** 축 밖으로 잘렸는가 (처음 · 끝) */
  clippedStart: boolean;
  clippedEnd: boolean;
  /** 다음 마일스톤 위치 (축 밖이면 null) */
  milestone: number | null;
}

/** 일정 막대 — 시작일 자정 ~ 종료일 다음 날 자정. 작업이 없으면 null */
export function barOf(plan: ListPlan, axis: ListAxis): ListBar | null {
  if (plan.spanStart === null || plan.spanEnd === null) return null;
  const s = dayNumber(axis.start);
  const span = dayNumber(axis.end) - s;
  const a = (dayNumber(plan.spanStart) - s) / span;
  const b = (dayNumber(plan.spanEnd) + 1 - s) / span;
  const left = clamp01(a);
  const right = clamp01(b);
  const ms = plan.nextMilestone ? (dayNumber(plan.nextMilestone.date) + 0.5 - s) / span : null;
  return {
    left,
    width: Math.max(0, right - left),
    clippedStart: a < 0,
    clippedEnd: b > 1,
    milestone: ms !== null && ms >= 0 && ms <= 1 ? ms : null,
  };
}

/** D-day — 달력 날 기준. 지났으면 "+n일"(overdue) */
export function ddayOf(date: string, today: string): { text: string; overdue: boolean } {
  const d = Math.round(dayNumber(date) - dayNumber(today));
  if (d === 0) return { text: "오늘", overdue: false };
  return d > 0 ? { text: `D-${d}`, overdue: false } : { text: `+${-d}일`, overdue: true };
}

/** 다음 마일스톤이 없을 때 — 진척 100% 면 "끝남", 아니면 null(화면은 "—") */
export function nextMilestoneText(plan: ListPlan): string | null {
  return plan.progress === 100 ? "끝남" : null;
}

export type SortKey = "updated" | "name" | "end";

export const SORT_LABELS: Record<SortKey, string> = {
  updated: "최근 수정 순",
  name: "이름 순",
  end: "끝나는 날 순",
};

/** 정렬 — 새 배열. 같으면 id 큰 것(나중에 만든 것) 먼저 */
export function sortPlans<T extends ListPlan>(plans: readonly T[], key: SortKey): T[] {
  const byId = (a: T, b: T) => b.id - a.id;
  const cmp: Record<SortKey, (a: T, b: T) => number> = {
    updated: (a, b) =>
      a.updatedAt === b.updatedAt ? byId(a, b) : a.updatedAt < b.updatedAt ? 1 : -1,
    name: (a, b) => a.name.localeCompare(b.name, "ko") || byId(a, b),
    end: (a, b) => {
      if (a.spanEnd === b.spanEnd) return byId(a, b);
      if (a.spanEnd === null) return 1;
      if (b.spanEnd === null) return -1;
      return a.spanEnd < b.spanEnd ? -1 : 1;
    },
  };
  return [...plans].sort(cmp[key]);
}
