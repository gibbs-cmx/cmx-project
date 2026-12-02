import { describe, expect, it } from "vitest";

import { applyCommand, applyCommands } from "./apply";
import {
  EMPTY,
  applied,
  build,
  computed,
  create,
  failed,
  link,
  normalized,
  taskOf,
} from "./test-helpers";
import type { GanttCommand, GanttState } from "./types";

/** 되돌리기를 적용해 처음 상태로 돌아가는지 (계산값까지) */
function expectUndo(before: GanttState, commands: GanttCommand[]): void {
  const r = applied(applyCommands(before, commands));
  const back = applied(applyCommands(r.state, r.inverse));
  expect(normalized(computed(back.state).state)).toEqual(normalized(computed(before).state));
}

describe("CreateTask", () => {
  it("기본값 auto · 기간 1 · 진척률 0 · 빈 이름 (Q4), 일정 시작일에 붙는다", () => {
    const s = build([create("a", "V")]);
    expect(taskOf(s, "a")).toEqual({
      id: "a",
      parentId: null,
      sortKey: "V",
      name: "",
      mode: "auto",
      duration: 1,
      progress: 0,
      manualStart: null,
      startDate: "2026-11-16",
      endDate: "2026-11-16",
      calcDuration: 1,
      calcProgress: 0,
    });
  });

  it("manual 작업 — 비근무일 시작일은 그 뒤 첫 근무일로 저장 (Q5)", () => {
    const s = build([create("a", "V", { mode: "manual", manualStart: "2026-11-21", duration: 2 })]);
    expect(taskOf(s, "a")).toMatchObject({
      manualStart: "2026-11-23",
      startDate: "2026-11-23",
      endDate: "2026-11-24",
    });
  });

  it("되돌리면 DeleteTask", () => {
    const r = applied(applyCommand(EMPTY, create("a", "V")));
    expect(r.inverse).toEqual([{ type: "DeleteTask", taskId: "a" }]);
    expect(r.changedTaskIds).toEqual(["a"]);
  });

  it("오류 — 같은 id · 없는 상위 · 같은 sortKey · manual 인데 시작일 없음", () => {
    const s = build([create("a", "V")]);
    expect(failed(applyCommand(s, create("a", "W"))).code).toBe("DUPLICATE_TASK_ID");
    expect(failed(applyCommand(s, create("b", "W", { parentId: "x" }))).code).toBe(
      "PARENT_NOT_FOUND",
    );
    expect(failed(applyCommand(s, create("b", "V"))).code).toBe("DUPLICATE_SORT_KEY");
    expect(failed(applyCommand(s, create("b", "W", { mode: "manual" }))).code).toBe(
      "INVALID_COMMAND",
    );
  });

  it("의존성이 걸린 작업 아래에도 만들 수 있다 — 요약 의존성이 된다 (Q2, 2026-12-01 수정안)", () => {
    const s = build([create("a", "V", { duration: 3 }), create("b", "W"), link("a", "b")]);
    const r = applied(applyCommand(s, create("c", "V", { parentId: "a", duration: 2 })));
    const after = computed(r.state).state;
    // a 의 끝은 이제 하위 c 의 끝(11-17) — b 는 그 다음 날
    expect(taskOf(after, "a").endDate).toBe("2026-11-17");
    expect(taskOf(after, "b").startDate).toBe("2026-11-18");
  });
});

describe("UpdateTask", () => {
  const base = build([create("a", "V", { duration: 3 }), create("b", "W"), link("a", "b")]);

  it("준 필드만 고치고, 되돌리기는 옛 값", () => {
    const r = applied(
      applyCommand(base, { type: "UpdateTask", taskId: "a", name: "설계", duration: 5 }),
    );
    expect(taskOf(r.state, "a")).toMatchObject({ name: "설계", duration: 5, progress: 0 });
    expect(r.inverse).toEqual([{ type: "UpdateTask", taskId: "a", name: "", duration: 3 }]);
    expect(taskOf(computed(r.state).state, "b").startDate).toBe("2026-11-23");
  });

  it("auto 작업에 시작일을 넣으면 manual 이 되고 그 날짜를 쓴다 (Q1), 비근무일은 그 뒤 첫 근무일 (Q5)", () => {
    const r = applied(
      applyCommand(base, { type: "UpdateTask", taskId: "b", startDate: "2026-11-29" }),
    );
    const b = taskOf(computed(r.state).state, "b");
    expect(b).toMatchObject({ mode: "manual", manualStart: "2026-11-30", startDate: "2026-11-30" });
    expect(r.inverse).toEqual([{ type: "UpdateTask", taskId: "b", mode: "auto" }]);
  });

  it("다시 auto 로 바꾸면 계산값으로 돌아간다", () => {
    const m = build([{ type: "UpdateTask", taskId: "b", startDate: "2026-12-01" }], base);
    const r = applied(applyCommand(m, { type: "UpdateTask", taskId: "b", mode: "auto" }));
    expect(taskOf(computed(r.state).state, "b")).toMatchObject({
      mode: "auto",
      manualStart: null,
      startDate: "2026-11-19",
    });
    expect(r.inverse).toEqual([{ type: "UpdateTask", taskId: "b", startDate: "2026-12-01" }]);
  });

  it("mode 만 manual 로 바꾸면 지금 계산된 시작일을 쓴다", () => {
    const r = applied(applyCommand(base, { type: "UpdateTask", taskId: "b", mode: "manual" }));
    expect(taskOf(r.state, "b")).toMatchObject({ mode: "manual", manualStart: "2026-11-19" });
  });

  it("묶음 안에서 앞선 command 로 시작일이 바뀌었으면 바뀐 시작일을 쓴다", () => {
    const r = applied(
      applyCommands(base, [
        { type: "UpdateTask", taskId: "a", duration: 7 },
        { type: "UpdateTask", taskId: "b", mode: "manual" },
      ]),
    );
    // a 7일(11/16~11/24) → 11/25 공휴일 → b 11/26
    expect(taskOf(r.state, "b").manualStart).toBe("2026-11-26");
  });

  it("요약 작업은 이름만 고칠 수 있다", () => {
    const s = build([create("p", "V"), create("c", "V", { parentId: "p" })]);
    expect(failed(applyCommand(s, { type: "UpdateTask", taskId: "p", duration: 3 })).code).toBe(
      "SUMMARY_TASK_FIELD",
    );
    expect(
      failed(applyCommand(s, { type: "UpdateTask", taskId: "p", startDate: "2026-11-20" })).code,
    ).toBe("SUMMARY_TASK_FIELD");
    expect(applyCommand(s, { type: "UpdateTask", taskId: "p", name: "1단계" }).ok).toBe(true);
  });

  it("오류 — 없는 작업 · 고칠 항목 없음 · auto 와 시작일을 함께", () => {
    expect(failed(applyCommand(base, { type: "UpdateTask", taskId: "x", name: "a" })).code).toBe(
      "TASK_NOT_FOUND",
    );
    expect(failed(applyCommand(base, { type: "UpdateTask", taskId: "a" })).code).toBe(
      "INVALID_COMMAND",
    );
    expect(
      failed(
        applyCommand(base, {
          type: "UpdateTask",
          taskId: "a",
          mode: "auto",
          startDate: "2026-11-20",
        }),
      ),
    ).toMatchObject({ code: "INVALID_COMMAND", field: "startDate" });
  });
});

describe("요약 작업 ↔ 리프 (Q9)", () => {
  it("요약 작업이 되어도 자기 값을 보관하고, 다시 리프가 되면 되살아난다", () => {
    const s = build([
      create("p", "V", { mode: "manual", manualStart: "2026-11-18", duration: 4, progress: 30 }),
      create("q", "W"),
    ]);
    // 하위를 넣으면 요약 작업 — 계산값은 하위에서
    const withChild = build([create("c", "V", { parentId: "p", duration: 2, progress: 100 })], s);
    expect(taskOf(withChild, "p")).toMatchObject({
      mode: "manual",
      manualStart: "2026-11-18",
      duration: 4,
      progress: 30,
      startDate: "2026-11-16",
      calcDuration: 2,
      calcProgress: 100,
    });
    // 하위를 다른 곳으로 옮기면 다시 리프 — 보관한 값으로
    const moved = build(
      [{ type: "MoveTask", taskId: "c", parentId: "q", sortKey: "V" }],
      withChild,
    );
    expect(taskOf(moved, "p")).toMatchObject({
      startDate: "2026-11-18",
      endDate: "2026-11-23",
      calcDuration: 4,
      calcProgress: 30,
    });
    // 하위를 지워도 마찬가지
    const deleted = build([{ type: "DeleteTask", taskId: "c" }], withChild);
    expect(taskOf(deleted, "p")).toMatchObject({ startDate: "2026-11-18", calcProgress: 30 });
  });
});

describe("MoveTask", () => {
  const base = build([
    create("a", "V"),
    create("a1", "V", { parentId: "a" }),
    create("b", "W"),
    create("c", "X"),
    link("b", "c"),
  ]);

  it("다른 상위로 옮기고, 되돌리기는 옛 자리", () => {
    const r = applied(
      applyCommand(base, { type: "MoveTask", taskId: "c", parentId: "a", sortKey: "W" }),
    );
    expect(taskOf(r.state, "c")).toMatchObject({ parentId: "a", sortKey: "W" });
    expect(r.inverse).toEqual([{ type: "MoveTask", taskId: "c", parentId: null, sortKey: "X" }]);
    expect(new Set(r.changedTaskIds)).toEqual(new Set(["c", "a"]));
  });

  it("오류 — 자기 자신 · 자기 하위 아래로", () => {
    expect(
      failed(applyCommand(base, { type: "MoveTask", taskId: "a", parentId: "a", sortKey: "V" }))
        .code,
    ).toBe("INVALID_PARENT");
    expect(
      failed(applyCommand(base, { type: "MoveTask", taskId: "a", parentId: "a1", sortKey: "V" }))
        .code,
    ).toBe("INVALID_PARENT");
  });

  it("의존성이 걸린 작업 아래로 옮길 수 있다 (Q2, 2026-12-01 수정안)", () => {
    const r = applied(
      applyCommand(base, { type: "MoveTask", taskId: "a1", parentId: "b", sortKey: "V" }),
    );
    expect(taskOf(r.state, "a1").parentId).toBe("b");
  });

  it("오류 — 옮기면 의존성이 조상 · 자손 사이가 됨 · 내포 순환 (2026-12-01 수정안)", () => {
    // b → c 인데 c 를 b 아래로
    const e = failed(
      applyCommand(base, { type: "MoveTask", taskId: "c", parentId: "b", sortKey: "V" }),
    );
    expect(e).toMatchObject({ code: "HIERARCHY_DEPENDENCY", taskId: "c", dependencyId: "b_c" });
    // c → b → a(요약) 인데 c 를 a 아래로 옮기면 c 가 b 뒤여야 하면서 b 보다 먼저
    const s = build([
      create("a", "V"),
      create("a1", "V", { parentId: "a" }),
      create("b", "W"),
      create("c", "X"),
      link("b", "a"),
      link("c", "b"),
    ]);
    const e2 = failed(
      applyCommand(s, { type: "MoveTask", taskId: "c", parentId: "a", sortKey: "W" }),
    );
    expect(e2.code).toBe("DEPENDENCY_CYCLE");
    expect(e2.message).toContain("옮기면 의존성이 순환합니다");
  });

  it("오류 — 같은 sortKey", () => {
    expect(
      failed(applyCommand(base, { type: "MoveTask", taskId: "c", parentId: null, sortKey: "W" }))
        .code,
    ).toBe("DUPLICATE_SORT_KEY");
  });

  it("같은 상위 안에서 순서만 바꾸기", () => {
    const r = applied(
      applyCommand(base, { type: "MoveTask", taskId: "c", parentId: null, sortKey: "U" }),
    );
    expect(taskOf(r.state, "c").sortKey).toBe("U");
  });
});

describe("IndentTask", () => {
  it("바로 위 형제의 마지막 하위가 된다", () => {
    const s = build([
      create("a", "V"),
      create("a1", "V", { parentId: "a" }),
      create("a2", "W", { parentId: "a" }),
      create("b", "W"),
    ]);
    const r = applied(applyCommand(s, { type: "IndentTask", taskId: "b" }));
    const b = taskOf(r.state, "b");
    expect(b.parentId).toBe("a");
    expect(b.sortKey > "W").toBe(true);
    expect(r.inverse).toEqual([{ type: "MoveTask", taskId: "b", parentId: null, sortKey: "W" }]);
  });

  it("위 형제에 하위가 없으면 첫 하위가 된다", () => {
    const s = build([create("a", "V"), create("b", "W")]);
    expect(
      taskOf(applied(applyCommand(s, { type: "IndentTask", taskId: "b" })).state, "b"),
    ).toMatchObject({
      parentId: "a",
    });
  });

  it("오류 — 위 형제가 없음. 위 형제에 의존성이 있어도 들여쓸 수 있다 (Q2, 2026-12-01 수정안)", () => {
    const s = build([create("a", "V"), create("b", "W"), create("c", "X"), link("a", "c")]);
    expect(failed(applyCommand(s, { type: "IndentTask", taskId: "a" })).code).toBe(
      "NO_PREVIOUS_SIBLING",
    );
    const r = applied(applyCommand(s, { type: "IndentTask", taskId: "b" }));
    expect(taskOf(r.state, "b").parentId).toBe("a");
  });

  it("오류 — 들여쓰면 자기 선행의 하위가 됨 (HIERARCHY_DEPENDENCY)", () => {
    const s = build([create("a", "V"), create("b", "W"), link("a", "b")]);
    expect(failed(applyCommand(s, { type: "IndentTask", taskId: "b" })).code).toBe(
      "HIERARCHY_DEPENDENCY",
    );
  });
});

describe("DeleteTask", () => {
  const base = build([
    create("a", "V", { name: "묶음" }),
    create("a1", "V", { parentId: "a", mode: "manual", manualStart: "2026-11-18" }),
    create("a2", "W", { parentId: "a", duration: 3 }),
    create("a21", "V", { parentId: "a2" }),
    create("b", "W"),
    create("c", "X"),
    link("a1", "b"),
    link("b", "c"),
    link("a21", "c", "SS", 2),
  ]);

  it("하위 작업과 거기 걸린 의존성까지 지운다", () => {
    const r = applied(applyCommand(base, { type: "DeleteTask", taskId: "a" }));
    expect(r.state.tasks.map((t) => t.id).sort()).toEqual(["b", "c"]);
    expect(r.state.dependencies.map((d) => d.id)).toEqual(["b_c"]);
    expect(new Set(r.changedTaskIds)).toEqual(new Set(["b", "c"]));
  });

  it("되돌리기는 상위부터 다시 만들고 의존성을 다시 건다", () => {
    const r = applied(applyCommand(base, { type: "DeleteTask", taskId: "a" }));
    expect(r.inverse.map((c) => c.type)).toEqual([
      "CreateTask",
      "CreateTask",
      "CreateTask",
      "CreateTask",
      "AddDependency",
      "AddDependency",
    ]);
    expectUndo(base, [{ type: "DeleteTask", taskId: "a" }]);
  });

  it("없는 작업이면 오류", () => {
    expect(failed(applyCommand(base, { type: "DeleteTask", taskId: "zz" })).code).toBe(
      "TASK_NOT_FOUND",
    );
  });
});

describe("AddDependency · UpdateDependency · RemoveDependency", () => {
  const base = build([
    create("p", "V"),
    create("p1", "V", { parentId: "p" }),
    create("a", "W", { duration: 2 }),
    create("b", "X"),
    create("c", "Y"),
    link("a", "b"),
    link("b", "c"),
  ]);

  it("추가 · 되돌리기", () => {
    const r = applied(applyCommand(base, link("a", "c", "SS", 1)));
    expect(r.inverse).toEqual([{ type: "RemoveDependency", dependencyId: "a_c" }]);
    expect(r.changedTaskIds).toEqual(["c"]);
  });

  it("순환이면 순환에 든 작업 id 와 이름을 담는다", () => {
    const named = build([{ type: "UpdateTask", taskId: "a", name: "설계" }], base);
    const e = failed(applyCommand(named, link("c", "a")));
    expect(e).toMatchObject({ code: "DEPENDENCY_CYCLE", taskIds: ["a", "b", "c"] });
    expect(e.message).toBe(
      "의존성이 순환합니다: 「설계」 → 이름 없는 작업 → 이름 없는 작업 → 「설계」",
    );
  });

  it("요약 작업에도 걸 수 있다 — 선행 · 후행 (2026-12-01 수정안)", () => {
    const pc = applied(applyCommand(base, link("p", "c")));
    expect(pc.changedTaskIds).toEqual(["c"]);
    const cp = applied(applyCommand(base, link("c", "p")));
    expect(cp.changedTaskIds).toEqual(["p"]);
    // c 가 끝난 뒤 p 의 하위 p1 이 시작한다 (a 2일 → b → c: c 는 11-19, p1 은 11-20)
    const after = computed(cp.state).state;
    expect(taskOf(after, "c").startDate).toBe("2026-11-19");
    expect(taskOf(after, "p1").startDate).toBe("2026-11-20");
    expect(taskOf(after, "p").startDate).toBe("2026-11-20");
  });

  it("요약 ↔ 하위 내포를 거치는 순환도 막는다 (p1 → a → b → c → p)", () => {
    const s = build([link("p1", "a")], base);
    const e = failed(applyCommand(s, link("c", "p")));
    expect(e.code).toBe("DEPENDENCY_CYCLE");
    expect(e.taskIds).toEqual(expect.arrayContaining(["p", "p1", "a", "b", "c"]));
  });

  it("요약에 걸린 의존성을 manual 하위가 어기면 그 하위에 위반 표시", () => {
    const s = build(
      [
        create("m", "Z", { parentId: "p", mode: "manual", manualStart: "2026-11-16" }),
        link("c", "p"),
      ],
      base,
    );
    const r = computed(s);
    expect(r.violations["m"]).toEqual(["c_p"]);
    expect(r.violations["p"]).toBeUndefined();
  });

  it("오류 — 자기 자신 · 같은 쌍(타입이 달라도) · 조상 · 자손 · 없는 작업 · 같은 id", () => {
    expect(failed(applyCommand(base, link("a", "a"))).code).toBe("SELF_DEPENDENCY");
    expect(
      failed(applyCommand(base, { ...link("a", "b", "SS"), dependencyId: "other" })).code,
    ).toBe("DUPLICATE_DEPENDENCY_PAIR");
    expect(failed(applyCommand(base, link("p", "p1"))).code).toBe("HIERARCHY_DEPENDENCY");
    expect(failed(applyCommand(base, link("p1", "p"))).code).toBe("HIERARCHY_DEPENDENCY");
    expect(failed(applyCommand(base, link("a", "zz"))).code).toBe("TASK_NOT_FOUND");
    expect(failed(applyCommand(base, { ...link("a", "c"), dependencyId: "a_b" })).code).toBe(
      "DUPLICATE_DEPENDENCY_ID",
    );
  });

  it("타입 · lag 고치기와 되돌리기", () => {
    const r = applied(
      applyCommand(base, {
        type: "UpdateDependency",
        dependencyId: "a_b",
        dependencyType: "SS",
        lag: 1,
      }),
    );
    expect(r.state.dependencies.find((d) => d.id === "a_b")).toMatchObject({ type: "SS", lag: 1 });
    expect(r.inverse).toEqual([
      { type: "UpdateDependency", dependencyId: "a_b", dependencyType: "FS", lag: 0 },
    ]);
    expect(taskOf(computed(r.state).state, "b").startDate).toBe("2026-11-17");
  });

  it("지우기와 되돌리기", () => {
    const r = applied(applyCommand(base, { type: "RemoveDependency", dependencyId: "b_c" }));
    expect(r.state.dependencies.map((d) => d.id)).toEqual(["a_b"]);
    expect(r.inverse).toEqual([link("b", "c")]);
    expect(failed(applyCommand(base, { type: "RemoveDependency", dependencyId: "zz" })).code).toBe(
      "DEPENDENCY_NOT_FOUND",
    );
  });
});

describe("applyCommands — 묶음", () => {
  it("하나라도 실패하면 전체 실패 + 몇 번째인지, 입력 상태는 그대로", () => {
    const before = JSON.stringify(EMPTY);
    const e = failed(applyCommands(EMPTY, [create("a", "V"), create("b", "W"), link("a", "zz")]));
    expect(e).toMatchObject({ code: "TASK_NOT_FOUND", commandIndex: 2 });
    expect(JSON.stringify(EMPTY)).toBe(before);
  });

  it("앞 command 의 결과 위에서 뒤 command 를 검사한다", () => {
    expect(applyCommands(EMPTY, [create("a", "V"), create("b", "W"), link("a", "b")]).ok).toBe(
      true,
    );
  });

  it("되돌리기는 묶음 전체를 거꾸로", () => {
    const s = build([create("a", "V")]);
    expectUndo(s, [
      create("b", "W"),
      { type: "UpdateTask", taskId: "a", duration: 4, name: "x" },
      { type: "UpdateTask", taskId: "b", mode: "manual" },
      { type: "IndentTask", taskId: "b" },
      create("c", "X"),
      link("b", "c"),
      { type: "DeleteTask", taskId: "a" },
    ]);
  });

  it("모양이 틀린 command 는 INVALID_COMMAND", () => {
    const bad = { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V0" } as const;
    expect(failed(applyCommand(EMPTY, bad))).toMatchObject({
      code: "INVALID_COMMAND",
      field: "sortKey",
    });
  });
});
