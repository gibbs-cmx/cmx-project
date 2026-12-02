import type { GanttCommand } from "@plan/gantt";
import { describe, expect, it } from "vitest";

import { SEND_BYTES, SEND_LIMIT, takeBatch } from "./editor-core";

describe("저장 묶음 크기", () => {
  it("긴 이름 command 는 500개가 안 되어도 크기 상한에서 나눈다 — 순서 그대로, 빠짐 없이", () => {
    const name = "가".repeat(200); // 600바이트
    const cmds: GanttCommand[] = Array.from({ length: 400 }, (_, i) => ({
      type: "CreateTask",
      taskId: `t${i}`,
      parentId: null,
      sortKey: `k${i}`,
      name,
    }));
    const { batch, rest } = takeBatch(cmds);
    expect(batch.length).toBeLessThan(400);
    expect(new TextEncoder().encode(JSON.stringify(batch)).length).toBeLessThanOrEqual(SEND_BYTES);
    expect([...batch, ...rest]).toEqual(cmds);
  });

  it("짧은 command 는 개수 상한(500)까지", () => {
    const cmds: GanttCommand[] = Array.from({ length: 600 }, (_, i) => ({
      type: "DeleteTask",
      taskId: `t${i}`,
    }));
    expect(takeBatch(cmds).batch).toHaveLength(SEND_LIMIT);
  });
});
