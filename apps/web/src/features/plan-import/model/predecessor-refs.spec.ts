import { createWorkCalendar } from "@plan/scheduler";
import { describe, expect, it } from "vitest";

import { autoMapColumns, type Cell } from "./columns";
import { interpretRows, parsePredecessorRefs, splitPredecessors } from "./interpret";

/** 엑셀 가져오기 — 선행 칸의 WBS 번호 + 유형 · lag 표기 (Excel 내보내기와 왕복, 2026-12-01) */

const fs = (id: string, lag = 0) => ({ id, type: "FS", lag });
const ss = (id: string, lag = 0) => ({ id, type: "SS", lag });

describe("선행 칸 해석 — WBS[FS|SS][±N]", () => {
  it("WBS 번호만 = FS · lag 0", () => {
    expect(parsePredecessorRefs("1.2")).toEqual([fs("1.2")]);
    expect(parsePredecessorRefs("")).toEqual([]);
    expect(parsePredecessorRefs("  ")).toEqual([]);
  });

  it("유형 · lag (내보내기 표기 1.2SS+2 · 1.3FS-1)", () => {
    expect(parsePredecessorRefs("1.2SS+2")).toEqual([ss("1.2", 2)]);
    expect(parsePredecessorRefs("1.3FS-1")).toEqual([fs("1.3", -1)]);
    expect(parsePredecessorRefs("2.1.1SS")).toEqual([ss("2.1.1")]);
    expect(parsePredecessorRefs("4+3")).toEqual([fs("4", 3)]);
  });

  it("쉼표 · 세미콜론 · 공백 · 줄바꿈 구분", () => {
    expect(parsePredecessorRefs("1.1, 1.2SS+2;2 3FS-1\n4")).toEqual([
      fs("1.1"),
      ss("1.2", 2),
      fs("2"),
      fs("3", -1),
      fs("4"),
    ]);
  });

  it("대소문자 무시 · 일/d 접미어 · 유형과 lag 사이 공백", () => {
    expect(parsePredecessorRefs("1.2ss+2일")).toEqual([ss("1.2", 2)]);
    expect(parsePredecessorRefs("1.2Fs-3d")).toEqual([fs("1.2", -3)]);
    expect(parsePredecessorRefs("1.2 SS +2")).toEqual([ss("1.2", 2)]);
    expect(parsePredecessorRefs("1.2 fs")).toEqual([fs("1.2")]);
  });

  it("-0 은 0", () => {
    expect(parsePredecessorRefs("1SS-0")).toEqual([ss("1")]);
  });

  it("못 읽는 항목은 글자 그대로 FS 0 — 찾지 못한 선행으로 알린다", () => {
    expect(parsePredecessorRefs("1.2+")).toEqual([fs("1.2+")]);
    expect(parsePredecessorRefs("1.2SS+20000")).toEqual([fs("1.2SS+20000")]);
  });

  it("splitPredecessors 는 WBS 번호만", () => {
    expect(splitPredecessors("1.2SS+2, 1.3FS-1")).toEqual(["1.2", "1.3"]);
  });
});

describe("행 해석 — 의존성에 유형 · lag", () => {
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const rows: Cell[][] = [
    ["WBS", "Task", "Start", "End", "선행"],
    ["1", "가", d("2026-12-01"), d("2026-12-03"), null],
    ["2", "나", d("2026-12-04"), d("2026-12-08"), "1SS+2"],
    ["3", "다", d("2026-12-09"), d("2026-12-10"), "1FS-1일, 2"],
    ["4", "라", d("2026-12-11"), d("2026-12-11"), "9SS"],
  ];

  it("유형 · lag 를 의존성에 싣고, 없는 WBS 는 문제 목록에 (WBS 번호로)", () => {
    const cal = createWorkCalendar("2026-12-01", []);
    if (!cal.ok) throw new Error("캘린더");
    const p = interpretRows(rows, 0, autoMapColumns(rows[0]!), cal.calendar, {
      milestoneMode: "none",
    });
    expect(p.dependencies).toEqual([
      { predecessor: 0, successor: 1, type: "SS", lag: 2 },
      { predecessor: 0, successor: 2, type: "FS", lag: -1 },
      { predecessor: 1, successor: 2, type: "FS", lag: 0 },
    ]);
    expect(p.issues.filter((i) => i.kind === "unknownPredecessor")).toEqual([
      { kind: "unknownPredecessor", row: 5, detail: "9" },
    ]);
  });
});
