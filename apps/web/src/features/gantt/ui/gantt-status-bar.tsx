"use client";

import { useMemo } from "react";

import { todayKst } from "@/shared/lib/date";

import { formatShortDate } from "../model/cell-input";
import { lateInfo } from "../model/lateness";
import { selectedTaskIds, useGanttEditor } from "../model/store";
import { unscheduledInfo } from "../model/unscheduled";

/**
 * 상태바 (간트 재디자인, 지시서 6장) — 왼쪽: 작업 수(리프) · 완료(100%) · 끝나는 날 · 고른 행.
 * 오른쪽: 단축키 힌트 Tab · Enter · M · ? (열람 전용은 Tab · Ctrl+C · ?).
 * 지연 수(P1-4 — 종료일이 지났는데 100% 가 아닌 리프)는 완료 뒤에.
 */

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="num inline-flex h-[18px] items-center rounded-[5px] bg-white px-[5px] text-[11px] font-medium text-gantt-text-sub shadow-[inset_0_0_0_1px_var(--color-gantt-border),0_1px_0_var(--color-gantt-border)]">
      {children}
    </kbd>
  );
}

export function GanttStatusBar() {
  const view = useGanttEditor((s) => s.view);
  const canEdit = useGanttEditor((s) => s.canEdit);
  // 고른 행 — "3행 선택 (11–13)" (이어진 행이면 범위)
  const pickedText = useGanttEditor((s) => {
    if (!s.rowSelect && !s.rangeAnchor) return "";
    const ids = selectedTaskIds(s);
    if (ids.length < 2) return "";
    const rowOf = new Map(s.view?.rows.map((r) => [r.taskId, r.row]));
    const nums = ids.map((id) => rowOf.get(id) ?? 0).sort((a, b) => a - b);
    const contiguous = nums.every((n, i) => i === 0 || n === nums[i - 1]! + 1);
    return `${ids.length}행 선택${contiguous ? ` (${nums[0]}–${nums[nums.length - 1]})` : ""}`;
  });

  const summary = useMemo(() => {
    if (!view) return null;
    const byId = new Map(view.computed.state.tasks.map((t) => [t.id, t]));
    let tasks = 0;
    let done = 0;
    let end: string | null = null;
    for (const r of view.rows) {
      const t = byId.get(r.taskId);
      if (!t) continue;
      if (end === null || t.endDate > end) end = t.endDate;
      if (r.isSummary) continue;
      tasks++;
      if (t.progress === 100) done++;
    }
    const open = unscheduledInfo(view.computed.state, view.rows).leaves;
    const late = lateInfo(view.computed.state, view.rows, open, todayKst()).finish.size;
    return { tasks, done, end, late };
  }, [view]);

  return (
    <div className="flex h-[30px] flex-none items-center gap-3.5 overflow-hidden border-t border-gantt-border bg-gantt-group-row px-3 text-[12px] whitespace-nowrap text-gantt-text-muted">
      {summary && (
        <span>
          작업 <b className="num font-semibold text-gantt-text-sub">{summary.tasks}</b> · 완료{" "}
          <b className="num font-semibold text-gantt-text-sub">{summary.done}</b>
          {summary.late > 0 && (
            <>
              {" "}
              · <span className="text-warn-fg">지연</span>{" "}
              <b className="num font-semibold text-warn-fg">{summary.late}</b>
            </>
          )}
          {summary.end && (
            <>
              {" "}
              · 끝나는 날{" "}
              <b className="num font-semibold text-gantt-text-sub">
                {formatShortDate(summary.end).text} {formatShortDate(summary.end).weekday}
              </b>
            </>
          )}
        </span>
      )}
      {pickedText && (
        <span aria-live="polite" className="text-info-fg">
          {pickedText}
        </span>
      )}
      <span className="flex-1" />
      <span className="flex items-center gap-1 max-lg:hidden">
        <Kbd>Ctrl</Kbd>
        <Kbd>F</Kbd> 찾기
      </span>
      <span className="flex items-center gap-1 max-lg:hidden">
        <Kbd>Tab</Kbd> 옆 칸
      </span>
      {canEdit ? (
        <>
          <span className="flex items-center gap-1 max-lg:hidden">
            <Kbd>Enter</Kbd> 아래 새 작업
          </span>
          <span className="flex items-center gap-1 max-lg:hidden">
            <Kbd>M</Kbd> 마일스톤으로
          </span>
        </>
      ) : (
        <span className="flex items-center gap-1 max-lg:hidden">
          <Kbd>Ctrl</Kbd>
          <Kbd>C</Kbd> 복사
        </span>
      )}
      <span className="flex items-center gap-1">
        <Kbd>?</Kbd> 단축키 전체
      </span>
    </div>
  );
}
