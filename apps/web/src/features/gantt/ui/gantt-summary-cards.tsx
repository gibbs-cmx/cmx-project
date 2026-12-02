"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useMemo, useState } from "react";

import { todayKst } from "@/shared/lib/date";
import { cn } from "@/shared/lib/utils";

import { formatShortDate } from "../model/cell-input";
import { dDayLabel, shortGroupName } from "../model/milestones";
import { lateInfo } from "../model/lateness";
import { planSummary } from "../model/plan-summary";
import { useGanttEditor } from "../model/store";
import { TASK_TYPE_LABEL, type TaskType } from "../model/task-kind";
import { unscheduledInfo } from "../model/unscheduled";

/**
 * 요약 카드 4개 (간트 재디자인, 지시서 5장) — ① 프로젝트 기간 ② 다음 마일스톤(앰버) ③ 이번 주 진행 중 ④ 확인 필요.
 * 값은 model/plan-summary.ts. 세로 자리를 먹으므로 접을 수 있고, 접힘은 이 브라우저에 기억한다(접으면 한 줄 요약).
 */

const COLLAPSE_KEY = "cmx-gantt-summary-collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

/** "26.10.01" */
const short = (date: string) => formatShortDate(date).text;
/** "27.03.02 화" */
const withDay = (date: string) => {
  const f = formatShortDate(date);
  return `${f.text} ${f.weekday}`;
};

function Card({
  label,
  children,
  sub,
  tone = "plain",
}: {
  label: string;
  children: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "plain" | "amber";
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-0.5 rounded-xl px-3.5 py-2.5",
        tone === "amber"
          ? "bg-gantt-ms-row shadow-[inset_0_0_0_1px_var(--color-gantt-ms-ts-chip)]"
          : "bg-gantt-surface shadow-[0_0_0_1px_var(--color-gantt-border),0_1px_2px_rgba(16,24,40,0.04)]",
      )}
    >
      <h2
        className={cn(
          "m-0 text-[12px] font-medium",
          tone === "amber" ? "text-gantt-ms-ts-text" : "text-gantt-text-muted",
        )}
      >
        {label}
      </h2>
      <div className="flex min-w-0 items-baseline gap-2 text-gantt-text">{children}</div>
      {sub && <p className="m-0 truncate text-[12px] text-gantt-text-sub">{sub}</p>}
    </section>
  );
}

export function GanttSummaryCards() {
  const view = useGanttEditor((s) => s.view);
  const plan = useGanttEditor((s) => s.plan);
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const today = todayKst();
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v);
    try {
      localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0");
    } catch {
      // 저장 못 해도 이번 화면에서는 그대로
    }
  };

  const s = useMemo(() => {
    if (!view || !plan) return null;
    const state = view.computed.state;
    const open = unscheduledInfo(state, view.rows).leaves;
    return {
      ...planSummary({
        tasks: state.tasks,
        rows: view.rows,
        planStartDate: state.startDate,
        today,
        unscheduled: open,
      }),
      // 지연 (P1-4) — 종료일이 지났는데 진척 < 100 인 리프
      late: lateInfo(state, view.rows, open, today).finish.size,
    };
  }, [view, plan, today]);
  if (!s) return null;

  const next = s.next;
  const nextTitle = next
    ? next.names.length === 1
      ? `${next.names[0]!.name}${next.names[0]!.count > 1 ? ` ×${next.names[0]!.count}` : ""}`
      : `${next.names[0]!.name} 외 ${next.items.length - next.names[0]!.count}개`
    : "";
  const weekText = s.thisWeek.byType
    // 구분 값이 있으면 그 글자, 없으면 이름 추측 종류 이름 (2026-12-01)
    .map(
      (t) =>
        `${t.label ?? (t.type in TASK_TYPE_LABEL ? TASK_TYPE_LABEL[t.type as TaskType] : t.type)} ${t.count}`,
    )
    .join(" · ");

  if (collapsed)
    return (
      <div className="flex h-8 min-w-0 items-center gap-3 rounded-lg bg-gantt-surface px-3 text-[12px] whitespace-nowrap text-gantt-text-sub shadow-[0_0_0_1px_var(--color-gantt-border)]">
        <span className="min-w-0 truncate">
          기간{" "}
          <b className="num font-semibold text-gantt-text">
            {short(s.period.start)} → {short(s.period.end)}
          </b>
          {next && (
            <>
              {" "}
              · 다음 마일스톤{" "}
              <b className="num font-semibold text-gantt-ms-ts-text">{dDayLabel(next.dDay)}</b>
            </>
          )}{" "}
          · 이번 주 진행 <b className="num font-semibold text-gantt-text">{s.thisWeek.count}</b>
          {s.needsProgress > 0 && (
            <>
              {" "}
              · 진척 미입력 <b className="num font-semibold text-warn-fg">{s.needsProgress}건</b>
            </>
          )}
          {s.late > 0 && (
            <>
              {" "}
              · 지연 <b className="num font-semibold text-warn-fg">{s.late}건</b>
            </>
          )}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          className="flex h-6 items-center gap-1 rounded-md px-1.5 text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
        >
          요약 펴기 <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    );

  return (
    <div className="relative">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2.5 pr-9">
        <Card
          label="프로젝트 기간"
          sub={`${s.period.days}일 · 작업 ${s.period.tasks}개 · 완료 ${s.period.done}`}
        >
          <span className="num text-[16px] font-semibold">
            {short(s.period.start)} → {short(s.period.end)}
          </span>
        </Card>
        <Card
          label="다음 마일스톤"
          tone="amber"
          sub={
            next
              ? `${withDay(next.date)}${next.groups.length > 0 ? ` · ${next.groups.map(shortGroupName).join(" · ")}` : ""}`
              : undefined
          }
        >
          {next ? (
            <>
              <span className="num text-[18px] font-bold text-gantt-ms-ts-text">
                {dDayLabel(next.dDay)}
              </span>
              <span className="min-w-0 truncate text-[13px] font-semibold" title={nextTitle}>
                {nextTitle}
              </span>
            </>
          ) : (
            <span className="text-[13px] text-gantt-text-sub">남은 마일스톤이 없어요</span>
          )}
        </Card>
        <Card label="이번 주 진행 중" sub={weekText || "이번 주에 걸친 작업이 없어요"}>
          <span className="num text-[16px] font-semibold">{s.thisWeek.count}</span>
          <span className="text-[13px] text-gantt-text-sub">개 작업</span>
        </Card>
        <Card
          label="확인 필요"
          sub={
            s.late > 0
              ? "지연 = 종료일이 지났는데 100%가 아님"
              : s.needsProgress > 0
                ? "진척 미입력 = 시작일이 지났지만 진척 0%"
                : "시작한 작업은 모두 진척이 있어요"
          }
        >
          <span className="text-[13px] text-gantt-text-sub">진척 미입력</span>
          <span
            className={cn("num text-[16px] font-semibold", s.needsProgress > 0 && "text-warn-fg")}
          >
            {s.needsProgress}건
          </span>
          <span className="text-[13px] text-gantt-text-sub">· 지연</span>
          <span className={cn("num text-[16px] font-semibold", s.late > 0 && "text-warn-fg")}>
            {s.late}건
          </span>
        </Card>
      </div>
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        aria-expanded={true}
        aria-label="요약 접기"
        title="요약 접기"
        className="absolute top-0 right-0 flex size-7 items-center justify-center rounded-md text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
      >
        <ChevronUp aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
