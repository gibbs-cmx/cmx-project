import { describe, expect, it } from "vitest";

import { schedule } from "./compute";
import { reschedule } from "./incremental";
import { dep, ok, sorted, span, task } from "./test-helpers";
import type { ScheduleInput } from "./types";

const base: ScheduleInput = {
  tasks: [
    task("s"),
    task("a", { parentId: "s", duration: 2 }),
    task("b", { parentId: "s", duration: 3 }),
    task("c", { duration: 1 }),
    task("x", { duration: 4 }), // a~c 와 무관
  ],
  dependencies: [dep("a", "b"), dep("b", "c")],
};

describe("reschedule", () => {
  it("바뀐 작업의 후행 · 상위만 다시 계산하고, 나머지는 이전 객체를 그대로 쓴다", () => {
    const prev = ok(schedule(base));
    const next: ScheduleInput = {
      ...base,
      tasks: base.tasks.map((t) => (t.id === "a" ? { ...t, duration: 5 } : t)),
    };
    const out = ok(reschedule(next, prev, ["a"]));
    expect(span(out, "a")).toEqual([0, 5]);
    expect(span(out, "b")).toEqual([5, 8]);
    expect(span(out, "c")).toEqual([8, 9]);
    expect(span(out, "s")).toEqual([0, 8]);
    expect(out.get("x")).toBe(prev.get("x"));
    expect(sorted(out)).toEqual(sorted(ok(schedule(next))));
  });

  it("의존성을 지우면 후행 작업을 넣는다", () => {
    const prev = ok(schedule(base));
    const next: ScheduleInput = { ...base, dependencies: [dep("a", "b")] };
    const out = ok(reschedule(next, prev, ["c"]));
    expect(span(out, "c")).toEqual([0, 1]);
  });

  it("작업을 지우면 옛 상위와 후행 작업을 넣는다 · 지운 작업은 결과에서 빠진다", () => {
    const prev = ok(schedule(base));
    const next: ScheduleInput = {
      tasks: base.tasks.filter((t) => t.id !== "b"),
      dependencies: [],
    };
    const out = ok(reschedule(next, prev, ["b", "s", "c"]));
    expect(out.has("b")).toBe(false);
    expect(span(out, "s")).toEqual([0, 2]);
    expect(span(out, "c")).toEqual([0, 1]);
    expect(sorted(out)).toEqual(sorted(ok(schedule(next))));
  });

  it("이전 결과에 없는 작업은 넣지 않아도 계산한다", () => {
    const prev = ok(schedule(base));
    const next: ScheduleInput = {
      tasks: [...base.tasks, task("n", { parentId: "s", duration: 9 })],
      dependencies: base.dependencies,
    };
    // 규칙대로면 상위 s 도 넣어야 하지만, 새 작업에서 상위로 번지므로 빠뜨려도 맞는다
    const out = ok(reschedule(next, prev, []));
    expect(span(out, "n")).toEqual([0, 9]);
    expect(span(out, "s")).toEqual([0, 9]);
  });

  it("잘못된 입력이면 오류를 돌려준다", () => {
    const prev = ok(schedule(base));
    const r = reschedule({ ...base, dependencies: [...base.dependencies, dep("c", "a")] }, prev, [
      "a",
    ]);
    expect(r.ok).toBe(false);
  });
});
