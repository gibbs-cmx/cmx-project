import { describe, expect, it } from "vitest";

import {
  dayNumber,
  headerTicks,
  monthBands,
  PX_PER_DAY,
  type Scale,
  stepZoom,
  stickyLabel,
  tickZoomFor,
  xOfDate,
} from "./timeline";

/** 간트 재디자인 — 분기 확대 · 홀수 달 밴드 · 달 이름 따라오기 (지시서 4 · 5장) */

const S: Scale = { startDay: dayNumber("2026-10-01"), days: 400, px: 1 };

describe("분기 확대", () => {
  it("일 · 주 · 월 · 분기 순으로 하루 폭이 줄어든다", () => {
    expect(PX_PER_DAY.day).toBeGreaterThan(PX_PER_DAY.week);
    expect(PX_PER_DAY.week).toBeGreaterThan(PX_PER_DAY.month);
    expect(PX_PER_DAY.month).toBeGreaterThan(PX_PER_DAY.quarter);
  });

  it("머리글 — 위: 연, 아래: 분기 (분기 첫 달에서 나뉜다)", () => {
    const t = headerTicks(S, "quarter", 0, 400);
    expect(t.top.map((x) => x.label)).toEqual(["2026년", "2027년"]);
    expect(t.bottom.map((x) => x.label)).toEqual(["4분기", "1분기", "2분기", "3분기", "4분기"]);
    expect(t.bottom[1]!.x).toBe(xOfDate(S, "2027-01-01"));
  });

  it("Ctrl+휠 — 월에서 한 단계 더 줄이면 분기, 분기에서 늘이면 월, 분기 밑은 없다", () => {
    expect(stepZoom(PX_PER_DAY.month, -1)).toBe("quarter");
    expect(stepZoom(PX_PER_DAY.quarter, 1)).toBe("month");
    expect(stepZoom(PX_PER_DAY.quarter, -1)).toBeNull();
  });

  it("[맞춤] 눈금 — 하루 폭이 분기 폭 쯤이면 분기", () => {
    expect(tickZoomFor(PX_PER_DAY.quarter)).toBe("quarter");
    expect(tickZoomFor(0.5)).toBe("quarter");
  });
});

describe("홀수 달 밴드", () => {
  it("1 · 3 · 5 … 월만, 보이는 범위에 걸치는 것만 · 범위 끝에서 잘린다", () => {
    const s: Scale = { startDay: dayNumber("2026-11-16"), days: 120, px: 1 };
    const b = monthBands(s, 0, 1000);
    // 11월(16일~30일) · 1월 · 3월(1~15일)
    expect(b).toEqual([
      { x: 0, width: 15 },
      { x: xOfDate(s, "2027-01-01"), width: 31 },
      { x: xOfDate(s, "2027-03-01"), width: 120 - xOfDate(s, "2027-03-01") },
    ]);
    expect(monthBands(s, 20, 40)).toEqual([]); // 12월만 보인다
  });
});

describe("달 이름 — 보이는 구간 왼쪽에 붙어 따라오고, 자리가 모자라면 줄이거나 숨긴다", () => {
  const tick = { key: "2026-11-01", x: 100, width: 300, label: "2026년 11월" };

  it("달 첫날이 보이면 그 자리(+6)에", () => {
    expect(stickyLabel(tick, 0, 70, "11월", 30)).toEqual({ x: 106, text: "2026년 11월" });
  });

  it("달 첫날이 화면 왼쪽 밖이면 화면 왼쪽(+6)에 붙는다", () => {
    expect(stickyLabel(tick, 200, 70, "11월", 30)).toEqual({ x: 206, text: "2026년 11월" });
  });

  it("남은 자리가 전체 이름보다 좁으면 짧은 이름, 그보다도 좁으면 그리지 않는다 (잘린 '026년' 이 없다)", () => {
    // 달 끝 = 400, 화면 왼쪽 = 330 → 쓸 수 있는 폭 400 − 6 − 336 = 58
    expect(stickyLabel(tick, 330, 70, "11월", 30)).toEqual({ x: 336, text: "11월" });
    expect(stickyLabel(tick, 380, 70, "11월", 30)).toBeNull();
  });
});
