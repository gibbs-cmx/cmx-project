/**
 * QA — DOMAIN.md 2~5장만 보고 손으로 계산한 기대값 (구현을 보기 전에 작성).
 * 공개 API(src/index.ts)만 쓴다.
 */
import { describe, expect, it } from "vitest";
import {
  createWorkCalendar,
  schedule,
  validateSchedule,
  type ScheduleInput,
  type ScheduleOutput,
  type SchedulerDependency,
  type SchedulerTask,
  type WorkCalendar,
} from "./index";

function cal(start: string, holidays: string[]): WorkCalendar {
  const r = createWorkCalendar(start, holidays);
  if (!r.ok) throw new Error(`캘린더 실패: ${r.error.value}`);
  return r.calendar;
}

function t(id: string, over: Partial<SchedulerTask> = {}): SchedulerTask {
  return {
    id,
    parentId: null,
    mode: "auto",
    manualStart: null,
    duration: 1,
    progress: 0,
    ...over,
  };
}

function d(
  id: string,
  predecessorId: string,
  successorId: string,
  type: "FS" | "SS" = "FS",
  lag = 0,
): SchedulerDependency {
  return { id, predecessorId, successorId, type, lag };
}

function run(input: ScheduleInput): ScheduleOutput {
  const r = schedule(input);
  if (!r.ok) throw new Error(`검증 실패: ${JSON.stringify(r.errors)}`);
  return r.tasks;
}

function get(out: ScheduleOutput, id: string) {
  const v = out.get(id);
  if (!v) throw new Error(`결과에 ${id} 없음`);
  return v;
}

describe("QA 캘린더 — 손 계산", () => {
  // 2027-02-06(토) 07(일) 08(월 공휴일) 09(화 공휴일) → 첫 근무일 02-10(수)
  const c = cal("2027-02-06", ["2027-02-09", "2027-02-08", "2027-02-07", "2027-02-08"]);

  it("비근무일 시작일 → 연휴 뒤 첫 근무일이 인덱스 0", () => {
    expect(c.originDate).toBe("2027-02-10");
    expect(c.toDate(0)).toBe("2027-02-10");
    for (const day of ["2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09", "2027-02-10"]) {
      expect(c.toIndex(day)).toBe(0);
    }
  });

  it("앞쪽 음수 인덱스는 연휴를 건너 센다", () => {
    expect(c.toIndex("2027-02-05")).toBe(-1); // 금
    expect(c.toIndex("2027-02-01")).toBe(-5); // 월
    expect(c.toIndex("2027-01-31")).toBe(-5); // 일 → 02-01
    expect(c.toIndex("2027-01-30")).toBe(-5); // 토 → 02-01
    expect(c.toIndex("2027-01-29")).toBe(-6); // 금
    expect(c.toDate(-1)).toBe("2027-02-05");
    expect(c.toDate(-5)).toBe("2027-02-01");
    expect(c.toDate(-6)).toBe("2027-01-29");
  });

  it("뒤쪽 인덱스", () => {
    expect(c.toIndex("2027-02-11")).toBe(1);
    expect(c.toIndex("2027-02-12")).toBe(2);
    expect(c.toIndex("2027-02-13")).toBe(3); // 토 → 02-15
    expect(c.toIndex("2027-02-15")).toBe(3);
    expect(c.toDate(3)).toBe("2027-02-15");
  });

  it("근무일 여부 — 주말과 겹친 공휴일 · 중복 공휴일은 영향 없음", () => {
    expect(c.isWorkingDay("2027-02-07")).toBe(false);
    expect(c.isWorkingDay("2027-02-08")).toBe(false);
    expect(c.isWorkingDay("2027-02-09")).toBe(false);
    expect(c.isWorkingDay("2027-02-10")).toBe(true);
    expect(c.isWorkingDay("2027-02-05")).toBe(true);
  });

  it("화면 종료일", () => {
    expect(c.endDate(0, 0)).toBe("2027-02-10"); // 마일스톤
    expect(c.endDate(0, 1)).toBe("2027-02-10");
    expect(c.endDate(0, 4)).toBe("2027-02-15"); // 10,11,12,15
    expect(c.endDate(-1, 2)).toBe("2027-02-10"); // 05, (연휴), 10
  });

  it("DOMAIN 2.1 예시 — 2026-11-16(월), 기간 5, 그 뒤 FS", () => {
    const c2 = cal("2026-11-16", []);
    const out = run({
      tasks: [t("a", { duration: 5 }), t("b", { duration: 1 })],
      dependencies: [d("d1", "a", "b")],
    });
    const a = get(out, "a");
    expect([a.start, a.end]).toEqual([0, 5]);
    expect(c2.toDate(a.start)).toBe("2026-11-16");
    expect(c2.endDate(a.start, a.end - a.start)).toBe("2026-11-20");
    expect(c2.toDate(get(out, "b").start)).toBe("2026-11-23");
  });
});

describe("QA 스케줄 — 성탄 · 신정 연휴를 건너는 일정 (손 계산)", () => {
  // 시작 2026-12-21(월), 공휴일 12-25(금) · 01-01(금)
  // 0=12-21 1=22 2=23 3=24 4=28 5=29 6=30 7=31 8=01-04 9=05 10=06 11=07 12=08
  const c = cal("2026-12-21", ["2026-12-25", "2027-01-01"]);

  const tasks: SchedulerTask[] = [
    t("S2", { mode: "manual", manualStart: 99, duration: 50, progress: 7 }), // 요약 — 입력값 무시
    t("S1", { parentId: "S2", duration: 9, progress: 99 }), // 요약 — 입력값 무시
    t("A", { parentId: "S1", duration: 3, progress: 100 }),
    t("B", { parentId: "S1", duration: 2, progress: 50 }),
    t("C", { parentId: "S2", duration: 4, progress: 25 }),
    t("M", { parentId: "S2", duration: 0, progress: 0 }),
    t("D", { duration: 1 }),
    t("E", { duration: 2 }),
    t("F", { mode: "manual", manualStart: c.toIndex("2026-12-25"), duration: 2 }),
    t("G", { duration: 1 }),
    t("H", { mode: "manual", manualStart: c.toIndex("2026-12-17"), duration: 1 }),
    t("I", { duration: 1 }),
  ];
  const deps: SchedulerDependency[] = [
    d("d1", "A", "B"), // FS 0
    d("d2", "B", "C", "FS", 2), // FS +2
    d("d3", "C", "D", "SS", -3), // SS −3
    d("d4", "A", "D"), // FS 0 (덜 엄격)
    d("d5", "C", "M"), // 마일스톤
    d("d6", "A", "E", "FS", -5), // lead 가 일정 시작일 앞으로 → 0
    d("d7", "B", "F"), // manual 위반
    d("d8", "F", "G"), // manual 뒤 auto
    d("d9", "H", "I"), // 시작일 앞 manual 뒤 auto
  ];
  const out = run({ tasks, dependencies: deps });
  const span = (id: string) => {
    const v = get(out, id);
    return [v.start, v.end];
  };

  it("FS 0 — 성탄 연휴를 건넌다", () => {
    expect(span("A")).toEqual([0, 3]);
    expect(span("B")).toEqual([3, 5]);
    expect(c.toDate(3)).toBe("2026-12-24");
    expect(c.endDate(3, 2)).toBe("2026-12-28");
  });

  it("FS +2 — 신정을 건넌다", () => {
    expect(span("C")).toEqual([7, 11]);
    expect(c.toDate(7)).toBe("2026-12-31");
    expect(c.endDate(7, 4)).toBe("2027-01-06");
  });

  it("SS −3 와 FS 0 중 큰 값", () => {
    expect(span("D")).toEqual([4, 5]);
    expect(c.toDate(4)).toBe("2026-12-28");
  });

  it("마일스톤 — start = end, 화면 종료일 = 시작일", () => {
    expect(span("M")).toEqual([11, 11]);
    expect(c.endDate(11, 0)).toBe("2027-01-07");
  });

  it("음수 lag 로 0 아래가 되면 0", () => {
    expect(span("E")).toEqual([0, 2]);
  });

  it("manual 위반은 경고만, 뒤의 auto 는 manual 의 실제 끝 기준", () => {
    const f = get(out, "F");
    expect([f.start, f.end]).toEqual([4, 6]);
    expect(f.violations).toEqual(["d7"]);
    expect(span("G")).toEqual([6, 7]);
    expect(c.toDate(6)).toBe("2026-12-30");
  });

  it("시작일 앞 manual(음수) · 그 후행 auto 는 0", () => {
    expect(span("H")).toEqual([-2, -1]);
    expect(c.toDate(-2)).toBe("2026-12-17");
    expect(get(out, "H").violations).toEqual([]);
    expect(span("I")).toEqual([0, 1]);
  });

  it("auto · 요약 작업의 violations 는 빈 배열", () => {
    for (const id of ["A", "B", "C", "D", "E", "G", "I", "M", "S1", "S2"]) {
      expect(get(out, id).violations).toEqual([]);
    }
  });

  it("여러 단계 롤업 — 요약의 입력값은 무시", () => {
    const s1 = get(out, "S1");
    expect([s1.start, s1.end, s1.progress]).toEqual([0, 5, 80]); // (3·100 + 2·50)/5
    const s2 = get(out, "S2");
    // 하위: S1(기간 5, 80) · C(4, 25) · M(0, 0) → 500/9 = 55.6 → 56
    expect([s2.start, s2.end, s2.progress]).toEqual([0, 11, 56]);
  });
});

describe("QA 롤업 경계", () => {
  it("마일스톤뿐인 요약 = 단순 평균, 상위는 그 요약의 기간(end−start)을 가중치로", () => {
    const out = run({
      tasks: [
        t("TOP"),
        t("S", { parentId: "TOP" }),
        t("m1", { parentId: "S", duration: 0, progress: 100 }),
        t("m2", { parentId: "S", duration: 0, progress: 0, mode: "manual", manualStart: 2 }),
        t("m3", { parentId: "S", duration: 0, progress: 50 }),
        t("x", { duration: 3, progress: 100 }),
        t("y", { parentId: "TOP", duration: 1, progress: 0, mode: "manual", manualStart: 3 }),
      ],
      dependencies: [d("d1", "x", "m3")],
    });
    const s = get(out, "S");
    expect([s.start, s.end, s.progress]).toEqual([0, 3, 50]);
    // TOP: S(기간 3, 50) · y(기간 1, 0) → 150/4 = 37.5 → 38
    const top = get(out, "TOP");
    expect([top.start, top.end, top.progress]).toEqual([0, 4, 38]);
  });

  it("요약 시작은 하위 manual 의 음수 시작까지 내려간다", () => {
    const out = run({
      tasks: [
        t("S"),
        t("a", { parentId: "S", mode: "manual", manualStart: -4, duration: 2 }),
        t("b", { parentId: "S", duration: 1 }),
      ],
      dependencies: [],
    });
    expect([get(out, "S").start, get(out, "S").end]).toEqual([-4, 1]);
  });

  it("FS 로 겹친 manual · SS 위반 — 위반 목록은 의존성 id 순", () => {
    const out = run({
      tasks: [
        t("p", { duration: 5 }),
        t("q", { duration: 2, mode: "manual", manualStart: 3 }),
        t("m", { mode: "manual", manualStart: 1, duration: 1 }),
      ],
      dependencies: [d("z9", "p", "m", "FS", 0), d("a1", "q", "m", "SS", 0)],
    });
    expect(get(out, "m").violations).toEqual(["a1", "z9"]);
  });

  it("manual 이 조건을 정확히 만족하면 위반 아님 (경계)", () => {
    const out = run({
      tasks: [t("p", { duration: 5 }), t("q", { mode: "manual", manualStart: 5 })],
      dependencies: [d("d1", "p", "q")],
    });
    expect(get(out, "q").violations).toEqual([]);
  });
});

describe("QA 검증 — DOMAIN 4.1 · 5.1", () => {
  it("요약 작업에 걸린 의존성은 허용, 자기 하위와의 의존성은 막는다 (2026-12-01 수정안)", () => {
    const tasks = [t("S"), t("c", { parentId: "S" }), t("x")];
    expect(validateSchedule({ tasks, dependencies: [d("d1", "S", "x")] })).toEqual([]);
    expect(validateSchedule({ tasks, dependencies: [d("d1", "x", "S")] })).toEqual([]);
    expect(schedule({ tasks, dependencies: [d("d1", "S", "x")] }).ok).toBe(true);
    const e3 = validateSchedule({ tasks, dependencies: [d("d1", "S", "c")] });
    const e4 = validateSchedule({ tasks, dependencies: [d("d1", "c", "S")] });
    expect(e3.map((e) => e.kind)).toEqual(["HIERARCHY_DEPENDENCY"]);
    expect(e4.map((e) => e.kind)).toEqual(["HIERARCHY_DEPENDENCY"]);
  });

  it("마일스톤에는 의존성을 걸 수 있다", () => {
    const tasks = [t("m", { duration: 0 }), t("x")];
    expect(validateSchedule({ tasks, dependencies: [d("d1", "m", "x")] })).toEqual([]);
  });

  it("순환 · 자기 자신 · 같은 쌍 중복(타입 달라도)", () => {
    const tasks = [t("a"), t("b"), t("c")];
    const kinds = (deps: SchedulerDependency[]) =>
      validateSchedule({ tasks, dependencies: deps }).map((e) => e.kind);
    expect(kinds([d("1", "a", "b"), d("2", "b", "c"), d("3", "c", "a")])).toContain(
      "DEPENDENCY_CYCLE",
    );
    expect(kinds([d("1", "a", "a")])).toContain("SELF_DEPENDENCY");
    expect(kinds([d("1", "a", "b", "FS"), d("2", "a", "b", "SS", 3)])).toContain(
      "DUPLICATE_DEPENDENCY_PAIR",
    );
  });

  it("SS 음수 lag 로만 이루어진 순환도 순환이다 (계산은 가능해 보여도 그래프 기준)", () => {
    const tasks = [t("a"), t("b")];
    const kinds = validateSchedule({
      tasks,
      dependencies: [d("1", "a", "b", "SS", -1), d("2", "b", "a", "SS", -1)],
    }).map((e) => e.kind);
    expect(kinds).toContain("DEPENDENCY_CYCLE");
  });
});
