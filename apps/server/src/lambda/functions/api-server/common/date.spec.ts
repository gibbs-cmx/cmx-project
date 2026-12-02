import { describe, expect, it } from "vitest";

import { todayKst } from "./date";

describe("todayKst — 오늘은 KST 기준", () => {
  it("UTC 15:00 이후는 KST 다음 날", () => {
    expect(todayKst(new Date("2026-11-30T14:59:59Z"))).toBe("2026-11-30");
    expect(todayKst(new Date("2026-11-30T15:00:00Z"))).toBe("2026-12-01");
  });
});
