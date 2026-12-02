import { describe, expect, it } from "vitest";

import {
  barRect,
  dateOf,
  dayAtX,
  dayNumber,
  headerTicks,
  intersects,
  keepCenterScroll,
  LINK_GAP,
  linkRoute,
  nonWorkingSpans,
  PX_PER_DAY,
  type Scale,
  scrollToShow,
  timelineRange,
  visibleRowRange,
  weekdayOf,
  xOfDate,
} from "./timeline";

const ROW = 34;
/** 2026-11-16(월) 부터 하루 10px */
const S: Scale = { startDay: dayNumber("2026-11-16"), days: 100, px: 10 };

describe("날짜 ↔ x", () => {
  it("날 번호 · 요일 왕복", () => {
    expect(dateOf(dayNumber("2026-11-16"))).toBe("2026-11-16");
    expect(weekdayOf(dayNumber("2026-11-16"))).toBe(1);
    expect(weekdayOf(dayNumber("2026-11-22"))).toBe(0);
    expect(dayNumber("2027-01-01") - dayNumber("2026-12-31")).toBe(1);
  });

  it("날짜 → 왼쪽 끝 x, x → 날 (내림)", () => {
    expect(xOfDate(S, "2026-11-16")).toBe(0);
    expect(xOfDate(S, "2026-11-20")).toBe(40);
    expect(dateOf(dayAtX(S, 49.9))).toBe("2026-11-20");
    expect(dateOf(dayAtX(S, 50))).toBe("2026-11-21");
  });
});

describe("날짜 범위", () => {
  it("앞선 날 − 1주(월요일로) ~ 늦은 종료 + 4주, 최소 3개월", () => {
    const r = timelineRange(
      "2026-11-18",
      [{ startDate: "2026-11-18", endDate: "2026-11-20" }],
      "2026-11-18",
    );
    expect(dateOf(r.startDay)).toBe("2026-11-09"); // 11-11(수) 의 주 월요일
    expect(r.days).toBe(93); // 최소 3개월 (92일 뒤까지)
  });

  it("작업이 길면 종료 + 4주까지, 일정 시작보다 이른 수동 작업 · 오늘도 포함", () => {
    const r = timelineRange(
      "2026-11-16",
      [
        { startDate: "2026-10-01", endDate: "2026-10-02" },
        { startDate: "2026-11-16", endDate: "2027-06-30" },
      ],
      "2026-11-18",
    );
    expect(dateOf(r.startDay)).toBe("2026-09-21");
    expect(dateOf(r.startDay + r.days - 1)).toBe("2027-07-28");
  });
});

describe("머리글 눈금", () => {
  it("일 — 위: 달, 아래: 일(요일), 보이는 범위만", () => {
    const t = headerTicks(S, "day", 0, 25);
    expect(t.top[0]).toMatchObject({ x: 0, label: "2026년 11월" });
    expect(t.bottom.map((b) => b.label)).toEqual(["16 월", "17 화", "18 수"]);
    expect(t.bottom[1]).toMatchObject({ x: 10, width: 10 });
  });

  it("주 — 아래: 월요일 시작 M/D, 달 경계에서 위 눈금이 나뉜다", () => {
    const t = headerTicks(S, "week", 0, 200);
    expect(t.bottom.map((b) => b.label).slice(0, 3)).toEqual(["11/16", "11/23", "11/30"]);
    expect(t.bottom[0]!.width).toBe(70);
    expect(t.top.map((x) => x.label)).toEqual(["2026년 11월", "2026년 12월"]);
    expect(t.top[0]!.width).toBe(150); // 11/16 ~ 11/30 = 15일
  });

  it("월 — 위: 연, 아래: 월. 범위 앞 · 뒤로 잘린다", () => {
    const t = headerTicks(S, "month", 0, 1000);
    expect(t.bottom.map((b) => b.label)).toEqual(["11월", "12월", "1월", "2월"]);
    expect(t.top.map((b) => b.label)).toEqual(["2026년", "2027년"]);
    expect(t.bottom[3]!.x + t.bottom[3]!.width).toBe(1000); // 범위 끝에서 잘림
  });
});

describe("비근무일 음영", () => {
  it("토 · 일은 하나로 묶고 공휴일은 이름과 따로", () => {
    const spans = nonWorkingSpans(S, new Map([["2026-12-25", "기독탄신일"]]), 0, 420);
    expect(spans[0]).toEqual({ x: 50, width: 20 }); // 11-21 토 · 22 일
    expect(spans.find((s) => s.title)).toEqual({ x: 390, width: 10, title: "기독탄신일" });
  });
});

describe("막대", () => {
  it("리프 = 시작 왼쪽 ~ 종료 오른쪽, 요약 같음, 마일스톤 = 시작 왼쪽을 가운데로", () => {
    expect(
      barRect(
        S,
        { startDate: "2026-11-17", endDate: "2026-11-19", calcDuration: 3 },
        false,
        2,
        ROW,
      ),
    ).toEqual({
      kind: "task",
      x: 10,
      width: 30,
      cy: 85,
    });
    expect(
      barRect(S, { startDate: "2026-11-17", endDate: "2026-11-19", calcDuration: 3 }, true, 0, ROW)
        .kind,
    ).toBe("summary");
    expect(
      barRect(
        S,
        { startDate: "2026-11-20", endDate: "2026-11-20", calcDuration: 0 },
        false,
        0,
        ROW,
      ),
    ).toEqual({
      // 간트 재디자인 — 마일스톤 다이아몬드가 커져(14px 정사각형 45°) 감싸는 폭 12 → 20
      kind: "milestone",
      x: 30,
      width: 20,
      cy: 17,
    });
  });
});

describe("의존성 선", () => {
  const bar = (x: number, width: number, row: number) => ({
    kind: "task" as const,
    x,
    width,
    cy: row * ROW + ROW / 2,
  });

  it("FS — 후행이 충분히 오른쪽이면 선행 끝 옆에서 바로 내려간다", () => {
    const r = linkRoute(bar(0, 30, 0), bar(60, 20, 2), "FS", ROW);
    expect(r.d).toBe(`M30 17 L${30 + LINK_GAP} 17 L${30 + LINK_GAP} 85 L60 85`);
    expect(r.tipX).toBe(60);
  });

  it("FS — 후행이 선행 끝보다 왼쪽이면 행 경계로 돌아 들어간다 (막대를 가로지르지 않음)", () => {
    const r = linkRoute(bar(0, 30, 0), bar(20, 20, 1), "FS", ROW);
    // 선행 끝 → 오른쪽 → 두 행 사이(y=34) → 왼쪽으로 → 후행 앞에서 내려감
    expect(r.d).toBe("M30 17 L38 17 L38 34 L7 34 L7 51 L20 51");
    expect(r.minX).toBe(7);
  });

  it("FS — 위쪽 행으로 가는 선은 위 경계로", () => {
    const r = linkRoute(bar(0, 30, 2), bar(10, 20, 0), "FS", ROW);
    expect(r.d).toContain("L38 34");
  });

  it("SS — 둘 중 왼쪽 끝보다 더 왼쪽에서 내려간다", () => {
    const r = linkRoute(bar(40, 30, 0), bar(20, 20, 1), "SS", ROW);
    expect(r.d).toBe("M40 17 L7 17 L7 51 L20 51");
  });
});

describe("보이는 범위", () => {
  it("행 범위 (overscan 포함, 끝에서 잘림)", () => {
    expect(visibleRowRange(0, 340, ROW, 1000, 2)).toEqual([0, 12]);
    expect(visibleRowRange(34_000 - 340, 340, ROW, 1000, 2)).toEqual([988, 999]);
    expect(visibleRowRange(0, 340, ROW, 0)).toEqual([0, -1]);
  });

  it("양 끝이 화면 밖이어도 지나가는 선은 보인다", () => {
    const view = { x0: 100, x1: 200, y0: 0, y1: 100 };
    expect(intersects({ minX: 0, maxX: 300, minY: 50, maxY: 50 }, view)).toBe(true);
    expect(intersects({ minX: 0, maxX: 90, minY: 50, maxY: 50 }, view)).toBe(false);
  });

  it("줌을 바꿔도 화면 가운데 날짜 유지", () => {
    const day: Scale = { startDay: S.startDay, days: 100, px: PX_PER_DAY.day };
    const month: Scale = { ...day, px: PX_PER_DAY.month };
    // 일 줌에서 가운데 = 30일째
    const left = 30 * PX_PER_DAY.day - 500;
    const next = keepCenterScroll(left, 1000, day, month);
    expect(next).toBe(0); // 30 × 4 − 500 < 0 → 0
    // 월 줌 scrollLeft 220 · 폭 200 → 가운데 = (220 + 100) / 4 = 80일째 → 일 줌에서 80 × 34 − 100
    expect(keepCenterScroll(220, 200, month, day)).toBe(80 * PX_PER_DAY.day - 100);
  });

  it("[오늘] — 이미 보이면 그대로, 아니면 화면 왼쪽 1/3 쯤", () => {
    expect(scrollToShow(0, 300, S, "2026-11-20")).toBe(0);
    expect(scrollToShow(0, 300, S, "2027-01-15")).toBe(xOfDate(S, "2027-01-15") - 100);
  });
});
