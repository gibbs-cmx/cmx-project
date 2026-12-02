/**
 * QA — DOMAIN.md · CONTRACT-phase2.md 만 보고 손으로 계산한 편집 시나리오 (구현을 보기 전에 작성).
 * 공개 API(./index)만 쓴다.
 *
 * 달력: 일정 시작 2026-12-21(월), 공휴일 12-25(금) · 01-01(금)
 * 인덱스 0=12-21 1=22 2=23 3=24 4=28 5=29 6=30 7=31 8=01-04 9=05
 */
import { describe, expect, it } from "vitest";
import {
  applyCommands,
  computeState,
  sortKeyBetween,
  type GanttCommand,
  type GanttState,
  type GanttTask,
} from "./index";

const EMPTY: GanttState = {
  startDate: "2026-12-21",
  holidays: ["2026-12-25", "2027-01-01"],
  tasks: [],
  dependencies: [],
};

interface Step {
  state: GanttState;
  violations: Record<string, string[]>;
  inverse: GanttCommand[];
}

function apply(state: GanttState, commands: GanttCommand[]): Step {
  const r = applyCommands(state, commands);
  if (!r.ok) throw new Error(`적용 실패: ${JSON.stringify(r.error)}`);
  const c = computeState(r.state);
  if (!c.ok) throw new Error(`계산 실패: ${JSON.stringify(c.error)}`);
  return { state: c.state, violations: c.violations, inverse: r.inverse };
}

function fail(state: GanttState, commands: GanttCommand[]) {
  const r = applyCommands(state, commands);
  if (r.ok) throw new Error("성공하면 안 된다");
  return r.error;
}

function task(state: GanttState, id: string): GanttTask {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`${id} 없음`);
  return t;
}

/** 화면에 보이는 값만 */
function view(state: GanttState, id: string) {
  const t = task(state, id);
  return {
    parentId: t.parentId,
    mode: t.mode,
    manualStart: t.manualStart,
    duration: t.duration,
    progress: t.progress,
    startDate: t.startDate,
    endDate: t.endDate,
    calcDuration: t.calcDuration,
    calcProgress: t.calcProgress,
  };
}

/** 배열 순서와 상관없이 비교할 수 있게 */
function canon(state: GanttState) {
  return {
    startDate: state.startDate,
    holidays: [...state.holidays].sort(),
    tasks: [...state.tasks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((t) => ({ ...t })),
    dependencies: [...state.dependencies]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((d) => ({ ...d })),
  };
}

const k1 = sortKeyBetween(null, null);
const k2 = sortKeyBetween(k1, null);
const k3 = sortKeyBetween(k2, null);
const k0 = sortKeyBetween(null, k1);

describe("QA 편집 시나리오 — 만들기 → 기간 → 의존성 → 들여쓰기 → 시작일 → 삭제 → 되돌리기", () => {
  // 1. 작업 셋 — 기본값 (Q4)
  const s1 = apply(EMPTY, [
    { type: "CreateTask", taskId: "A", parentId: null, sortKey: k1 },
    { type: "CreateTask", taskId: "B", parentId: null, sortKey: k2 },
    { type: "CreateTask", taskId: "C", parentId: null, sortKey: k3 },
  ]);

  it("Q4 새 작업 = auto · 기간 1 · 진척률 0 · 이름 빈 칸, 일정 시작일에 붙는다", () => {
    const a = task(s1.state, "A");
    expect([a.name, a.mode, a.duration, a.progress, a.manualStart]).toEqual([
      "",
      "auto",
      1,
      0,
      null,
    ]);
    expect([a.startDate, a.endDate, a.calcDuration, a.calcProgress]).toEqual([
      "2026-12-21",
      "2026-12-21",
      1,
      0,
    ]);
  });

  // 2. A 기간 3, A→B FS, B 기간 2 (성탄 연휴를 건넘)
  const s2 = apply(s1.state, [
    { type: "UpdateTask", taskId: "A", duration: 3 },
    {
      type: "AddDependency",
      dependencyId: "dAB",
      predecessorId: "A",
      successorId: "B",
      dependencyType: "FS",
      lag: 0,
    },
    { type: "UpdateTask", taskId: "B", duration: 2, progress: 50 },
  ]);

  it("FS 로 성탄 연휴를 건넌다", () => {
    expect([task(s2.state, "A").startDate, task(s2.state, "A").endDate]).toEqual([
      "2026-12-21",
      "2026-12-23",
    ]);
    expect([task(s2.state, "B").startDate, task(s2.state, "B").endDate]).toEqual([
      "2026-12-24",
      "2026-12-28",
    ]);
  });

  // 3. Q2 (2026-12-01 수정안) — 의존성 걸린 작업도 요약이 될 수 있다. 걸린 의존성은 요약 의존성이 된다
  it("Q2 CreateTask 의 parentId 가 의존성 걸린 작업(선행 · 후행)이어도 된다", () => {
    for (const parent of ["A", "B"]) {
      const r = apply(s2.state, [
        { type: "CreateTask", taskId: "N", parentId: parent, sortKey: k1 },
      ]);
      expect(task(r.state, "N").parentId).toBe(parent);
    }
  });

  it("Q2 MoveTask 로 의존성 걸린 작업(선행 A) 밑에 넣으면 A 의 롤업이 B 를 제약한다", () => {
    const r = apply(s2.state, [{ type: "MoveTask", taskId: "C", parentId: "A", sortKey: k1 }]);
    // A 는 이제 C(1일, 12-21)의 롤업 — B 는 그 다음 근무일
    expect(task(r.state, "A").endDate).toBe("2026-12-21");
    expect(task(r.state, "B").startDate).toBe("2026-12-22");
  });

  it("Q2 IndentTask — 위 형제(B, 후행) 밑으로 들여쓰면 C 가 A 뒤로 밀린다", () => {
    const r = apply(s2.state, [{ type: "IndentTask", taskId: "C" }]);
    expect(task(r.state, "C").parentId).toBe("B");
    expect(task(r.state, "C").startDate).toBe("2026-12-24");
  });

  it("들여쓰기할 위 형제가 없으면 막는다", () => {
    expect(fail(s2.state, [{ type: "IndentTask", taskId: "A" }]).code).toBe("NO_PREVIOUS_SIBLING");
  });

  // 4. 맨 앞에 P(manual 12-22, 기간 4, 진척 30)를 만들고 A 를 들여쓰기 → P 요약
  const s3 = apply(s2.state, [
    {
      type: "CreateTask",
      taskId: "P",
      parentId: null,
      sortKey: k0,
      name: "설계",
      mode: "manual",
      manualStart: "2026-12-22",
      duration: 4,
      progress: 30,
    },
    { type: "IndentTask", taskId: "A" },
  ]);

  it("들여쓰기 → 위 형제의 하위, 요약 작업은 롤업값 · 자기 값은 보관", () => {
    expect(task(s3.state, "A").parentId).toBe("P");
    expect(view(s3.state, "P")).toEqual({
      parentId: null,
      mode: "manual",
      manualStart: "2026-12-22",
      duration: 4,
      progress: 30,
      startDate: "2026-12-21",
      endDate: "2026-12-23",
      calcDuration: 3,
      calcProgress: 0,
    });
  });

  it("요약 작업의 mode · duration · progress · startDate 는 못 고치고 name 은 고친다", () => {
    for (const c of [
      { type: "UpdateTask", taskId: "P", duration: 9 },
      { type: "UpdateTask", taskId: "P", progress: 9 },
      { type: "UpdateTask", taskId: "P", mode: "auto" },
      { type: "UpdateTask", taskId: "P", startDate: "2026-12-29" },
    ] as GanttCommand[]) {
      expect(fail(s3.state, [c]).code).toBe("SUMMARY_TASK_FIELD");
    }
    const renamed = apply(s3.state, [{ type: "UpdateTask", taskId: "P", name: "설계 단계" }]);
    expect(task(renamed.state, "P").name).toBe("설계 단계");
  });

  // 5. Q1 · Q5 — C 의 시작일을 토요일로 → manual, 다음 근무일 12-28
  const s4 = apply(s3.state, [{ type: "UpdateTask", taskId: "C", startDate: "2026-12-26" }]);

  it("Q1 · Q5 시작일 입력 → manual + 비근무일이면 그 뒤 첫 근무일", () => {
    expect(view(s4.state, "C")).toMatchObject({
      mode: "manual",
      manualStart: "2026-12-28",
      startDate: "2026-12-28",
      endDate: "2026-12-28",
    });
  });

  it("mode auto 와 startDate 를 함께 주면 오류", () => {
    expect(
      fail(s3.state, [{ type: "UpdateTask", taskId: "C", mode: "auto", startDate: "2026-12-28" }])
        .code,
    ).toBe("INVALID_COMMAND");
  });

  // 6. B → C FS+1 : 요구 start = B.end(5)+1 = 6(12-30) > C(4) → 위반 경고
  const s5 = apply(s4.state, [
    {
      type: "AddDependency",
      dependencyId: "dBC",
      predecessorId: "B",
      successorId: "C",
      dependencyType: "FS",
      lag: 1,
    },
  ]);

  it("manual 위반은 경고만 — 일정은 그대로", () => {
    expect(s5.violations).toEqual({ C: ["dBC"] });
    expect(task(s5.state, "C").startDate).toBe("2026-12-28");
  });

  // 7. auto 로 되돌리면 계산값(12-30)
  const s6 = apply(s5.state, [{ type: "UpdateTask", taskId: "C", mode: "auto" }]);

  it("Q1 다시 auto → manualStart null, 계산값으로", () => {
    expect(view(s6.state, "C")).toMatchObject({
      mode: "auto",
      manualStart: null,
      startDate: "2026-12-30",
    });
    expect(s6.violations).toEqual({});
  });

  it("mode 만 manual 로 → 지금 계산된 시작일 (같은 묶음에서 바뀐 계산값 기준)", () => {
    // 저장된 계산값이 옛 값(12-28)이어도 묶음 안에서 auto 로 바꾼 뒤의 계산값(12-30)을 써야 한다
    const r = apply(s5.state, [
      { type: "UpdateTask", taskId: "C", mode: "auto" },
      { type: "UpdateTask", taskId: "C", mode: "manual" },
    ]);
    expect(view(r.state, "C")).toMatchObject({ mode: "manual", manualStart: "2026-12-30" });
    const r2 = apply(s6.state, [{ type: "UpdateTask", taskId: "C", mode: "manual" }]);
    expect(task(r2.state, "C").manualStart).toBe("2026-12-30");
  });

  it("마일스톤 — 기간 0 이면 종료일 = 시작일", () => {
    const r = apply(s6.state, [{ type: "UpdateTask", taskId: "C", duration: 0 }]);
    expect([task(r.state, "C").startDate, task(r.state, "C").endDate]).toEqual([
      "2026-12-30",
      "2026-12-30",
    ]);
  });

  // 8. A 삭제 → P 는 다시 리프 (Q9), A→B 의존성도 사라져 B 는 0 으로 당겨짐, C 는 B.end(2)+1 = 3(12-24)
  const s7 = apply(s6.state, [{ type: "DeleteTask", taskId: "A" }]);

  it("Q9 하위가 모두 없어지면 보관한 자기 값이 되살아난다", () => {
    expect(view(s7.state, "P")).toEqual({
      parentId: null,
      mode: "manual",
      manualStart: "2026-12-22",
      duration: 4,
      progress: 30,
      startDate: "2026-12-22",
      endDate: "2026-12-28",
      calcDuration: 4,
      calcProgress: 30,
    });
  });

  it("지운 작업에 걸린 의존성도 지워지고 후행이 당겨진다", () => {
    expect(s7.state.tasks.map((t) => t.id).sort()).toEqual(["B", "C", "P"]);
    expect(s7.state.dependencies.map((d) => d.id)).toEqual(["dBC"]);
    expect([task(s7.state, "B").startDate, task(s7.state, "B").endDate]).toEqual([
      "2026-12-21",
      "2026-12-22",
    ]);
    expect(task(s7.state, "C").startDate).toBe("2026-12-24");
  });

  it("삭제 되돌리기 → 계산값까지 삭제 전과 같고, 다시 하기 → 삭제 뒤와 같다", () => {
    const undo = apply(s7.state, s7.inverse);
    expect(canon(undo.state)).toEqual(canon(s6.state));
    const redo = apply(undo.state, [{ type: "DeleteTask", taskId: "A" }]);
    expect(canon(redo.state)).toEqual(canon(s7.state));
  });

  it("Q9 마지막 하위를 옮겨도 보관한 값이 되살아나고, 되돌리면 다시 요약", () => {
    // s6: P(요약) ⊃ A. A 를 최상위 맨 뒤로 옮긴다
    const moved = apply(s6.state, [
      { type: "MoveTask", taskId: "A", parentId: null, sortKey: sortKeyBetween(k3, null) },
    ]);
    expect(view(moved.state, "P")).toMatchObject({
      mode: "manual",
      manualStart: "2026-12-22",
      startDate: "2026-12-22",
      endDate: "2026-12-28",
      calcDuration: 4,
      calcProgress: 30,
    });
    const back = apply(moved.state, moved.inverse);
    expect(canon(back.state)).toEqual(canon(s6.state));
  });

  it("시나리오 전체를 거꾸로 되돌리면 빈 일정", () => {
    let st = s7.state;
    for (const s of [s7, s6, s5, s4, s3, s2, s1]) st = apply(st, s.inverse).state;
    expect(canon(st)).toEqual(canon(EMPTY));
  });
});
