"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { todayKst } from "@/shared/lib/date";

import { useGanttEditor } from "../model/store";
import {
  barRect,
  FIT_MARGIN,
  fitScale,
  followScroll,
  initialScrollLeft,
  keepCenterScroll,
  PX_PER_DAY,
  type Scale,
  scrollToShow,
  stepZoom,
  tickZoomFor,
  timelineRange,
  xOfDay,
  type Zoom,
} from "../model/timeline";
import { clampPaneWidth, gridPaneWidth, savedGridWidth, SPLIT_LIMITS } from "../model/split-width";
import { unscheduledInfo } from "../model/unscheduled";
import { GanttGrid, ROW_HEIGHT } from "./gantt-grid";
import { GanttTimeline } from "./gantt-timeline";

/**
 * [그리드 | 타임라인] — 가운데 경계를 끌어 그리드 폭을 바꾼다.
 * 두 칸은 각자 스크롤 상자다. 세로는 서로 맞추고(그리드는 세로 스크롤바를 숨기고 휠을 타임라인으로 넘긴다), 가로는 따로.
 * 두 칸 모두 가로 스크롤바를 늘 보여 높이가 같게 한다 (행이 어긋나지 않게).
 */

const SPLITTER = SPLIT_LIMITS.splitter;
/** 기본 폭이 바뀌어(2026-12-01 — 520 → 640px, 구분 열) 예전 저장 폭은 읽지 않는다 */
const WIDTH_KEY = "cmx-gantt-grid-width-v4";

function readSavedWidth(): number | null {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** 타임라인 단위 — 일 · 주 · 월, 또는 [맞춤](일정 전체가 한 화면에) */
export type ZoomMode = Zoom | "fit";

/** Ctrl+휠 한 단계에 필요한 휠 양 — 트랙패드 핀치는 작은 값이 여러 번 온다 */
const WHEEL_STEP = 60;

export function GanttSplitView({
  zoom,
  todayRequest,
  fitRequest,
  onZoomChange,
  guides,
}: {
  zoom: ZoomMode;
  /** 마일스톤 가이드선 */
  guides: boolean;
  todayRequest: number;
  /** [맞춤]을 누를 때마다 늘어난다 */
  fitRequest: number;
  onZoomChange: (zoom: Zoom) => void;
}) {
  // 요소는 상태(자식에게 넘기고 다시 그리기용)와 ref(스크롤 값 바꾸기용) 둘 다 둔다
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const [timelineEl, setTimelineEl] = useState<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const bindTimeline = useCallback((el: HTMLDivElement | null) => {
    timelineRef.current = el;
    setTimelineEl(el);
  }, []);
  const [containerWidth, setContainerWidth] = useState(0);
  const containerRo = useRef<ResizeObserver | null>(null);
  const bindContainer = useCallback((el: HTMLDivElement | null) => {
    containerRo.current?.disconnect();
    if (!el) return;
    containerRo.current = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    containerRo.current.observe(el);
  }, []);
  // 사용자가 옮긴 경계 폭 — 이 브라우저에 저장해 다음에도 쓴다 (저장소가 막혀 있어도 동작)
  const [gridWidth, setGridWidthState] = useState<number | null>(readSavedWidth);
  const setGridWidth = useCallback((w: number) => {
    setGridWidthState(w);
    try {
      localStorage.setItem(WIDTH_KEY, String(w));
    } catch {
      // 저장 못 해도 이번 화면에서는 그대로 쓴다
    }
  }, []);
  const view = useGanttEditor((s) => s.view);
  // 임계 경로 보기 — 여유 열만큼 표를 넓힌다 (이름 칸 폭은 그대로)
  const floatColumn = useGanttEditor((s) => s.showCritical);
  const plan = useGanttEditor((s) => s.plan);

  // 세로 스크롤 맞추기
  useEffect(() => {
    if (!gridEl || !timelineEl) return;
    const fromGrid = () => {
      if (timelineEl.scrollTop !== gridEl.scrollTop) timelineEl.scrollTop = gridEl.scrollTop;
    };
    const fromTimeline = () => {
      if (gridEl.scrollTop !== timelineEl.scrollTop) gridEl.scrollTop = timelineEl.scrollTop;
    };
    // 그리드는 세로 스크롤바가 없다 — 휠의 세로 움직임을 타임라인으로 넘긴다
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || e.shiftKey) return;
      timelineEl.scrollTop += e.deltaMode === 1 ? e.deltaY * ROW_HEIGHT : e.deltaY;
    };
    gridEl.addEventListener("scroll", fromGrid, { passive: true });
    timelineEl.addEventListener("scroll", fromTimeline, { passive: true });
    gridEl.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      gridEl.removeEventListener("scroll", fromGrid);
      timelineEl.removeEventListener("scroll", fromTimeline);
      gridEl.removeEventListener("wheel", onWheel);
    };
  }, [gridEl, timelineEl]);

  // 날짜 축 — 일정 시작일 · 작업 · 오늘로 범위를 정한다
  const today = todayKst();
  const tasks = view?.computed.state.tasks;
  const range = useMemo(
    () => (plan ? timelineRange(plan.startDate, tasks ?? [], today) : null),
    [plan, tasks, today],
  );
  // [맞춤] — 누른 때의 폭 · 작업으로 하루 폭을 정한다 (그 뒤 작업이 바뀌어도 그대로)
  const [fit, setFit] = useState<{ px: number; startDay: number; request: number } | null>(null);
  const lastFit = useRef(0);
  useLayoutEffect(() => {
    const el = timelineRef.current;
    if (zoom !== "fit" || fitRequest === lastFit.current || !plan || !el) return;
    lastFit.current = fitRequest;
    setFit({ ...fitScale(plan.startDate, tasks ?? [], el.clientWidth), request: fitRequest });
  }, [zoom, fitRequest, plan, tasks]);
  const px = zoom === "fit" ? (fit?.px ?? PX_PER_DAY.week) : PX_PER_DAY[zoom];
  const tickZoom: Zoom = zoom === "fit" ? tickZoomFor(px) : zoom;
  const scale: Scale | null = useMemo(() => (range ? { ...range, px } : null), [range, px]);

  // 줌을 바꾸거나 범위가 앞으로 늘어도 보던 날짜가 그대로 보이게.
  // 처음에는 [맞춤] 상태로 연다(간트 재디자인 — 편집 화면이 zoom "fit" 으로 시작). 맞춤이 아니면 오늘 1주 전(오늘이 일정 기간 밖이면 첫 막대)이 왼쪽에
  const prevScale = useRef<Scale | null>(null);
  const scrolledFit = useRef(0);
  useLayoutEffect(() => {
    const el = timelineRef.current;
    const prev = prevScale.current;
    if (!scale || !el || !plan) return;
    prevScale.current = scale;
    // [맞춤] 직후 — 일정 시작이 왼쪽 여유 자리에
    if (zoom === "fit" && fit && scrolledFit.current !== fit.request) {
      scrolledFit.current = fit.request;
      el.scrollLeft = Math.max(0, xOfDay(scale, fit.startDay) - FIT_MARGIN);
      return;
    }
    if (!prev) {
      el.scrollLeft = initialScrollLeft(scale, plan.startDate, tasks ?? [], today);
      return;
    }
    if (prev.px === scale.px && prev.startDay === scale.startDay) return;
    el.scrollLeft = keepCenterScroll(el.scrollLeft, el.clientWidth, prev, scale);
    // 처음 한 번만 tasks · today 를 쓴다 — 작업이 바뀔 때마다 다시 돌 필요는 없다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, timelineEl, plan, zoom, fit]);

  // 일정 미정 작업 — 막대가 없으므로 따라가지 않는다
  const openRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!view) return;
    const o = unscheduledInfo(view.computed.state, view.rows);
    openRef.current = new Set([...o.leaves, ...o.groups]);
  }, [view]);

  // 고른 작업의 막대가 화면 밖이면 가로로 따라간다 — 고른 행이 바뀔 때만, 이미 보이면 그대로 (P0-8)
  const selectedKey = useGanttEditor((s) => s.selection?.key ?? null);
  const scaleRef = useRef(scale);
  useLayoutEffect(() => {
    scaleRef.current = scale;
  }, [scale]);
  useEffect(() => {
    const el = timelineRef.current;
    const sc = scaleRef.current;
    if (!el || !sc || !selectedKey || openRef.current.has(selectedKey)) return;
    const s = useGanttEditor.getState();
    const task = s.taskById.get(selectedKey);
    const row = task && s.view?.rows.find((r) => r.taskId === selectedKey);
    if (!task || !row) return;
    const rect = barRect(sc, task, row.isSummary, 0, ROW_HEIGHT);
    el.scrollLeft = followScroll(el.scrollLeft, el.clientWidth, rect.x, rect.width);
  }, [selectedKey]);

  // "차트에서 막대 보기" (우클릭 메뉴) — 고른 막대가 화면 밖이면 그 막대로
  const revealRequest = useGanttEditor((s) => s.revealRequest);
  const lastReveal = useRef(revealRequest);
  useEffect(() => {
    const el = timelineRef.current;
    const sc = scaleRef.current;
    if (revealRequest === lastReveal.current || !el || !sc) return;
    lastReveal.current = revealRequest;
    const s = useGanttEditor.getState();
    const key = s.selection?.key;
    const task = key ? s.taskById.get(key) : undefined;
    const row = task && s.view?.rows.find((r) => r.taskId === key);
    if (!task || !row) return;
    const rect = barRect(sc, task, row.isSummary, 0, ROW_HEIGHT);
    el.scrollLeft = followScroll(el.scrollLeft, el.clientWidth, rect.x, rect.width);
  }, [revealRequest]);

  // Ctrl(⌘)+휠 = 확대 · 축소 (트랙패드 핀치 포함). 브라우저 화면 확대는 막는다
  const zoomRef = useRef({ px, onZoomChange });
  useLayoutEffect(() => {
    zoomRef.current = { px, onZoomChange };
  }, [px, onZoomChange]);
  useEffect(() => {
    if (!timelineEl) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      acc += e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY;
      if (Math.abs(acc) < WHEEL_STEP) return;
      const next = stepZoom(zoomRef.current.px, acc < 0 ? 1 : -1);
      acc = 0;
      if (next) zoomRef.current.onZoomChange(next);
    };
    timelineEl.addEventListener("wheel", onWheel, { passive: false });
    return () => timelineEl.removeEventListener("wheel", onWheel);
  }, [timelineEl]);

  // [오늘]
  const lastToday = useRef(0);
  useEffect(() => {
    const el = timelineRef.current;
    if (todayRequest === lastToday.current || !scale || !el) return;
    lastToday.current = todayRequest;
    el.scrollLeft = scrollToShow(el.scrollLeft, el.clientWidth, scale, today);
  }, [todayRequest, scale, today]);

  // 경계 끌기 · 키보드(←/→) — 보이는 폭으로 끌고, 저장은 여유 열을 뺀 폭
  const drag = useRef<{ startX: number; startW: number } | null>(null);
  const movePane = useCallback(
    (w: number) => setGridWidth(savedGridWidth(clampPaneWidth(w, containerWidth), floatColumn)),
    [containerWidth, floatColumn, setGridWidth],
  );

  // 기본 폭 = 왼쪽 표 640px (열 기본 폭 합 — 모든 열이 가로 스크롤 없이) + 여유 열. 저장된 폭은 지금 화면 폭에 맞춰 자른다
  const width = gridPaneWidth(gridWidth, floatColumn, containerWidth);
  return (
    <div ref={bindContainer} className="flex min-h-[320px] flex-1">
      <div
        ref={setGridEl}
        className="relative flex-none overflow-x-scroll overflow-y-hidden"
        style={{ width }}
      >
        <div className="flex min-w-full">
          <GanttGrid scrollElement={gridEl} />
        </div>
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="그리드 폭 조절"
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { startX: e.clientX, startW: width };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          movePane(drag.current.startW + e.clientX - drag.current.startX);
        }}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") movePane(width - 24);
          else if (e.key === "ArrowRight") movePane(width + 24);
          else return;
          e.preventDefault();
        }}
        className="flex-none cursor-col-resize border-x border-line bg-paper-soft outline-none hover:bg-track focus-visible:bg-info-line"
        style={{ width: SPLITTER }}
      />
      <div ref={bindTimeline} className="relative min-w-0 flex-1 overflow-scroll">
        {scale && (
          <GanttTimeline scrollElement={timelineEl} zoom={tickZoom} scale={scale} guides={guides} />
        )}
      </div>
    </div>
  );
}
