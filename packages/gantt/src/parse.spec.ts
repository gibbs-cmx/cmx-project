import { describe, expect, it } from "vitest";

import { isStorableText } from "./limits";
import { parseCommand, parseCommands } from "./parse";

describe("parseCommand", () => {
  it("올바른 command 는 그대로", () => {
    const values = [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V" },
      {
        type: "CreateTask",
        taskId: "a-1_B",
        parentId: "p",
        sortKey: "V",
        name: "설계",
        mode: "manual",
        duration: 0,
        progress: 100,
        manualStart: "2026-11-16",
      },
      { type: "UpdateTask", taskId: "a", startDate: "2026-11-21" },
      { type: "UpdateTask", taskId: "a", name: "" },
      { type: "MoveTask", taskId: "a", parentId: null, sortKey: "0z" },
      { type: "IndentTask", taskId: "a" },
      { type: "DeleteTask", taskId: "a" },
      {
        type: "AddDependency",
        dependencyId: "d",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "SS",
        lag: -10000,
      },
      { type: "UpdateDependency", dependencyId: "d", lag: 3 },
      { type: "RemoveDependency", dependencyId: "d" },
    ];
    for (const v of values) expect(parseCommand(v)).toEqual({ ok: true, command: v });
  });

  it.each([
    [null, undefined],
    [[], undefined],
    [{ type: "Nope" }, "type"],
    [{ type: "DeleteTask" }, "taskId"],
    [{ type: "DeleteTask", taskId: "a", extra: 1 }, "extra"],
    [{ type: "DeleteTask", taskId: "" }, "taskId"],
    [{ type: "DeleteTask", taskId: "a".repeat(37) }, "taskId"],
    [{ type: "DeleteTask", taskId: "한글" }, "taskId"],
    [{ type: "CreateTask", taskId: "a", sortKey: "V" }, "parentId"],
    [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", name: "x".repeat(201) },
      "name",
    ],
    [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", duration: 1.5 }, "duration"],
    [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", duration: 10001 },
      "duration",
    ],
    [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", progress: 101 }, "progress"],
    [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", mode: "x" }, "mode"],
    [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", manualStart: "2026-11-16" },
      "manualStart",
    ],
    [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", mode: "manual" },
      "manualStart",
    ],
    [{ type: "UpdateTask", taskId: "a" }, undefined],
    [{ type: "UpdateTask", taskId: "a", startDate: "2026-02-30" }, "startDate"],
    [{ type: "UpdateTask", taskId: "a", mode: "auto", startDate: "2026-11-16" }, "startDate"],
    [
      {
        type: "AddDependency",
        dependencyId: "d",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FF",
        lag: 0,
      },
      "dependencyType",
    ],
    [
      {
        type: "AddDependency",
        dependencyId: "d",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 10001,
      },
      "lag",
    ],
    [
      {
        type: "AddDependency",
        dependencyId: "d",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
      },
      "lag",
    ],
    [{ type: "UpdateDependency", dependencyId: "d" }, undefined],
  ])("틀린 모양 %j → INVALID_COMMAND (%s)", (value, field) => {
    const r = parseCommand(value);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("INVALID_COMMAND");
    expect(r.error.field).toBe(field);
    expect(r.error.message).not.toBe("");
  });
});

describe("이름 — 저장할 수 없는 글자", () => {
  const create = (name: string) => ({
    type: "CreateTask",
    taskId: "a",
    parentId: null,
    sortKey: "V",
    name,
  });

  it.each(["\u0000", "앞\u0000뒤", "\uD800", "끝\uDBFF", "\uDC00앞", "\uDE00\uD83D"])(
    "NUL · 짝이 없는 서러게이트는 INVALID_COMMAND(name) — %j",
    (name) => {
      expect(parseCommand(create(name))).toMatchObject({
        ok: false,
        error: { code: "INVALID_COMMAND", field: "name" },
      });
      expect(parseCommand({ type: "UpdateTask", taskId: "a", name })).toMatchObject({
        ok: false,
        error: { field: "name" },
      });
    },
  );

  it.each(["", "줄\n바꿈", "탭\t", "이모지 😀", "\uD83D\uDE00", "한글 English 123"])(
    "그 밖의 글자는 받는다 — %j",
    (name) => {
      expect(parseCommand(create(name)).ok).toBe(true);
    },
  );

  it("isStorableText — 길이는 보지 않는다", () => {
    expect(isStorableText("x".repeat(1000))).toBe(true);
    expect(isStorableText("a\u0000")).toBe(false);
    expect(isStorableText("\uD800")).toBe(false);
    expect(isStorableText("😀")).toBe(true);
  });
});

describe("parseCommand — 자기 속성 · 새 객체", () => {
  it("입력 객체가 아니라 복사본을 돌려준다 — 나중에 입력을 고쳐도 command 는 그대로", () => {
    const input: Record<string, unknown> = { type: "DeleteTask", taskId: "a" };
    const r = parseCommand(input);
    if (!r.ok) throw new Error("실패");
    expect(r.command).not.toBe(input);
    input.taskId = "b";
    expect(r.command).toEqual({ type: "DeleteTask", taskId: "a" });
  });

  it("값이 undefined 인 선택 필드는 복사하지 않는다", () => {
    const r = parseCommand({ type: "UpdateTask", taskId: "a", name: "x", duration: undefined });
    expect(r).toEqual({ ok: true, command: { type: "UpdateTask", taskId: "a", name: "x" } });
    expect(r.ok && Object.keys(r.command)).toEqual(["type", "taskId", "name"]);
  });

  it("프로토타입에서 물려받은 필드는 읽지 않는다", () => {
    const hidden: unknown = Object.create({ type: "DeleteTask", taskId: "t1" });
    expect(parseCommand(hidden)).toMatchObject({ ok: false, error: { field: "type" } });
  });
});

describe("parseCommands", () => {
  it("배열이 아니면 오류, 틀린 command 는 위치와 함께", () => {
    expect(parseCommands({}).ok).toBe(false);
    expect(
      parseCommands([{ type: "IndentTask", taskId: "a" }, { type: "IndentTask" }]),
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_COMMAND", commandIndex: 1, field: "taskId" },
    });
    expect(parseCommands([])).toEqual({ ok: true, commands: [] });
  });
});
