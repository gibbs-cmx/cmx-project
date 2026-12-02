/**
 * Excel 왕복 — 내보낸 시트를 [엑셀에서 가져오기]의 해석 함수로 다시 읽으면 같은 일정이 나온다.
 * 1) 시트 모델 값 → 가져오기 칸(Cell) 으로 바로
 * 2) 실제 .xlsx 파일 (write-excel-file/node → read-excel-file/node)
 * 가져오기는 날짜가 있는 세부 작업을 수동 일정으로 넣는다 — 그래서 비교는 모드가 아니라 시작일 · 기간(= 같은 날짜)으로 한다.
 */
import { computeState, type GanttDependency, type GanttState, sortKeysBetween } from "@plan/gantt";
import { createWorkCalendar } from "@plan/scheduler";
import readXlsxFile from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import writeXlsxFile from "write-excel-file/node";

import { autoMapSheet, type Cell, findHeaderRow } from "@/features/plan-import/model/columns";
import { buildImportCommands } from "@/features/plan-import/model/commands";
import { interpretRows, type ImportPlan } from "@/features/plan-import/model/interpret";

import { HOLIDAYS, START, fixtureState } from "./excel-fixture";
import { buildExcelSheet, type ExcelSheetModel } from "./excel-rows";

const EXPORTED = "2026-12-01";

/** SS · lag 이 섞인 의존성 (가상 일정에 더한다) — 같은 쌍 · 순환 · 상위/하위 없음 */
const SS_LAG_DEPS: GanttDependency[] = [
  { id: "x1", predecessorId: "a1", successorId: "a3", type: "SS", lag: 2 },
  { id: "x2", predecessorId: "a2", successorId: "c", type: "FS", lag: -1 },
  { id: "x3", predecessorId: "a1", successorId: "b1x", type: "SS", lag: 0 },
  { id: "x4", predecessorId: "b1x", successorId: "c", type: "SS", lag: 3 },
];

function exportOf(state: GanttState): ExcelSheetModel {
  return buildExcelSheet(
    {
      planName: "가상 개발 일정",
      startDate: START,
      tasks: state.tasks,
      dependencies: state.dependencies,
      holidays: HOLIDAYS,
    },
    EXPORTED,
  );
}

function toCell(value: unknown): Cell {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return null;
}

function reimport(rows: Cell[][]): ImportPlan {
  const header = findHeaderRow(rows);
  if (header === null) throw new Error("머리글을 찾지 못함");
  const cal = createWorkCalendar(START, HOLIDAYS);
  if (!cal.ok) throw new Error("캘린더");
  return interpretRows(rows, header, autoMapSheet(rows, header), cal.calendar, {
    milestoneMode: "auto",
  });
}

/** 원본과 가져온 결과를 같은 모양(이름 경로 기준)으로 맞춰 비교 */
function expectSamePlan(state: GanttState, plan: ImportPlan) {
  const byId = new Map(state.tasks.map((t) => [t.id, t]));
  const hasChild = new Set(state.tasks.map((t) => t.parentId).filter((p) => p !== null));
  const pathOf = (id: string | null): string => {
    if (id === null) return "";
    const t = byId.get(id)!;
    return `${pathOf(t.parentId)}/${t.name}`;
  };
  const original = state.tasks
    .map((t) => {
      const summary = hasChild.has(t.id);
      return {
        path: pathOf(t.id),
        summary,
        owner: t.owner ?? null,
        note: t.note ?? null,
        category: t.category ?? null,
        ...(summary ? {} : { duration: t.duration, start: t.startDate, progress: t.progress }),
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  const importedPath = (i: number | null): string =>
    i === null ? "" : `${importedPath(plan.tasks[i]!.parent)}/${plan.tasks[i]!.name}`;
  const imported = plan.tasks
    .map((t, i) => ({
      path: importedPath(i),
      summary: t.summary,
      owner: t.owner,
      note: t.note,
      category: t.category,
      ...(t.summary ? {} : { duration: t.duration, start: t.manualStart, progress: t.progress }),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  expect(imported).toEqual(original);

  // 의존성은 유형 · lag 까지 같아야 한다
  const deps = (list: [string, string, string, number][]) =>
    list.map(([a, b, type, lag]) => `${a} → ${b} ${type}${lag}`).sort();
  expect(
    deps(
      plan.dependencies.map((d) => [
        importedPath(d.predecessor),
        importedPath(d.successor),
        d.type,
        d.lag,
      ]),
    ),
  ).toEqual(
    deps(
      state.dependencies.map((d) => [
        pathOf(d.predecessorId),
        pathOf(d.successorId),
        d.type,
        d.lag,
      ]),
    ),
  );
  // 가져오기 문제 목록에 선행 · 날짜 문제가 없다
  expect(plan.issues.filter((x) => x.kind !== "noDates")).toEqual([]);
}

describe("Excel 왕복 — 시트 모델 값", () => {
  it("요약 · 다단계 · 마일스톤 · 공휴일 낀 기간 · 진척 · 담당 · 비고 · 구분 · FS 의존성(요약 선행 포함)", () => {
    const state = fixtureState();
    const sheet = exportOf(state);
    const rows = sheet.data.map((r) => r.map((c) => toCell(c?.value)));
    const plan = reimport(rows);
    expect(plan.structure).toBe("wbs");
    expect(plan.tasks).toHaveLength(state.tasks.length);
    expect(plan.milestoneCount).toBe(0); // 시작 = 종료 행이 없다 (마일스톤은 종료를 비우고 기간 0)
    expectSamePlan(state, plan);
  });

  it("SS · lag(양수 · 음수) 의존성이 유형 · lag 까지 돌아오고, 가져오기 command 에도 실린다", () => {
    const state = fixtureState(SS_LAG_DEPS);
    const sheet = exportOf(state);
    const rows = sheet.data.map((r) => r.map((c) => toCell(c?.value)));
    // 내보낸 선행 칸에 SS · lag 표기가 있다 (예: "1.1SS+2")
    const predCol = sheet.data[sheet.headerRowIndex]!.findIndex((c) => c?.value === "선행");
    const predTexts = sheet.data.slice(2).map((r) => String(r[predCol]?.value ?? ""));
    expect(predTexts).toContain("1.1SS+2, 1.2");
    expect(predTexts.some((t) => t.includes("FS-1"))).toBe(true);
    const plan = reimport(rows);
    expectSamePlan(state, plan);

    let n = 0;
    const cmds = buildImportCommands(plan, () => `id${n++}`);
    expect(cmds.addDependencies.map((c) => `${c.dependencyType}${c.lag}`).sort()).toEqual(
      state.dependencies.map((d) => `${d.type}${d.lag}`).sort(),
    );
  });

  it("머리글 줄을 제목 줄 아래(2줄)에서 찾는다", () => {
    const rows = exportOf(fixtureState()).data.map((r) => r.map((c) => toCell(c?.value)));
    expect(findHeaderRow(rows)).toBe(1);
  });
});

describe("Excel 왕복 — 하루짜리 작업", () => {
  it("이름이 마일스톤처럼 보여도(… Ready · 착수) 하루짜리 작업은 기간 1 로 돌아온다", () => {
    const keys = sortKeysBetween(null, null, 3);
    const base = { parentId: null, mode: "auto" as const, progress: 0, manualStart: null };
    const computed = computeState({
      startDate: START,
      holidays: HOLIDAYS,
      tasks: [
        { ...base, id: "x", name: "Test Sample Ready", duration: 1, sortKey: keys[0]! },
        { ...base, id: "y", name: "검토 회의", duration: 1, sortKey: keys[1]! },
        { ...base, id: "z", name: "PP Sample Ready", duration: 0, sortKey: keys[2]! },
      ].map((t) => ({ ...t, startDate: START, endDate: START, calcDuration: 1, calcProgress: 0 })),
      dependencies: [],
    });
    if (!computed.ok) throw new Error("계산");
    const rows = exportOf(computed.state).data.map((r) => r.map((c) => toCell(c?.value)));
    const plan = reimport(rows);
    expect(plan.tasks.map((t) => [t.name, t.duration])).toEqual([
      ["Test Sample Ready", 1],
      ["검토 회의", 1],
      ["PP Sample Ready", 0],
    ]);
  });
});

describe("Excel 왕복 — 실제 .xlsx 파일", () => {
  it("write-excel-file 로 쓴 파일을 read-excel-file 로 읽어도 같다 (SS · lag 포함)", async () => {
    const state = fixtureState(SS_LAG_DEPS);
    const sheet = exportOf(state);
    const buffer = await writeXlsxFile(sheet.data, {
      columns: sheet.columns,
      stickyRowsCount: sheet.stickyRowsCount,
      stickyColumnsCount: sheet.stickyColumnsCount,
    }).toBuffer();
    const sheets = await readXlsxFile(buffer);
    const rows = sheets[0]!.data.map((r) => r.map(toCell));
    const plan = reimport(rows);
    expect(plan.tasks).toHaveLength(state.tasks.length);
    expectSamePlan(state, plan);
  });
});
