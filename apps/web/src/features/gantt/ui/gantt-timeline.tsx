"use client";

import type { GanttCommand, GanttTask } from "@plan/gantt";
import { useEffect, useMemo, useRef, useState } from "react";

import { todayKst } from "@/shared/lib/date";

import { formatShortDate, notePreview } from "../model/cell-input";
import {
  allowedDrags,
  DRAG_THRESHOLD,
  type DragKind,
  daysFromDx,
  isDragKind,
  dragLabel,
  linkCommand,
  linkProblem,
  moveCommands,
  progressCommands,
  progressFromX,
  resizeCommands,
} from "../model/drag";
import { criticalInfo } from "../model/critical";
import { lateInfo } from "../model/lateness";
import { applyLocal, type EditorView, toWorkingDay } from "../model/editor-core";
import { decideKey } from "../model/keymap";
import { dDay, dDayLabel, laneClusters, laneLabelRows } from "../model/milestones";
import { collectMilestones } from "../model/plan-summary";
import { selectedKeys } from "../model/selection";
import { type DisplayRow, displayRows, useGanttEditor } from "../model/store";
import { milestoneKindOf, type MilestoneTone, taskKindOf } from "../model/task-kind";
import { estimateTextWidth } from "../model/text-width";
import {
  arrowPath,
  BAR_HEIGHT,
  BAR_LABEL_SIZE,
  barLabel,
  followScroll,
  offscreenMarks,
  type BarRect,
  barRect,
  headerTicks,
  intersects,
  type LinkRoute,
  linkRoute,
  MILESTONE_SIZE,
  milestoneLabel,
  monthBands,
  nonWorkingSpans,
  type Scale,
  scaleWidth,
  stickyLabel,
  SUMMARY_HEIGHT,
  visibleRowRange,
  xOfDate,
  type Zoom,
} from "../model/timeline";
import { unscheduledInfo } from "../model/unscheduled";
import { DATE_HEADER_HEIGHT, GANTT_SIZE, MILESTONE_COLOR, TASK_TYPE_COLOR } from "./gantt-tokens";
import { ROW_HEIGHT } from "./gantt-grid";

/**
 * 타임라인 — SVG 로 직접 그린다 (외부 Gantt 라이브러리 없음). 간트 재디자인(지시서 2 ~ 4장).
 * 머리글(sticky) = 달 28 · 주 22 · 마일스톤 레인 60. 몸통 = 행 바탕 < 달 밴드 · 가이드선 < 의존성 선 < 막대 · 다이아몬드 < 오늘선.
 * 스크롤 상자는 바깥(편집 화면)이 준다. 세로 스크롤은 그리드와 맞춰지고, 가로는 이 상자만 움직인다.
 * 보이는 행 · 보이는 날짜 범위만 그린다. 색은 globals.css 의 CSS 변수 (Gantt 편집 화면 토큰 --color-gantt-*).
 */

/** 보이는 창 — 스크롤 · 크기 */
interface ViewBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function useViewBox(el: HTMLDivElement | null): ViewBox {
  const [box, setBox] = useState<ViewBox>({ left: 0, top: 0, width: 0, height: 0 });
  useEffect(() => {
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setBox({
        left: el.scrollLeft,
        top: el.scrollTop,
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [el]);
  return box;
}

const MONTH_H = GANTT_SIZE.headerMonthH;
const LANE_H = GANTT_SIZE.milestoneLaneH;
/** 레인 가운데 선 (머리글 기준 y) */
const LANE_MID = DATE_HEADER_HEIGHT + LANE_H / 2;
const RADIUS = GANTT_SIZE.taskBarRadius;
/** 바깥 이름 · 칩이 막대에서 떨어지는 거리 (지시서 3장 6px) */
const LABEL_GAP = 6;

/** 왼쪽 두 모서리만 둥근 사각형 — 진척 채움 (막대 안쪽에서 끝나는 쪽은 각지게) */
function leftRoundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w, h / 2);
  return `M${x + rr} ${y} H${x + w} V${y + h} H${x + rr} A${rr} ${rr} 0 0 1 ${x} ${y + h - rr} V${y + rr} A${rr} ${rr} 0 0 1 ${x + rr} ${y} Z`;
}

/** 막대 하나 — 작업(종류 색) · 요약(MS Project 괄호) · 마일스톤(다이아몬드 + 날짜 · D-day 칩) */
function Bar({
  rect,
  task,
  violation,
  today,
  viewLeft,
  lateDays = 0,
  critical = false,
}: {
  rect: BarRect;
  task: GanttTask;
  violation: boolean;
  today: string;
  /** 보이는 창 왼쪽 x — 막대 시작이 화면 밖이면 안 이름을 보이는 쪽으로 붙인다 */
  viewLeft: number;
  /** 끝 지연 근무일 — 막대 오른쪽에 "지연 N일" (P1-4) */
  lateDays?: number;
  /** 임계 작업 — 붉은 테두리 (임계 경로 보기, P1-5) */
  critical?: boolean;
}) {
  const { x, width, cy, kind } = rect;
  const warn = violation ? "var(--color-warn)" : critical ? "var(--color-bad)" : undefined;

  if (kind === "milestone") {
    const c = MILESTONE_COLOR[milestoneKindOf(task).tone];
    const cx = x + width / 2;
    const half = GANTT_SIZE.diamond / 2;
    const date = milestoneLabel(task.startDate);
    const dd = dDayLabel(dDay(task.startDate, today));
    const chipX = x + width + LABEL_GAP;
    const dateW = estimateTextWidth(date, 11, true);
    const chipW = 8 + dateW + 5 + estimateTextWidth(dd, 11, true) + 8;
    return (
      <g>
        {/* 흰 테두리 2px + 그림자 (지시서 2-1) — 다이아몬드는 한 변 14px 정사각형을 45° 돌린 것 */}
        <rect
          x={cx - half}
          y={cy - half}
          width={GANTT_SIZE.diamond}
          height={GANTT_SIZE.diamond}
          rx={2}
          transform={`rotate(45 ${cx} ${cy})`}
          fill={c.fill}
          stroke={warn ?? c.stroke}
          strokeWidth={2}
          filter="url(#gantt-ms-shadow)"
        />
        <g aria-hidden="true">
          <rect
            x={chipX}
            y={cy - 9}
            width={chipW}
            height={18}
            rx={9}
            fill="var(--color-gantt-surface)"
            stroke={c.chip}
            strokeWidth={1}
          />
          <text x={chipX + 8} y={cy + 4} fontSize={11}>
            <tspan fontWeight={700} fill="var(--color-gantt-text)">
              {date}
            </tspan>
            <tspan dx={5} fontWeight={600} fill={c.text}>
              {dd}
            </tspan>
          </text>
        </g>
      </g>
    );
  }

  if (kind === "summary") {
    // MS Project 괄호 — 7px 막대 + 양 끝이 아래로 내려온 세모 캡 5px (지시서 3장)
    const h = SUMMARY_HEIGHT;
    const top = cy - h / 2 - 2;
    const w = Math.max(width, 2);
    const cap = 5;
    return (
      <path
        d={`M${x} ${top} H${x + w} V${top + h + cap} L${x + w - cap} ${top + h} H${x + cap} L${x} ${top + h + cap} Z`}
        fill="var(--color-gantt-summary)"
        stroke="var(--color-gantt-surface)"
        strokeWidth={2}
        paintOrder="stroke"
      />
    );
  }

  const c = TASK_TYPE_COLOR[taskKindOf(task).tone];
  const top = cy - BAR_HEIGHT / 2;
  const w = Math.max(width, 6); // 최소 폭 6px (지시서 3장)
  const done = (w * Math.min(100, Math.max(0, task.calcProgress))) / 100;
  const label = barLabel(w, task.name);
  const clipId = `gp-${task.id}`;
  // 안 이름 — 막대 시작이 화면 왼쪽 밖이면 보이는 쪽에 붙인다 (막대 끝을 넘지 않는 데까지)
  const labelW = label ? estimateTextWidth(label.text, BAR_LABEL_SIZE, true) : 0;
  const insideX = Math.min(Math.max(x + 9, viewLeft + 9), x + w - 9 - labelW);
  return (
    <g>
      <rect
        x={x}
        y={top}
        width={w}
        height={BAR_HEIGHT}
        rx={RADIUS}
        fill={c.fill}
        // 흰 테두리 — 뒤로 지나가는 의존성 선이 막대 가장자리에서 끊겨 보이게 (P0-9)
        stroke="var(--color-gantt-surface)"
        strokeWidth={2}
        paintOrder="stroke"
      />
      {/* 진척 — 종류의 stroke 색으로 왼쪽부터 */}
      {done > 0 && (
        <path
          d={
            done >= w
              ? leftRoundedRect(x, top, w, BAR_HEIGHT, RADIUS)
              : leftRoundedRect(x, top, done, BAR_HEIGHT, RADIUS)
          }
          fill={c.stroke}
        />
      )}
      <rect
        x={x + 0.5}
        y={top + 0.5}
        width={Math.max(0, w - 1)}
        height={BAR_HEIGHT - 1}
        rx={RADIUS - 0.5}
        fill="none"
        stroke={c.stroke}
        strokeWidth={1}
      />
      {(violation || critical) && (
        <rect
          x={x - 1.5}
          y={top - 1.5}
          width={w + 3}
          height={BAR_HEIGHT + 3}
          rx={RADIUS + 1}
          fill="none"
          stroke={violation ? "var(--color-warn)" : "var(--color-bad)"}
          strokeWidth={2}
        />
      )}
      {label &&
        (label.inside ? (
          <g aria-hidden="true" fontSize={BAR_LABEL_SIZE} fontWeight={600}>
            <text x={insideX} y={cy + 4} fill={c.text}>
              {label.text}
            </text>
            {/* 진척 위에 걸친 부분은 흰 글자 (진한 채움 위에서 읽히게) */}
            {done > 9 && (
              <>
                <clipPath id={clipId}>
                  <rect x={x} y={top} width={done} height={BAR_HEIGHT} />
                </clipPath>
                <text x={insideX} y={cy + 4} fill="#fff" clipPath={`url(#${clipId})`}>
                  {label.text}
                </text>
              </>
            )}
          </g>
        ) : (
          <text
            aria-hidden="true"
            x={x + w + LABEL_GAP + (violation ? 16 : 0)}
            y={cy + 4}
            fontSize={BAR_LABEL_SIZE}
            fill="var(--color-gantt-text-sub)"
            // 흰 테두리 — 주말 음영 · 의존성 선 위에서도 읽히게
            stroke="var(--color-gantt-surface)"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {label.text}
            {lateDays > 0 && (
              <tspan fill="var(--color-warn-fg)" fontWeight={600}>
                {" · "}지연 {lateDays}일
              </tspan>
            )}
          </text>
        ))}
      {/* 이름이 막대 안이거나 없으면 지연은 막대 오른쪽에 따로 */}
      {lateDays > 0 && (!label || label.inside) && (
        <text
          aria-hidden="true"
          x={x + w + LABEL_GAP + (violation ? 16 : 0)}
          y={cy + 4}
          fontSize={BAR_LABEL_SIZE}
          fontWeight={600}
          fill="var(--color-warn-fg)"
          stroke="var(--color-gantt-surface)"
          strokeWidth={3}
          paintOrder="stroke"
        >
          지연 {lateDays}일
        </text>
      )}
      {violation && (
        <g aria-hidden="true">
          <circle cx={x + w + LABEL_GAP + 6} cy={cy} r={6} fill="var(--color-warn)" />
          <text
            x={x + w + LABEL_GAP + 6}
            y={cy + 4}
            textAnchor="middle"
            fontSize={10}
            fontWeight={700}
            fill="var(--color-card)"
          >
            !
          </text>
        </g>
      )}
    </g>
  );
}

/** 막대 툴팁 (다크) — 종류 색 점 + 종류 · 그룹, 기간, 진척, 담당, 연결 마일스톤 (지시서 3장) */
function BarTooltip({
  task,
  isSummary,
  groupName,
  linkedMilestones,
  left,
  top,
}: {
  task: GanttTask;
  isSummary: boolean;
  groupName: string;
  linkedMilestones: string[];
  left: number;
  top: number;
}) {
  const milestone = !isSummary && task.calcDuration === 0;
  let dot = "var(--color-gantt-summary)";
  let kind = "요약";
  // 종류 — 구분 값이 있으면 그 글자와 색, 없으면 이름 추측 (task-kind.ts)
  if (milestone) {
    const k = milestoneKindOf(task);
    dot = MILESTONE_COLOR[k.tone].fill;
    kind = `마일스톤 · ${k.label}`;
  } else if (!isSummary) {
    const k = taskKindOf(task);
    dot = TASK_TYPE_COLOR[k.tone].stroke;
    kind = k.label;
  } else if (task.category) {
    kind = `요약 · ${task.category}`;
  }
  const d = (date: string) => {
    const f = formatShortDate(date);
    return `${f.text} ${f.weekday}`;
  };
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 w-max max-w-[300px] rounded-lg bg-gantt-text px-3 py-2 text-[12px] leading-[1.5] text-white shadow-[0_8px_24px_rgba(16,24,40,0.24)]"
      style={{ left, top }}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-white/75">
        <span className="size-2 flex-none rounded-full" style={{ background: dot }} />
        <span className="truncate">
          {kind}
          {groupName && ` · ${groupName}`}
        </span>
      </div>
      <div className="truncate font-semibold">{task.name || "이름 없음"}</div>
      <div className="text-white/85">
        {milestone ? d(task.startDate) : `${d(task.startDate)} → ${d(task.endDate)}`}
        {!milestone && ` · ${task.calcDuration}일`}
      </div>
      <div className="text-white/85">
        진척 {task.calcProgress}%{task.owner && ` · 담당 ${task.owner}`}
      </div>
      {linkedMilestones.length > 0 && (
        <div className="text-white/85">연결 마일스톤 · {linkedMilestones.join(", ")}</div>
      )}
      {task.note && (
        <div className="line-clamp-2 text-white/75">비고 · {notePreview(task.note)}</div>
      )}
    </div>
  );
}

/** 끄는 중 상태 (ref — 다시 그리기와 무관) */
interface DragState {
  kind: DragKind;
  taskId: string;
  pointerId: number;
  /** 누른 곳 (몸통 좌표) */
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  moved: boolean;
  /** Shift 를 누르고 있다 — 진척률 1% 단위 */
  shift: boolean;
  commands: GanttCommand[];
  /** 연결 — 지금 가리키는 대상과 걸 수 없는 이유 */
  targetId: string | null;
  problem: string | null;
}

/** 화면에 그리는 끄는 중 모습 */
type DragShow =
  | { type: "preview"; view: EditorView; taskId: string; label: string }
  | {
      type: "link";
      fromId: string;
      kind: "link-start" | "link-end";
      x: number;
      y: number;
      targetId: string | null;
      problem: string | null;
    };

/** 화면 가장자리에서 이 거리 안이면 끄는 중 자동 스크롤 */
const EDGE = 32;

export function GanttTimeline({
  scrollElement,
  zoom,
  scale,
  guides,
}: {
  scrollElement: HTMLDivElement | null;
  zoom: Zoom;
  scale: Scale;
  /** 마일스톤 가이드선 (툴바 토글) */
  guides: boolean;
}) {
  const view = useGanttEditor((s) => s.view);
  const collapsed = useGanttEditor((s) => s.collapsed);
  const draftAfter = useGanttEditor((s) => s.draftAfter);
  const draftAsChild = useGanttEditor((s) => s.draftAsChild);
  const canEdit = useGanttEditor((s) => s.canEdit);
  const milestonesOnly = useGanttEditor((s) => s.milestonesOnly);
  const filterSnap = useGanttEditor((s) => s.filterSnap);
  const showCritical = useGanttEditor((s) => s.showCritical);
  // 마일스톤이 없는 일정은 레인을 그리지 않는다 — 머리글 = 날짜 2단만 (2026-12-01)
  const hasMilestones = useGanttEditor((s) => s.hasMilestones);
  const headerH = DATE_HEADER_HEIGHT + (hasMilestones ? LANE_H : 0);
  const storeTaskById = useGanttEditor((s) => s.taskById);
  const selection = useGanttEditor((s) => s.selection);
  const rangeAnchor = useGanttEditor((s) => s.rangeAnchor);
  const rowSelect = useGanttEditor((s) => s.rowSelect);
  const plan = useGanttEditor((s) => s.plan);
  const holidayNames = useGanttEditor((s) => s.holidayNames);
  const box = useViewBox(scrollElement);
  const [show, setShow] = useState<DragShow | null>(null);
  const [selectedDep, setSelectedDep] = useState<string | null>(null);
  // 마우스를 올린 행 — 그 행의 막대가 화면 밖이면 ‹ › 를 보인다
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  // 마우스를 올린 막대 — 툴팁
  const [hoverBar, setHoverBar] = useState<string | null>(null);
  const drag = useRef<DragState | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const today = todayKst();

  const items: DisplayRow[] = useMemo(
    () =>
      displayRows({
        view,
        collapsed,
        draftAfter,
        draftAsChild,
        canEdit,
        milestonesOnly,
        filterSnap,
      }),
    [view, collapsed, draftAfter, draftAsChild, canEdit, milestonesOnly, filterSnap],
  );

  // 끄는 중이면 미리보기 상태(뒤따르는 자동 작업까지 다시 계산한 것)로 그린다
  const shownView = show?.type === "preview" ? show.view : view;
  const taskById = useMemo(
    () =>
      show?.type === "preview"
        ? new Map(show.view.computed.state.tasks.map((t) => [t.id, t]))
        : storeTaskById,
    [show, storeTaskById],
  );

  // 일정 미정 · 마일스톤 목록 (문서가 바뀔 때만)
  const open = useMemo(
    () => (view ? unscheduledInfo(view.computed.state, view.rows) : null),
    [view],
  );
  const milestones = useMemo(
    () => (view ? collectMilestones(view.computed.state.tasks, view.rows) : []),
    [view],
  );
  // 지연 (P1-4) · 임계 작업 (P1-5) — 끄는 중이면 미리보기 문서로
  const late = useMemo(
    () =>
      shownView && open
        ? lateInfo(shownView.computed.state, shownView.rows, open.leaves, today)
        : null,
    [shownView, open, today],
  );
  const critical = useMemo(
    () => (showCritical && shownView ? criticalInfo(shownView).critical : null),
    [showCritical, shownView],
  );

  // 모든 화면 행의 막대 (작업 1,000개도 1ms 안쪽) — 선이 화면 밖 행에서 시작해도 그리기 위해
  const bars = useMemo(() => {
    const out = new Map<string, { rect: BarRect; index: number }>();
    items.forEach((item, index) => {
      if (item.kind !== "task") return;
      const task = taskById.get(item.key);
      if (task)
        out.set(item.key, {
          rect: barRect(scale, task, item.row.isSummary, index, ROW_HEIGHT),
          index,
        });
    });
    return out;
  }, [items, taskById, scale]);

  // 고른 행 — 띠와 선 강조 (P0-9: 고른 작업에 걸린 선만 파랗게)
  const picked = useMemo(
    () => new Set(selectedKeys(items, selection, rangeAnchor, rowSelect)),
    [items, selection, rangeAnchor, rowSelect],
  );

  const violatedDeps = useMemo(
    () => new Set(Object.values(shownView?.computed.violations ?? {}).flat()),
    [shownView],
  );

  const links = useMemo(() => {
    const out: {
      id: string;
      from: string;
      to: string;
      route: LinkRoute;
      violated: boolean;
      /** 양 끝이 모두 임계 작업 (임계 경로 보기) */
      critical: boolean;
    }[] = [];
    for (const d of shownView?.computed.state.dependencies ?? []) {
      const from = bars.get(d.predecessorId);
      const to = bars.get(d.successorId);
      if (!from || !to) continue; // 접힌 작업에 걸린 선은 그리지 않는다
      out.push({
        id: d.id,
        from: d.predecessorId,
        to: d.successorId,
        route: linkRoute(from.rect, to.rect, d.type, ROW_HEIGHT),
        violated: violatedDeps.has(d.id),
        critical: !!critical && critical.has(d.predecessorId) && critical.has(d.successorId),
      });
    }
    return out;
  }, [shownView, bars, violatedDeps, critical]);

  // 마일스톤 레인 — 묶음(줌에 따라 날 · 주) · 라벨 위/아래 · 가이드선 날짜 (줌 · 데이터가 바뀔 때만)
  const lane = useMemo(() => {
    const clusters = laneClusters(milestones, zoom).map((c) => ({
      ...c,
      x: xOfDate(scale, c.date),
      width: estimateTextWidth(c.label, 11, true),
    }));
    const rows = laneLabelRows(clusters.map((c) => ({ x: c.x - 6, width: c.width })));
    const guideDates = new Map<string, MilestoneTone>();
    for (const m of milestones) if (!guideDates.has(m.date)) guideDates.set(m.date, m.type);
    return { clusters: clusters.map((c, i) => ({ ...c, row: rows[i]! })), guideDates };
  }, [milestones, zoom, scale]);

  const totalW = scaleWidth(scale);
  const bodyH = items.length * ROW_HEIGHT;
  // 보이는 창 (몸통 좌표) — 가로는 여유 200px
  const x0 = box.left - 200;
  const x1 = box.left + box.width + 200;
  const bodyTop = Math.max(0, box.top);
  const win = { x0, x1, y0: bodyTop - ROW_HEIGHT, y1: bodyTop + box.height + ROW_HEIGHT };
  const [first, last] = visibleRowRange(bodyTop, box.height, ROW_HEIGHT, items.length);
  // 가로 창에만 따르는 것 — 세로 스크롤마다 다시 계산하지 않는다 ([맞춤]은 창이 일정 전체라 날마다 도는 계산이 컸다)
  const { ticks, shade, holidaysOnly, bands } = useMemo(() => {
    const coarse = zoom === "month" || zoom === "quarter";
    const spans = nonWorkingSpans(scale, holidayNames, x0, x1);
    return {
      ticks: headerTicks(scale, zoom, x0, x1),
      shade: coarse ? [] : spans,
      holidaysOnly: coarse ? spans.filter((sp) => sp.title) : [],
      bands: monthBands(scale, x0, x1),
    };
  }, [scale, zoom, holidayNames, x0, x1]);
  const backLayer = useMemo(
    () => (
      <>
        {/* 비근무일 음영 */}
        {shade.map((s) => (
          <rect
            key={`s${s.x}`}
            x={s.x}
            y={0}
            width={s.width}
            height={bodyH}
            fill="var(--color-weekend)"
          />
        ))}
      </>
    ),
    [shade, bodyH],
  );
  const bandLayer = useMemo(
    () => (
      <>
        {/* 홀수 달 밴드 (지시서 4장) */}
        {bands.map((b) => (
          <rect
            key={`mb${b.x}`}
            x={b.x}
            y={0}
            width={b.width}
            height={bodyH}
            fill="var(--color-gantt-month-band)"
          />
        ))}
        {/* 마일스톤 가이드선 — 날짜마다 한 줄 (툴바 토글) */}
        {guides &&
          [...lane.guideDates].map(([date, type]) => {
            const x = xOfDate(scale, date);
            if (x < x0 || x > x1) return null;
            return (
              <line
                key={`g${date}`}
                x1={x}
                x2={x}
                y1={0}
                y2={bodyH}
                stroke={MILESTONE_COLOR[type].guide}
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            );
          })}
      </>
    ),
    [bands, bodyH, guides, lane.guideDates, scale, x0, x1],
  );

  const todayX = xOfDate(scale, today) + scale.px / 2;
  const showToday = todayX >= 0 && todayX <= totalW;
  // 보이는 행의 막대 — 화면 밖 표시 대상 고르기용 (일정 미정은 막대가 없다)
  const visibleBars: { key: string; x: number; width: number }[] = [];
  for (const item of items.slice(first, last + 1)) {
    const b = item.kind === "task" ? bars.get(item.key) : undefined;
    if (b && !open?.leaves.has(item.key) && !open?.groups.has(item.key))
      visibleBars.push({ key: item.key, x: b.rect.x, width: b.rect.width });
  }

  // 연결 중 — 보이는 막대마다 걸 수 있는지 (흐리게 / 강조)
  const linkFrom = show?.type === "link" ? show.fromId : null;
  const linkProblems = useMemo(() => {
    const out = new Map<string, string | null>();
    if (!linkFrom || !view) return out;
    for (const item of items.slice(first, last + 1))
      if (item.kind === "task")
        out.set(item.key, linkProblem(view.computed.state, linkFrom, item.key));
    return out;
  }, [linkFrom, view, items, first, last]);

  /** 몸통 좌표 (스크롤 포함) */
  const toBody = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  /** 행을 고르고 그리드의 선택 칸 입력칸에 초점 (키보드 입력이 이어지게) */
  const selectRow = (key: string) => {
    const s = useGanttEditor.getState();
    s.select({ key, col: s.selection?.col ?? "name" });
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>("[data-gantt-grid] [role=gridcell] input")
        ?.focus({ preventScroll: true }),
    );
  };

  /** 지금 포인터 위치로 미리보기 · 연결 대상을 다시 계산 */
  const update = () => {
    const d = drag.current;
    const s = useGanttEditor.getState();
    if (!d || !s.view) return;
    const p = toBody(d.clientX, d.clientY);
    if (!d.moved && Math.hypot(p.x - d.startX, p.y - d.startY) < DRAG_THRESHOLD) return;
    d.moved = true;
    const task = s.taskById.get(d.taskId);
    if (!task) return;
    if (d.kind === "link-start" || d.kind === "link-end") {
      const item = items[Math.floor(p.y / ROW_HEIGHT)];
      // 자기 행도 대상으로 본다 — 놓으면 "자기 자신과는 연결할 수 없어요." (#T7)
      const targetId = item?.kind === "task" ? item.key : null;
      d.targetId = targetId;
      d.problem = targetId ? linkProblem(s.view.computed.state, d.taskId, targetId) : null;
      setShow({
        type: "link",
        fromId: d.taskId,
        kind: d.kind,
        x: p.x,
        y: p.y,
        targetId,
        problem: d.problem,
      });
      return;
    }
    if (d.kind === "progress") {
      // 진척 끝 끌기 — 막대 왼쪽에서 떨어진 거리 → 5% 단위 (Shift = 1%)
      const bar = bars.get(d.taskId)?.rect;
      if (!bar) return;
      const value = progressFromX(p.x - bar.x, Math.max(bar.width, 6), d.shift ? 1 : 5);
      d.commands = progressCommands(task, value);
      const r = d.commands.length > 0 ? applyLocal(s.view, d.commands) : null;
      setShow({
        type: "preview",
        view: r?.ok ? r.view : s.view,
        taskId: d.taskId,
        label: `진척 ${value}%`,
      });
      return;
    }
    const days = daysFromDx(p.x - d.startX, scale.px);
    const state = s.view.computed.state;
    d.commands =
      d.kind === "move"
        ? moveCommands(task, days, (date) => toWorkingDay(state, date))
        : resizeCommands(state, task, days);
    // 상태는 바꾸지 않고 적용 + 증분 계산만 — 뒤따르는 자동 작업이 함께 움직이는 미리보기
    const r = d.commands.length > 0 ? applyLocal(s.view, d.commands) : null;
    const previewView = r?.ok ? r.view : s.view;
    const shown = previewView.computed.state.tasks.find((t) => t.id === d.taskId) ?? task;
    setShow({ type: "preview", view: previewView, taskId: d.taskId, label: dragLabel(shown) });
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    setShow(null);
    if (!d || !commit || !d.moved) return;
    const s = useGanttEditor.getState();
    const describe = (message: string) => s.showNotice(message);
    if (d.kind === "link-start" || d.kind === "link-end") {
      if (!d.targetId) return;
      if (d.problem) return describe(d.problem);
      const err = s.commit([linkCommand(d.kind, d.taskId, d.targetId, crypto.randomUUID())]);
      if (err) describe(err.message);
      return;
    }
    if (d.commands.length === 0) return;
    const wasAuto = s.taskById.get(d.taskId)?.mode === "auto";
    const err = s.commit(d.commands);
    if (err) return describe(err.message);
    if (d.kind === "move" && wasAuto) s.showNotice("수동 일정으로 바뀌었어요", "undo");
  };

  // 끄는 동안 — 화면 가장자리 자동 스크롤, Esc 취소
  useEffect(() => {
    if (!show || !scrollElement) return;
    let frame = 0;
    const tick = () => {
      const d = drag.current;
      if (d) {
        const r = scrollElement.getBoundingClientRect();
        const dx = d.clientX < r.left + EDGE ? -12 : d.clientX > r.right - EDGE ? 12 : 0;
        const dy = d.clientY < r.top + headerH + EDGE ? -12 : d.clientY > r.bottom - EDGE ? 12 : 0;
        if (dx || dy) {
          scrollElement.scrollLeft += dx;
          scrollElement.scrollTop += dy;
          update();
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // 드래그 취소용 Esc 는 그리드로 보내지 않는다 (그리드의 "Esc 뒤 Tab = 밖으로" 상태가 바뀌지 않게)
        e.preventDefault();
        e.stopImmediatePropagation();
        endDrag(false);
      }
    };
    // 창 포커스를 잃거나 화면이 가려지면 Esc 와 같이 취소 — 다음 클릭에 확정되지 않게
    const onBlur = () => endDrag(false);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") endDrag(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // 끄는 중인지만 본다 (show 가 바뀔 때마다 다시 걸 필요는 없다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!show, scrollElement]);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setHoverBar(null);
    const target = e.target instanceof Element ? e.target : null;
    const depEl = target?.closest("[data-dep]");
    if (depEl && canEdit) {
      // 의존성 선 고르기 — Delete/Backspace 로 지운다
      setSelectedDep(depEl.getAttribute("data-dep"));
      rootRef.current?.focus({ preventScroll: true });
      return;
    }
    setSelectedDep(null);
    const p = toBody(e.clientX, e.clientY);
    const item = items[Math.floor(p.y / ROW_HEIGHT)];
    if (!item) return;
    selectRow(item.key);
    const offKey = target?.closest("[data-offscreen]")?.getAttribute("data-offscreen");
    const off = offKey ? bars.get(offKey) : undefined;
    // 화면 밖 막대 표시 — 그 막대로 가로 스크롤 (스크롤 상자 = 이 타임라인의 바로 위 요소)
    const scroller = rootRef.current?.parentElement;
    if (off && scroller) {
      scroller.scrollLeft = followScroll(
        scroller.scrollLeft,
        scroller.clientWidth,
        off.rect.x,
        off.rect.width,
      );
      return;
    }
    const kind = target?.closest("[data-handle]")?.getAttribute("data-handle");
    const barKey = target?.closest("[data-bar]")?.getAttribute("data-bar");
    if (!canEdit || !isDragKind(kind) || !barKey) return;
    const row = view?.rows.find((r) => r.taskId === barKey);
    const task = storeTaskById.get(barKey);
    if (!row || !task || !allowedDrags(row, task).includes(kind)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // 앞 토스트가 이번 드래그의 이유처럼 남지 않게
    useGanttEditor.getState().dismissNotice();
    drag.current = {
      kind,
      taskId: barKey,
      pointerId: e.pointerId,
      startX: p.x,
      startY: p.y,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
      shift: e.shiftKey,
      commands: [],
      targetId: null,
      problem: null,
    };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) {
      // 끄는 중이 아니면 마우스가 올라간 행만 기억한다 (행이 바뀔 때만 다시 그린다)
      const item = items[Math.floor(toBody(e.clientX, e.clientY).y / ROW_HEIGHT)];
      const key = item?.kind === "task" ? item.key : null;
      if (key !== hoverKey) setHoverKey(key);
      // 막대 위면 툴팁 (막대가 바뀔 때만 다시 그린다)
      const barKey =
        e.target instanceof Element
          ? (e.target.closest("[data-bar]")?.getAttribute("data-bar") ?? null)
          : null;
      if (barKey !== hoverBar) setHoverBar(barKey);
      return;
    }
    if (d.pointerId !== e.pointerId) return;
    // 버튼이 눌려 있지 않은 이동 = 다른 곳에서 버튼을 뗐다 (pointerup 을 못 받음) → 취소
    if (e.buttons === 0) return endDrag(false);
    d.clientX = e.clientX;
    d.clientY = e.clientY;
    d.shift = e.shiftKey;
    update();
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    endDrag(true);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // 실행 취소 · 다시 실행 — 그리드와 같은 키 (keymap.ts). 선을 지운 직후 초점이 타임라인에 있어도 된다
    const action = decideKey(
      {
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        isComposing: e.nativeEvent.isComposing,
      },
      { editing: false, column: "name", canEdit },
    );
    if (action.type === "help") {
      e.preventDefault();
      useGanttEditor.getState().setHelpOpen(true);
      return;
    }
    if (action.type === "undo" || action.type === "redo") {
      e.preventDefault();
      setSelectedDep(null);
      if (action.type === "undo") useGanttEditor.getState().undo();
      else useGanttEditor.getState().redo();
      return;
    }
    if (!selectedDep) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      const err = useGanttEditor
        .getState()
        .commit([{ type: "RemoveDependency", dependencyId: selectedDep }]);
      if (err) useGanttEditor.getState().showNotice(err.message);
      setSelectedDep(null);
    } else if (e.key === "Escape") {
      setSelectedDep(null);
    }
  };

  if (!plan) return null;

  const preview = show?.type === "preview" ? bars.get(show.taskId) : undefined;
  const linkStart = show?.type === "link" ? bars.get(show.fromId)?.rect : undefined;

  // 막대 툴팁 — 끄는 중이 아닐 때 마우스를 올린 막대
  const tipBar = !show && hoverBar ? bars.get(hoverBar) : undefined;
  const tipTask = tipBar && hoverBar ? taskById.get(hoverBar) : undefined;
  const tipRow = tipTask ? items[tipBar!.index] : undefined;
  let tip: React.ReactNode = null;
  if (tipBar && tipTask && tipRow?.kind === "task") {
    const below = tipBar.rect.cy + ROW_HEIGHT * 3.2 < box.top + box.height;
    const deps = view?.computed.state.dependencies ?? [];
    const linkedMilestones = deps
      .filter((d) => d.predecessorId === tipTask.id)
      .map((d) => taskById.get(d.successorId))
      .filter((t): t is GanttTask => !!t && t.calcDuration === 0)
      .map((t) => t.name);
    tip = (
      <BarTooltip
        task={tipTask}
        isSummary={tipRow.row.isSummary}
        groupName={tipTask.parentId ? (taskById.get(tipTask.parentId)?.name ?? "") : ""}
        linkedMilestones={linkedMilestones}
        left={Math.max(
          box.left + 8,
          Math.min(tipBar.rect.x, box.left + Math.max(8, box.width - 300)),
        )}
        top={
          headerH +
          (below ? tipBar.index * ROW_HEIGHT + ROW_HEIGHT + 2 : tipBar.index * ROW_HEIGHT - 2 - 96)
        }
      />
    );
  }

  // 일정 미정 [날짜 지정] — 보이는 줄 가운데 버튼을 그릴 줄 (묶음 맨 위 줄 · 낱개 작업)
  const anchors = items.slice(first, last + 1).flatMap((item, k) => {
    const a = item.kind === "task" ? open?.anchors.get(item.key) : undefined;
    return a ? [{ key: item.key, index: first + k, ...a }] : [];
  });
  const hidden = (key: string) => !!open && (open.leaves.has(key) || open.groups.has(key));
  const parentIsOpen = (key: string) => {
    const p = taskById.get(key)?.parentId;
    return !!p && !!open?.groups.has(p);
  };

  const todayLabel = `오늘 ${milestoneLabel(today)}`;
  const todayChipW = estimateTextWidth(todayLabel, 10, true) + 12;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="relative outline-none"
      style={{ width: totalW, height: headerH + bodyH }}
      data-gantt-timeline
    >
      {/* 머리글 — 달(28) · 주(22) · 마일스톤 레인(60). 가로로만 움직이고 위에 붙어 있다 */}
      <div className="sticky top-0 z-10" style={{ height: headerH }}>
        <svg width={totalW} height={headerH} className="block" aria-hidden="true">
          <rect
            x={0}
            y={0}
            width={totalW}
            height={DATE_HEADER_HEIGHT}
            fill="var(--color-gantt-surface)"
          />
          <rect
            x={0}
            y={DATE_HEADER_HEIGHT}
            width={totalW}
            height={LANE_H}
            fill="var(--color-gantt-ms-lane)"
          />
          {bands.map((b) => (
            <rect
              key={`lb${b.x}`}
              x={b.x}
              y={DATE_HEADER_HEIGHT}
              width={b.width}
              height={LANE_H}
              fill="var(--color-gantt-month-band)"
            />
          ))}
          {[...shade, ...holidaysOnly].map((s) => (
            <rect
              key={`h${s.x}`}
              x={s.x}
              y={MONTH_H}
              width={s.width}
              height={DATE_HEADER_HEIGHT - MONTH_H}
              fill="var(--color-weekend)"
            >
              {s.title && <title>{s.title}</title>}
            </rect>
          ))}
          {ticks.top.map((t) => {
            // 달 이름 — 보이는 구간 왼쪽에 붙어 따라오고, 자리가 모자라면 "11월"로 줄이거나 숨긴다 (잘린 "026년" 이 없게)
            const short = t.label.includes("월") ? `${t.label.split(" ")[1]}` : t.label.slice(2);
            const at = stickyLabel(
              t,
              box.left,
              estimateTextWidth(t.label, 12, true),
              short,
              estimateTextWidth(short, 12, true),
            );
            return (
              <g key={`t${t.key}`}>
                <line x1={t.x} x2={t.x} y1={0} y2={MONTH_H} stroke="var(--color-gantt-border)" />
                {at && (
                  <text
                    x={at.x}
                    y={MONTH_H - 9}
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--color-gantt-text)"
                  >
                    {at.text}
                  </text>
                )}
              </g>
            );
          })}
          <line
            x1={0}
            x2={totalW}
            y1={MONTH_H - 0.5}
            y2={MONTH_H - 0.5}
            stroke="var(--color-gantt-row-line)"
          />
          {ticks.bottom.map((t) => (
            <g key={`b${t.key}`}>
              <line
                x1={t.x}
                x2={t.x}
                y1={MONTH_H}
                y2={DATE_HEADER_HEIGHT}
                stroke="var(--color-gantt-row-line)"
              />
              {
                // 오늘 칩과 겹치는 눈금 글자는 그리지 않는다
                !(
                  showToday &&
                  Math.abs(t.x + t.width / 2 - todayX) <
                    todayChipW / 2 + estimateTextWidth(t.label, 10) / 2 + 3
                ) && (
                  <text
                    x={t.x + t.width / 2}
                    y={DATE_HEADER_HEIGHT - 7}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--color-gantt-text-muted)"
                  >
                    {t.label}
                  </text>
                )
              }
            </g>
          ))}
          <line
            x1={0}
            x2={totalW}
            y1={DATE_HEADER_HEIGHT - 0.5}
            y2={DATE_HEADER_HEIGHT - 0.5}
            stroke="var(--color-gantt-border)"
          />
          {/* 레인 — 가운데 가로선 + 가이드선 + 오늘선 (다이아몬드는 아래 단추) */}
          <line
            x1={Math.max(0, x0)}
            x2={Math.min(totalW, x1)}
            y1={LANE_MID}
            y2={LANE_MID}
            stroke="var(--color-gantt-border)"
          />
          {guides &&
            [...lane.guideDates].map(([date, type]) => {
              const x = xOfDate(scale, date);
              if (x < x0 || x > x1) return null;
              return (
                <line
                  key={`lg${date}`}
                  x1={x}
                  x2={x}
                  y1={DATE_HEADER_HEIGHT}
                  y2={headerH}
                  stroke={MILESTONE_COLOR[type].guide}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              );
            })}
          {showToday && (
            <>
              <line
                x1={todayX}
                x2={todayX}
                y1={DATE_HEADER_HEIGHT}
                y2={headerH}
                stroke="var(--color-gantt-today)"
                strokeWidth={2}
              />
              {/* 오늘 칩 — 주 줄 위에 */}
              <rect
                x={todayX - todayChipW / 2}
                y={MONTH_H + 3}
                width={todayChipW}
                height={16}
                rx={8}
                fill="var(--color-gantt-today)"
              />
              <text
                x={todayX}
                y={MONTH_H + 14.5}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill="#fff"
              >
                {todayLabel}
              </text>
            </>
          )}
          <line
            x1={0}
            x2={totalW}
            y1={headerH - 0.5}
            y2={headerH - 0.5}
            stroke="var(--color-gantt-border)"
          />
        </svg>
        {/* 레인 다이아몬드 — 누르면 그 마일스톤 행으로 (접힌 상위는 펴고 행을 고른다) */}
        {lane.clusters.map((c) => {
          if (c.x < x0 || c.x > x1) return null;
          const col = MILESTONE_COLOR[c.type];
          const names = c.ids
            .map((id) => {
              const t = taskById.get(id);
              const p = t?.parentId ? taskById.get(t.parentId)?.name : "";
              return t ? `${t.name || "이름 없음"}${p ? ` (${p})` : ""}` : "";
            })
            .filter(Boolean);
          const diamond = (
            <span className="flex size-4 flex-none items-center justify-center">
              <span
                className="size-[9px] rotate-45 rounded-[1.5px]"
                style={{
                  background: col.fill,
                  boxShadow: `0 0 0 1.5px ${col.stroke}, 0 0 0 3px var(--color-gantt-ms-lane)`,
                }}
              />
            </span>
          );
          const label = c.row && (
            <span
              className="h-4 text-[11px] leading-4 font-semibold whitespace-nowrap"
              style={{ color: col.text }}
            >
              {c.label}
            </span>
          );
          return (
            <button
              key={c.key}
              type="button"
              aria-label={`${c.label} — ${names.join(", ")} 행으로 가기`}
              title={names.join("\n")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                useGanttEditor.getState().revealRows(c.ids);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLInputElement>("[data-gantt-grid] [role=gridcell] input")
                    ?.focus({ preventScroll: true }),
                );
              }}
              className="absolute flex flex-col items-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-cobalt"
              style={{
                left: c.x - 8,
                top: DATE_HEADER_HEIGHT + (c.row === "top" ? 4 : 22),
              }}
            >
              {c.row === "top" ? (
                <>
                  {label}
                  <span className="mt-0.5">{diamond}</span>
                </>
              ) : (
                <>
                  {diamond}
                  {label}
                </>
              )}
            </button>
          );
        })}
      </div>

      <svg
        ref={svgRef}
        width={totalW}
        height={bodyH}
        className="absolute left-0 block touch-none select-none"
        style={{ top: headerH, cursor: show?.type === "link" ? "crosshair" : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setHoverKey(null);
          setHoverBar(null);
        }}
        onPointerCancel={() => endDrag(false)}
        // 포인터 캡처를 잃으면 취소 (정상 pointerup 뒤에도 오지만 그때는 이미 끝나 있다)
        onLostPointerCapture={() => endDrag(false)}
        role="img"
        aria-label={`${plan.name} 일정 막대`}
      >
        <defs>
          {/* 마일스톤 다이아몬드 — 흰 테두리 2px + 아래 그림자 (지시서 2-1 box-shadow) */}
          <filter id="gantt-ms-shadow" x="-50%" y="-50%" width="200%" height="200%">
            <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="ring" />
            <feFlood floodColor="#fff" />
            <feComposite in2="ring" operator="in" result="white" />
            <feGaussianBlur in="SourceAlpha" stdDeviation="3" result="blur" />
            <feOffset in="blur" dy="2" result="drop" />
            <feFlood floodColor="rgb(180,83,9)" floodOpacity="0.35" />
            <feComposite in2="drop" operator="in" result="shadow" />
            <feMerge>
              <feMergeNode in="shadow" />
              <feMergeNode in="white" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {/* 비근무일 음영 · 홀수 달 밴드 · 마일스톤 가이드선 — 세로 스크롤과 무관해 한 번 만든 것을 다시 쓴다 */}
        {backLayer}
        {bandLayer}
        {/* 행 바탕 — 고른 행 · 마일스톤 행 · 그룹 행 (보이는 행만). 고른 행이 이긴다. 곱하기로 겹쳐 주말 음영이 비친다 */}
        {items.slice(first, last + 1).map((item, k) => {
          const on = picked.has(item.key);
          const task = item.kind === "task" ? taskById.get(item.key) : undefined;
          const band =
            item.kind !== "task"
              ? null
              : item.row.isSummary
                ? "var(--color-gantt-group-row)"
                : task?.duration === 0
                  ? "var(--color-gantt-ms-row)"
                  : null;
          if (!on && !band) return null;
          return (
            <rect
              key={`band${item.key}`}
              x={x0}
              y={(first + k) * ROW_HEIGHT}
              width={x1 - x0}
              height={ROW_HEIGHT}
              fill={on || !band ? "var(--color-info-bg)" : band}
              style={on ? undefined : { mixBlendMode: "multiply" }}
            />
          );
        })}
        {Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i).map((i) => (
          <line
            key={`r${i}`}
            x1={x0}
            x2={x1}
            y1={(i + 1) * ROW_HEIGHT - 0.5}
            y2={(i + 1) * ROW_HEIGHT - 0.5}
            stroke="var(--color-gantt-row-line)"
          />
        ))}
        {/* 의존성 선 — 화면에 걸치는 것만. 넓은 투명 선으로 누르기 쉽게 */}
        {links
          .filter((l) => intersects(l.route, win))
          .map((l) => ({ ...l, hot: picked.has(l.from) || picked.has(l.to) }))
          // 임계 선은 보통 선 위에, 고른 작업의 선은 그 위에
          .sort((a, b) => Number(a.critical) - Number(b.critical))
          // 강조할 선을 뒤에 — 다른 선 위에 그려지게 (화면에 걸친 선만 매번 가린다)
          .sort((a, b) => Number(a.hot) - Number(b.hot))
          .map((l) => {
            const selected = l.id === selectedDep;
            // 평소엔 옅은 회색(dep-line 토큰), 고른 작업에 걸린 선 · 고른 선은 파랗게, 어긴 선은 주황 (P0-9)
            const color =
              selected || l.hot
                ? "var(--color-cobalt)"
                : l.violated
                  ? "var(--color-warn)"
                  : l.critical
                    ? "var(--color-bad)"
                    : "var(--color-dep-line)";
            return (
              <g key={l.id} data-dep={l.id} style={{ cursor: canEdit ? "pointer" : undefined }}>
                <path d={l.route.d} fill="none" stroke="transparent" strokeWidth={10} />
                <path
                  d={l.route.d}
                  fill="none"
                  stroke={color}
                  strokeWidth={selected ? 2.2 : l.hot || l.critical ? 1.6 : 1.1}
                />
                <path d={arrowPath(l.route.tipX, l.route.tipY)} fill={color} />
              </g>
            );
          })}
        {/* 막대 — 보이는 행만, 보이는 가로 범위에 걸치는 것만. 일정 미정은 막대 대신 [날짜 지정] 단추(아래) */}
        {items.slice(first, last + 1).map((item) => {
          if (item.kind !== "task") return null;
          const b = bars.get(item.key);
          const task = taskById.get(item.key);
          if (!b || !task) return null;
          if (hidden(item.key) || parentIsOpen(item.key)) return null;
          if (b.rect.x > x1 || b.rect.x + b.rect.width + 300 < x0) return null;
          const allowed = canEdit && !show ? allowedDrags(item.row, task) : [];
          const problem = linkProblems.get(item.key);
          const isTarget = show?.type === "link" && show.targetId === item.key;
          return (
            <g
              key={item.key}
              data-bar={item.key}
              className="group"
              opacity={
                linkFrom && item.key !== linkFrom && problem
                  ? 0.35
                  : // 임계 경로 보기 — 임계가 아닌 리프 막대는 흐리게 (목업 s-crit)
                    critical && !item.row.isSummary && !critical.has(item.key)
                    ? 0.45
                    : 1
              }
            >
              <Bar
                rect={b.rect}
                task={task}
                violation={!!shownView?.computed.violations[item.key]}
                today={today}
                viewLeft={box.left}
                lateDays={late?.finish.get(item.key) ?? 0}
                critical={!!critical?.has(item.key) && !item.row.isSummary}
              />
              {isTarget && !problem && (
                <rect
                  x={b.rect.x - 3}
                  y={b.rect.cy - BAR_HEIGHT / 2 - 3}
                  width={Math.max(b.rect.width, MILESTONE_SIZE) + 6}
                  height={BAR_HEIGHT + 6}
                  rx={6}
                  fill="none"
                  stroke="var(--color-cobalt)"
                  strokeWidth={2}
                />
              )}
              <BarHandles rect={b.rect} allowed={allowed} progress={task.progress} />
            </g>
          );
        })}
        {/* 오늘선 — 막대 위 (지시서 4장 z 순서) */}
        {showToday && (
          <line
            x1={todayX}
            x2={todayX}
            y1={0}
            y2={bodyH}
            stroke="var(--color-gantt-today)"
            strokeWidth={2}
            pointerEvents="none"
          >
            <title>오늘 {today}</title>
          </line>
        )}
        {/* 화면 밖 막대 — 고른 행 · 마우스를 올린 행만, 보이는 창의 왼쪽 · 오른쪽 끝에 ‹ › (누르면 그 막대로) (P0-8) */}
        {!show &&
          offscreenMarks(visibleBars, picked, hoverKey, box.left, box.width).map((m) => {
            const b = bars.get(m.key);
            if (!b) return null;
            const side = m.side;
            const cx = side === "left" ? box.left + 12 : box.left + box.width - 12;
            const on = m.picked;
            return (
              <g key={`off${m.key}`} data-offscreen={m.key} style={{ cursor: "pointer" }}>
                <title>{side === "left" ? "왼쪽에 막대가 있어요" : "오른쪽에 막대가 있어요"}</title>
                <rect x={cx - 10} y={b.rect.cy - 10} width={20} height={20} fill="transparent" />
                <path
                  d={
                    side === "left"
                      ? `M${cx + 2} ${b.rect.cy - 4} l-4 4 4 4`
                      : `M${cx - 2} ${b.rect.cy - 4} l4 4 -4 4`
                  }
                  fill="none"
                  stroke={on ? "var(--color-cobalt)" : "var(--color-faint)"}
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}
        {/* 연결 중 — 연결점에서 포인터까지 */}
        {show?.type === "link" && linkStart && (
          <line
            x1={show.kind === "link-end" ? linkStart.x + linkStart.width + 7 : linkStart.x - 7}
            y1={linkStart.cy}
            x2={show.x}
            y2={show.y}
            stroke="var(--color-cobalt)"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        )}
      </svg>

      {/* 일정 미정 — 1일짜리 막대 대신 오늘 자리에 점선 단추 (지시서 3장). 누르면 첫 작업의 시작 칸 달력 */}
      {anchors.map((a) => {
        const text =
          a.count > 1 || open?.groups.has(a.key) ? `일정 미정 · ${a.count}개 작업` : "일정 미정";
        const style = {
          left: Math.max(0, todayX + 6),
          top: headerH + a.index * ROW_HEIGHT + (ROW_HEIGHT - 22) / 2,
        };
        const cls =
          "absolute z-[5] flex h-[22px] items-center gap-1 rounded-md border border-dashed border-gantt-text-muted bg-gantt-surface px-2 text-[11px] whitespace-nowrap text-gantt-text-sub";
        return canEdit ? (
          <button
            key={`u${a.key}`}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => useGanttEditor.getState().pickStartDate(a.firstId)}
            className={`${cls} outline-none hover:border-gantt-primary hover:bg-gantt-primary/5 focus-visible:ring-2 focus-visible:ring-cobalt`}
            style={style}
          >
            {text} —<b className="font-semibold text-gantt-primary">날짜 지정</b>
          </button>
        ) : (
          <span key={`u${a.key}`} className={cls} style={style}>
            {text}
          </span>
        );
      })}

      {tip}

      {/* 끄는 중 날짜 툴팁 */}
      {show?.type === "preview" && preview && (
        <div
          role="status"
          className="pointer-events-none absolute z-20 rounded-md bg-ink px-2 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-[0_4px_12px_rgba(16,24,40,0.2)]"
          style={{
            left: preview.rect.x,
            // 첫 행이면 머리글에 가리지 않게 막대 아래로
            top:
              headerH +
              preview.rect.cy +
              (preview.rect.cy < ROW_HEIGHT * 1.5 ? ROW_HEIGHT / 2 + 2 : -ROW_HEIGHT - 6),
          }}
        >
          {show.label}
        </div>
      )}
      {show?.type === "link" && show.targetId && show.problem && (
        <div
          role="status"
          className="pointer-events-none absolute z-20 rounded-md bg-ink px-2 py-1 text-[12px] whitespace-nowrap text-white"
          style={{ left: show.x + 12, top: headerH + show.y + 12 }}
        >
          {show.problem}
        </div>
      )}
    </div>
  );
}

/** 막대 손잡이 — 몸통(이동) · 오른쪽 끝(기간) · 양 끝 연결점(시작 = SS, 끝 = FS). 마우스를 올리면 연결점이 보인다 */
function BarHandles({
  rect,
  allowed,
  progress,
}: {
  rect: BarRect;
  allowed: DragKind[];
  /** 진척률 — 진척 끝 손잡이 자리 */
  progress: number;
}) {
  if (allowed.length === 0) return null;
  const { x, width, cy, kind } = rect;
  const top = cy - BAR_HEIGHT / 2;
  const right = x + width;
  // 진척 끝 — 막대 아래 절반 + 아래로 5px (위 절반 오른쪽 끝은 기간 손잡이)
  const doneX = x + (Math.max(width, 6) * Math.min(100, Math.max(0, progress))) / 100;
  return (
    <g>
      {allowed.includes("move") && (
        <rect
          data-handle="move"
          x={x}
          y={top - 2}
          width={width}
          height={BAR_HEIGHT + 4}
          fill="transparent"
          style={{ cursor: "grab" }}
        >
          <title>끌어서 옮기기</title>
        </rect>
      )}
      {allowed.includes("resize") && kind === "task" && (
        <rect
          data-handle="resize"
          x={right - 7}
          y={top - 2}
          width={8}
          height={BAR_HEIGHT + 4}
          fill="transparent"
          style={{ cursor: "ew-resize" }}
        >
          <title>끌어서 기간 바꾸기</title>
        </rect>
      )}
      {allowed.includes("progress") && kind === "task" && (
        <g data-handle="progress" style={{ cursor: "col-resize" }}>
          <rect
            x={doneX - 4}
            y={top + BAR_HEIGHT / 2}
            width={8}
            height={BAR_HEIGHT / 2 + 6}
            fill="transparent"
          />
          {/* 마우스를 올리면 막대 아래 작은 세모 (MS Project 진척 손잡이) */}
          <path
            d={`M${doneX} ${top + BAR_HEIGHT - 1} l4 6 h-8 z`}
            fill="var(--color-gantt-text-sub)"
            stroke="var(--color-gantt-surface)"
            strokeWidth={1}
            className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100"
          />
          <title>끌어서 진척률 바꾸기 (5% 단위 · Shift 1%)</title>
        </g>
      )}
      {allowed.includes("link-start") && (
        <circle
          data-handle="link-start"
          cx={x - 7}
          cy={cy}
          r={4}
          fill="var(--color-card)"
          stroke="var(--color-cobalt)"
          strokeWidth={1.5}
          className="pointer-events-none opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100"
          style={{ cursor: "crosshair" }}
        >
          <title>시작 연결점 — 다른 막대로 끌면 SS</title>
        </circle>
      )}
      {allowed.includes("link-end") && (
        <circle
          data-handle="link-end"
          cx={right + 7}
          cy={cy}
          r={4}
          fill="var(--color-card)"
          stroke="var(--color-cobalt)"
          strokeWidth={1.5}
          className="pointer-events-none opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100"
          style={{ cursor: "crosshair" }}
        >
          <title>끝 연결점 — 다른 막대로 끌면 FS</title>
        </circle>
      )}
    </g>
  );
}
