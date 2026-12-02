import { describe, expect, it } from "vitest";

import {
  barLabel,
  dayNumber,
  initialScrollLeft,
  milestoneLabel,
  offscreenMarks,
  type Scale,
  xOfDate,
} from "./timeline";

/** 2026-11-16(월) 부터 하루 10px */
const S: Scale = { startDay: dayNumber("2026-11-16"), days: 200, px: 10 };

describe("마일스톤 날짜 글자", () => {
  it("마일스톤 날짜는 3/2 형식 — 앞 0 없이", () => {
    expect(milestoneLabel("2027-03-02")).toBe("3/2");
    expect(milestoneLabel("2026-12-25")).toBe("12/25");
    expect(milestoneLabel("2027-10-05")).toBe("10/5");
  });
});

// 간트 재디자인(지시서 3장) — 막대 글자는 담당(가독성 A안)에서 작업 이름으로 바뀌었다. 담당은 막대 툴팁에
describe("막대 이름 자리 (간트 재디자인)", () => {
  it("막대가 이름 폭 + 18 보다 길면 안, 아니면 바깥 — 영문 11px 는 지시서의 '글자 수 × 6.6' 과 비슷하다", () => {
    expect(barLabel(200, "SW Development")).toEqual({ text: "SW Development", inside: true });
    expect(barLabel(60, "SW Development")).toEqual({ text: "SW Development", inside: false });
  });

  it("한글 이름은 글자 크기만큼 넓게 본다 (영문 기준으로 재면 막대 밖으로 넘친다)", () => {
    // "시제품 제작" 6글자 — 영문 기준 6 × 6.6 + 18 = 57.6 이면 안이지만, 한글 폭(약 61px) + 18 은 넘는다
    expect(barLabel(70, "시제품 제작")?.inside).toBe(false);
    expect(barLabel(90, "시제품 제작")?.inside).toBe(true);
  });

  it("이름이 없으면 그리지 않는다", () => {
    expect(barLabel(200, "")).toBeNull();
  });
});

describe("화면 밖 표시 대상 (가독성 A안)", () => {
  // 보이는 창 = x 100 ~ 600
  const rows = [
    { key: "a", x: 0, width: 50 }, // 왼쪽 밖
    { key: "b", x: 700, width: 50 }, // 오른쪽 밖
    { key: "c", x: 300, width: 50 }, // 보인다
    { key: "d", x: 900, width: 20 }, // 오른쪽 밖
  ];

  it("아무것도 고르지 않고 마우스도 없으면 하나도 없다", () => {
    expect(offscreenMarks(rows, new Set(), null, 100, 500)).toEqual([]);
  });

  it("고른 행 가운데 화면 밖인 것만, 방향과 함께", () => {
    expect(offscreenMarks(rows, new Set(["a", "b", "c"]), null, 100, 500)).toEqual([
      { key: "a", side: "left", picked: true },
      { key: "b", side: "right", picked: true },
    ]);
  });

  it("마우스를 올린 행도 — 고른 행과 겹치면 한 번만", () => {
    expect(offscreenMarks(rows, new Set(), "d", 100, 500)).toEqual([
      { key: "d", side: "right", picked: false },
    ]);
    expect(offscreenMarks(rows, new Set(["d"]), "d", 100, 500)).toEqual([
      { key: "d", side: "right", picked: true },
    ]);
    expect(offscreenMarks(rows, new Set(), "c", 100, 500)).toEqual([]);
  });

  it("창 폭이 아직 0 이면(처음 그릴 때) 그리지 않는다", () => {
    expect(offscreenMarks(rows, new Set(["a"]), null, 0, 0)).toEqual([]);
  });
});

describe("처음 열 때 차트 가로 위치 (가독성 A안)", () => {
  const tasks = [
    { startDate: "2026-12-07", endDate: "2027-02-26" },
    { startDate: "2027-01-04", endDate: "2027-03-31" },
  ];

  it("오늘이 일정 기간 안이면 오늘 1주 전이 왼쪽 끝에", () => {
    expect(initialScrollLeft(S, "2026-12-07", tasks, "2027-01-20")).toBe(xOfDate(S, "2027-01-13"));
    // 기간의 첫날 · 끝날도 안
    expect(initialScrollLeft(S, "2026-12-07", tasks, "2027-03-31")).toBe(xOfDate(S, "2027-03-24"));
  });

  it("오늘이 일정 기간 밖이면 첫 막대가 왼쪽 여유(24px) 뒤에", () => {
    // 일정 시작 전
    expect(initialScrollLeft(S, "2026-12-07", tasks, "2026-11-20")).toBe(
      xOfDate(S, "2026-12-07") - 24,
    );
    // 일정 끝난 뒤
    expect(initialScrollLeft(S, "2026-12-07", tasks, "2027-05-01")).toBe(
      xOfDate(S, "2026-12-07") - 24,
    );
  });

  it("일정 시작일이 첫 작업보다 앞서면 기간은 일정 시작일부터 — 첫 막대는 작업 기준", () => {
    // 기간 = 2026-11-30 ~ 2027-03-31, 오늘 2026-12-02 는 안 → 오늘 1주 전
    expect(initialScrollLeft(S, "2026-11-30", tasks, "2026-12-02")).toBe(xOfDate(S, "2026-11-25"));
    // 오늘이 밖이면 첫 작업 막대
    expect(initialScrollLeft(S, "2026-11-30", tasks, "2026-11-20")).toBe(
      xOfDate(S, "2026-12-07") - 24,
    );
  });

  it("작업이 없으면 일정 시작일, 0 아래로는 가지 않는다", () => {
    expect(initialScrollLeft(S, "2026-11-16", [], "2027-05-01")).toBe(0);
    expect(initialScrollLeft(S, "2026-12-07", [], "2026-12-07")).toBe(
      Math.max(0, xOfDate(S, "2026-11-30")),
    );
  });
});
