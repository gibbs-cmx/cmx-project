import { describe, expect, it } from "vitest";

import {
  dayNumber,
  FIT_MARGIN,
  fitScale,
  followScroll,
  offscreenSide,
  PX_PER_DAY,
  stepZoom,
  tickZoomFor,
} from "./timeline";

describe("막대 따라가기", () => {
  it("보이는 막대면 그대로, 화면 밖이면 시작이 왼쪽 1/4 쯤", () => {
    expect(followScroll(100, 800, 300, 50)).toBe(100);
    // 끝만 조금 걸쳐도 보인다고 본다
    expect(followScroll(100, 800, 60, 100)).toBe(100);
    expect(followScroll(100, 800, 2000, 50)).toBe(2000 - 200);
    expect(followScroll(1000, 800, 40, 50)).toBe(0);
  });

  it("막대가 화면보다 길면 시작을 왼쪽 여유 자리에", () => {
    expect(followScroll(0, 800, 3000, 2000)).toBe(3000 - 24);
  });

  it("화면 밖 방향", () => {
    expect(offscreenSide(0, 50, 100, 500)).toBe("left");
    expect(offscreenSide(700, 50, 100, 500)).toBe("right");
    expect(offscreenSide(300, 50, 100, 500)).toBeNull();
  });
});

describe("맞춤 · 확대", () => {
  it("[맞춤] — 일정 시작일 ~ 가장 늦은 종료일이 폭에 들어간다", () => {
    const f = fitScale(
      "2026-11-16",
      [
        { startDate: "2026-11-16", endDate: "2026-12-15" },
        { startDate: "2026-11-20", endDate: "2027-01-14" },
      ],
      1000,
    );
    const days = dayNumber("2027-01-14") - dayNumber("2026-11-16") + 1;
    expect(f.startDay).toBe(dayNumber("2026-11-16"));
    expect(f.px * days).toBeCloseTo(1000 - FIT_MARGIN * 2);
  });

  it("[맞춤] 하루 폭은 일 단위 폭을 넘지 않는다 (작업이 짧을 때)", () => {
    expect(fitScale("2026-11-16", [], 1000).px).toBe(PX_PER_DAY.day);
  });

  it("눈금 단위 — 하루 폭에 맞춰", () => {
    expect(tickZoomFor(34)).toBe("day");
    expect(tickZoomFor(12)).toBe("week");
    expect(tickZoomFor(4)).toBe("month");
    expect(tickZoomFor(1.2)).toBe("month");
  });

  it("Ctrl+휠 — 한 단계씩, 끝이면 null, [맞춤] 폭에서는 가까운 단계로", () => {
    expect(stepZoom(PX_PER_DAY.month, 1)).toBe("week");
    expect(stepZoom(PX_PER_DAY.week, 1)).toBe("day");
    expect(stepZoom(PX_PER_DAY.day, 1)).toBeNull();
    expect(stepZoom(PX_PER_DAY.week, -1)).toBe("month");
    // 간트 재디자인 — 월 아래에 분기 단계가 생겼다 (분기 끝은 timeline-redesign.spec.ts)
    expect(stepZoom(PX_PER_DAY.month, -1)).toBe("quarter");
    expect(stepZoom(7, 1)).toBe("week");
    expect(stepZoom(7, -1)).toBe("month");
  });
});
