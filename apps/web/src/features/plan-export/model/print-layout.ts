/**
 * 인쇄용 보기 — 행 모델 · 시간축 · x 위치. 순수 함수 (React · DOM 없음).
 * 행 순서 · 줄 번호 · WBS · 선행 글자는 편집 화면 표와 같은 @plan/gantt 의 taskRows · predecessorText.
 * 날짜는 문서의 계산값(startDate · endDate)만 쓴다 — 축은 달력 날 기준 비례 배치(근무일 계산 없음).
 */
import { predecessorText, taskRows, type GanttDependency, type GanttTask } from "@plan/gantt";

export type PrintRowKind = "summary" | "task" | "milestone";

export interface PrintRow {
  taskId: string;
  /** 줄 번호 (선행 칸이 가리키는 번호) */
  row: number;
  wbs: string;
  depth: number;
  kind: PrintRowKind;
  name: string;
  /** 계산값 기간 (근무일) */
  duration: number;
  start: string;
  end: string;
  /** "2,5SS+1" — 편집 화면 선행 칸과 같은 글자 */
  predecessors: string;
  owner: string;
  /** 계산값 진척 0~100 */
  progress: number;
}

export function buildPrintRows(
  tasks: readonly GanttTask[],
  dependencies: readonly GanttDependency[],
): PrintRow[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const rows = taskRows({ tasks });
  return rows.map((r) => {
    const t = byId.get(r.taskId)!;
    const kind: PrintRowKind = r.isSummary ? "summary" : t.duration === 0 ? "milestone" : "task";
    return {
      taskId: t.id,
      row: r.row,
      wbs: r.wbs,
      depth: r.depth,
      kind,
      name: t.name,
      duration: t.calcDuration,
      start: t.startDate,
      end: t.endDate,
      predecessors: predecessorText({ dependencies }, rows, t.id),
      owner: t.owner ?? "",
      progress: t.calcProgress,
    };
  });
}

export interface PrintSummary {
  start: string | null;
  end: string | null;
  /** 최상위 작업의 기간 가중 평균 (기간 합 0 이면 단순 평균) — 서버 목록과 같은 규칙 */
  progress: number | null;
  taskCount: number;
}

export function printSummary(tasks: readonly GanttTask[]): PrintSummary {
  const tops = tasks.filter((t) => t.parentId === null);
  if (tops.length === 0) return { start: null, end: null, progress: null, taskCount: tasks.length };
  let start = tops[0]!.startDate;
  let end = tops[0]!.endDate;
  let weight = 0;
  let weighted = 0;
  let plain = 0;
  for (const t of tops) {
    if (t.startDate < start) start = t.startDate;
    if (t.endDate > end) end = t.endDate;
    weight += t.calcDuration;
    weighted += t.calcDuration * t.calcProgress;
    plain += t.calcProgress;
  }
  const progress = Math.round(weight > 0 ? weighted / weight : plain / tops.length);
  return { start, end, progress, taskCount: tasks.length };
}

// ── 날짜 ────────────────────────────────────────────────────────────────

const DAY = 86_400_000;

/** "YYYY-MM-DD" → 1970-01-01 부터의 날 수 */
export function dayNumber(date: string): number {
  return Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
}

function fromDayNumber(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

/** "2026-12-01" → "26.12.01" */
export function shortDate(date: string): string {
  return `${date.slice(2, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}`;
}

// ── 시간축 ──────────────────────────────────────────────────────────────

/** 이 주 수를 넘으면 월 단위 눈금 */
const WEEK_UNIT_MAX_WEEKS = 26;

export interface AxisTick {
  date: string;
  label: string;
}

export interface AxisBand {
  label: string;
  from: string;
  /** 끝(포함하지 않음) */
  to: string;
}

export interface PrintAxis {
  unit: "week" | "month";
  from: string;
  /** 끝(포함하지 않음) — 마지막 날의 다음 날 */
  to: string;
  /** 아래 줄 눈금 (주: 월요일 "12/7", 월: "3월") */
  ticks: AxisTick[];
  /** 위 줄 묶음 (주 단위면 달 "2026.12", 월 단위면 해 "2026") */
  months: AxisBand[];
}

function mondayOf(n: number): number {
  // 1970-01-01 은 목요일 — (n + 3) % 7 = 월요일부터 센 요일
  return n - ((((n + 3) % 7) + 7) % 7);
}

function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function addMonths(first: string, k: number): string {
  const y = +first.slice(0, 4);
  const m = +first.slice(5, 7) - 1 + k;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}-01`;
}

/** 일정 기간 → 축. 주 단위면 월요일에 맞추고, 길면 달 1일에 맞춘다 */
export function printAxis(start: string, end: string): PrintAxis {
  const s = dayNumber(start);
  const e = dayNumber(end) + 1;
  const weeks = (mondayOf(e + 6) - mondayOf(s)) / 7;

  if (weeks <= WEEK_UNIT_MAX_WEEKS) {
    const from = mondayOf(s);
    const to = mondayOf(e + 6);
    const ticks: AxisTick[] = [];
    for (let d = from; d < to; d += 7) {
      const date = fromDayNumber(d);
      ticks.push({ date, label: `${+date.slice(5, 7)}/${+date.slice(8, 10)}` });
    }
    const months: AxisBand[] = [];
    const fromDate = fromDayNumber(from);
    const toDate = fromDayNumber(to);
    for (let m = firstOfMonth(fromDate); m < toDate; m = addMonths(m, 1)) {
      const next = addMonths(m, 1);
      months.push({
        label: `${m.slice(0, 4)}.${m.slice(5, 7)}`,
        from: m < fromDate ? fromDate : m,
        to: next > toDate ? toDate : next,
      });
    }
    return { unit: "week", from: fromDate, to: toDate, ticks, months };
  }

  const fromDate = firstOfMonth(start);
  const toDate = addMonths(firstOfMonth(fromDayNumber(e - 1)), 1);
  const ticks: AxisTick[] = [];
  for (let m = fromDate; m < toDate; m = addMonths(m, 1)) {
    ticks.push({ date: m, label: `${+m.slice(5, 7)}월` });
  }
  const months: AxisBand[] = [];
  for (let y = +fromDate.slice(0, 4); y <= +toDate.slice(0, 4); y++) {
    const yf = `${y}-01-01`;
    const yt = `${y + 1}-01-01`;
    const from = yf < fromDate ? fromDate : yf;
    const to = yt > toDate ? toDate : yt;
    if (from < to) months.push({ label: String(y), from, to });
  }
  return { unit: "month", from: fromDate, to: toDate, ticks, months };
}

/** 날짜(그날 0시) → x. 축 밖은 양 끝으로 자른다 */
export function printX(axis: PrintAxis, date: string, width: number): number {
  const a = dayNumber(axis.from);
  const b = dayNumber(axis.to);
  const x = ((dayNumber(date) - a) / (b - a)) * width;
  return Math.max(0, Math.min(width, x));
}

/** 그날 끝(다음 날 0시) — 막대 오른쪽 끝 */
export function nextDay(date: string): string {
  return fromDayNumber(dayNumber(date) + 1);
}

/** 눈금 글자에 필요한 폭(px) — "12/14" 9px 글꼴 + 여백 */
const TICK_LABEL_PX = 34;

/** 눈금 간격(px) → 몇 칸마다 글자를 적을지 (1 = 모두) */
export function tickLabelEvery(spacing: number): number {
  return Math.max(1, Math.ceil(TICK_LABEL_PX / Math.max(1, spacing)));
}
