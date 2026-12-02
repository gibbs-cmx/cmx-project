import { type GanttTask, taskRows } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import {
  EMPTY_FILTER,
  filterMatches,
  filterOptions,
  filterVisible,
  highlightParts,
  isFilterActive,
  periodRange,
  searchMatches,
  stepMatch,
  type TaskFilter,
} from "./find-filter";
import { lateInfo } from "./lateness";

/** P1-2 찾기 · 필터 — 순수 함수 */

const t = (id: string, parentId: string | null, o: Partial<GanttTask> = {}): GanttTask => ({
  id,
  parentId,
  sortKey: id,
  name: id,
  mode: "manual",
  duration: 5,
  progress: 0,
  manualStart: null,
  startDate: "2026-12-07",
  endDate: "2026-12-11",
  calcDuration: 5,
  calcProgress: 0,
  ...o,
});

const TODAY = "2026-12-02"; // 수 — 이번 주 11-30 ~ 12-06, 이번 달 12-01 ~ 12-31
const tasks: GanttTask[] = [
  t("G", null, { name: "보드 설계", owner: "HW 파트", startDate: "2026-11-16" }),
  t("a", "G", {
    name: "회로도 검토",
    owner: "김",
    category: "ES",
    startDate: "2026-11-16",
    endDate: "2026-11-20",
    progress: 40,
  }), // 지연 (11-20 끝, 40%)
  t("b", "G", {
    name: "PCB 발주",
    owner: "이",
    startDate: "2026-11-30",
    endDate: "2026-12-04",
  }), // 이번 주, 시작 지남 0% → 진척 미입력
  t("c", "G", {
    name: "펌웨어 포팅",
    owner: "김",
    note: "부트로더 포함",
    startDate: "2026-11-02",
    endDate: "2026-11-06",
    progress: 100,
  }), // 완료
  t("H", null, { name: "소프트웨어" }),
  t("d", "H", {
    name: "앱 화면",
    category: "SW",
    progress: 30,
    startDate: "2027-01-04",
    endDate: "2027-01-08",
  }), // 진행 중 · 다음 달
  t("e", "H", { name: "서버 API", startDate: "2027-01-04", endDate: "2027-01-08" }),
];
const state = { startDate: "2026-11-02", holidays: [], tasks, dependencies: [] };
const rows = taskRows(state);
const late = lateInfo(state, rows, new Set(), TODAY);
const input = { tasks, rows, unscheduled: new Set<string>(), late, today: TODAY };
const f = (o: Partial<TaskFilter>): TaskFilter => ({ ...EMPTY_FILTER, ...o });
const sorted = (s: Iterable<string>) => [...s].sort();

describe("필터", () => {
  it("빈 필터는 꺼진 것", () => {
    expect(isFilterActive(EMPTY_FILTER)).toBe(false);
    expect(isFilterActive(f({ owners: ["김"] }))).toBe(true);
  });

  it("담당 — 여러 개는 또는, 빈 값 = 담당 없음. 요약 작업도 담당으로 맞는다", () => {
    expect(sorted(filterMatches(input, f({ owners: ["김"] })))).toEqual(["a", "c"]);
    expect(sorted(filterMatches(input, f({ owners: ["김", "이"] })))).toEqual(["a", "b", "c"]);
    expect(sorted(filterMatches(input, f({ owners: ["HW 파트"] })))).toEqual(["G"]);
    expect(sorted(filterMatches(input, f({ owners: [""] })))).toEqual(["H", "d", "e"]);
  });

  it("구분 — 글자 그대로(대소문자 무시), 빈 값 = 구분 없음", () => {
    expect(sorted(filterMatches(input, f({ categories: ["es"] })))).toEqual(["a"]);
  });

  it("상태 — 진행 중 / 지연 / 완료 / 진척 미입력 (리프만)", () => {
    expect(sorted(filterMatches(input, f({ statuses: ["late"] })))).toEqual(["a"]);
    expect(sorted(filterMatches(input, f({ statuses: ["done"] })))).toEqual(["c"]);
    expect(sorted(filterMatches(input, f({ statuses: ["inProgress"] })))).toEqual(["a", "d"]);
    expect(sorted(filterMatches(input, f({ statuses: ["noProgress"] })))).toEqual(["b"]);
  });

  it("기간 — 이번 주 · 이번 달 · 날짜 범위에 걸치는 리프", () => {
    expect(periodRange({ kind: "week" }, TODAY)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodRange({ kind: "month" }, TODAY)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(sorted(filterMatches(input, f({ period: { kind: "week" } })))).toEqual(["b"]);
    expect(sorted(filterMatches(input, f({ period: { kind: "month" } })))).toEqual(["b"]);
    expect(
      sorted(
        filterMatches(
          input,
          f({ period: { kind: "range", from: "2026-11-01", to: "2026-11-18" } }),
        ),
      ),
    ).toEqual(["a", "c"]);
  });

  it("조건끼리는 그리고", () => {
    expect(sorted(filterMatches(input, f({ owners: ["김"], statuses: ["done"] })))).toEqual(["c"]);
  });

  it("보이는 행 = 맞는 작업 + 그 상위. 필터를 건 뒤 새로 생긴 작업도 보인다", () => {
    const matched = filterMatches(input, f({ owners: ["이"] }));
    const known = new Set(tasks.map((x) => x.id));
    expect(sorted(filterVisible(tasks, { matched, known }))).toEqual(["G", "b"]);
    const more = [...tasks, t("n", "H", { name: "새 작업" })];
    expect(sorted(filterVisible(more, { matched, known }))).toEqual(["G", "H", "b", "n"]);
  });

  it("고를 값 — 담당 · 구분마다 작업 수, 많은 것부터 (없음은 맨 뒤)", () => {
    const o = filterOptions(tasks);
    expect(o.owners).toEqual([
      { value: "김", count: 2 },
      { value: "이", count: 1 }, // 한국어 정렬 — 한글이 영문 앞
      { value: "HW 파트", count: 1 },
      { value: "", count: 3 },
    ]);
    expect(o.categories.map((x) => x.value)).toEqual(["ES", "SW", ""]);
  });
});

describe("찾기", () => {
  it("이름 · 담당 · 구분 · 비고에서 대소문자 무시로, 행 순서대로", () => {
    expect(searchMatches(rows, tasks, "김")).toEqual(["a", "c"]);
    expect(searchMatches(rows, tasks, "pcb")).toEqual(["b"]);
    expect(searchMatches(rows, tasks, "부트로더")).toEqual(["c"]);
    expect(searchMatches(rows, tasks, "sw")).toEqual(["d"]);
    expect(searchMatches(rows, tasks, "  ")).toEqual([]);
  });

  it("보이는 범위(필터)를 주면 그 안에서만", () => {
    expect(searchMatches(rows, tasks, "김", new Set(["G", "c"]))).toEqual(["c"]);
  });

  it("다음 · 이전은 끝에서 돌아간다", () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });

  it("맞는 글자 강조 — 여러 군데, 대소문자 무시", () => {
    expect(highlightParts("PCB 발주 pcb", "pcb")).toEqual([
      { text: "PCB", hit: true },
      { text: " 발주 ", hit: false },
      { text: "pcb", hit: true },
    ]);
    expect(highlightParts("앱 화면", "")).toEqual([{ text: "앱 화면", hit: false }]);
  });
});
