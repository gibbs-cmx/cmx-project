/**
 * 편집 스토어 — Undo/Redo 와 저장(성공 · 409 · 400 · 네트워크 실패) 뒤 상태. API 는 가짜로 바꾼다
 */
import type { GanttTask } from "@plan/gantt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/shared/api/api";
import { ApiError } from "@/shared/api/http";
import type { GanttCommandsResult, GanttPlanDocument } from "@/shared/api/types";

import { displayRows, DRAFT_ROW, NEW_ROW, useGanttEditor } from "./store";

vi.mock("@/shared/api/api", () => ({
  api: {
    sendGanttCommands: vi.fn(),
    getGanttPlan: vi.fn(),
    updateGanttPlan: vi.fn(),
  },
}));

const send = vi.mocked(api.sendGanttCommands);
const getPlan = vi.mocked(api.getGanttPlan);

function doc(tasks: GanttTask[] = [], version = 0): GanttPlanDocument {
  return {
    plan: {
      id: 7,
      name: "시험 일정",
      startDate: "2026-11-16",
      ownerId: 1,
      ownerName: "소유자",
      updatedAt: "2026-11-18T00:00:00.000Z",
    },
    version,
    tasks,
    dependencies: [],
    holidays: [],
    editors: [],
    violations: {},
    canEdit: true,
    canManage: true,
  };
}

const S = () => useGanttEditor.getState();
const names = () => S().view!.rows.map((r) => S().taskById.get(r.taskId)!.name);
const parentOf = (name: string) => {
  const t = S().view!.computed.state.tasks.find((x) => x.name === name)!;
  return t.parentId === null ? null : S().taskById.get(t.parentId)!.name;
};
const idOf = (name: string) => S().view!.computed.state.tasks.find((x) => x.name === name)!.id;

/** 맨 아래 빈 행에서 이름을 차례로 넣는다 (Enter 연속 입력) */
function typeRows(...rows: string[]) {
  S().select({ key: NEW_ROW, col: "name" });
  for (const name of rows) {
    S().startEdit(name);
    S().commitEdit("enter");
  }
  S().cancelEdit(); // 빈 새 행 닫기
}

/** 서버가 화면과 같은 값으로 저장했다고 답한다 */
function echoResult(version: number): GanttCommandsResult {
  return {
    version,
    tasks: [...S().view!.computed.state.tasks],
    removedTaskIds: [],
    dependencies: [...S().view!.computed.state.dependencies],
    removedDependencyIds: [],
    violations: {},
  };
}

beforeEach(() => {
  vi.useFakeTimers(); // 자동 저장 타이머가 저절로 돌지 않게 — flush 를 직접 부른다
  send.mockReset();
  getPlan.mockReset();
  useGanttEditor.setState({ planId: null, notice: null });
  S().load(doc());
});

afterEach(() => {
  vi.useRealTimers();
});

describe("연속 입력", () => {
  it("빈 행에서 이름 → Enter 가 작업을 만들고 바로 아래 새 행을 연다. 빈 새 행은 작업을 만들지 않는다", () => {
    S().select({ key: NEW_ROW, col: "name" });
    S().startEdit("기획");
    S().commitEdit("enter");
    expect(S().editing).toEqual({ key: DRAFT_ROW, col: "name", value: "" });
    S().setEditValue("설계");
    S().commitEdit("enter");
    S().commitEdit("enter"); // 빈 채로 Enter
    expect(names()).toEqual(["기획", "설계"]);
    expect(S().draftAfter).toBeNull();
    expect(S().pending.filter((c) => c.type === "CreateTask")).toHaveLength(2);
  });
});

describe("Undo / Redo", () => {
  it("들여쓰기를 되돌리고 다시 하면 command 가 큐에 쌓인다", () => {
    typeRows("A", "B");
    S().select({ key: idOf("B"), col: "name" });
    S().indent();
    expect(parentOf("B")).toBe("A");
    expect(S().undoStack).toHaveLength(3);

    S().undo();
    expect(parentOf("B")).toBeNull();
    expect(S().redoStack).toHaveLength(1);
    S().undo();
    S().undo();
    expect(names()).toEqual([]);
    expect(S().undoStack).toHaveLength(0);

    S().redo();
    S().redo();
    S().redo();
    expect(names()).toEqual(["A", "B"]);
    expect(parentOf("B")).toBe("A");
    // 큐 = 원래 3개(만들기 2 · 들여쓰기 1) + 되돌리기 3개 + 다시 실행 3개
    expect(S().pending).toHaveLength(9);
  });

  it("새 편집을 하면 다시 실행 스택이 비워진다", () => {
    typeRows("A");
    S().select({ key: idOf("A"), col: "duration" });
    S().startEdit("3");
    S().commitEdit("none");
    S().undo();
    expect(S().redoStack).toHaveLength(1);
    S().startEdit("5");
    S().commitEdit("none");
    expect(S().redoStack).toHaveLength(0);
    expect(S().taskById.get(idOf("A"))!.duration).toBe(5);
  });

  it("편집 중에는 Undo 가 그리드를 되돌리지 않는다", () => {
    typeRows("A");
    S().select({ key: idOf("A"), col: "name" });
    S().startEdit("고치는 중");
    S().undo();
    expect(names()).toEqual(["A"]);
  });
});

describe("칸 오류", () => {
  it("해석 오류 · 순환이면 칸 오류, 값은 그대로이고 큐에 안 들어간다", () => {
    typeRows("A", "B");
    const before = S().pending.length;
    S().select({ key: idOf("A"), col: "duration" });
    S().startEdit("abc");
    S().commitEdit("enter");
    expect(S().cellError?.key).toBe(idOf("A"));
    expect(S().selection).toEqual({ key: idOf("A"), col: "duration" });

    S().select({ key: idOf("B"), col: "pred" });
    S().startEdit("1");
    S().commitEdit("none");
    S().select({ key: idOf("A"), col: "pred" });
    S().startEdit("2");
    S().commitEdit("none");
    // 순환의 시작 작업은 도메인(taskIds 순서)이 정한다 — 행 번호로 바뀌었는지만 본다
    expect(S().cellError?.message).toMatch(
      /^의존성이 순환합니다: (1행 → 2행 → 1행|2행 → 1행 → 2행)$/,
    );
    expect(S().predText.get(idOf("A"))).toBeUndefined();
    expect(S().pending.length).toBe(before + 1); // B 의 선행 작업만
  });
});

describe("저장", () => {
  it("성공 — version 을 쓰고 큐를 비우고 '저장됨'", async () => {
    typeRows("A");
    send.mockResolvedValueOnce(echoResult(1));
    await S().flush();
    expect(send).toHaveBeenCalledWith(7, 0, expect.any(Array));
    expect(S().version).toBe(1);
    expect(S().pending).toEqual([]);
    expect(S().inflight).toBeNull();
    expect(S().saveStatus).toBe("saved");
  });

  it("보내는 동안 생긴 편집은 서버 값 위에 다시 얹고 이어서 보낸다", async () => {
    typeRows("A");
    let resolve: (r: GanttCommandsResult) => void = () => {};
    send.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const saving = S().flush();
    expect(S().saveStatus).toBe("saving");
    const sentResult = echoResult(1);
    S().select({ key: idOf("A"), col: "progress" });
    S().startEdit("40");
    S().commitEdit("none");
    send.mockResolvedValueOnce({ ...echoResult(2) });
    resolve(sentResult);
    await saving;
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![1]).toBe(1); // 두 번째는 새 version 으로
    // 두 번째 묶음 = 보내는 동안 한 편집 하나뿐 (같은 command 를 다시 보내지 않는다)
    expect(send.mock.calls[1]![2]).toEqual([
      { type: "UpdateTask", taskId: idOf("A"), progress: 40 },
    ]);
    await vi.waitFor(() => expect(S().saveStatus).toBe("saved"));
    expect(S().version).toBe(2);
    expect(S().pending).toEqual([]);
    expect(S().taskById.get(idOf("A"))!.progress).toBe(40);
  });

  it("409 — 저장을 멈추고 [최신 내용 불러오기] 안내, 화면 편집은 남아 있다. 불러오면 서버 문서로", async () => {
    typeRows("A");
    send.mockRejectedValueOnce(new ApiError("충돌", 409));
    await S().flush();
    expect(S().saveStatus).toBe("conflict");
    expect(S().notice?.action).toBe("reload");
    expect(names()).toEqual(["A"]);
    // 멈춘 동안에는 다시 보내지 않는다
    S().select({ key: idOf("A"), col: "duration" });
    S().startEdit("2");
    S().commitEdit("none");
    await S().flush();
    expect(send).toHaveBeenCalledTimes(1);

    const serverTask = {
      ...S().taskById.get(idOf("A"))!,
      id: "srv",
      name: "서버 작업",
      duration: 1,
    };
    getPlan.mockResolvedValueOnce(doc([serverTask], 5));
    await S().reload();
    expect(names()).toEqual(["서버 작업"]);
    expect(S().version).toBe(5);
    expect(S().pending).toEqual([]);
    expect(S().inflight).toBeNull();
    expect(S().undoStack).toEqual([]);
    expect(S().redoStack).toEqual([]);
    expect(S().saveStatus).toBe("idle");
  });

  it("400 — 서버 문서로 되돌리고 이유(행 번호로 바꾼 문장)를 알린다", async () => {
    typeRows("A", "B");
    const a = idOf("A");
    const b = idOf("B");
    send.mockRejectedValueOnce(
      new ApiError("의존성이 순환합니다: 이름 없는 작업 → …", 400, {
        statusCode: 400,
        message: "의존성이 순환합니다: 이름 없는 작업 → …",
        code: "DEPENDENCY_CYCLE",
        taskIds: [a, b],
      }),
    );
    getPlan.mockResolvedValueOnce(doc([], 3));
    await S().flush();
    expect(names()).toEqual([]);
    expect(S().version).toBe(3);
    expect(S().pending).toEqual([]);
    expect(S().inflight).toBeNull();
    expect(S().undoStack).toEqual([]);
    expect(S().notice?.message).toContain("1행 → 2행 → 1행");
  });

  it("네트워크 실패 — 보낸 묶음을 큐 앞에 되돌리고 '저장 실패', 다시 시도하면 같은 묶음부터 보낸다", async () => {
    typeRows("A");
    const queued = [...S().pending];
    send.mockRejectedValueOnce(new ApiError("연결 안 됨", 0));
    await S().flush();
    expect(S().saveStatus).toBe("failed");
    expect(S().inflight).toBeNull();
    expect(S().pending).toEqual(queued);

    send.mockResolvedValueOnce(echoResult(1));
    S().retry();
    await vi.waitFor(() => expect(S().saveStatus).toBe("saved"));
    expect(send.mock.calls[1]![2]).toEqual(queued);
  });
});

describe("열람 전용", () => {
  it("편집 · 되돌리기 · 들여쓰기가 모두 막히고 선택은 된다", () => {
    const t = (id: string, name: string, sortKey: string): GanttTask => ({
      id,
      parentId: null,
      sortKey,
      name,
      mode: "auto",
      duration: 1,
      progress: 0,
      manualStart: null,
      startDate: "2026-11-16",
      endDate: "2026-11-16",
      calcDuration: 1,
      calcProgress: 0,
    });
    S().load({ ...doc([t("a", "A", "V"), t("b", "B", "W")]), canEdit: false });
    S().select({ key: "b", col: "name" });
    expect(S().selection).toEqual({ key: "b", col: "name" });
    S().startEdit("x");
    expect(S().editing).toBeNull();
    S().indent();
    S().clearCell();
    S().deleteRow("b");
    expect(names()).toEqual(["A", "B"]);
    expect(S().pending).toEqual([]);
  });
});

// ── QA 보강 (phase3-fix 12번) ─────────────────────────────────────────────

/** 계산값까지 채운 작업 하나 (load 가 다시 계산한다) */
const mk = (
  id: string,
  name: string,
  sortKey: string,
  extra: Partial<GanttTask> = {},
): GanttTask => ({
  id,
  parentId: null,
  sortKey,
  name,
  mode: "auto",
  duration: 1,
  progress: 0,
  manualStart: null,
  startDate: "2026-11-16",
  endDate: "2026-11-16",
  calcDuration: 1,
  calcProgress: 0,
  ...extra,
});

/** 보내는 요청을 붙잡아 두었다가 나중에 끝낸다 */
function deferSend() {
  let resolve: (r: GanttCommandsResult) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  send.mockReturnValueOnce(
    new Promise<GanttCommandsResult>((res, rej) => {
      resolve = res;
      reject = rej;
    }),
  );
  return { resolve: (r: GanttCommandsResult) => resolve(r), reject: (e: unknown) => reject(e) };
}

const edit = (
  key: string,
  col: "name" | "duration" | "start" | "progress" | "pred",
  value: string,
) => {
  S().select({ key, col });
  S().startEdit(value);
  S().commitEdit("none");
};

describe("저장 — 실패 · 오류 경로 더", () => {
  it("네트워크 실패 사이의 편집 — 보낸 묶음이 앞, 새 편집이 뒤. 실패 상태에서 새 편집을 하면 다시 보낸다 (#31)", async () => {
    typeRows("A");
    const queued = [...S().pending];
    send.mockRejectedValueOnce(new ApiError("연결 안 됨", 0));
    await S().flush();
    expect(S().saveStatus).toBe("failed");
    edit(idOf("A"), "duration", "3");
    expect(S().pending).toEqual([
      ...queued,
      { type: "UpdateTask", taskId: idOf("A"), duration: 3 },
    ]);
    // 새 편집이 저장 타이머를 다시 건다 → 타이머가 돌면 다시 보낸다
    send.mockResolvedValueOnce(echoResult(1));
    await vi.runOnlyPendingTimersAsync();
    await vi.waitFor(() => expect(S().saveStatus).toBe("saved"));
    expect(send.mock.calls[1]![2]).toEqual([
      ...queued,
      { type: "UpdateTask", taskId: idOf("A"), duration: 3 },
    ]);
  });

  it("400 — 보내는 동안 한 편집도 함께 버려지고 토스트가 그 수를 알린다 (#30)", async () => {
    typeRows("A");
    const d = deferSend();
    const saving = S().flush();
    edit(idOf("A"), "duration", "3");
    edit(idOf("A"), "progress", "20");
    getPlan.mockResolvedValueOnce(doc([], 4));
    d.reject(
      new ApiError("한 일정의 작업은 5,000개까지입니다", 400, {
        statusCode: 400,
        message: "x",
        code: "TOO_MANY_TASKS",
      }),
    );
    await saving;
    expect(names()).toEqual([]);
    expect(S().pending).toEqual([]);
    expect(S().undoStack).toEqual([]);
    expect(S().notice?.message).toBe(
      "저장하지 못해 서버 내용으로 되돌렸어요 — 한 일정의 작업은 5,000개까지입니다 · 그 뒤 편집 2개도 되돌렸어요.",
    );
  });

  it("400 — 보내는 동안 편집이 없으면 덧붙이지 않는다", async () => {
    typeRows("A");
    send.mockRejectedValueOnce(
      new ApiError("작업을 찾을 수 없습니다.", 400, { code: "TASK_NOT_FOUND" }),
    );
    getPlan.mockResolvedValueOnce(doc([], 1));
    await S().flush();
    expect(S().notice?.message).toBe(
      "저장하지 못해 서버 내용으로 되돌렸어요 — 작업을 찾을 수 없습니다.",
    );
  });

  it.each([403, 404])("%d — 서버 문서로 되돌리고 알린다", async (status) => {
    typeRows("A");
    send.mockRejectedValueOnce(new ApiError("권한이 없습니다.", status));
    getPlan.mockResolvedValueOnce(doc([mk("s", "서버", "V")], 2));
    await S().flush();
    expect(names()).toEqual(["서버"]);
    expect(S().version).toBe(2);
    expect(S().pending).toEqual([]);
    expect(S().inflight).toBeNull();
    expect(S().notice?.message).toContain(
      "저장하지 못해 서버 내용으로 되돌렸어요 — 권한이 없습니다.",
    );
  });

  it("서버가 다른 값을 주면 화면 · confirmed 가 서버 값으로 바뀌고, 그 뒤 Undo 도 된다", async () => {
    typeRows("A");
    const a = idOf("A");
    const result = echoResult(1);
    result.tasks = result.tasks.map((t) =>
      t.id === a ? { ...t, duration: 3, calcDuration: 3 } : t,
    );
    send.mockResolvedValueOnce(result);
    await S().flush();
    expect(S().taskById.get(a)!.duration).toBe(3);
    expect(S().taskById.get(a)!.endDate).toBe("2026-11-18");
    expect(S().confirmed!.tasks.find((t) => t.id === a)!.duration).toBe(3);
    S().undo(); // 만들기 되돌림
    expect(names()).toEqual([]);
    expect(S().pending).toEqual([{ type: "DeleteTask", taskId: a }]);
  });

  it("남은 편집을 서버 상태 위에 얹을 수 없으면 서버 문서를 다시 불러오고 알린다", async () => {
    typeRows("A");
    const a = idOf("A");
    const d = deferSend();
    const saving = S().flush();
    edit(a, "progress", "30");
    getPlan.mockResolvedValueOnce(doc([], 1));
    // 서버는 A 가 없다고 답한다 → 남은 "A 진척률" 편집을 얹을 수 없다
    d.resolve({
      version: 1,
      tasks: [],
      removedTaskIds: [a],
      dependencies: [],
      removedDependencyIds: [],
      violations: {},
    });
    await saving;
    expect(getPlan).toHaveBeenCalledTimes(1);
    expect(names()).toEqual([]);
    expect(S().notice?.message).toContain("저장한 내용과 화면을 맞추지 못해 다시 불러왔어요");
  });
});

describe("시작일 — Q1 · #19", () => {
  beforeEach(() => {
    S().load(
      doc([
        mk("a", "자동", "V"),
        mk("m", "수동", "W", {
          mode: "manual",
          manualStart: "2026-11-23",
          startDate: "2026-11-23",
          endDate: "2026-11-23",
        }),
      ]),
    );
  });

  it("자동 작업에 시작일을 넣으면 수동이 된다 — 같은 날짜여도 command 가 나간다", () => {
    edit("a", "start", "2026-11-16");
    expect(S().pending).toEqual([{ type: "UpdateTask", taskId: "a", startDate: "2026-11-16" }]);
    expect(S().taskById.get("a")!.mode).toBe("manual");
  });

  it("수동 작업에 같은 날짜 · 그 날로 맞춰지는 주말을 넣으면 command 가 없다", () => {
    edit("m", "start", "2026-11-23");
    edit("m", "start", "11/21"); // 토요일 → 11-23(월)
    edit("m", "start", "2026-11-22"); // 일요일
    expect(S().pending).toEqual([]);
    expect(S().undoStack).toEqual([]);
  });

  it("수동 작업에 다른 근무일을 넣으면 command", () => {
    edit("m", "start", "11/24");
    expect(S().pending).toEqual([{ type: "UpdateTask", taskId: "m", startDate: "2026-11-24" }]);
  });
});

describe("모드 · 비우기 · 삭제 · 접기 뒤 상태", () => {
  // UX 개선 2차(사용자 승인 P0-1): 모드 열 · toggleMode 를 없앴다 — 수동은 시작일 입력, 자동은 resetToAuto(메뉴 "자동 일정으로")
  it("resetToAuto — 시작일을 넣어 수동이 된 작업을 자동으로", () => {
    typeRows("A");
    const a = idOf("A");
    S().select({ key: a, col: "start" });
    S().startEdit("11/18");
    S().commitEdit("none");
    expect(S().taskById.get(a)!.mode).toBe("manual");
    S().resetToAuto([a]);
    expect(S().taskById.get(a)!.mode).toBe("auto");
  });

  it("clearCell — 선행 작업 칸은 의존성을 지우고 이름 칸은 비운다, 다른 칸은 그대로", () => {
    typeRows("A", "B");
    const b = idOf("B");
    edit(b, "pred", "1");
    expect(S().view!.computed.state.dependencies).toHaveLength(1);
    S().select({ key: b, col: "pred" });
    S().clearCell();
    expect(S().view!.computed.state.dependencies).toEqual([]);
    S().select({ key: b, col: "duration" });
    S().clearCell();
    expect(S().taskById.get(b)!.duration).toBe(1);
    S().select({ key: b, col: "name" });
    S().clearCell();
    expect(S().taskById.get(b)!.name).toBe("");
  });

  it("deleteRow — 선택은 아래 행, 마지막 작업이면 그 아래 빈 입력 행", () => {
    typeRows("A", "B", "C");
    S().select({ key: idOf("B"), col: "duration" });
    S().deleteRow(idOf("B"));
    expect(S().selection).toEqual({ key: idOf("C"), col: "duration" });
    S().deleteRow(idOf("C"));
    expect(S().selection).toEqual({ key: NEW_ROW, col: "duration" });
  });

  it("지운 것을 Undo 하면 되살아난 작업(묶음의 맨 위)을 선택한다 (#9)", () => {
    typeRows("A", "B", "C");
    S().select({ key: idOf("B"), col: "name" });
    S().indent(); // A > B
    S().select({ key: idOf("C"), col: "name" });
    S().indent(); // A > B, C
    const a = idOf("A");
    S().select({ key: a, col: "progress" });
    S().deleteRow(a);
    expect(names()).toEqual([]);
    S().undo();
    expect(names()).toEqual(["A", "B", "C"]);
    expect(S().selection).toEqual({ key: a, col: "progress" });
  });

  it("접을 때 그 안의 선택은 접은 요약 작업으로 (#24), 바깥 선택은 그대로", () => {
    typeRows("A", "B", "C");
    S().select({ key: idOf("B"), col: "name" });
    S().indent();
    S().select({ key: idOf("B"), col: "duration" });
    S().toggleCollapse(idOf("A"));
    expect(S().selection).toEqual({ key: idOf("A"), col: "duration" });
    S().setCollapsed(idOf("A"), false);
    S().select({ key: idOf("C"), col: "name" });
    S().setCollapsed(idOf("A"), true);
    expect(S().selection).toEqual({ key: idOf("C"), col: "name" });
    // 리프는 접히지 않는다
    S().setCollapsed(idOf("C"), true);
    expect(S().collapsed.has(idOf("C"))).toBe(false);
  });

  it("moveEdge — 맨 위 작업 · 맨 아래 빈 입력 행", () => {
    typeRows("A", "B");
    S().select({ key: idOf("B"), col: "progress" });
    S().moveEdge("first");
    expect(S().selection).toEqual({ key: idOf("A"), col: "progress" });
    S().moveEdge("last");
    expect(S().selection).toEqual({ key: NEW_ROW, col: "progress" });
  });
});

describe("바로 아래 새 행 (#15)", () => {
  function tree() {
    typeRows("P", "C1", "C2", "Q");
    for (const n of ["C1", "C2"]) {
      S().select({ key: idOf(n), col: "name" });
      S().indent();
    }
  }

  it("펼친 요약 작업의 이름에서 Enter → 첫 하위 자리에 새 행, 만들면 첫 하위", () => {
    tree();
    edit(idOf("P"), "name", "P");
    S().select({ key: idOf("P"), col: "name" });
    S().startEdit("P");
    S().commitEdit("enter");
    const rows = displayRows(S());
    expect(rows.map((r) => r.key).slice(0, 3)).toEqual([idOf("P"), DRAFT_ROW, idOf("C1")]);
    S().setEditValue("C0");
    S().commitEdit("none");
    expect(names()).toEqual(["P", "C0", "C1", "C2", "Q"]);
    expect(parentOf("C0")).toBe("P");
  });

  it("접힌 요약 작업 · 리프 → 같은 깊이의 다음 형제 (하위 덩어리 뒤)", () => {
    tree();
    S().setCollapsed(idOf("P"), true);
    S().select({ key: idOf("P"), col: "name" });
    S().startEdit("P");
    S().commitEdit("enter");
    S().setEditValue("P2");
    S().commitEdit("none");
    expect(names()).toEqual(["P", "C1", "C2", "P2", "Q"]);
    expect(parentOf("P2")).toBeNull();
  });

  it("빈 새 행에서 Enter = 닫고 아래 행으로, Esc = 닫고 열었던 행으로", () => {
    typeRows("A", "B");
    S().select({ key: idOf("A"), col: "name" });
    S().startEdit("A");
    S().commitEdit("enter");
    expect(S().selection?.key).toBe(DRAFT_ROW);
    S().commitEdit("enter");
    expect(S().draftAfter).toBeNull();
    expect(S().selection).toEqual({ key: idOf("B"), col: "name" });

    S().select({ key: idOf("A"), col: "name" });
    S().startEdit("A");
    S().commitEdit("enter");
    S().cancelEdit();
    expect(S().draftAfter).toBeNull();
    expect(S().selection).toEqual({ key: idOf("A"), col: "name" });
    expect(names()).toEqual(["A", "B"]);
  });

  it("aria-rowindex — 머리글 1, 접힌 행도 센다, 새 행 뒤 행은 하나씩 밀린다", () => {
    tree();
    S().setCollapsed(idOf("P"), true);
    expect(displayRows(S()).map((r) => r.ariaIndex)).toEqual([2, 5, 6]); // P · Q · 빈 입력 행
    S().setCollapsed(idOf("P"), false);
    S().select({ key: idOf("P"), col: "name" });
    S().startEdit("P");
    S().commitEdit("enter");
    expect(displayRows(S()).map((r) => r.ariaIndex)).toEqual([2, 3, 4, 5, 6, 7]);
  });
});

describe("그리드에서 나가기 (B2)", () => {
  it("편집 중이 아닐 때 Esc → Tab 이 그리드 밖으로, 칸을 고르거나 움직이면 되돌아온다", () => {
    typeRows("A", "B");
    S().select({ key: idOf("A"), col: "name" });
    S().cancelEdit();
    expect(S().tabLeavesGrid).toBe(true);
    S().move(1, 0);
    expect(S().tabLeavesGrid).toBe(false);
    S().cancelEdit();
    S().select({ key: idOf("B"), col: "name" }); // 같은 칸을 다시 눌러도
    expect(S().tabLeavesGrid).toBe(false);
  });

  it("편집 중 Esc 는 편집 취소만 (나가기 상태가 아니다)", () => {
    typeRows("A");
    S().select({ key: idOf("A"), col: "name" });
    S().startEdit("x");
    S().cancelEdit();
    expect(S().editing).toBeNull();
    expect(S().tabLeavesGrid).toBe(false);
  });
});

describe("열람 전용 — 나머지 동작", () => {
  // UX 개선 2차(사용자 승인 P0-1): toggleMode → resetToAuto, 모드 칸 → 시작 칸
  it("resetToAuto · undo · redo · outdent · commitEdit 모두 아무것도 안 한다", () => {
    S().load({ ...doc([mk("a", "A", "V"), mk("b", "B", "W", { parentId: "a" })]), canEdit: false });
    const before = S().view;
    // 스택이 차 있다고 해도 되돌리지 않는다
    useGanttEditor.setState({
      undoStack: [{ forward: [], inverse: [{ type: "DeleteTask", taskId: "a" }] }],
      redoStack: [{ forward: [{ type: "DeleteTask", taskId: "a" }], inverse: [] }],
    });
    S().select({ key: "b", col: "start" });
    S().resetToAuto();
    S().undo();
    S().redo();
    S().outdent();
    useGanttEditor.setState({ editing: { key: "b", col: "name", value: "바꿈" } });
    S().commitEdit("none");
    expect(S().view).toBe(before);
    expect(names()).toEqual(["A", "B"]);
    expect(S().pending).toEqual([]);
    // 접기 · 선택은 된다
    S().setCollapsed("a", true);
    expect(S().collapsed.has("a")).toBe(true);
  });
});
