import { describe, expect, it } from "vitest";

import { formatDuration, parseDuration, parseProgress, parseStartDate } from "./cell-input";

describe("기간 입력", () => {
  it.each([
    ["5", 5],
    ["5일", 5],
    ["5d", 5],
    [" 12 D ", 12],
    ["0", 0],
    ["10000", 10000],
  ])("%s → %d", (text, value) => {
    expect(parseDuration(text)).toEqual({ ok: true, value });
  });

  // UX 개선 2차(사용자 승인 P0-7): "5주" 는 이제 25일로 읽는다 (cell-input-p0b.spec.ts) — 오류 목록에서 뺐다
  it.each(["", "-1", "1.5", "abc", "10001", "５"])("%s 는 오류", (text) => {
    expect(parseDuration(text).ok).toBe(false);
  });

  it("앞에 0 이 붙은 수는 그 수로 읽는다 (007 → 7)", () => {
    expect(parseDuration("007")).toEqual({ ok: true, value: 7 });
    expect(parseProgress("050%")).toEqual({ ok: true, value: 50 });
  });

  it("표시 — 0 은 마일스톤", () => {
    expect(formatDuration(0)).toBe("마일스톤");
    expect(formatDuration(3)).toBe("3일");
  });
});

describe("진척률 입력", () => {
  it.each([
    ["50", 50],
    ["50%", 50],
    ["0", 0],
    ["100 %", 100],
  ])("%s → %d", (text, value) => {
    expect(parseProgress(text)).toEqual({ ok: true, value });
  });

  it.each(["101", "-5", "5.5", "", "반"])("%s 는 오류", (text) => {
    expect(parseProgress(text).ok).toBe(false);
  });
});

describe("시작일 입력", () => {
  it("YYYY-MM-DD 그대로", () => {
    expect(parseStartDate("2026-12-01", "2026-11-16")).toEqual({ ok: true, value: "2026-12-01" });
  });

  it("M/D 는 일정 시작일의 해", () => {
    expect(parseStartDate("11/21", "2026-11-16")).toEqual({ ok: true, value: "2026-11-21" });
    expect(parseStartDate("1/5", "2027-01-04")).toEqual({ ok: true, value: "2027-01-05" });
    expect(parseStartDate("11/16", "2026-11-16")).toEqual({ ok: true, value: "2026-11-16" });
  });

  it("M/D 가 일정 시작일보다 앞이면 다음 해 (2/29 처럼 올해 없는 날도 다음 해에서 찾는다)", () => {
    expect(parseStartDate("1/5", "2026-11-16")).toEqual({ ok: true, value: "2027-01-05" });
    expect(parseStartDate("11/15", "2026-11-16")).toEqual({ ok: true, value: "2027-11-15" });
    expect(parseStartDate("2/29", "2027-03-01")).toEqual({ ok: true, value: "2028-02-29" });
  });

  it("YYYY-MM-DD 로 넣은 일정 시작 전 날짜는 그대로 (수동 작업은 앞에 둘 수 있다)", () => {
    expect(parseStartDate("2026-01-05", "2026-11-16")).toEqual({ ok: true, value: "2026-01-05" });
  });

  it.each(["2026-02-30", "13/1", "2/30", "011/16", "１１/１６", "2026/11/16", "내일", "2026-1-5"])(
    "%s 는 오류",
    (text) => {
      expect(parseStartDate(text, "2026-11-16").ok).toBe(false);
    },
  );
});
