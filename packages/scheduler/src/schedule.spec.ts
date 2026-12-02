import { describe, expect, it } from "vitest";

import { schedule } from "./compute";
import { dep, manual, ok, span, task } from "./test-helpers";

describe("schedule — forward pass", () => {
  it("의존성 없는 auto 작업은 일정 시작일(0)에 붙는다", () => {
    const out = ok(schedule({ tasks: [task("a", { duration: 5 })], dependencies: [] }));
    expect(out.get("a")).toEqual({ id: "a", start: 0, end: 5, progress: 0, violations: [] });
  });

  it("FS — 선행이 끝난 뒤 시작 (DOMAIN.md 2.1 예시)", () => {
    const out = ok(
      schedule({
        tasks: [task("a", { duration: 5 }), task("b", { duration: 2 })],
        dependencies: [dep("a", "b")],
      }),
    );
    expect(span(out, "b")).toEqual([5, 7]);
  });

  it("FS + 양수 lag · 음수 lag(lead)", () => {
    const tasks = [task("a", { duration: 5 }), task("b", { duration: 2 })];
    expect(span(ok(schedule({ tasks, dependencies: [dep("a", "b", "FS", 2)] })), "b")).toEqual([
      7, 9,
    ]);
    expect(span(ok(schedule({ tasks, dependencies: [dep("a", "b", "FS", -2)] })), "b")).toEqual([
      3, 5,
    ]);
  });

  it("SS — 선행이 시작한 뒤 시작, lag 포함", () => {
    const tasks = [manual("a", 4, { duration: 5 }), task("b", { duration: 2 })];
    expect(span(ok(schedule({ tasks, dependencies: [dep("a", "b", "SS")] })), "b")).toEqual([4, 6]);
    expect(span(ok(schedule({ tasks, dependencies: [dep("a", "b", "SS", 3)] })), "b")).toEqual([
      7, 9,
    ]);
    expect(span(ok(schedule({ tasks, dependencies: [dep("a", "b", "SS", -1)] })), "b")).toEqual([
      3, 5,
    ]);
  });

  it("선행이 여럿이면 가장 늦은 조건을 따른다", () => {
    const out = ok(
      schedule({
        tasks: [task("a", { duration: 3 }), task("b", { duration: 6 }), task("c")],
        dependencies: [dep("a", "c", "FS", 1), dep("b", "c", "SS", 2)],
      }),
    );
    expect(span(out, "c")).toEqual([4, 5]);
  });

  it("연쇄 — a → b → c", () => {
    const out = ok(
      schedule({
        tasks: [task("c", { duration: 1 }), task("b", { duration: 2 }), task("a", { duration: 3 })],
        dependencies: [dep("b", "c"), dep("a", "b")],
      }),
    );
    expect(span(out, "a")).toEqual([0, 3]);
    expect(span(out, "b")).toEqual([3, 5]);
    expect(span(out, "c")).toEqual([5, 6]);
  });

  it("마일스톤 — 기간 0, end = start. 뒤의 FS 작업은 같은 날 시작", () => {
    const out = ok(
      schedule({
        tasks: [task("a", { duration: 3 }), task("m", { duration: 0 }), task("b")],
        dependencies: [dep("a", "m"), dep("m", "b")],
      }),
    );
    expect(span(out, "m")).toEqual([3, 3]);
    expect(span(out, "b")).toEqual([3, 4]);
  });

  it("auto 작업은 일정 시작일(0) 아래로 내려가지 않는다", () => {
    const out = ok(
      schedule({
        tasks: [
          task("a", { duration: 2 }),
          task("b"),
          manual("p", -10, { duration: 3 }),
          task("c"),
        ],
        dependencies: [dep("a", "b", "FS", -5), dep("p", "c")],
      }),
    );
    expect(span(out, "b")).toEqual([0, 1]);
    expect(span(out, "c")).toEqual([0, 1]);
  });

  it("manual 작업은 정한 start 를 유지하고, 어긴 의존성만 경고한다", () => {
    const out = ok(
      schedule({
        tasks: [
          task("a", { duration: 5 }),
          task("b", { duration: 1 }),
          manual("m", 2, { duration: 3 }),
        ],
        dependencies: [dep("a", "m"), dep("b", "m")],
      }),
    );
    expect(out.get("m")).toEqual({
      id: "m",
      start: 2,
      end: 5,
      progress: 0,
      violations: ["a>m"], // b(0~1) 는 만족
    });
  });

  it("조건과 같은 날이면 위반이 아니다", () => {
    const out = ok(
      schedule({
        tasks: [task("a", { duration: 5 }), manual("m", 5)],
        dependencies: [dep("a", "m")],
      }),
    );
    expect(out.get("m")!.violations).toEqual([]);
  });

  it("위반 목록은 의존성 id 순이다", () => {
    const out = ok(
      schedule({
        tasks: [task("z", { duration: 5 }), task("a", { duration: 5 }), manual("m", 0)],
        dependencies: [dep("z", "m"), dep("a", "m")],
      }),
    );
    expect(out.get("m")!.violations).toEqual(["a>m", "z>m"]);
  });

  it("manual 작업 뒤의 auto 작업은 manual 의 실제 날짜를 기준으로 한다", () => {
    const out = ok(
      schedule({
        tasks: [task("a", { duration: 5 }), manual("m", 2, { duration: 3 }), task("b")],
        dependencies: [dep("a", "m"), dep("m", "b")],
      }),
    );
    expect(span(out, "b")).toEqual([5, 6]); // m 의 end(5) — a 와 상관없이
  });

  it("auto 작업의 manualStart 는 무시한다", () => {
    const out = ok(schedule({ tasks: [task("a", { manualStart: 9 })], dependencies: [] }));
    expect(span(out, "a")).toEqual([0, 1]);
  });
});

describe("schedule — 롤업", () => {
  it("요약 작업 = 하위의 최소 start ~ 최대 end, duration 가중 진척률", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          task("a", { parentId: "s", duration: 2, progress: 100 }),
          manual("b", 4, { parentId: "s", duration: 6, progress: 0 }),
        ],
        dependencies: [],
      }),
    );
    // 가중 평균 (100·2 + 0·6) / 8 = 25
    expect(out.get("s")).toEqual({ id: "s", start: 0, end: 10, progress: 25, violations: [] });
  });

  it("진척률은 반올림한 정수", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          task("a", { parentId: "s", duration: 1, progress: 100 }),
          task("b", { parentId: "s", duration: 2, progress: 0 }),
        ],
        dependencies: [],
      }),
    );
    expect(out.get("s")!.progress).toBe(33); // 33.33…
  });

  it("요약 작업 자신의 mode · manualStart · duration · progress 는 무시한다", () => {
    const out = ok(
      schedule({
        tasks: [
          manual("s", 50, { duration: 99, progress: 77 }),
          task("a", { parentId: "s", duration: 3, progress: 10 }),
        ],
        dependencies: [],
      }),
    );
    expect(out.get("s")).toEqual({ id: "s", start: 0, end: 3, progress: 10, violations: [] });
  });

  it("여러 단계 — 하위가 요약 작업이면 그 롤업 결과(기간 · 진척률)를 쓴다", () => {
    const out = ok(
      schedule({
        tasks: [
          task("root"),
          task("s1", { parentId: "root" }),
          task("a", { parentId: "s1", duration: 2, progress: 100 }),
          task("b", { parentId: "s1", duration: 2, progress: 0 }),
          task("c", { parentId: "root", duration: 4, progress: 100 }),
        ],
        dependencies: [dep("a", "b"), dep("b", "c")],
      }),
    );
    expect(out.get("s1")).toEqual({ id: "s1", start: 0, end: 4, progress: 50, violations: [] });
    expect(span(out, "c")).toEqual([4, 8]);
    // root: s1(기간 4, 50) + c(기간 4, 100) → 75
    expect(out.get("root")).toEqual({ id: "root", start: 0, end: 8, progress: 75, violations: [] });
  });

  it("하위가 마일스톤뿐이면 진척률은 단순 평균 (Q3)", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          task("m1", { parentId: "s", duration: 0, progress: 100 }),
          task("m2", { parentId: "s", duration: 0, progress: 0 }),
          manual("m3", 4, { parentId: "s", duration: 0, progress: 50 }),
        ],
        dependencies: [],
      }),
    );
    expect(out.get("s")).toEqual({ id: "s", start: 0, end: 4, progress: 50, violations: [] });
  });

  it("마일스톤과 기간 있는 작업이 섞이면 가중 평균 (마일스톤 가중치 0)", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          task("m", { parentId: "s", duration: 0, progress: 100 }),
          task("a", { parentId: "s", duration: 4, progress: 20 }),
        ],
        dependencies: [],
      }),
    );
    expect(out.get("s")!.progress).toBe(20);
  });

  it("음수 start 의 manual 하위 작업이 있으면 요약 작업도 음수에서 시작한다", () => {
    const out = ok(
      schedule({
        tasks: [
          task("s"),
          manual("a", -3, { parentId: "s", duration: 2 }),
          task("b", { parentId: "s" }),
        ],
        dependencies: [],
      }),
    );
    expect(span(out, "s")).toEqual([-3, 1]);
  });
});

describe("schedule — 잘못된 입력", () => {
  it("순환이면 계산하지 않고 오류를 돌려준다", () => {
    const r = schedule({
      tasks: [task("a"), task("b"), task("c")],
      dependencies: [dep("a", "b"), dep("b", "c"), dep("c", "a")],
    });
    expect(r).toEqual({
      ok: false,
      errors: [
        {
          kind: "DEPENDENCY_CYCLE",
          taskIds: ["a", "b", "c"],
          dependencyIds: ["a>b", "b>c", "c>a"],
        },
      ],
    });
  });

  it("요약 작업에 걸린 의존성은 계산한다 (2026-12-01 수정안 — 예전에는 오류)", () => {
    const r = schedule({
      tasks: [task("s"), task("a", { parentId: "s" }), task("b")],
      dependencies: [dep("s", "b")],
    });
    expect(span(ok(r), "b")).toEqual([1, 2]);
  });

  it("자기 하위와의 의존성은 오류", () => {
    const r = schedule({
      tasks: [task("s"), task("a", { parentId: "s" })],
      dependencies: [dep("s", "a")],
    });
    expect(r.ok).toBe(false);
  });
});
