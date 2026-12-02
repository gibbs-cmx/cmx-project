import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { applyCommand, applyCommands } from "./apply";
import { insertBelowSlot, outdentCommands, rekeyCommands } from "./layout";
import { taskRows } from "./rows";
import { sortKeyBetween } from "./sort-key";
import { op, toCommand } from "./test-arbitraries";
import { EMPTY, applied, build, computed, create, link, taskOf } from "./test-helpers";
import type { GanttState } from "./types";

const order = (s: GanttState) => taskRows(s).map((r) => r.taskId);
const shape = (s: GanttState) => taskRows(s).map((r) => [r.taskId, r.depth, r.wbs]);

function ok<T>(r: ({ ok: true } & T) | { ok: false }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`);
  return r;
}

describe("outdentCommands — 내어쓰기 (Q6)", () => {
  // 행: p(1), p1(2), p2(3), p2a(4), p3(5), p4(6), q(7)
  const base = build([
    create("p", "V"),
    create("p1", "V", { parentId: "p" }),
    create("p2", "W", { parentId: "p" }),
    create("p2a", "V", { parentId: "p2" }),
    create("p3", "X", { parentId: "p" }),
    create("p4", "Y", { parentId: "p" }),
    create("q", "W"),
  ]);

  it("상위 바로 뒤 형제가 되고, 뒤 형제들은 기존 하위 뒤에 순서대로 들어간다 · 행 순서 그대로", () => {
    const { commands } = ok(outdentCommands(base, "p2"));
    const after = applied(applyCommands(base, commands)).state;
    expect(order(after)).toEqual(order(base));
    expect(shape(after)).toEqual([
      ["p", 0, "1"],
      ["p1", 1, "1.1"],
      ["p2", 0, "2"],
      ["p2a", 1, "2.1"],
      ["p3", 1, "2.2"],
      ["p4", 1, "2.3"],
      ["q", 0, "3"],
    ]);
  });

  it("뒤 형제가 없으면 내어쓴 작업만 옮긴다", () => {
    const { commands } = ok(outdentCommands(base, "p4"));
    expect(commands).toHaveLength(1);
    const after = applied(applyCommands(base, commands)).state;
    expect(taskOf(after, "p4").parentId).toBeNull();
    expect(order(after)).toEqual(order(base));
  });

  it("되돌리기는 지금 구조 그대로 (inverse)", () => {
    const { commands } = ok(outdentCommands(base, "p2"));
    const r = applied(applyCommands(base, commands));
    const back = applied(applyCommands(r.state, r.inverse)).state;
    expect(shape(back)).toEqual(shape(base));
    expect(back.tasks.map((t) => [t.id, t.parentId, t.sortKey]).sort()).toEqual(
      base.tasks.map((t) => [t.id, t.parentId, t.sortKey]).sort(),
    );
  });

  it("최상위면 NO_PARENT, 없는 작업이면 TASK_NOT_FOUND", () => {
    expect(outdentCommands(base, "p")).toMatchObject({ ok: false, error: { code: "NO_PARENT" } });
    expect(outdentCommands(base, "zz")).toMatchObject({
      ok: false,
      error: { code: "TASK_NOT_FOUND" },
    });
  });

  it("의존성이 걸린 작업 + 뒤 형제가 있으면 요약 의존성이 된다 (Q2, 2026-12-01 수정안)", () => {
    const withDep = build([link("p3", "q")], base);
    const { commands } = ok(outdentCommands(withDep, "p3"));
    // p3 뒤에 p4 가 있으므로 p4 가 p3 아래로 들어가고, p3 → q 는 요약 의존성이 된다
    const after = applied(applyCommands(withDep, commands)).state;
    expect(taskOf(after, "p4").parentId).toBe("p3");
    expect(after.dependencies.map((d) => d.id)).toEqual(["p3_q"]);
  });
});

describe("insertBelowSlot — 행 바로 아래에 넣을 자리", () => {
  const base = build([
    create("a", "V"),
    create("a1", "V", { parentId: "a" }),
    create("a2", "W", { parentId: "a" }),
    create("b", "W"),
  ]);

  it("펼친 요약 작업 아래면 첫 하위가 아니라 같은 깊이의 다음 형제", () => {
    const s = ok(insertBelowSlot(base, "a"));
    expect(s.parentId).toBeNull();
    expect(s.sortKey > "V" && s.sortKey < "W").toBe(true);
    expect(s.prefix).toEqual([]);
    const after = build(
      [{ type: "CreateTask", taskId: "n", parentId: s.parentId, sortKey: s.sortKey }],
      base,
    );
    expect(order(after)).toEqual(["a", "a1", "a2", "n", "b"]);
  });

  it("하위 작업 아래 · 마지막 행 아래 · null = 최상위 맨 뒤", () => {
    const s1 = ok(insertBelowSlot(base, "a1"));
    expect(s1.parentId).toBe("a");
    const s2 = ok(insertBelowSlot(base, "b"));
    expect(s2.parentId).toBeNull();
    expect(s2.sortKey > "W").toBe(true);
    const s3 = ok(insertBelowSlot(EMPTY, null));
    expect(s3).toMatchObject({ parentId: null, sortKey: "V", prefix: [] });
    expect(insertBelowSlot(base, "zz")).toMatchObject({ ok: false });
  });

  it("키가 다했으면 형제 키를 다시 매기는 prefix 를 붙인다 — 적용하면 바로 아래에 들어간다", () => {
    // a 와 b 사이를 255자까지 채운다
    let lo = "V";
    for (;;) {
      try {
        lo = sortKeyBetween(lo, "W");
      } catch {
        break;
      }
    }
    const s = build([create("a", lo), create("b", "W")]);
    expect(() => sortKeyBetween(lo, "W")).toThrow(RangeError);
    const slot = ok(insertBelowSlot(s, "a"));
    expect(slot.prefix.length).toBeGreaterThan(0);
    const after = build(
      [
        ...slot.prefix,
        { type: "CreateTask", taskId: "n", parentId: slot.parentId, sortKey: slot.sortKey },
      ],
      s,
    );
    expect(order(after)).toEqual(["a", "n", "b"]);
  });
});

describe("rekeyCommands", () => {
  it("순서는 그대로, 짧은 새 키, 적용하는 동안 겹치지 않는다", () => {
    const s = build([
      create("c", "X"),
      create("a", "V"),
      create("b", "W"),
      create("b1", "V", { parentId: "b" }),
    ]);
    const commands = rekeyCommands(s, null);
    expect(commands.map((c) => c.taskId)).toEqual(["a", "b", "c"]);
    const after = applied(applyCommands(s, commands)).state;
    expect(shape(after)).toEqual(shape(s));
    expect(rekeyCommands(s, "zz")).toEqual([]);
  });
});

describe("property — 내어쓰기", () => {
  /** 편집을 적용해 만든 임의의 상태 */
  function randomState(ops: Parameters<typeof toCommand>[1][]): GanttState {
    let state = EMPTY;
    ops.forEach((o, i) => {
      const c = toCommand(state, o, i);
      if (!c) return;
      const r = applyCommand(state, c);
      if (r.ok) state = computed(r.state).state;
    });
    return state;
  }

  it("내어쓰기 전후로 화면 행 순서가 같다", () => {
    let checked = 0;
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), fc.nat(), (ops, pick) => {
        const s = randomState(ops);
        fc.pre(s.tasks.length > 0);
        const t = s.tasks[pick % s.tasks.length]!;
        const r = outdentCommands(s, t.id);
        if (!r.ok) {
          expect(t.parentId).toBeNull();
          return;
        }
        const a = applyCommands(s, r.commands);
        if (!a.ok) {
          // 뒤 형제가 내어쓴 작업 아래로 들어가며 조상 · 자손 사이 의존성이나 내포 순환이 생길 때만 (2026-12-01 수정안)
          expect(["HIERARCHY_DEPENDENCY", "DEPENDENCY_CYCLE"]).toContain(a.error.code);
          return;
        }
        expect(order(a.state)).toEqual(order(s));
        checked++;
      }),
      { numRuns: 400 },
    );
    expect(checked).toBeGreaterThan(50);
  });

  it("들여쓰기 → 내어쓰기 = 원래 구조 (들여쓴 작업은 늘 마지막 하위라 뒤 형제가 없다)", () => {
    let checked = 0;
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), fc.nat(), (ops, pick) => {
        const s = randomState(ops);
        fc.pre(s.tasks.length > 0);
        const t = s.tasks[pick % s.tasks.length]!;
        const indented = applyCommand(s, { type: "IndentTask", taskId: t.id });
        if (!indented.ok) return;
        const r = outdentCommands(indented.state, t.id);
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        expect(r.commands).toHaveLength(1);
        const back = applied(applyCommands(indented.state, r.commands)).state;
        expect(shape(back)).toEqual(shape(s));
        expect(taskOf(back, t.id).parentId).toBe(t.parentId);
        checked++;
      }),
      { numRuns: 1500 },
    );
    expect(checked).toBeGreaterThan(100);
  });
});
