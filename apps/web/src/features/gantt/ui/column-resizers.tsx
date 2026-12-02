"use client";

import { useState } from "react";

import { cn } from "@/shared/lib/utils";

import { clampColumnWidth, columnVar, fitColumnWidth } from "../model/column-widths";
import type { ColumnKey } from "../model/keymap";
import { useGanttEditor } from "../model/store";

/** 내용 맞춤 때 칸 오른쪽 여백 */
const FIT_PADDING = 10;

/** 칸 안 내용의 오른쪽 끝까지 폭 — 글자가 말줄임으로 잘려 있어도 배치된 글자 폭으로 잰다 */
function contentWidth(cell: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(cell);
  const right = range.getBoundingClientRect().right;
  range.detach();
  return Math.max(0, right - cell.getBoundingClientRect().left);
}

/**
 * 머리글 칸 오른쪽 경계 손잡이 — 끌면 열 너비, 두 번 누르면 보이는 내용에 맞춘다 (2026-12-01).
 * 끄는 동안에는 표 바깥 상자의 CSS 변수 하나만 바꾸고(행을 다시 그리지 않는다), 놓을 때 스토어에 저장한다.
 * 열람 전용에서도 된다 — 데이터를 바꾸지 않는다
 */
export function ColumnResizeHandle({
  col,
  label,
  last = false,
}: {
  col: ColumnKey;
  label: string;
  /** 맨 끝 열 — 손잡이가 표 밖으로 나가 가로 스크롤이 생기지 않게 안쪽에 둔다 */
  last?: boolean;
}) {
  const [guide, setGuide] = useState<{ x: number; top: number; height: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const header = handle.parentElement;
    const grid = handle.closest<HTMLElement>("[data-gantt-grid]");
    if (!header || !grid) return;
    // 안내선 높이 = 표의 스크롤 상자 (가로 스크롤이 걸린 가장 가까운 조상)
    let scroller: HTMLElement = grid;
    for (let el = grid.parentElement; el; el = el.parentElement)
      if (getComputedStyle(el).overflowX !== "visible") {
        scroller = el;
        break;
      }
    const box = scroller.getBoundingClientRect();
    const startX = e.clientX;
    const startW = header.getBoundingClientRect().width;
    const left = header.getBoundingClientRect().left;
    let width = startW;
    handle.setPointerCapture(e.pointerId);
    setGuide({ x: left + startW, top: box.top, height: box.height });
    const onMove = (ev: PointerEvent) => {
      width = clampColumnWidth(col, startW + ev.clientX - startX);
      grid.style.setProperty(columnVar(col), `${width}px`);
      setGuide({ x: left + width, top: box.top, height: box.height });
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      setGuide(null);
      // 변수는 그대로 둔다 — 스토어 값이 같은 값으로 다시 그린다
      if (width !== startW) useGanttEditor.getState().setColWidth(col, width);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const grid = e.currentTarget.closest<HTMLElement>("[data-gantt-grid]");
    const header = e.currentTarget.parentElement;
    if (!grid || !header) return;
    const cells = grid.querySelectorAll<HTMLElement>(`[role=gridcell][data-col="${col}"]`);
    const widths = [...cells].map(contentWidth);
    widths.push(contentWidth(header) - e.currentTarget.getBoundingClientRect().width / 2);
    useGanttEditor.getState().setColWidth(col, fitColumnWidth(col, widths, FIT_PADDING));
  };

  return (
    <>
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={`${label} 열 너비 — 끌어서 조절, 두 번 누르면 내용에 맞춤`}
        data-col-resize={col}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
        onMouseDown={(e) => e.stopPropagation()}
        className={cn(
          "absolute top-0 z-10 h-full w-[8px] cursor-col-resize after:absolute after:inset-y-2 after:w-px after:bg-transparent hover:after:bg-cobalt",
          last ? "right-0 after:right-0" : "-right-[4px] after:left-[3.5px]",
        )}
      />
      {guide && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-50 w-px bg-cobalt"
          style={{ left: guide.x, top: guide.top, height: guide.height }}
        />
      )}
    </>
  );
}
