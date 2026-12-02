/**
 * Excel 내보내기 — 일정 문서 → 시트 모델(칸 값 · 서식 · 열 너비 · 고정 행/열). 순수 함수 (DOM · 파일 쓰기 없음).
 *
 * 다시 [엑셀에서 가져오기](features/plan-import)로 올리면 같은 일정이 만들어지게(왕복) 칸을 고른다:
 * - 머리글은 가져오기의 열 자동 연결 규칙에 맞는 이름 (작업 이름 열은 "작업명" — "작업 이름"은 규칙에 없다)
 * - 구조는 WBS 번호의 점 개수로 읽힌다. 작업명 칸은 글자 그대로, 들여쓰기는 서식(indent)으로만
 * - 선행 칸은 **선행 작업의 WBS 번호** — 가져오기가 선행을 WBS ID 로 찾기 때문 (편집 화면의 줄 번호로 적으면 왕복이 깨진다).
 *   FS · lag 0 이 아니면 MS Project 표기(1.2SS+2, 1.3FS-1) — 가져오기가 유형 · lag 까지 읽는다(parsePredecessorRefs)
 * - 마일스톤은 시작만 적고 종료를 비우고 기간 0 (가져오기는 종료가 없으면 기간 열을 쓴다)
 * - 하루짜리 작업도 이름 · 구분이 마일스톤처럼 보이면(… Ready · 착수 등, 가져오기의 looksLikeMilestone) 종료를 비운다 —
 *   시작 = 종료로 적으면 가져오기가 기간 0 마일스톤으로 바꾼다. 기간 열(1)로 돌아온다
 * - 진척은 0~1 비율 + "0%" 서식 (가져오기가 비율 열로 읽는다)
 * 날짜 칸은 UTC 자정 Date — 엑셀이 날짜로 읽고, 읽기 라이브러리도 UTC 자정 Date 로 돌려준다.
 */
import { type GanttDependency, type GanttTask, taskRows } from "@plan/gantt";
import type { CellObject } from "write-excel-file/browser";

import { looksLikeMilestone } from "@/features/plan-import/model/interpret";

export interface ExcelPlanInput {
  planName: string;
  /** 일정 시작일 "YYYY-MM-DD" */
  startDate: string;
  tasks: readonly GanttTask[];
  dependencies: readonly GanttDependency[];
  /** 공휴일 "YYYY-MM-DD" (지금은 표시에 쓰지 않는다 — 계산값을 그대로 적는다) */
  holidays: readonly string[];
}

/** 칸 하나 — 빈 칸은 null */
export type XlsxCell = CellObject | null;

export interface ExcelSheetModel {
  /** 행 × 칸 (0 = 제목 줄, headerRowIndex = 머리글 줄, 그 아래 작업) */
  data: XlsxCell[][];
  headerRowIndex: number;
  columns: { width: number }[];
  stickyRowsCount: number;
  stickyColumnsCount: number;
  /** 간트 칸의 주 (월요일 "YYYY-MM-DD") — 표 열 오른쪽에 차례로 */
  weeks: string[];
}

/** 표 열 — 순서 고정 */
export const TABLE_HEADERS = [
  "줄",
  "WBS",
  "작업명",
  "구분",
  "담당",
  "기간",
  "시작",
  "종료",
  "선행",
  "진척",
  "비고",
] as const;

const TABLE_WIDTHS = [5, 8, 40, 10, 10, 6, 11, 11, 12, 7, 32];
const WEEK_WIDTH = 4;
/** 간트 칸 상한 (5년) — 넘는 주는 그리지 않는다 */
const MAX_WEEKS = 260;
const DATE_FORMAT = "yyyy-mm-dd";

/** 색 — DESIGN.md 토큰 (요약 바 = gantt summary, 작업 막대 = cobalt 계열, 머리글 = track) */
const COLOR = {
  headerBg: "#F1F2F5",
  summaryRowBg: "#F1F2F5",
  summaryBar: "#1F2937",
  leafBar: "#8DA2F5",
  milestone: "#1A1D23",
  today: "#E0532F",
} as const;

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" → UTC 자정 Date */
function utcDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** 그 날이 든 주의 월요일 */
function mondayOf(date: string): string {
  const d = utcDate(date);
  const back = (d.getUTCDay() + 6) % 7;
  return toIso(new Date(d.getTime() - back * DAY_MS));
}

function addDays(date: string, days: number): string {
  return toIso(new Date(utcDate(date).getTime() + days * DAY_MS));
}

/** 첫 시작 주 ~ 마지막 종료 주의 월요일 목록 */
function weekRange(tasks: readonly GanttTask[]): string[] {
  if (tasks.length === 0) return [];
  let min = tasks[0]!.startDate;
  let max = tasks[0]!.endDate;
  for (const t of tasks) {
    if (t.startDate < min) min = t.startDate;
    if (t.endDate > max) max = t.endDate;
  }
  const weeks: string[] = [];
  const last = mondayOf(max);
  for (let w = mondayOf(min); w <= last && weeks.length < MAX_WEEKS; w = addDays(w, 7)) {
    weeks.push(w);
  }
  return weeks;
}

/** 선행 칸 — 선행 작업의 WBS 번호, 줄 순서로. FS · lag 0 이 아니면 타입 · lag 를 붙인다 */
function predecessorCell(
  deps: readonly GanttDependency[],
  info: Map<string, { row: number; wbs: string }>,
): string {
  return deps
    .map((d) => ({ d, at: info.get(d.predecessorId) }))
    .filter((x): x is { d: GanttDependency; at: { row: number; wbs: string } } => !!x.at)
    .sort((a, b) => a.at.row - b.at.row)
    .map(({ d, at }) => {
      const lag = d.lag > 0 ? `+${d.lag}` : d.lag < 0 ? String(d.lag) : "";
      const type = d.type === "FS" && lag === "" ? "" : d.type;
      return `${at.wbs}${type}${lag}`;
    })
    .join(", ");
}

const text = (value: string | undefined | null): XlsxCell =>
  value ? { value, type: String } : null;
const date = (value: string): XlsxCell => ({
  value: utcDate(value),
  type: Date,
  format: DATE_FORMAT,
});

/** 일정 문서 → 시트 모델 */
export function buildExcelSheet(input: ExcelPlanInput, exportedOn: string): ExcelSheetModel {
  const rows = taskRows({ tasks: input.tasks });
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const info = new Map(rows.map((r) => [r.taskId, { row: r.row, wbs: r.wbs }]));
  const depsBySuccessor = new Map<string, GanttDependency[]>();
  for (const d of input.dependencies) {
    depsBySuccessor.set(d.successorId, [...(depsBySuccessor.get(d.successorId) ?? []), d]);
  }
  const weeks = weekRange(rows.map((r) => taskById.get(r.taskId)!));
  const todayWeek = mondayOf(exportedOn);

  const title: XlsxCell[] = [
    {
      value: `${input.planName}  (시작 ${input.startDate} · 내보낸 날 ${exportedOn})`,
      type: String,
      fontWeight: "bold",
    },
  ];
  const header: XlsxCell[] = [
    ...TABLE_HEADERS.map((h): XlsxCell => ({
      value: h,
      type: String,
      fontWeight: "bold",
      backgroundColor: COLOR.headerBg,
      align: h === "기간" || h === "진척" || h === "줄" ? "right" : undefined,
    })),
    ...weeks.map((w): XlsxCell => ({
      value: `${w.slice(5, 7)}/${w.slice(8, 10)}`,
      type: String,
      fontSize: 8,
      align: "center",
      backgroundColor: COLOR.headerBg,
      ...(w === todayWeek ? { textColor: COLOR.today, fontWeight: "bold" as const } : {}),
    })),
  ];

  const body = rows.map((r): XlsxCell[] => {
    const t = taskById.get(r.taskId)!;
    const milestone = !r.isSummary && t.duration === 0;
    // 종료를 비우는 행 — 마일스톤, 그리고 가져오기가 마일스톤으로 잘못 볼 하루짜리 작업
    const noEnd =
      milestone ||
      (!r.isSummary && t.startDate === t.endDate && looksLikeMilestone(t.name, t.category ?? ""));
    const style = r.isSummary
      ? { fontWeight: "bold" as const, backgroundColor: COLOR.summaryRowBg }
      : {};
    // 요약 행은 빈 칸도 바탕을 칠한다
    const blank = (): XlsxCell => (r.isSummary ? { value: "", type: String, ...style } : null);
    const styled = (c: XlsxCell): XlsxCell => (c ? { ...c, ...style } : blank());

    const table: XlsxCell[] = [
      styled({ value: r.row, type: Number }),
      styled({ value: r.wbs, type: String }),
      styled({ value: t.name, type: String, ...(r.depth > 0 ? { indent: r.depth } : {}) }),
      styled(text(t.category)),
      styled(text(t.owner)),
      styled({ value: milestone ? 0 : t.calcDuration, type: Number }),
      styled(date(t.startDate)),
      styled(noEnd ? null : date(t.endDate)),
      styled(text(predecessorCell(depsBySuccessor.get(t.id) ?? [], info))),
      styled({ value: t.calcProgress / 100, type: Number, format: "0%" }),
      styled(t.note ? { value: t.note, type: String, wrap: true } : null),
    ];

    const gantt = weeks.map((w): XlsxCell => {
      const weekEnd = addDays(w, 6);
      if (milestone) {
        return t.startDate >= w && t.startDate <= weekEnd
          ? { value: "◆", type: String, align: "center", textColor: COLOR.milestone }
          : null;
      }
      if (t.startDate > weekEnd || t.endDate < w) return null;
      return {
        value: "",
        type: String,
        backgroundColor: r.isSummary ? COLOR.summaryBar : COLOR.leafBar,
      };
    });
    return [...table, ...gantt];
  });

  return {
    data: [title, header, ...body],
    headerRowIndex: 1,
    columns: [...TABLE_WIDTHS, ...weeks.map(() => WEEK_WIDTH)].map((width) => ({ width })),
    stickyRowsCount: 2,
    stickyColumnsCount: 3,
    weeks,
  };
}

/** 파일 이름 — 일정이름_YYYYMMDD.xlsx (파일 이름에 못 쓰는 글자는 _) */
export function excelFileName(planName: string, exportedOn: string): string {
  const name = planName.replace(/[\\/:*?"<>|]/g, "_").trim() || "일정";
  return `${name}_${exportedOn.replace(/-/g, "")}.xlsx`;
}
