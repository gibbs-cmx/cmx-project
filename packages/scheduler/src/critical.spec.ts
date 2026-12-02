/**
 * 전체 여유일(total float) · 임계 경로 (P1-5) — 손 계산 사례 + 속성.
 * 규칙은 DOMAIN.md 4.4 (2026-12-01 수정안).
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { schedule } from "./compute";
import { totalFloat } from "./critical";
import { validInput } from "./test-arbitraries";
import { dep, manual, ok, task } from "./test-helpers";
import type { ScheduleInput, ScheduleOutput } from "./types";

function floats(input: ScheduleInput): { finish: number; float: Map<string, number> } {
  return totalFloat(input, ok(schedule(input)));
}

/** 프로젝트 끝(리프 end 의 최댓값) */
function finishOf(input: ScheduleInput, out: ScheduleOutput): number {
  const parents = new Set(input.tasks.map((t) => t.parentId));
  let f = -Infinity;
  for (const t of input.tasks) if (!parents.has(t.id)) f = Math.max(f, out.get(t.id)!.end);
  return f;
}

describe("totalFloat — 손 계산", () => {
  it("FS 사슬과 따로 노는 작업: a(3) → b(2), c(1) → 끝 5, a · b 여유 0, c 여유 4", () => {
    const r = floats({
      tasks: [task("a", { duration: 3 }), task("b", { duration: 2 }), task("c")],
      dependencies: [dep("a", "b")],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("a")).toBe(0);
    expect(r.float.get("b")).toBe(0);
    expect(r.float.get("c")).toBe(4);
  });

  it("SS + lag: a(5), a SS+2 → b(2) — b 는 2..4, 여유 1. a 는 끝을 정하므로 0", () => {
    const r = floats({
      tasks: [task("a", { duration: 5 }), task("b", { duration: 2 })],
      dependencies: [dep("a", "b", "SS", 2)],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("b")).toBe(1);
    expect(r.float.get("a")).toBe(0);
  });

  it("음수 lag(FS-2): a(4) → b(3) 는 2..5 — 둘 다 여유 0", () => {
    const r = floats({
      tasks: [task("a", { duration: 4 }), task("b", { duration: 3 })],
      dependencies: [dep("a", "b", "FS", -2)],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("a")).toBe(0);
    expect(r.float.get("b")).toBe(0);
  });

  it("요약이 후행: a(2) → S{x(1), y(3)} — 하위 가장 늦은 시작이 기준. a 0 · x 2 · y 0 · S 0", () => {
    const r = floats({
      tasks: [
        task("a", { duration: 2 }),
        task("S"),
        task("x", { parentId: "S", duration: 1 }),
        task("y", { parentId: "S", duration: 3 }),
      ],
      dependencies: [dep("a", "S")],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("a")).toBe(0);
    expect(r.float.get("x")).toBe(2);
    expect(r.float.get("y")).toBe(0);
    expect(r.float.get("S")).toBe(0);
  });

  it("요약이 선행(FS): S{x(1), y(3)} → b(2) — 하위 모두 b 시작 전에 끝나야. x 2 · y 0 · b 0", () => {
    const r = floats({
      tasks: [
        task("S"),
        task("x", { parentId: "S", duration: 1 }),
        task("y", { parentId: "S", duration: 3 }),
        task("b", { duration: 2 }),
      ],
      dependencies: [dep("S", "b")],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("x")).toBe(2);
    expect(r.float.get("y")).toBe(0);
    expect(r.float.get("b")).toBe(0);
    expect(r.float.get("S")).toBe(0);
  });

  it("요약이 선행(SS): 요약의 시작을 정하는 하위만 묶인다 — S{x(2)@0, y 수동@3(1)} SS+1 → b(1)", () => {
    const r = floats({
      tasks: [
        task("S"),
        task("x", { parentId: "S", duration: 2 }),
        manual("y", 3, { parentId: "S", duration: 1 }),
        task("b", { duration: 1 }),
      ],
      dependencies: [dep("S", "b", "SS", 1)],
    });
    // b 1..2, 끝 = y 의 4
    expect(r.finish).toBe(4);
    expect(r.float.get("b")).toBe(2);
    expect(r.float.get("x")).toBe(2);
    expect(r.float.get("y")).toBe(0);
  });

  it("수동 작업은 제자리 — 선행 조건을 어기면 선행의 여유가 음수가 된다", () => {
    // a(5) → b 수동@2(3): b 는 2..5 (위반), 끝 5
    const r = floats({
      tasks: [task("a", { duration: 5 }), manual("b", 2, { duration: 3 })],
      dependencies: [dep("a", "b")],
    });
    expect(r.finish).toBe(5);
    expect(r.float.get("b")).toBe(0);
    expect(r.float.get("a")).toBe(-3);
  });

  it("마일스톤(기간 0)도 계산한다: a(3) → m(0) → b(2)", () => {
    const r = floats({
      tasks: [task("a", { duration: 3 }), task("m", { duration: 0 }), task("b", { duration: 2 })],
      dependencies: [dep("a", "m"), dep("m", "b")],
    });
    expect(r.finish).toBe(5);
    expect([...r.float.values()]).toEqual([0, 0, 0]);
  });

  it("작업이 없으면 빈 결과", () => {
    const r = floats({ tasks: [], dependencies: [] });
    expect(r.float.size).toBe(0);
  });
});

const RUNS = { numRuns: 400 };

describe("totalFloat — 속성", () => {
  it("위반이 없으면 여유는 모두 0 이상이고, 가장 작은 여유는 0 (임계 경로가 있다)", () => {
    fc.assert(
      fc.property(validInput, (input) => {
        const out = ok(schedule(input));
        const violated = [...out.values()].some((t) => t.violations.length > 0);
        fc.pre(!violated && input.tasks.length > 0);
        const { float } = totalFloat(input, out);
        const values = [...float.values()];
        for (const f of values) expect(f).toBeGreaterThanOrEqual(0);
        expect(Math.min(...values)).toBe(0);
      }),
      RUNS,
    );
  });

  it("요약 작업의 여유 = 하위 리프 여유의 최솟값", () => {
    fc.assert(
      fc.property(validInput, (input) => {
        const { float } = floats(input);
        const children = new Map<string, string[]>();
        for (const t of input.tasks)
          if (t.parentId !== null)
            children.set(t.parentId, [...(children.get(t.parentId) ?? []), t.id]);
        const leafMin = (id: string): number => {
          const kids = children.get(id);
          return kids ? Math.min(...kids.map(leafMin)) : float.get(id)!;
        };
        for (const id of children.keys()) expect(float.get(id)).toBe(leafMin(id));
      }),
      RUNS,
    );
  });

  it("자동 작업만 있으면: 여유만큼 늦춰도 끝이 그대로, (요약 SS 선행이 없으면) 하루 더 늦추면 끝이 밀린다", () => {
    const autoOnly = validInput.map((input): ScheduleInput => ({
      tasks: input.tasks.map((t) => ({ ...t, mode: "auto", manualStart: null })),
      dependencies: input.dependencies,
    }));
    let exactChecked = 0;
    fc.assert(
      fc.property(autoOnly, fc.nat(), (input, pick) => {
        const parents = new Set(input.tasks.map((t) => t.parentId));
        const leaves = input.tasks.filter((t) => !parents.has(t.id));
        fc.pre(leaves.length > 0);
        const out = ok(schedule(input));
        const { finish, float } = totalFloat(input, out);
        expect(finish).toBe(finishOf(input, out));
        const x = leaves[pick % leaves.length]!;
        const f = float.get(x.id)!;
        expect(f).toBeGreaterThanOrEqual(0);
        // x 를 시작 + d 에 고정(수동)해 늦춘다 — 선행 조건은 그대로 지켜진다
        const delayed = (d: number): number => {
          const next: ScheduleInput = {
            tasks: input.tasks.map((t) =>
              t.id === x.id ? { ...t, mode: "manual", manualStart: out.get(x.id)!.start + d } : t,
            ),
            dependencies: input.dependencies,
          };
          const o = ok(schedule(next));
          return finishOf(next, o);
        };
        expect(delayed(f)).toBe(finish);
        const summarySS = input.dependencies.some(
          (d) => d.type === "SS" && parents.has(d.predecessorId),
        );
        if (!summarySS) {
          exactChecked++;
          expect(delayed(f + 1)).toBeGreaterThan(finish);
        }
      }),
      RUNS,
    );
    expect(exactChecked).toBeGreaterThan(100);
  });

  it("1,000 작업에서 30ms 안", () => {
    const tasks = [];
    const dependencies = [];
    for (let g = 0; g < 50; g++) {
      tasks.push(task(`g${String(g).padStart(3, "0")}`));
      for (let i = 0; i < 19; i++) {
        const id = `t${String(g).padStart(3, "0")}-${String(i).padStart(2, "0")}`;
        tasks.push(task(id, { parentId: `g${String(g).padStart(3, "0")}`, duration: 1 + (i % 5) }));
        if (i > 0)
          dependencies.push(
            dep(`t${String(g).padStart(3, "0")}-${String(i - 1).padStart(2, "0")}`, id),
          );
      }
      if (g > 0)
        dependencies.push(
          dep(`g${String(g - 1).padStart(3, "0")}`, `g${String(g).padStart(3, "0")}`),
        );
    }
    const input = { tasks, dependencies };
    const out = ok(schedule(input));
    totalFloat(input, out); // 데우기
    const t0 = Date.now();
    totalFloat(input, out);
    expect(Date.now() - t0).toBeLessThan(30);
  });
});
