/**
 * property test 3종 (PLAN.md Phase 1)
 * 1. auto 리프 작업은 선행 조건을 만족하고 start >= 0, 그리고 가능한 가장 이른 시작이다
 * 2. 같은 입력 → 같은 출력 (입력 배열 순서를 섞어도)
 * 3. 임의의 변경 뒤 증분 계산 = 전체 재계산
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { schedule } from "./compute";
import { reschedule } from "./incremental";
import { applyMutation, changedTaskIds, mutation, validInput } from "./test-arbitraries";
import { ok, sorted } from "./test-helpers";
import type { ScheduleInput } from "./types";
import { validateSchedule } from "./validate";

const RUNS = { numRuns: 500 };

describe("property", () => {
  it("생성기는 유효한 입력만 만든다", () => {
    fc.assert(
      fc.property(validInput, (input) => {
        expect(validateSchedule(input)).toEqual([]);
      }),
      RUNS,
    );
  });

  it("1. auto 리프 작업은 선행 조건을 만족하고 start >= 0, 가장 이른 시작이다", () => {
    fc.assert(
      fc.property(validInput, (input) => {
        const out = ok(schedule(input));
        const summaries = new Set(input.tasks.map((t) => t.parentId).filter((p) => p !== null));
        for (const t of input.tasks) {
          if (summaries.has(t.id) || t.mode !== "auto") continue;
          const r = out.get(t.id)!;
          expect(r.end - r.start).toBe(t.duration);
          expect(r.start).toBeGreaterThanOrEqual(0);
          const required = input.dependencies
            .filter((d) => d.successorId === t.id)
            .map((d) => {
              const p = out.get(d.predecessorId)!;
              return (d.type === "FS" ? p.end : p.start) + d.lag;
            });
          for (const q of required) expect(r.start).toBeGreaterThanOrEqual(q);
          expect([0, ...required]).toContain(r.start);
          expect(r.violations).toEqual([]);
        }
      }),
      RUNS,
    );
  });

  it("2. 같은 입력 → 같은 출력 (입력 배열 순서를 섞어도)", () => {
    const withShuffle = validInput.chain((input) =>
      fc.record({
        input: fc.constant(input),
        tasks: fc.shuffledSubarray([...input.tasks], {
          minLength: input.tasks.length,
          maxLength: input.tasks.length,
        }),
        deps: fc.shuffledSubarray([...input.dependencies], {
          minLength: input.dependencies.length,
          maxLength: input.dependencies.length,
        }),
      }),
    );
    fc.assert(
      fc.property(withShuffle, ({ input, tasks, deps }) => {
        const a = sorted(ok(schedule(input)));
        expect(sorted(ok(schedule(input)))).toEqual(a);
        expect(sorted(ok(schedule({ tasks, dependencies: deps })))).toEqual(a);
      }),
      RUNS,
    );
  });

  it("3. 임의의 변경 뒤 증분 계산 = 전체 재계산", () => {
    let checked = 0;
    fc.assert(
      fc.property(validInput, fc.array(mutation, { minLength: 1, maxLength: 4 }), (input, ms) => {
        let next: ScheduleInput = input;
        ms.forEach((m, i) => {
          next = applyMutation(next, m, i);
        });
        fc.pre(validateSchedule(next).length === 0);
        checked++;
        const prev = ok(schedule(input));
        const inc = ok(reschedule(next, prev, changedTaskIds(input, next)));
        const full = ok(schedule(next));
        expect(sorted(inc)).toEqual(sorted(full));
        expect(inc.size).toBe(full.size);
      }),
      { numRuns: 1000 },
    );
    // 걸러지는 경우가 너무 많아 거의 시험하지 못하는 일이 없게
    expect(checked).toBeGreaterThan(500);
  });
});
