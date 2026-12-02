"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { todayKst } from "@/shared/lib/date";
import { cn } from "@/shared/lib/utils";

import { parseDateInput } from "../model/cell-input";
import { addDays, addMonths, monthGrid, monthOf } from "../model/date-picker";
import { useGanttEditor } from "../model/store";
import { focusGridCell } from "./gantt-menu";

/**
 * 날짜 칸 달력 (UX 개선 2차 P0-7) — 시작 · 종료 칸을 고치는 동안 칸 아래에 뜬다. 글자 입력은 그대로 칸이 받는다.
 * 쉬는 날(주말 · 공휴일)은 흐리게, 공휴일은 점, 오늘은 테두리, 칸 값(친 글자를 읽은 날짜)은 채움.
 * 키보드: 칸에서 Alt+↓ = 달력으로 → ←↑→↓ 날 · 주, PageUp/PageDown 달, Home/End 주의 처음 · 끝, Enter 고르기, Esc = 칸으로.
 * 마우스 누름은 칸의 초점을 빼앗지 않는다 (onMouseDown 기본 동작 막음)
 */

const WEEK = ["월", "화", "수", "목", "금", "토", "일"];
const POPUP_W = 262;
const POPUP_H = 356;

export function DatePicker() {
  const editing = useGanttEditor((s) => s.editing);
  if (!editing || (editing.col !== "start" && editing.col !== "end")) return null;
  return <DatePickerPopup key={`${editing.key}:${editing.col}`} />;
}

function DatePickerPopup() {
  const editing = useGanttEditor((s) => s.editing)!;
  const task = useGanttEditor((s) => s.taskById.get(editing.key));
  const view = useGanttEditor((s) => s.view);
  const holidayNames = useGanttEditor((s) => s.holidayNames);
  const pickerFocus = useGanttEditor((s) => s.pickerFocus);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [nav, setNav] = useState<{ base: string; month: string } | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  // 칸 위치 — 스크롤 · 창 크기가 바뀌면 다시 읽는다 (이벤트에서 다시 그리기만 요청)
  const [, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, true);
    return () => {
      window.removeEventListener("resize", again);
      window.removeEventListener("scroll", again, true);
    };
  }, []);

  // Alt+↓ — 달력의 고를 날짜 단추로 초점 (이 칸에 온 요청만, 받으면 지운다)
  const myKey = `${editing.key}:${editing.col}`;
  useEffect(() => {
    if (pickerFocus !== myKey) return;
    useGanttEditor.getState().clearPickerFocus();
    rootRef.current?.querySelector<HTMLButtonElement>("[data-day][tabindex='0']")?.focus();
  }, [pickerFocus, myKey]);
  // 키보드로 날을 옮기면 그 단추로 초점 (달력 안에 초점이 있을 때만)
  useEffect(() => {
    const root = rootRef.current;
    if (!focusDay || !root || !root.contains(document.activeElement)) return;
    root.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay]);

  if (!task || !view) return null;
  const isStart = editing.col === "start";
  const state = view.computed.state;
  const current = isStart ? task.startDate : task.endDate;
  const typed = parseDateInput(editing.value, {
    planStartDate: state.startDate,
    holidays: state.holidays,
    current,
  });
  const picked = typed.ok ? typed.value : current;
  const today = todayKst();
  const base = picked;
  const monthDate = nav && nav.base === base ? nav.month : base;
  const { year, month } = monthOf(monthDate);
  const cells = monthGrid(year, month, holidayNames);
  const cursor = focusDay && cells.some((c) => c.date === focusDay) ? focusDay : picked;

  const cell = document.querySelector<HTMLElement>(
    "[data-gantt-grid] [role=gridcell][aria-selected=true]",
  );
  if (!cell) return null;
  const rect = cell.getBoundingClientRect();
  const below = rect.bottom + 4 + POPUP_H <= window.innerHeight;
  const top = below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - POPUP_H);
  const left = Math.min(rect.left, window.innerWidth - POPUP_W - 8);

  const showMonth = (date: string) => setNav({ base, month: date });
  const pick = (date: string) => {
    const s = useGanttEditor.getState();
    s.setEditValue(date);
    s.commitEdit("none");
    focusGridCell();
  };
  const toAuto = () => {
    const s = useGanttEditor.getState();
    s.cancelEdit();
    s.resetToAuto([task.id]);
    focusGridCell();
  };
  const moveFocus = (date: string) => {
    setFocusDay(date);
    if (monthOf(date).month !== month || monthOf(date).year !== year) showMonth(date);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const day = e.target instanceof HTMLElement ? e.target.dataset.day : undefined;
    if (e.key === "Escape") {
      // 달력만 닫고 칸으로 — 고치던 글자는 그대로 (한 번 더 Esc = 편집 취소)
      e.preventDefault();
      e.stopPropagation();
      focusGridCell();
      return;
    }
    if (!day) return;
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    let next: string | null = null;
    if (e.key in step) next = addDays(day, step[e.key]!);
    else if (e.key === "PageUp") next = addMonths(day, -1);
    else if (e.key === "PageDown") next = addMonths(day, 1);
    else if (e.key === "Home") next = addDays(day, -cells.findIndex((c) => c.date === day) % 7);
    else if (e.key === "End") next = addDays(day, 6 - (cells.findIndex((c) => c.date === day) % 7));
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(day);
      return;
    }
    if (next) {
      e.preventDefault();
      moveFocus(next);
    }
  };

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label={isStart ? "시작일 고르기" : "종료일 고르기"}
      data-gantt-popup
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // 달력에서 그리드 · 달력 밖으로 초점이 나가면 칸 편집을 확정 (그리드 칸의 blur 와 같다)
        const next = e.relatedTarget;
        if (next instanceof Element && next.closest("[data-gantt-grid],[data-gantt-popup]")) return;
        if (useGanttEditor.getState().editing) useGanttEditor.getState().commitEdit("none");
      }}
      className="fixed z-50 rounded-xl bg-white p-3 text-[13px] shadow-[0_0_0_1px_var(--color-line-soft),0_10px_28px_rgba(16,24,40,0.14)]"
      style={{ top, left, width: POPUP_W }}
    >
      <div className="mb-1.5 flex items-center justify-between">
        <span className="font-semibold" aria-live="polite">
          {year}년 {month}월
        </span>
        <span className="flex gap-1">
          <button
            type="button"
            aria-label="앞 달"
            onClick={() => showMonth(addMonths(monthDate, -1))}
            className="flex size-7 items-center justify-center rounded-md text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label="다음 달"
            onClick={() => showMonth(addMonths(monthDate, 1))}
            className="flex size-7 items-center justify-center rounded-md text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
          >
            <ChevronRight className="size-4" />
          </button>
        </span>
      </div>
      <div className="num grid grid-cols-7 text-center text-[12px]">
        {WEEK.map((w) => (
          <span
            key={w}
            aria-hidden="true"
            className="flex h-6 items-center justify-center font-sans text-[11px] font-semibold text-muted-foreground"
          >
            {w}
          </span>
        ))}
        {cells.map((c) => {
          const isPicked = c.date === picked;
          return (
            <button
              key={c.date}
              type="button"
              data-day={c.date}
              tabIndex={c.date === cursor ? 0 : -1}
              aria-pressed={isPicked}
              aria-current={c.date === today ? "date" : undefined}
              aria-label={`${c.date}${c.holiday ? ` ${c.holiday}` : c.off ? " 쉬는 날" : ""}`}
              title={c.holiday ?? undefined}
              onClick={() => pick(c.date)}
              className={cn(
                "relative flex h-[30px] items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-cobalt",
                c.off && "rounded-none bg-paper-soft text-faint",
                !c.inMonth && "text-faint/60",
                c.date === today && !isPicked && "shadow-[inset_0_0_0_1.5px_var(--color-bad)]",
                isPicked ? "rounded-lg bg-cobalt font-semibold text-white" : "hover:bg-track",
              )}
            >
              {c.day}
              {c.holiday && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute bottom-[3px] size-1 rounded-full",
                    isPicked ? "bg-white" : "bg-bad",
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          onClick={() => pick(today)}
          className="h-7 rounded-lg px-2.5 text-[12px] shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
        >
          오늘
        </button>
        <button
          type="button"
          onClick={() => pick(state.startDate)}
          className="h-7 rounded-lg px-2.5 text-[12px] shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
        >
          일정 시작일
        </button>
        {isStart && task.mode === "manual" && (
          <button
            type="button"
            onClick={toAuto}
            className="ml-auto h-7 rounded-lg px-2 text-[12px] font-medium text-link outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
          >
            자동으로
          </button>
        )}
      </div>
      <p className="m-0 mt-2 text-[11.5px] leading-normal text-muted-foreground">
        글자로도 됩니다 — <span className="num">12/7 · 1207 · +3</span>(근무일 3일 뒤)
        <br />
        {isStart ? (
          <>
            날짜를 정하면 <b className="text-ink-soft">수동 일정</b>이 됩니다.
            {task.mode === "manual" && " [자동으로] = 선행 작업에 맞춰 다시 계산."}
          </>
        ) : (
          <>
            종료일을 정하면 <b className="text-ink-soft">기간</b>이 바뀝니다.
          </>
        )}
      </p>
    </div>,
    document.body,
  );
}
