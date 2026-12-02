import { describe, expect, it } from "vitest";

import {
  dDay,
  dDayLabel,
  laneClusters,
  laneLabelRows,
  laneLegend,
  type MilestoneItem,
  nextMilestones,
  shortGroupName,
} from "./milestones";
import { estimateTextWidth } from "./text-width";

/** 간트 재디자인 — 마일스톤 D-day · 레인 묶음 · 라벨 위/아래 · 다음 마일스톤 (지시서 2장) */

const m = (
  id: string,
  date: string,
  name = "Test Sample Ready",
  group = "Lobby",
): MilestoneItem => ({
  id,
  name,
  date,
  type: /^PP/i.test(name) ? "PP" : "TS",
  groupName: group,
});

describe("D-day — 달력 날짜 차이", () => {
  it("앞이면 D-n, 같은 날 D-day, 지났으면 D+n", () => {
    expect(dDay("2026-12-12", "2026-12-02")).toBe(10);
    expect(dDayLabel(10)).toBe("D-10");
    expect(dDayLabel(0)).toBe("D-day");
    expect(dDay("2026-11-30", "2026-12-02")).toBe(-2);
    expect(dDayLabel(-2)).toBe("D+2");
    // 해 · 달 경계 (시간대 영향 없음 — UTC 날 번호)
    expect(dDay("2027-01-01", "2026-12-31")).toBe(1);
    expect(dDay("2027-03-02", "2026-12-02")).toBe(90);
  });
});

describe("그룹 이름 줄이기", () => {
  it("' / ' 앞까지, 길면 말줄임", () => {
    expect(shortGroupName("Lobby / Guard Phone")).toBe("Lobby");
    expect(shortGroupName("Mid-end / Mobile Community Wallpad")).toBe("Mid-end");
    expect(shortGroupName("Matter Gateway")).toBe("Matter Gateway");
    expect(shortGroupName("Very Long Group Name Here")).toBe("Very Long Grou…");
    expect(shortGroupName("")).toBe("");
  });
});

describe("레인 묶음", () => {
  const list = [
    m("a", "2027-03-02", "Test Sample Ready", "Mid-end / Mobile"),
    m("b", "2027-03-02", "Test Sample Ready", "Lobby / Guard Phone"),
    m("c", "2027-03-19", "PP Sample Ready", "Lobby / Guard Phone"),
    m("d", "2027-03-02", "PP Sample Ready", "Kiosk"),
    m("e", "2027-03-04", "Test Sample Ready", "Matter Gateway"),
  ];

  it("(날짜, 종류)가 같으면 하나로 — 날짜순, 1개는 '날짜 종류 · 그룹', 여러 개는 '날짜 종류 ×n'", () => {
    const c = laneClusters(list, "week");
    expect(c.map((x) => x.label)).toEqual([
      "3/2 TS ×2",
      "3/2 PP · Kiosk",
      "3/4 TS · Matter Gateway",
      "3/19 PP · Lobby",
    ]);
    expect(c[0]).toMatchObject({ date: "2027-03-02", type: "TS", ids: ["a", "b"] });
  });

  it("분기 확대에서는 같은 주 · 같은 종류를 묶는다 — 날짜는 가장 이른 날", () => {
    const c = laneClusters(list, "quarter");
    expect(c.map((x) => x.label)).toEqual(["3/2 TS ×3", "3/2 PP · Kiosk", "3/19 PP · Lobby"]);
    expect(c[0]!.ids).toEqual(["a", "b", "e"]);
  });

  it("빈 목록", () => {
    expect(laneClusters([], "day")).toEqual([]);
  });
});

describe("레인 라벨 위 · 아래", () => {
  it("날짜순으로 짝수 번째는 위, 홀수 번째는 아래", () => {
    const rows = laneLabelRows([
      { x: 0, width: 60 },
      { x: 30, width: 60 },
      { x: 200, width: 60 },
      { x: 400, width: 60 },
    ]);
    expect(rows).toEqual(["top", "bottom", "top", "bottom"]);
  });

  it("같은 줄의 앞 라벨과 겹치면 다른 줄로, 둘 다 겹치면 숨긴다 (겹쳐 그리지 않는다)", () => {
    const rows = laneLabelRows([
      { x: 0, width: 100 }, // 위
      { x: 10, width: 100 }, // 아래
      { x: 20, width: 100 }, // 위 → 겹침, 아래 → 겹침 → 숨김
      { x: 130, width: 40 }, // 아래 차례 → 아래(0~110)와 겹치지 않음(간격 6) → 아래
      { x: 150, width: 40 }, // 위 차례 → 위(0~100) 안 겹침 → 위
    ]);
    expect(rows).toEqual(["top", "bottom", null, "bottom", "top"]);
  });

  it("라벨 너비 어림 — 한글은 글자 크기, 영문 · 숫자는 그보다 좁다", () => {
    expect(estimateTextWidth("가나다", 10)).toBe(30);
    expect(estimateTextWidth("3/2 TS ×2", 11)).toBeLessThan(11 * 9);
    expect(estimateTextWidth("3/2 TS ×2", 11)).toBeGreaterThan(11 * 4);
  });
});

describe("다음 마일스톤", () => {
  const list = [
    m("a", "2027-03-02", "Test Sample Ready", "Mid-end"),
    m("b", "2027-03-02", "Test Sample Ready", "Lobby"),
    m("c", "2026-11-20", "PP Sample Ready", "Kiosk"), // 지났다
    m("d", "2027-03-19", "PP Sample Ready", "Lobby"),
    m("e", "2027-03-02", "PP Sample Ready", "Kiosk"),
  ];

  it("오늘 이후(오늘 포함) 가장 이른 날의 마일스톤 모두", () => {
    const n = nextMilestones(list, "2026-12-02");
    expect(n?.date).toBe("2027-03-02");
    expect(n?.items.map((x) => x.id)).toEqual(["a", "b", "e"]);
    expect(n?.dDay).toBe(90);
    // 이름별 개수 — 많은 것부터
    expect(n?.names).toEqual([
      { name: "Test Sample Ready", count: 2 },
      { name: "PP Sample Ready", count: 1 },
    ]);
    expect(n?.groups).toEqual(["Mid-end", "Lobby", "Kiosk"]);
  });

  it("오늘이 마일스톤 날이면 D-day 로 그 날", () => {
    expect(nextMilestones(list, "2027-03-02")?.dDay).toBe(0);
  });

  it("남은 마일스톤이 없으면 null", () => {
    expect(nextMilestones(list, "2027-04-01")).toBeNull();
    expect(nextMilestones([], "2026-12-02")).toBeNull();
  });
});

describe("레인 범례 (2026-12-01)", () => {
  it("구분이 없으면 '마일스톤' 하나 — Test Sample · PP Sample 이름을 쓰지 않는다", () => {
    expect(laneLegend([m("a", "2027-03-02"), m("b", "2027-04-02", "PP Sample")])).toEqual([
      { type: "TS", label: "마일스톤" },
    ]);
  });

  it("구분이 있으면 그 값마다 하나(처음 나온 순서, 대소문자 무시), 구분 없는 것이 섞이면 끝에 '마일스톤'", () => {
    const items: MilestoneItem[] = [
      { ...m("a", "2027-03-02"), type: "C2", category: "인증" },
      { ...m("b", "2027-03-05"), type: "PP", category: "PP" },
      { ...m("c", "2027-03-06"), type: "C2", category: "인증 " },
      m("d", "2027-03-07"),
    ];
    expect(laneLegend(items)).toEqual([
      { type: "C2", label: "인증" },
      { type: "PP", label: "PP" },
      { type: "TS", label: "마일스톤" },
    ]);
  });

  it("마일스톤이 없으면 빈 목록", () => {
    expect(laneLegend([])).toEqual([]);
  });

  it("레인 라벨은 구분 값을 쓴다", () => {
    const c = laneClusters([{ ...m("a", "2027-03-02"), type: "C1", category: "인증" }], "week");
    expect(c[0]!.label).toBe("3/2 인증 · Lobby");
  });
});
