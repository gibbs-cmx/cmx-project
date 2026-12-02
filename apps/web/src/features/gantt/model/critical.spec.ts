import { describe, expect, it } from "vitest";

import { criticalInfo, floatLabel } from "./critical";
import { applyLocal, initialView } from "./editor-core";

/** P1-5 임계 경로 — 화면 연결 (계산 자체는 @plan/scheduler critical.spec.ts) */

const base = initialView({
  startDate: "2026-11-16",
  holidays: [],
  tasks: [],
  dependencies: [],
});

describe("criticalInfo", () => {
  it("의존성 사슬이 임계, 따로 노는 짧은 작업은 여유가 있다 · 같은 문서면 다시 계산하지 않는다", () => {
    if (!base.ok) throw new Error("view");
    const mk = (taskId: string, sortKey: string, duration: number) =>
      ({ type: "CreateTask", taskId, parentId: null, sortKey, name: taskId, duration }) as const;
    const r = applyLocal(base.view, [
      mk("a", "a", 3),
      mk("b", "b", 2),
      mk("c", "c", 1),
      {
        type: "AddDependency",
        dependencyId: "d1",
        predecessorId: "a",
        successorId: "b",
        dependencyType: "FS",
        lag: 0,
      },
    ]);
    if (!r.ok) throw new Error(r.error.message);
    const info = criticalInfo(r.view);
    expect([...info.critical].sort()).toEqual(["a", "b"]);
    expect(info.float.get("c")).toBe(4);
    expect(criticalInfo(r.view)).toBe(info);
  });

  it("여유 글자", () => {
    expect(floatLabel(0)).toBe("0일");
    expect(floatLabel(12)).toBe("12일");
    expect(floatLabel(-3)).toBe("−3일");
  });
});
