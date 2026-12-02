/**
 * 타임라인(Gantt 막대) 계산 — 순수 함수 (React · DOM 없음).
 * 날짜 ↔ x, 날짜 범위, 머리글 눈금, 비근무일 음영, 막대 사각형, 의존성 선 경로, 보이는 범위.
 * 날짜는 "YYYY-MM-DD", 안에서는 날 번호(1970-01-01 = 0, UTC)로 계산한다. 근무일 계산은 하지 않는다 (막대는 달력 날짜 그대로 그린다).
 */
import { estimateTextWidth } from "./text-width";

export type Zoom = "day" | "week" | "month" | "quarter";

/** 하루 폭(px) — 분기는 간트 재디자인(지시서 5장)에서 더했다 (한 분기 ≈ 73px, 한 해 ≈ 292px) */
export const PX_PER_DAY: Record<Zoom, number> = { day: 34, week: 12, month: 4, quarter: 0.8 };

export const ZOOM_LABEL: Record<Zoom, string> = {
  day: "일",
  week: "주",
  month: "월",
  quarter: "분기",
};

const MS_PER_DAY = 86_400_000;

/** "YYYY-MM-DD" → 날 번호 */
export function dayNumber(date: string): number {
  return (
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) /
    MS_PER_DAY
  );
}

/** 날 번호 → "YYYY-MM-DD" */
export function dateOf(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** 요일 (0 = 일요일) */
export function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

/** 화면 축 — 시작 날 번호 · 날 수 · 하루 폭 */
export interface Scale {
  startDay: number;
  days: number;
  px: number;
}

export const scaleWidth = (s: Scale) => s.days * s.px;

/** 날 번호 → 그 날 왼쪽 끝 x */
export const xOfDay = (s: Scale, day: number) => (day - s.startDay) * s.px;

/** 날짜 → 그 날 왼쪽 끝 x */
export const xOfDate = (s: Scale, date: string) => xOfDay(s, dayNumber(date));

/** x → 그 x 가 들어 있는 날 번호 (하루 단위로 내림) */
export const dayAtX = (s: Scale, x: number) => s.startDay + Math.floor(x / s.px);

/**
 * 타임라인 날짜 범위 — 일정 시작일 · 가장 이른 작업 · 오늘 중 앞선 날 − 1주(그 주 월요일로 맞춤)부터
 * 가장 늦은 종료일 · 오늘 중 늦은 날 + 4주까지. 최소 3개월(92일).
 */
export function timelineRange(
  planStartDate: string,
  tasks: readonly { startDate: string; endDate: string }[],
  today: string,
): { startDay: number; days: number } {
  let first = Math.min(dayNumber(planStartDate), dayNumber(today));
  let last = Math.max(dayNumber(planStartDate), dayNumber(today));
  for (const t of tasks) {
    first = Math.min(first, dayNumber(t.startDate));
    last = Math.max(last, dayNumber(t.endDate));
  }
  let start = first - 7;
  start -= (weekdayOf(start) + 6) % 7; // 월요일로
  const end = Math.max(last + 28, start + 92);
  return { startDay: start, days: end - start + 1 };
}

// ── 머리글 눈금 ─────────────────────────────────────────────────────────

export interface Tick {
  key: string;
  x: number;
  width: number;
  label: string;
}

/** 달의 첫날 날 번호 */
function monthStart(day: number): number {
  const d = new Date(day * MS_PER_DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / MS_PER_DAY;
}
function nextMonth(day: number): number {
  const d = new Date(day * MS_PER_DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / MS_PER_DAY;
}
/** 분기 첫날 (1 · 4 · 7 · 10월 1일) */
function quarterStart(day: number): number {
  const d = new Date(day * MS_PER_DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (d.getUTCMonth() % 3), 1) / MS_PER_DAY;
}
function nextQuarter(day: number): number {
  const d = new Date(quarterStart(day) * MS_PER_DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1) / MS_PER_DAY;
}
function yearStart(day: number): number {
  return Date.UTC(new Date(day * MS_PER_DAY).getUTCFullYear(), 0, 1) / MS_PER_DAY;
}
function nextYear(day: number): number {
  return Date.UTC(new Date(day * MS_PER_DAY).getUTCFullYear() + 1, 0, 1) / MS_PER_DAY;
}

/** [from, next(from)) 구간들을 x0 ~ x1 에 걸치는 것만 — 범위 밖으로 나간 부분은 잘라 낸다 */
function spans(
  s: Scale,
  x0: number,
  x1: number,
  first: (day: number) => number,
  next: (day: number) => number,
  label: (day: number) => string,
): Tick[] {
  const lo = Math.max(s.startDay, dayAtX(s, Math.max(0, x0)));
  const hi = Math.min(s.startDay + s.days, dayAtX(s, x1) + 1);
  const out: Tick[] = [];
  for (let d = first(lo); d < hi; d = next(d)) {
    const a = Math.max(d, s.startDay);
    const b = Math.min(next(d), s.startDay + s.days);
    out.push({ key: dateOf(d), x: xOfDay(s, a), width: (b - a) * s.px, label: label(d) });
  }
  return out;
}

const monday = (day: number) => day - ((weekdayOf(day) + 6) % 7);

/**
 * 머리글 2단 — 일: 월 · 일(요일) / 주: 월 · 주(시작일 M/D) / 월: 연 · 월 / 분기: 연 · 분기.
 * 보이는 x 범위(x0 ~ x1)에 걸치는 눈금만
 */
export function headerTicks(
  s: Scale,
  zoom: Zoom,
  x0: number,
  x1: number,
): { top: Tick[]; bottom: Tick[] } {
  const ym = (d: number) => {
    const t = dateOf(d);
    return `${t.slice(0, 4)}년 ${Number(t.slice(5, 7))}월`;
  };
  if (zoom === "quarter") {
    return {
      top: spans(s, x0, x1, yearStart, nextYear, (d) => `${dateOf(d).slice(0, 4)}년`),
      bottom: spans(
        s,
        x0,
        x1,
        quarterStart,
        nextQuarter,
        (d) => `${Math.floor((Number(dateOf(d).slice(5, 7)) - 1) / 3) + 1}분기`,
      ),
    };
  }
  if (zoom === "month") {
    return {
      top: spans(s, x0, x1, yearStart, nextYear, (d) => `${dateOf(d).slice(0, 4)}년`),
      bottom: spans(s, x0, x1, monthStart, nextMonth, (d) => `${Number(dateOf(d).slice(5, 7))}월`),
    };
  }
  const top = spans(s, x0, x1, monthStart, nextMonth, ym);
  if (zoom === "week") {
    return {
      top,
      bottom: spans(
        s,
        x0,
        x1,
        monday,
        (d) => d + 7,
        (d) => {
          const t = dateOf(d);
          return `${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))}`;
        },
      ),
    };
  }
  return {
    top,
    bottom: spans(
      s,
      x0,
      x1,
      (d) => d,
      (d) => d + 1,
      (d) => `${Number(dateOf(d).slice(8, 10))} ${WEEKDAY[weekdayOf(d)]}`,
    ),
  };
}

/** 홀수 달(1 · 3 · 5 … 월) 밴드 — 차트 전체 높이의 옅은 바탕 (간트 재디자인, 지시서 4장). 보이는 x 범위만 */
export function monthBands(s: Scale, x0: number, x1: number): { x: number; width: number }[] {
  return spans(s, x0, x1, monthStart, nextMonth, (d) => dateOf(d).slice(5, 7))
    .filter((t) => Number(t.label) % 2 === 1)
    .map((t) => ({ x: t.x, width: t.width }));
}

/** 머리글 이름 여백 */
const LABEL_INSET = 6;

/**
 * 머리글 위 줄 이름 자리 — 보이는 구간의 왼쪽에 붙어 따라온다 (달 첫날이 화면 왼쪽 밖이어도 읽히게).
 * 남은 폭이 전체 이름보다 좁으면 짧은 이름("11월"), 그보다도 좁으면 그리지 않는다 — 잘린 글자("026년 11월")를 보이지 않는다
 */
export function stickyLabel(
  tick: Tick,
  viewLeft: number,
  fullWidth: number,
  shortText: string,
  shortWidth: number,
): { x: number; text: string } | null {
  const x = Math.max(tick.x, viewLeft) + LABEL_INSET;
  const room = tick.x + tick.width - LABEL_INSET - x;
  if (fullWidth <= room) return { x, text: tick.label };
  if (shortWidth <= room) return { x, text: shortText };
  return null;
}

/** 비근무일(주말 · 공휴일) 음영 — 이어진 날은 하나로 묶는다. 보이는 x 범위만 */
export function nonWorkingSpans(
  s: Scale,
  holidays: ReadonlyMap<string, string>,
  x0: number,
  x1: number,
): { x: number; width: number; title?: string }[] {
  const lo = Math.max(s.startDay, dayAtX(s, Math.max(0, x0)));
  const hi = Math.min(s.startDay + s.days - 1, dayAtX(s, x1));
  const out: { x: number; width: number; title?: string }[] = [];
  for (let d = lo; d <= hi; d++) {
    const wd = weekdayOf(d);
    const holiday = holidays.get(dateOf(d));
    if (wd !== 0 && wd !== 6 && holiday === undefined) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.x + last.width - xOfDay(s, d)) < 0.01 && !holiday && !last.title)
      last.width += s.px;
    else out.push({ x: xOfDay(s, d), width: s.px, ...(holiday ? { title: holiday } : {}) });
  }
  return out;
}

// ── 막대 · 선 ────────────────────────────────────────────────────────────

/** 작업 막대 높이 — 20 (간트 재디자인 taskBarH, ui/gantt-tokens.ts 와 같게) */
export const BAR_HEIGHT = 20;
export const SUMMARY_HEIGHT = 7;
/** 마일스톤이 차지하는 폭 — 한 변 14px 정사각형을 45° 돌린 다이아몬드의 대각선(≈ 19.8) (간트 재디자인) */
export const MILESTONE_SIZE = 20;

export type BarKind = "task" | "summary" | "milestone";

export interface BarRect {
  kind: BarKind;
  /** 왼쪽 끝 · 폭 (마일스톤은 마름모를 감싸는 사각형) */
  x: number;
  width: number;
  /** 행 가운데 y */
  cy: number;
}

/**
 * 막대 사각형 — 리프는 시작일 왼쪽 끝 ~ 종료일 오른쪽 끝, 요약 작업도 같고, 마일스톤은 시작일 왼쪽 끝을 가운데로 하는 마름모.
 * 기간 0 인 요약 작업(하위가 마일스톤뿐)은 폭 0 으로 둔다
 */
export function barRect(
  s: Scale,
  task: { startDate: string; endDate: string; calcDuration: number },
  isSummary: boolean,
  rowIndex: number,
  rowHeight: number,
): BarRect {
  const cy = rowIndex * rowHeight + rowHeight / 2;
  const x = xOfDate(s, task.startDate);
  if (!isSummary && task.calcDuration === 0)
    return { kind: "milestone", x: x - MILESTONE_SIZE / 2, width: MILESTONE_SIZE, cy };
  const width = task.calcDuration === 0 ? 0 : xOfDate(s, task.endDate) + s.px - x;
  return { kind: isSummary ? "summary" : "task", x, width, cy };
}

/** 선이 막대에서 나와 꺾이기 전까지 가는 거리 */
export const LINK_GAP = 8;
/** 화살촉 길이 */
export const ARROW = 5;

export interface LinkRoute {
  /** SVG path d */
  d: string;
  /** 경로를 감싸는 사각형 — 보이는 범위 거르기용 */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 화살촉 끝 (후행 막대 시작 왼쪽) */
  tipX: number;
  tipY: number;
}

/**
 * 의존성 선 — 직각 경로, 화살촉은 후행 막대 왼쪽 끝을 오른쪽으로 가리킨다.
 * FS: 선행 끝 → 오른쪽으로 나와 → 후행 시작. 후행이 충분히 오른쪽이면 선행 끝 옆에서 바로 내려가고,
 *     아니면 두 행 사이 경계로 내려가 왼쪽으로 돌아 후행 시작 앞에서 다시 내려간다 (막대를 가로지르지 않게).
 * SS: 선행 시작 → 왼쪽으로 나와 → 둘 중 왼쪽 끝보다 더 왼쪽에서 내려가 → 후행 시작.
 */
export function linkRoute(
  from: BarRect,
  to: BarRect,
  type: "FS" | "SS",
  rowHeight: number,
): LinkRoute {
  const y1 = from.cy;
  const y2 = to.cy;
  const tipX = to.x;
  const pts: [number, number][] = [];
  if (type === "FS") {
    const x1 = from.x + from.width;
    const out = x1 + LINK_GAP;
    pts.push([x1, y1]);
    if (tipX - ARROW >= out) {
      pts.push([out, y1], [out, y2]);
    } else {
      const between = y2 > y1 ? y2 - rowHeight / 2 : y2 + rowHeight / 2;
      const back = tipX - LINK_GAP - ARROW;
      pts.push([out, y1], [out, between], [back, between], [back, y2]);
    }
    pts.push([tipX, y2]);
  } else {
    const x1 = from.x;
    const left = Math.min(x1, tipX) - LINK_GAP - ARROW;
    pts.push([x1, y1], [left, y1], [left, y2], [tipX, y2]);
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    d: pts.map((p, i) => `${i === 0 ? "M" : "L"}${round(p[0])} ${round(p[1])}`).join(" "),
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
    tipX,
    tipY: y2,
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** 화살촉 삼각형 (오른쪽을 가리킨다) */
export function arrowPath(tipX: number, tipY: number): string {
  return `M${round(tipX)} ${round(tipY)} L${round(tipX - ARROW)} ${round(tipY - ARROW * 0.7)} L${round(tipX - ARROW)} ${round(tipY + ARROW * 0.7)} Z`;
}

// ── 보이는 범위 ─────────────────────────────────────────────────────────

/** 세로 — 보이는 행 번호 범위 [first, last] (overscan 포함, 0부터) */
export function visibleRowRange(
  scrollTop: number,
  height: number,
  rowHeight: number,
  count: number,
  overscan = 8,
): [number, number] {
  if (count === 0) return [0, -1];
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(count - 1, Math.ceil((scrollTop + height) / rowHeight) + overscan);
  return [first, last];
}

/** 사각형이 보이는 창과 겹치는가 */
export function intersects(
  r: { minX: number; maxX: number; minY: number; maxY: number },
  view: { x0: number; x1: number; y0: number; y1: number },
): boolean {
  return r.maxX >= view.x0 && r.minX <= view.x1 && r.maxY >= view.y0 && r.minY <= view.y1;
}

/** 줌을 바꿀 때 화면 가운데 날짜를 유지하는 새 scrollLeft */
export function keepCenterScroll(
  scrollLeft: number,
  width: number,
  from: Scale,
  to: Scale,
): number {
  const centerDay = from.startDay + (scrollLeft + width / 2) / from.px;
  return Math.max(0, (centerDay - to.startDay) * to.px - width / 2);
}

/** 그 날짜가 보이게 하는 scrollLeft (이미 보이면 그대로) — [오늘] 버튼 */
export function scrollToShow(scrollLeft: number, width: number, s: Scale, date: string): number {
  const x = xOfDate(s, date);
  if (x >= scrollLeft + 40 && x <= scrollLeft + width - 40) return scrollLeft;
  return Math.max(0, x - width / 3);
}

// ── 막대 찾기 · 맞춤 · 확대 ─────────────────────────────────────────────

/** 가장자리 여유 — 이 안쪽에 걸쳐 있으면 "보인다"고 본다 */
const FOLLOW_MARGIN = 24;

/**
 * 고른 막대가 보이게 하는 scrollLeft — 이미 보이면(가장자리 여유 안쪽에 조금이라도 걸치면) 그대로.
 * 아니면 막대 시작이 화면 왼쪽 1/4 쯤에 오게 (막대가 화면보다 길면 시작이 왼쪽 여유 자리에)
 */
export function followScroll(scrollLeft: number, width: number, x: number, w: number): number {
  const left = scrollLeft + FOLLOW_MARGIN;
  const right = scrollLeft + width - FOLLOW_MARGIN;
  if (x < right && x + Math.max(w, 1) > left) return scrollLeft;
  const lead = w + FOLLOW_MARGIN * 2 <= width ? Math.max(FOLLOW_MARGIN, width / 4) : FOLLOW_MARGIN;
  return Math.max(0, x - lead);
}

/** 막대가 보이는 창의 왼쪽 · 오른쪽 밖인가 (‹ › 표시) */
export function offscreenSide(
  x: number,
  w: number,
  scrollLeft: number,
  width: number,
): "left" | "right" | null {
  if (x + Math.max(w, 1) < scrollLeft) return "left";
  if (x > scrollLeft + width) return "right";
  return null;
}

/**
 * ‹ › 를 그릴 행 (가독성 A안) — 고른 행과 마우스를 올린 행 가운데 막대가 보이는 창 밖인 것만.
 * 모든 행에 그리면 처음 열 때 화면이 ‹ › 로 덮인다. picked = 고른 행 (색을 cobalt 로)
 */
export function offscreenMarks(
  rows: readonly { key: string; x: number; width: number }[],
  picked: ReadonlySet<string>,
  hoverKey: string | null,
  scrollLeft: number,
  width: number,
): { key: string; side: "left" | "right"; picked: boolean }[] {
  if (width === 0) return [];
  const out: { key: string; side: "left" | "right"; picked: boolean }[] = [];
  for (const r of rows) {
    const on = picked.has(r.key);
    if (!on && r.key !== hoverKey) continue;
    const side = offscreenSide(r.x, r.width, scrollLeft, width);
    if (side) out.push({ key: r.key, side, picked: on });
  }
  return out;
}

/** 마일스톤 막대 옆 날짜 — "2027-03-02" → "3/2" (가독성 A안) */
export function milestoneLabel(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** 막대 이름 글자 크기 · 바 안 좌우 여유 (지시서 3장: 11px, 바 폭 > 이름 폭 + 18 이면 안) */
export const BAR_LABEL_SIZE = 11;
const BAR_LABEL_PAD = 18;

/**
 * 작업 막대 이름 자리 (간트 재디자인, 지시서 3장) — 막대가 이름보다 넉넉히 길면 막대 안, 아니면 막대 오른쪽 바깥. 이름이 없으면 null.
 * 이름 폭은 어림값(text-width.ts — 한글은 글자 크기만큼 넓게 본다). 요약 막대 · 마일스톤은 이름을 그리지 않는다(표에 있다)
 */
export function barLabel(barWidth: number, name: string): { text: string; inside: boolean } | null {
  if (!name) return null;
  return {
    text: name,
    inside: barWidth > estimateTextWidth(name, BAR_LABEL_SIZE, true) + BAR_LABEL_PAD,
  };
}

/**
 * 처음 열 때 scrollLeft (가독성 A안) — 오늘이 일정 기간(일정 시작일 · 첫 작업 ~ 마지막 종료일) 안이면 오늘 1주 전이 왼쪽 끝에,
 * 밖이면 첫 막대(작업이 없으면 일정 시작일)가 왼쪽 여유 뒤에
 */
export function initialScrollLeft(
  s: Scale,
  planStartDate: string,
  tasks: readonly { startDate: string; endDate: string }[],
  today: string,
): number {
  const planStart = dayNumber(planStartDate);
  let firstTask = Infinity;
  let last = planStart;
  for (const t of tasks) {
    firstTask = Math.min(firstTask, dayNumber(t.startDate));
    last = Math.max(last, dayNumber(t.endDate));
  }
  const first = Math.min(planStart, firstTask);
  const t = dayNumber(today);
  if (t >= first && t <= last) return Math.max(0, xOfDay(s, t - 7));
  const bar = Number.isFinite(firstTask) ? firstTask : planStart;
  return Math.max(0, xOfDay(s, bar) - FOLLOW_MARGIN);
}

/** [맞춤] 하루 폭 상한 · 하한 */
const FIT_MAX_PX = PX_PER_DAY.day;
const FIT_MIN_PX = 0.5;
/** [맞춤] 양쪽 여유(px) */
export const FIT_MARGIN = 24;

/**
 * [맞춤] — 일정 시작일 · 모든 작업이 화면 폭에 들어가는 하루 폭과 그 시작 날 번호.
 * 막대 끝에 붙는 이름표 자리로 오른쪽에 하루 폭의 몇 배를 더 두지는 않는다(여유 FIT_MARGIN 만)
 */
export function fitScale(
  planStartDate: string,
  tasks: readonly { startDate: string; endDate: string }[],
  width: number,
): { px: number; startDay: number } {
  let first = dayNumber(planStartDate);
  let last = first;
  for (const t of tasks) {
    first = Math.min(first, dayNumber(t.startDate));
    last = Math.max(last, dayNumber(t.endDate));
  }
  const days = last - first + 1;
  const px = (Math.max(width, 1) - FIT_MARGIN * 2) / days;
  return { px: Math.min(FIT_MAX_PX, Math.max(FIT_MIN_PX, px)), startDay: first };
}

/** 하루 폭에 맞는 눈금 단위 — [맞춤]처럼 단계 사이 폭일 때 머리글 · 음영을 어느 단위로 그릴지 */
export function tickZoomFor(px: number): Zoom {
  if (px >= PX_PER_DAY.day * 0.6) return "day";
  if (px >= PX_PER_DAY.week * 0.5) return "week";
  // 달 이름("11월")이 한 달 칸(하루 1px = 30px)에 들어가는 데까지 월
  if (px >= 1) return "month";
  return "quarter";
}

const ZOOMS: Zoom[] = ["quarter", "month", "week", "day"];

/** Ctrl+휠 — 지금 하루 폭에서 한 단계 확대(+1) · 축소(−1). 더 갈 단계가 없으면 null */
export function stepZoom(px: number, dir: 1 | -1): Zoom | null {
  if (dir > 0) return ZOOMS.find((z) => PX_PER_DAY[z] > px + 0.001) ?? null;
  return [...ZOOMS].reverse().find((z) => PX_PER_DAY[z] < px - 0.001) ?? null;
}
