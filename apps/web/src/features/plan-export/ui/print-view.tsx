"use client";

import { ArrowLeft, Printer } from "lucide-react";
import { useEffect, useMemo } from "react";

import { useGanttPlan } from "@/shared/api/queries";
import type { GanttPlanDocument } from "@/shared/api/types";
import { todayKst } from "@/shared/lib/date";
import { Button } from "@/shared/ui/button";

import {
  buildPrintRows,
  dayNumber,
  nextDay,
  printAxis,
  printSummary,
  printX,
  shortDate,
  tickLabelEvery,
  type PrintAxis,
  type PrintRow,
} from "../model/print-layout";

/**
 * 인쇄용 보기 — A3 가로 한 장 폭(용지 420mm − 여백 10mm×2 = 400mm ≈ 1512px)에 표 + 간트 정적 SVG.
 * 표 머리(열 이름 + 시간축)는 <thead> 라 쪽이 넘어가면 브라우저가 쪽마다 다시 찍는다.
 * 편집 화면 컴포넌트를 쓰지 않고 순수 계산(print-layout.ts)만 쓴다 — 가볍게.
 */

/** 표 열 폭(px) — 합 + 간트 폭 = 페이지 폭 */
const COLS = [
  { key: "row", label: "줄", width: 30, align: "right" },
  { key: "wbs", label: "WBS", width: 46, align: "left" },
  { key: "name", label: "작업 이름", width: 280, align: "left" },
  { key: "duration", label: "기간", width: 44, align: "right" },
  { key: "start", label: "시작", width: 62, align: "left" },
  { key: "end", label: "종료", width: 62, align: "left" },
  { key: "pred", label: "선행", width: 60, align: "left" },
  { key: "owner", label: "담당", width: 72, align: "left" },
  { key: "progress", label: "진척", width: 44, align: "right" },
] as const;
const PAGE_W = 1508;
const TABLE_W = COLS.reduce((s, c) => s + c.width, 0);
const CHART_W = PAGE_W - TABLE_W;
const ROW_H = 20;
const AXIS_H = 34;

const C = {
  ink: "#1a1d23",
  sub: "#4b5160",
  muted: "#6b7280",
  line: "#e6e8ec",
  lineSoft: "#eef0f3",
  track: "#f1f2f5",
  cobalt: "#4263eb",
  barBg: "#d7e0fd",
  bad: "#e0532f",
  badFg: "#a3311a",
};

const PRINT_CSS = `
@page { size: A3 landscape; margin: 10mm; }
@media print {
  html, body { background: #fff !important; }
  .print-page { margin: 0 !important; box-shadow: none !important; }
}
.print-page, .print-page * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.print-table thead { display: table-header-group; }
.print-table tr { break-inside: avoid; page-break-inside: avoid; }
`;

function AxisHeader({ axis }: { axis: PrintAxis }) {
  const x = (d: string) => printX(axis, d, CHART_W);
  // 눈금 사이가 좁으면(글자 "12/14" 가 겹치면) 눈금 글자는 건너뛰며 적는다
  const labelEvery = tickLabelEvery(CHART_W / Math.max(1, axis.ticks.length));
  return (
    <svg width={CHART_W} height={AXIS_H} aria-hidden className="block">
      {axis.months.map((m) => (
        <g key={m.from}>
          <line x1={x(m.from)} x2={x(m.from)} y1={0} y2={AXIS_H} stroke={C.line} />
          <text x={x(m.from) + 4} y={12} fontSize={10} fontWeight={600} fill={C.ink}>
            {x(m.to) - x(m.from) > 34 ? m.label : ""}
          </text>
        </g>
      ))}
      <line x1={0} x2={CHART_W} y1={16} y2={16} stroke={C.line} />
      {axis.ticks.map((t, i) => (
        <g key={t.date}>
          <line x1={x(t.date)} x2={x(t.date)} y1={16} y2={AXIS_H} stroke={C.line} />
          {i % labelEvery === 0 && (
            <text x={x(t.date) + 3} y={29} fontSize={9} fill={C.muted} className="num">
              {t.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

function RowChart({ row, axis, today }: { row: PrintRow; axis: PrintAxis; today: string | null }) {
  const x = (d: string) => printX(axis, d, CHART_W);
  const x0 = x(row.start);
  const x1 = Math.max(x(nextDay(row.end)), x0 + 2);
  const mid = ROW_H / 2;
  return (
    <svg width={CHART_W} height={ROW_H} aria-hidden className="block">
      {axis.ticks.map((t) => (
        <line key={t.date} x1={x(t.date)} x2={x(t.date)} y1={0} y2={ROW_H} stroke={C.lineSoft} />
      ))}
      {row.kind === "task" && (
        <>
          <rect x={x0} y={mid - 5} width={x1 - x0} height={10} rx={2} fill={C.barBg} />
          <rect
            x={x0}
            y={mid - 5}
            width={((x1 - x0) * row.progress) / 100}
            height={10}
            rx={2}
            fill={C.cobalt}
          />
        </>
      )}
      {row.kind === "summary" && (
        <>
          <rect x={x0} y={mid - 3} width={x1 - x0} height={5} fill={C.ink} />
          <path d={`M${x0} ${mid + 2} l0 4 l4 -4 z`} fill={C.ink} />
          <path d={`M${x1} ${mid + 2} l0 4 l-4 -4 z`} fill={C.ink} />
        </>
      )}
      {row.kind === "milestone" && (
        <rect
          x={-4}
          y={-4}
          width={8}
          height={8}
          fill={C.ink}
          transform={`translate(${(x0 + x(nextDay(row.start))) / 2} ${mid}) rotate(45)`}
        />
      )}
      {today && (
        <line x1={x(today)} x2={x(today)} y1={0} y2={ROW_H} stroke={C.bad} strokeWidth={1.5} />
      )}
    </svg>
  );
}

function cellText(row: PrintRow, key: (typeof COLS)[number]["key"]): string {
  switch (key) {
    case "row":
      return String(row.row);
    case "wbs":
      return row.wbs;
    case "name":
      return row.name;
    case "duration":
      return `${row.duration}일`;
    case "start":
      return shortDate(row.start);
    case "end":
      return row.kind === "milestone" ? "" : shortDate(row.end);
    case "pred":
      return row.predecessors;
    case "owner":
      return row.owner;
    case "progress":
      return `${row.progress}%`;
  }
}

function PrintDocument({ doc }: { doc: GanttPlanDocument }) {
  const rows = useMemo(() => buildPrintRows(doc.tasks, doc.dependencies), [doc]);
  const summary = useMemo(() => printSummary(doc.tasks), [doc]);
  const today = todayKst();
  const axis = useMemo(
    () => (summary.start && summary.end ? printAxis(summary.start, summary.end) : null),
    [summary],
  );
  const todayIn =
    axis && dayNumber(today) >= dayNumber(axis.from) && dayNumber(today) < dayNumber(axis.to)
      ? today
      : null;
  const facts: [string, string][] = [
    [
      "기간",
      summary.start && summary.end
        ? `${shortDate(summary.start)} – ${shortDate(summary.end)}`
        : "—",
    ],
    ["진척", summary.progress === null ? "—" : `${summary.progress}%`],
    ["작업", `${summary.taskCount}개`],
    ["소유자", doc.plan.ownerName || "—"],
    ["인쇄한 날", shortDate(today)],
  ];

  return (
    <div className="print-sheet mx-auto my-6 w-fit rounded-xl bg-white p-8 shadow-[0_0_0_1px_var(--color-line)] print:m-0 print:rounded-none print:p-0 print:shadow-none">
      <div className="print-page" style={{ width: PAGE_W }}>
        <header className="mb-3 flex items-end justify-between gap-6 border-b-2 border-ink pb-2">
          <h1 className="m-0 text-[20px] leading-tight font-bold tracking-[-0.02em] text-ink">
            {doc.plan.name}
          </h1>
          <dl className="m-0 flex shrink-0 gap-5 text-[11px]">
            {facts.map(([k, v]) => (
              <div key={k} className="flex gap-1.5">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="num m-0 font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </header>
        {rows.length === 0 || !axis ? (
          <p className="m-0 py-10 text-center text-sub">작업이 없는 일정이에요.</p>
        ) : (
          <table
            className="print-table border-collapse text-[10.5px] text-ink"
            style={{ tableLayout: "fixed", width: PAGE_W }}
          >
            <colgroup>
              {COLS.map((c) => (
                <col key={c.key} style={{ width: c.width }} />
              ))}
              <col style={{ width: CHART_W }} />
            </colgroup>
            <thead>
              <tr style={{ height: AXIS_H }} className="border-b border-line">
                {COLS.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className="px-1 pb-1 align-bottom text-[10px] font-semibold text-sub"
                    style={{ textAlign: c.align }}
                  >
                    {c.label}
                  </th>
                ))}
                <th scope="col" className="p-0 align-bottom">
                  <span className="sr-only">
                    일정 막대 ({axis.unit === "week" ? "주" : "월"} 단위)
                  </span>
                  <AxisHeader axis={axis} />
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.taskId}
                  style={{
                    height: ROW_H,
                    background: r.kind === "summary" && r.depth === 0 ? C.track : undefined,
                  }}
                  className="border-b border-line-soft"
                >
                  {COLS.map((c) => {
                    const text = cellText(r, c.key);
                    return (
                      <td
                        key={c.key}
                        className={
                          c.key === "name"
                            ? "overflow-hidden px-1 text-ellipsis whitespace-nowrap"
                            : "num overflow-hidden px-1 text-ellipsis whitespace-nowrap text-ink-soft"
                        }
                        style={{
                          textAlign: c.align,
                          paddingLeft: c.key === "name" ? 4 + r.depth * 12 : undefined,
                          fontWeight: c.key === "name" && r.kind !== "task" ? 600 : undefined,
                          color: c.key === "row" || c.key === "wbs" ? C.muted : undefined,
                        }}
                        title={
                          c.key === "name" || c.key === "pred" || c.key === "owner"
                            ? text
                            : undefined
                        }
                      >
                        {c.key === "name" && r.kind === "milestone" ? `◆ ${text}` : text}
                      </td>
                    );
                  })}
                  <td className="p-0">
                    <RowChart row={r} axis={axis} today={todayIn} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="m-0 mt-2 text-[9.5px] text-muted-foreground">
          막대: 파랑 = 진척, 연한 파랑 = 남은 기간 · 검은 막대 = 묶음(요약) · ◆ = 마일스톤
          {todayIn ? " · 빨간 선 = 오늘" : ""} · 선행 = 줄 번호 (SS = 시작-시작, +n = 지연 근무일)
        </p>
      </div>
    </div>
  );
}

/** /plans/print?id= — 화면 위 도구 막대는 인쇄에 나오지 않는다 */
export function PrintView({ planId }: { planId: number }) {
  const plan = useGanttPlan(planId);
  const name = plan.data?.plan.name;

  useEffect(() => {
    // PDF 로 저장할 때 기본 파일 이름이 된다
    if (name) document.title = `${name} — 일정표`;
  }, [name]);

  return (
    <div className="min-h-dvh bg-paper print:bg-white">
      <style>{PRINT_CSS}</style>
      <div className="sticky top-0 z-10 border-b border-line bg-white print:hidden">
        <div
          className="mx-auto flex flex-wrap items-center gap-3 px-5 py-2.5"
          style={{ maxWidth: PAGE_W + 40 }}
        >
          <a
            href="/plans/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-sub no-underline hover:text-ink"
          >
            <ArrowLeft className="size-4" strokeWidth={2} /> 목록
          </a>
          <p className="m-0 flex-1 text-[13px] text-muted-foreground">
            인쇄 대화상자에서 ‘대상: PDF로 저장’, 용지 <b className="text-ink-soft">A3 · 가로</b>를
            고르세요.
          </p>
          <Button size="sm" onClick={() => window.print()} disabled={!plan.data}>
            <Printer strokeWidth={2} /> 인쇄 / PDF 저장
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto px-5 print:overflow-visible print:p-0">
        {plan.isLoading ? (
          <p className="m-0 py-16 text-center text-sub">불러오는 중…</p>
        ) : plan.error ? (
          <p role="alert" className="m-0 py-16 text-center text-bad-fg">
            {plan.error.message}
          </p>
        ) : plan.data ? (
          <PrintDocument doc={plan.data} />
        ) : null}
      </div>
    </div>
  );
}
