/**
 * property test (Phase 2-A 지시서)
 * 1. 유효한 command 열을 적용한 뒤 되돌리는 command 를 거꾸로 적용하면 처음 상태와 같다
 * 2. 적용에 성공한 상태는 항상 validateSchedule 를 통과한다 (+ 상태 불변식)
 * 3. command 적용 + 증분 계산 = command 적용 + 전체 계산
 * (4. sortKey 는 sort-key.spec.ts)
 */

import { validateSchedule } from "@plan/scheduler";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { applyCommand, applyCommands } from "./apply";
import { calendarOf, computeState, recomputeState, toSchedulerInput } from "./compute";
import { op, toCommand, type Op } from "./test-arbitraries";
import { EMPTY, computed, normalized } from "./test-helpers";
import type { GanttCommand, GanttState } from "./types";

/** 편집을 차례로 적용 — 실패한 것은 건너뛰고, 성공할 때마다 계산한다 (화면과 같이) */
function run(
  start: GanttState,
  ops: readonly Op[],
  seqBase: number,
  onApplied?: (
    before: GanttState,
    command: GanttCommand,
    after: GanttState,
    inverse: GanttCommand[],
  ) => void,
): GanttState {
  let state = start;
  ops.forEach((o, i) => {
    const command = toCommand(state, o, seqBase + i);
    if (!command) return;
    const r = applyCommand(state, command);
    if (!r.ok) return;
    const next = computed(r.state).state;
    onApplied?.(state, command, next, r.inverse);
    state = next;
  });
  return state;
}

/** 상태 불변식 */
function expectInvariants(state: GanttState): void {
  const cal = calendarOf(state);
  if (!cal.ok) throw new Error("캘린더");
  expect(validateSchedule(toSchedulerInput(state, cal.calendar))).toEqual([]);
  const ids = new Set(state.tasks.map((t) => t.id));
  const keys = new Set<string>();
  for (const t of state.tasks) {
    // manual ⇔ 정한 시작일이 있고, 그 날은 근무일
    if (t.mode === "manual") {
      expect(t.manualStart).not.toBeNull();
      expect(cal.calendar.isWorkingDay(t.manualStart!)).toBe(true);
    } else {
      expect(t.manualStart).toBeNull();
    }
    if (t.parentId !== null) expect(ids.has(t.parentId)).toBe(true);
    // 같은 상위 아래 sortKey 는 겹치지 않는다
    const key = JSON.stringify([t.parentId, t.sortKey]);
    expect(keys.has(key)).toBe(false);
    keys.add(key);
  }
}

describe("property", () => {
  it("1. 적용 후 되돌리는 command 를 거꾸로 적용하면 처음 상태와 같다", () => {
    let undone = 0;
    fc.assert(
      fc.property(
        fc.array(op, { maxLength: 15 }),
        fc.array(op, { minLength: 1, maxLength: 15 }),
        (setup, edits) => {
          const s0 = run(EMPTY, setup, 0);
          const inverses: GanttCommand[][] = [];
          const end = run(s0, edits, 1000, (_b, _c, _a, inverse) => inverses.push(inverse));
          let state = end;
          for (const inverse of [...inverses].reverse()) {
            const r = applyCommands(state, inverse);
            if (!r.ok) throw new Error(`되돌리기 실패: ${JSON.stringify(r.error)}`);
            state = computed(r.state).state;
            undone++;
          }
          expect(normalized(state)).toEqual(normalized(s0));
        },
      ),
      { numRuns: 400 },
    );
    expect(undone).toBeGreaterThan(400);
  });

  it("2. 적용에 성공한 상태는 항상 validateSchedule 를 통과한다", () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        run(EMPTY, ops, 0, (_b, _c, after) => expectInvariants(after));
      }),
      { numRuns: 300 },
    );
  });

  it("3. command 적용 + 증분 계산 = command 적용 + 전체 계산 (묶음 포함)", () => {
    let compared = 0;
    fc.assert(
      fc.property(
        fc.array(op, { maxLength: 20 }),
        fc.array(op, { minLength: 1, maxLength: 5 }),
        (setup, edits) => {
          const prev = computed(run(EMPTY, setup, 0));
          // 묶음: 차례로 적용해 보며 성공하는 command 만 모은다
          const commands: GanttCommand[] = [];
          let probe = prev.state;
          edits.forEach((o, i) => {
            const c = toCommand(probe, o, 1000 + i);
            if (!c) return;
            const r = applyCommand(probe, c);
            if (!r.ok) return;
            commands.push(c);
            probe = r.state;
          });
          fc.pre(commands.length > 0);
          const r = applyCommands(prev.state, commands);
          if (!r.ok) throw new Error(`묶음 실패: ${JSON.stringify(r.error)}`);
          const inc = recomputeState(prev, r.state, r.changedTaskIds);
          const full = computeState(r.state);
          if (!inc.ok || !full.ok) throw new Error("계산 실패");
          expect(normalized(inc.state)).toEqual(normalized(full.state));
          expect(inc.violations).toEqual(full.violations);
          compared++;
        },
      ),
      { numRuns: 500 },
    );
    expect(compared).toBeGreaterThan(300);
  });
});
