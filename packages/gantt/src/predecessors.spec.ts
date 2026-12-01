import { describe, expect, it } from "vitest";

import { applyCommands } from "./apply";
import {
  formatPredecessors,
  parsePredecessors,
  predecessorCommands,
  predecessorText,
} from "./predecessors";
import { taskRows } from "./rows";
import { applied, build, create, link } from "./test-helpers";

describe("parsePredecessors", () => {
  it("DOMAIN.md 6장 예시", () => {
    expect(parsePredecessors("3")).toEqual({ ok: true, entries: [{ row: 3, type: "FS", lag: 0 }] });
    expect(parsePredecessors("3FS+2")).toEqual({
      ok: true,
      entries: [{ row: 3, type: "FS", lag: 2 }],
    });
    expect(parsePredecessors("5SS-1")).toEqual({
      ok: true,
      entries: [{ row: 5, type: "SS", lag: -1 }],
    });
    expect(parsePredecessors("3,5SS+2")).toEqual({
      ok: true,
      entries: [
        { row: 3, type: "FS", lag: 0 },
        { row: 5, type: "SS", lag: 2 },
      ],
    });
  });

  it("빈칸 · 공백 · 소문자 · 타입 없는 lag", () => {
    expect(parsePredecessors("")).toEqual({ ok: true, entries: [] });
    expect(parsePredecessors("   ")).toEqual({ ok: true, entries: [] });
    expect(parsePredecessors(" 3 ss + 2 , 4 ")).toEqual({
      ok: true,
      entries: [
        { row: 3, type: "SS", lag: 2 },
        { row: 4, type: "FS", lag: 0 },
      ],
    });
    expect(parsePredecessors("3+2")).toEqual({
      ok: true,
      entries: [{ row: 3, type: "FS", lag: 2 }],
    });
    expect(parsePredecessors("3-0")).toEqual({
      ok: true,
      entries: [{ row: 3, type: "FS", lag: 0 }],
    });
  });

  it("오류 — 위치와 이유", () => {
    expect(parsePredecessors("3FF")).toEqual({
      ok: false,
      error: { position: 1, message: "종류는 FS 또는 SS 만 쓸 수 있습니다." },
    });
    expect(parsePredecessors("3,")).toMatchObject({ ok: false, error: { position: 2 } });
    expect(parsePredecessors(",3")).toMatchObject({ ok: false, error: { position: 0 } });
    expect(parsePredecessors("0")).toMatchObject({ ok: false, error: { position: 0 } });
    expect(parsePredecessors("FS")).toMatchObject({
      ok: false,
      error: { position: 0, message: "행 번호가 필요합니다." },
    });
    expect(parsePredecessors("3+")).toMatchObject({
      ok: false,
      error: { position: 1, message: "lag 숫자가 필요합니다." },
    });
    expect(parsePredecessors("3 4")).toMatchObject({
      ok: false,
      error: { position: 2, message: "알 수 없는 글자입니다: 4" },
    });
    expect(parsePredecessors("3,3SS")).toMatchObject({
      ok: false,
      error: { position: 2, message: "3행을 두 번 적었습니다." },
    });
    expect(parsePredecessors("3+10001")).toMatchObject({ ok: false, error: { position: 1 } });
    expect(parsePredecessors("5FS+1.5")).toEqual({
      ok: false,
      error: { position: 3, message: "lag 는 정수만 쓸 수 있습니다." },
    });
    expect(parsePredecessors("2, 5SS-0.5")).toMatchObject({
      ok: false,
      error: { position: 6, message: "lag 는 정수만 쓸 수 있습니다." },
    });
  });
});

describe("formatPredecessors", () => {
  it("FS · lag 0 은 번호만, 나머지는 타입과 lag", () => {
    expect(
      formatPredecessors([
        { row: 3, type: "FS", lag: 0 },
        { row: 4, type: "SS", lag: 0 },
        { row: 5, type: "FS", lag: 2 },
        { row: 6, type: "SS", lag: -1 },
      ]),
    ).toBe("3,4SS,5FS+2,6SS-1");
    expect(formatPredecessors([])).toBe("");
  });

  it("파싱 → 표기 → 파싱 왕복", () => {
    for (const text of ["3", "3FS+2", "5SS-1", "3,5SS+2", "1SS,2FS-3"]) {
      const a = parsePredecessors(text);
      if (!a.ok) throw new Error(text);
      expect(formatPredecessors(a.entries)).toBe(text);
    }
  });
});

describe("predecessorText · predecessorCommands", () => {
  // 행: 1 a, 2 b, 3 c, 4 d
  const state = build([
    create("a", "V"),
    create("b", "W"),
    create("c", "X"),
    create("d", "Y"),
    link("a", "d"),
    link("c", "d", "SS", 2),
  ]);
  const rows = taskRows(state);
  let n = 0;
  const makeId = () => `new${++n}`;

  it("작업의 선행 작업 칸 글자", () => {
    expect(predecessorText(state, rows, "d")).toBe("1,3SS+2");
    expect(predecessorText(state, rows, "a")).toBe("");
  });

  it("고친 칸 → 지우기 · 고치기 · 더하기 command", () => {
    n = 0;
    const r = predecessorCommands(state, rows, "d", "3FS+1, 2", makeId);
    expect(r).toEqual({
      ok: true,
      commands: [
        { type: "RemoveDependency", dependencyId: "a_d" },
        { type: "UpdateDependency", dependencyId: "c_d", dependencyType: "FS", lag: 1 },
        {
          type: "AddDependency",
          dependencyId: "new1",
          predecessorId: "b",
          successorId: "d",
          dependencyType: "FS",
          lag: 0,
        },
      ],
    });
    if (!r.ok) return;
    const next = applied(applyCommands(state, r.commands)).state;
    expect(predecessorText(next, rows, "d")).toBe("2,3FS+1");
  });

  it("바뀐 것이 없으면 빈 목록", () => {
    expect(predecessorCommands(state, rows, "d", "3ss+2,1", makeId)).toEqual({
      ok: true,
      commands: [],
    });
  });

  it("없는 행 · 자기 자신은 위치와 함께 오류", () => {
    expect(predecessorCommands(state, rows, "d", "1,9", makeId)).toEqual({
      ok: false,
      error: { position: 2, message: "9행이 없습니다." },
    });
    expect(predecessorCommands(state, rows, "d", "4", makeId)).toEqual({
      ok: false,
      error: { position: 0, message: "자기 자신을 선행 작업으로 둘 수 없습니다." },
    });
  });
});
