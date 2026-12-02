/**
 * 엑셀 가져오기 해석 — 가상의 시트로 확인한다 (실제 파일 내용은 쓰지 않는다).
 * 2026-12: 12-25(금) 공휴일 가정, 12-05·06 / 12-26·27 은 주말.
 */
import { applyCommands, type GanttState } from "@plan/gantt";
import { createWorkCalendar, type WorkCalendar } from "@plan/scheduler";
import { describe, expect, it } from "vitest";

import { autoMapColumns, autoMapSheet, type Cell, findHeaderRow, normalizeHeader } from "./columns";
import { buildImportCommands, splitBatches } from "./commands";
import {
  cellDate,
  composeNote,
  interpretRows,
  isFractionColumn,
  looksLikeMilestone,
  splitPredecessors,
  toProgress,
  wbsDepth,
} from "./interpret";

const HOLIDAYS = ["2026-12-25"];

function calendar(): WorkCalendar {
  const r = createWorkCalendar("2026-12-01", HOLIDAYS);
  if (!r.ok) throw new Error("캘린더");
  return r.calendar;
}

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** 가상 WBS — 제목 2줄 · 빈 줄 · 머리글(4행) · 날짜 띠 */
const KO_SHEET: Cell[][] = [
  ["가상 과제 일정", null, null],
  ["일정 범위", d("2026-12-01"), d("2027-01-31")],
  [null, null, null],
  [
    "WBS ID",
    "Lv",
    "작업 항목(Task)",
    "선행 작업",
    "담당 R&R",
    "예상 공수(MD)",
    "시작일",
    "종료일",
    "진척률",
    "산출물",
    "작업 내역",
    "작업 구분",
  ],
  [null, null, null, null, null, null, null, null, null, null, null, null, d("2026-11-30")],
  ["1", 1, "알파 개발", null, "팀A", 30, d("2026-12-01"), d("2027-01-15"), 0, null, null, "대분류"],
  [
    "1.1",
    2,
    "설계",
    null,
    "갑",
    5,
    d("2026-12-01"),
    d("2026-12-07"),
    1,
    "설계서",
    "화면 설계",
    "세부작업",
  ],
  [
    "1.2",
    2,
    "구현",
    "1.1",
    "을",
    10,
    d("2026-12-05"),
    d("2026-12-27"),
    0.5,
    null,
    null,
    "세부작업",
  ],
  [
    "1.3",
    2,
    "Beta Ready",
    "1.2",
    null,
    null,
    d("2026-12-28"),
    d("2026-12-28"),
    0,
    null,
    null,
    "세부작업",
  ],
  ["1.4", 2, "점검", "1.1, 1.3, 9.9", null, 3, null, null, null, null, null, "세부작업"],
  [
    "1.4",
    2,
    "점검 반복",
    "1.4",
    null,
    null,
    d("2026-12-29"),
    d("2026-12-29"),
    0,
    null,
    null,
    "세부작업",
  ],
  [null, null, null, null, null, null, null, null, null, null, null, null, d("2026-12-07")],
  ["2", 1, "베타 릴리스", "1.4", null, null, d("2027-01-04"), null, 0, null, null, "마일스톤"],
];

describe("머리글 · 열 연결", () => {
  it("제목 · 범례 줄을 건너 머리글 줄을 찾는다", () => {
    expect(findHeaderRow(KO_SHEET)).toBe(3);
  });

  it("한글 머리글을 항목에 잇는다 — 작업 내역 · 선행 작업 · 작업 구분이 이름으로 잡히지 않는다", () => {
    const m = autoMapColumns(KO_SHEET[3]!);
    expect(m).toEqual({
      wbs: 0,
      level: 1,
      name: 2,
      predecessors: 3,
      owner: 4,
      duration: 5,
      start: 6,
      end: 7,
      progress: 8,
      output: 9,
      detail: 10,
      kind: 11,
    });
  });

  it("영문 머리글 — 기간은 영업일을 MD 보다 앞세운다, Detail Task 는 내역", () => {
    const m = autoMapColumns([
      "WBS ID",
      "Lv",
      "Task",
      "Output",
      "MD",
      "Start",
      "End",
      "영업일",
      "Detail Task Definition",
      "구분",
      "2026년 10월",
    ]);
    expect(m).toEqual({
      wbs: 0,
      level: 1,
      name: 2,
      output: 3,
      start: 5,
      end: 6,
      duration: 7,
      detail: 8,
      kind: 9,
    });
  });

  it("관련 기능 ID 같은 열은 WBS 로 잡지 않는다", () => {
    expect(autoMapColumns(["Name", "관련 기능 ID", "Duration"])).toEqual({ name: 0, duration: 2 });
    expect(normalizeHeader("예상 공수(MD)")).toBe("예상공수md");
  });

  it("이름 열이 없으면 머리글이 아니다", () => {
    expect(findHeaderRow([["시작일", "종료일", "담당"]])).toBeNull();
  });
});

describe("칸 값", () => {
  it("날짜 칸 · 글자 · 일련번호", () => {
    expect(cellDate(d("2026-12-01"))).toBe("2026-12-01");
    expect(cellDate("2026.12.1")).toBe("2026-12-01");
    expect(cellDate("2026/02/30")).toBe("bad");
    expect(cellDate(46357)).toBe("2026-12-01");
    expect(cellDate(null)).toBeNull();
    expect(cellDate("미정")).toBe("bad");
  });

  it("진척률 — 열이 0~1 이면 ×100, 0~100 이면 그대로", () => {
    expect(isFractionColumn([0, 0.5, 1, null])).toBe(true);
    expect(isFractionColumn([0, 50, 100])).toBe(false);
    expect(toProgress(0.93, true)).toBe(93);
    expect(toProgress(1, false)).toBe(1);
    expect(toProgress(150, false)).toBe(100);
  });

  it("마일스톤 판정 · WBS 깊이 · 선행 나누기 · 비고 합치기", () => {
    expect(looksLikeMilestone("Beta Ready", "")).toBe(true);
    expect(looksLikeMilestone("설계 승인", "")).toBe(true);
    expect(looksLikeMilestone("설계", "마일스톤")).toBe(true);
    expect(looksLikeMilestone("완료 보고서 작성", "")).toBe(false);
    expect(wbsDepth("1")).toBe(0);
    expect(wbsDepth("2.10.3")).toBe(2);
    expect(splitPredecessors("2.2.2, 2.2.3;2.2.4 1.1FS")).toEqual([
      "2.2.2",
      "2.2.3",
      "2.2.4",
      "1.1",
    ]);
    expect(composeNote("설계서", "화면 설계")).toBe("산출물: 설계서 / 화면 설계");
    expect(composeNote("", "내용")).toBe("내용");
  });
});

describe("행 해석", () => {
  const mapping = autoMapColumns(KO_SHEET[3]!);
  const plan = interpretRows(KO_SHEET, 3, mapping, calendar(), { milestoneMode: "auto" });
  const byName = (name: string) => plan.tasks.find((t) => t.name === name)!;
  const kinds = (kind: string) => plan.issues.filter((i) => i.kind === kind).map((i) => i.row);

  it("Lv 와 줄 순서로 구조를 잡고, 빈 줄(날짜 띠)은 조용히 건너뛴다", () => {
    expect(plan.structure).toBe("level");
    expect(plan.tasks.map((t) => [t.name, t.depth, t.parent])).toEqual([
      ["알파 개발", 0, null],
      ["설계", 1, 0],
      ["구현", 1, 0],
      ["Beta Ready", 1, 0],
      ["점검", 1, 0],
      ["점검 반복", 1, 0],
      ["베타 릴리스", 0, null],
    ]);
    expect(kinds("skippedNoName")).toEqual([]);
  });

  it("하위가 있는 행은 요약 작업 — 엑셀 날짜는 버린다", () => {
    expect(byName("알파 개발").summary).toBe(true);
    expect(plan.summaryDatesDropped).toBe(1);
    expect(byName("알파 개발").owner).toBe("팀A");
  });

  it("시작~종료 근무일 수 = 기간, 진척 0~1 → %", () => {
    // 12-01(화) ~ 12-07(월) = 화수목금 + 월 = 5
    expect(byName("설계")).toMatchObject({
      mode: "manual",
      manualStart: "2026-12-01",
      duration: 5,
      progress: 100,
    });
    expect(byName("설계").note).toBe("산출물: 설계서 / 화면 설계");
  });

  it("쉬는 날 시작은 다음 근무일, 쉬는 날 종료는 앞 근무일까지 (공휴일 포함)", () => {
    // 12-05(토) → 12-07(월). 12-27(일) → 12-24(목) — 12-25 공휴일. 12-07~12-24 = 14 근무일
    expect(byName("구현")).toMatchObject({ manualStart: "2026-12-07", duration: 14, progress: 50 });
    expect(kinds("startShifted")).toEqual([8]);
    expect(kinds("endShifted")).toEqual([8]);
  });

  it("시작 = 종료 — 이름이 Ready 로 끝나면 마일스톤, 아니면 기간 1", () => {
    expect(byName("Beta Ready").duration).toBe(0);
    expect(byName("점검 반복").duration).toBe(1);
    expect(plan.sameDayCount).toBe(2);
    expect(plan.milestoneCount).toBe(1);
    const all = interpretRows(KO_SHEET, 3, mapping, calendar(), { milestoneMode: "all" });
    expect(all.milestoneCount).toBe(2);
    const none = interpretRows(KO_SHEET, 3, mapping, calendar(), { milestoneMode: "none" });
    expect(none.tasks.find((t) => t.name === "Beta Ready")!.duration).toBe(1);
  });

  it("날짜 없는 세부 작업은 자동 — 기간 열 값, 종료가 없으면 기간 열 값", () => {
    expect(byName("점검")).toMatchObject({ mode: "auto", duration: 3, manualStart: null });
    expect(kinds("noDates")).toEqual([10]);
    expect(byName("베타 릴리스")).toMatchObject({
      mode: "manual",
      manualStart: "2027-01-04",
      duration: 1,
    });
    expect(plan.earliestStart).toBe("2026-12-01");
  });

  it("선행 — WBS ID 로 찾고, 겹치는 ID 는 첫 행으로 잇고, 없는 ID · 자기 자신은 문제 목록", () => {
    const idx = (name: string) => plan.tasks.findIndex((t) => t.name === name);
    expect(plan.dependencies).toEqual([
      { predecessor: idx("설계"), successor: idx("구현"), type: "FS", lag: 0 },
      { predecessor: idx("구현"), successor: idx("Beta Ready"), type: "FS", lag: 0 },
      { predecessor: idx("설계"), successor: idx("점검"), type: "FS", lag: 0 },
      { predecessor: idx("Beta Ready"), successor: idx("점검"), type: "FS", lag: 0 },
      { predecessor: idx("점검"), successor: idx("점검 반복"), type: "FS", lag: 0 },
      { predecessor: idx("점검"), successor: idx("베타 릴리스"), type: "FS", lag: 0 },
    ]);
    expect(kinds("duplicateId")).toEqual([11]);
    expect(kinds("unknownPredecessor")).toEqual([10]);
    expect(kinds("duplicateIdLinked")).toEqual([11, 13]);
  });

  it("Lv 가 없으면 WBS ID 점 개수로, 둘 다 없으면 평평하게", () => {
    const rows: Cell[][] = [
      ["WBS", "Task", "Start"],
      ["1", "가", null],
      ["1.1", "나", null],
      ["1.1.1", "다", null],
      ["2", "라", null],
    ];
    const wbs = interpretRows(rows, 0, autoMapColumns(rows[0]!), calendar(), {
      milestoneMode: "auto",
    });
    expect(wbs.structure).toBe("wbs");
    expect(wbs.tasks.map((t) => t.parent)).toEqual([null, 0, 1, null]);
    expect(wbs.tasks.map((t) => t.summary)).toEqual([true, true, false, false]);
    const flat = interpretRows(rows, 0, { name: 1 }, calendar(), { milestoneMode: "auto" });
    expect(flat.structure).toBe("flat");
    expect(flat.tasks.every((t) => t.parent === null && !t.summary)).toBe(true);
  });

  it("담당 40자 · 이름 없는 행", () => {
    const rows: Cell[][] = [
      ["Task", "Owner", "Start"],
      ["가", "x".repeat(45), null],
      [null, "담당만", null],
    ];
    const p = interpretRows(rows, 0, autoMapColumns(rows[0]!), calendar(), {
      milestoneMode: "auto",
    });
    expect(p.tasks[0]!.owner).toHaveLength(40);
    expect(p.issues.map((i) => `${i.row}:${i.kind}`).sort()).toEqual([
      "2:noDates",
      "2:ownerTruncated",
      "3:skippedNoName",
    ]);
  });
});

describe("command", () => {
  const mapping = autoMapColumns(KO_SHEET[3]!);
  const plan = interpretRows(KO_SHEET, 3, mapping, calendar(), { milestoneMode: "auto" });
  let n = 0;
  const makeId = () => `t${++n}`;
  // note · category 플래그를 모두 끈 기준 (category 는 아래 "구분" 테스트에서 따로 본다)
  const cmds = buildImportCommands(plan, makeId, false, false);

  it("@plan/gantt 로 적용된다 — 요약 작업은 이름 · 담당만, note 는 플래그가 꺼져 있으면 보내지 않는다", () => {
    const state: GanttState = {
      startDate: "2026-12-01",
      holidays: HOLIDAYS,
      tasks: [],
      dependencies: [],
    };
    const r = applyCommands(state, [...cmds.createTasks, ...cmds.addDependencies]);
    expect(r.ok).toBe(true);
    expect(cmds.createTasks[0]).toEqual({
      type: "CreateTask",
      taskId: "t1",
      parentId: null,
      sortKey: expect.any(String),
      name: "알파 개발",
      owner: "팀A",
    });
    expect(cmds.createTasks.some((c) => "note" in c)).toBe(false);
    expect(cmds.addDependencies).toHaveLength(6);
  });

  it("note 플래그가 켜지면 비고를 함께 보낸다", () => {
    const on = buildImportCommands(plan, makeId, true);
    expect(on.createTasks[1]).toMatchObject({ note: "산출물: 설계서 / 화면 설계" });
  });

  it("묶음 나누기 — 500개 · 90KB 상한", () => {
    const many = Array.from({ length: 1201 }, (_, i) => ({
      type: "CreateTask" as const,
      taskId: `x${i}`,
      parentId: null,
      sortKey: `a${i}`,
    }));
    expect(splitBatches(many).map((b) => b.length)).toEqual([500, 500, 201]);
    const long = Array.from({ length: 200 }, (_, i) => ({
      type: "CreateTask" as const,
      taskId: `y${i}`,
      parentId: null,
      sortKey: `a${i}`,
      name: "가".repeat(200),
    }));
    const batches = splitBatches(long);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat()).toHaveLength(200);
  });
});

describe("요약 작업 선행 · 상위/하위 선행 · 자동 일정 옵션", () => {
  const rows: Cell[][] = [
    ["WBS", "Task", "Start", "End", "선행", "구분"],
    ["1", "가", null, null, null, "대분류"],
    ["1.1", "나", d("2026-12-01"), d("2026-12-03"), "1", "세부작업"],
    ["1.2", "다", d("2026-12-04"), d("2026-12-08"), "1.1", "세부작업"],
    ["2", "라", null, null, "1", "대분류"],
    ["2.1", "마", d("2026-12-09"), d("2026-12-10"), "2", "중분류"],
    ["2.1.1", "바", d("2026-12-09"), d("2026-12-10"), "1.2", "세부작업"],
    ["3", "사", d("2026-12-14"), d("2026-12-14"), "2.1", "세부작업"],
  ];
  const map = autoMapColumns(rows[0]!);
  const idx = (p: { tasks: { name: string }[] }, n: string) =>
    p.tasks.findIndex((t) => t.name === n);

  it("요약 작업을 가리키는 선행은 그대로 잇고, 조상 · 자손을 가리키는 선행은 문제 목록에", () => {
    const p = interpretRows(rows, 0, map, calendar(), { milestoneMode: "auto" });
    expect(p.dependencies).toEqual([
      { predecessor: idx(p, "나"), successor: idx(p, "다"), type: "FS", lag: 0 },
      { predecessor: idx(p, "가"), successor: idx(p, "라"), type: "FS", lag: 0 },
      { predecessor: idx(p, "다"), successor: idx(p, "바"), type: "FS", lag: 0 },
      { predecessor: idx(p, "마"), successor: idx(p, "사"), type: "FS", lag: 0 },
    ]);
    expect(
      p.issues.filter((i) => i.kind === "hierarchyPredecessor").map((i) => `${i.row}:${i.detail}`),
    ).toEqual(["3:1", "6:2"]);
  });

  it("옵션을 켜면 선행이 있는 세부 작업은 시작일을 버리고 자동(기간 유지)", () => {
    const off = interpretRows(rows, 0, map, calendar(), { milestoneMode: "auto" });
    expect(off.autoScheduledCount).toBe(0);
    expect(off.tasks[idx(off, "다")]).toMatchObject({ mode: "manual", duration: 3 });
    const on = interpretRows(rows, 0, map, calendar(), {
      milestoneMode: "auto",
      autoWithPredecessors: true,
    });
    // 다 · 바 · 사 (라 는 요약, 나 는 선행이 상위라 걸러져 선행 없음)
    expect(on.autoScheduledCount).toBe(3);
    expect(on.tasks[idx(on, "다")]).toMatchObject({ mode: "auto", manualStart: null, duration: 3 });
    expect(on.tasks[idx(on, "사")]).toMatchObject({ mode: "auto", duration: 1 });
    expect(on.tasks[idx(on, "나")]).toMatchObject({ mode: "manual", manualStart: "2026-12-01" });
  });

  it("구분 — 값은 작업에 담고 20자를 넘으면 자른다", () => {
    const r: Cell[][] = [
      ["Task", "Category"],
      ["가", "HW"],
      ["나", "x".repeat(25)],
      ["다", null],
    ];
    const p = interpretRows(r, 0, autoMapColumns(r[0]!), calendar(), { milestoneMode: "auto" });
    expect(p.tasks.map((t) => t.category)).toEqual(["HW", "x".repeat(20), null]);
    expect(p.issues.filter((i) => i.kind === "categoryTruncated").map((i) => i.row)).toEqual([3]);
  });

  it("구분 열 자동 연결 — 값이 대분류 · 중분류 · 세부작업뿐이면 잇지 않는다", () => {
    expect(autoMapSheet(rows, 0).kind).toBeUndefined();
    expect(autoMapSheet(rows, 0).name).toBe(1);
    const useful: Cell[][] = [
      ["Task", "분류"],
      ["가", "HW"],
      ["나", "세부작업"],
    ];
    expect(autoMapSheet(useful, 0).kind).toBe(1);
    // 마일스톤 같은 값이 섞여 있으면 마일스톤 판정에 쓸 수 있어 잇는다
    expect(autoMapSheet(KO_SHEET, 3).kind).toBe(11);
  });

  it("구분은 플래그가 켜져 있을 때만 보낸다 (요약 작업에도)", () => {
    const r: Cell[][] = [
      ["WBS", "Task", "구분"],
      ["1", "가", "HW"],
      ["1.1", "나", "SW"],
    ];
    const p = interpretRows(r, 0, autoMapColumns(r[0]!), calendar(), { milestoneMode: "auto" });
    let n = 0;
    const off = buildImportCommands(p, () => `c${++n}`, true, false);
    expect(off.createTasks.some((c) => "category" in c)).toBe(false);
    const on = buildImportCommands(p, () => `c${++n}`, true, true);
    expect(on.createTasks.map((c) => ("category" in c ? c.category : undefined))).toEqual([
      "HW",
      "SW",
    ]);
  });
});
