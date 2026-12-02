/**
 * Excel 내보내기 — 시트 모델 만들기 (열 · 순서 · WBS · 선행 표기 · 서식 · 주 단위 간트 칸 · 파일 이름)
 */
import { describe, expect, it } from "vitest";

import { HOLIDAYS, START, fixtureState } from "./excel-fixture";
import {
  buildExcelSheet,
  excelFileName,
  type ExcelPlanInput,
  TABLE_HEADERS,
  type XlsxCell,
} from "./excel-rows";

const EXPORTED = "2026-12-01";

function input(extra: Parameters<typeof fixtureState>[0] = []): ExcelPlanInput {
  const s = fixtureState(extra);
  return {
    planName: "가상 개발 일정",
    startDate: START,
    tasks: s.tasks,
    dependencies: s.dependencies,
    holidays: HOLIDAYS,
  };
}

const col = (name: (typeof TABLE_HEADERS)[number]) => TABLE_HEADERS.indexOf(name);
const value = (c: XlsxCell | undefined) => (c ? c.value : null);
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("buildExcelSheet — 머리 · 열", () => {
  const sheet = buildExcelSheet(input(), EXPORTED);

  it("1줄은 제목(일정 이름 · 시작일 · 내보낸 날), 2줄은 머리글", () => {
    expect(sheet.headerRowIndex).toBe(1);
    const title = String(value(sheet.data[0]![0]!));
    expect(title).toContain("가상 개발 일정");
    expect(title).toContain(START);
    expect(title).toContain(EXPORTED);
    const header = sheet.data[1]!.slice(0, TABLE_HEADERS.length).map(value);
    expect(header).toEqual([
      "줄",
      "WBS",
      "작업명",
      "구분",
      "담당",
      "기간",
      "시작",
      "종료",
      "선행",
      "진척",
      "비고",
    ]);
  });

  it("머리글 줄까지 고정, 줄 · WBS · 작업명 열 고정", () => {
    expect(sheet.stickyRowsCount).toBe(2);
    expect(sheet.stickyColumnsCount).toBe(3);
    expect(sheet.columns).toHaveLength(TABLE_HEADERS.length + sheet.weeks.length);
  });
});

describe("buildExcelSheet — 행", () => {
  const sheet = buildExcelSheet(input(), EXPORTED);
  const rows = sheet.data.slice(2);
  const byName = (name: string) => rows.find((r) => value(r[col("작업명")]) === name)!;

  it("트리 순서 · 줄 번호 · WBS (편집 화면 표와 같다)", () => {
    expect(rows.map((r) => value(r[col("작업명")]))).toEqual([
      "설계",
      "요구사항",
      "상세 설계",
      "설계 검토",
      "개발",
      "펌웨어",
      "드라이버",
      "통합",
      "출시",
    ]);
    expect(rows.map((r) => value(r[col("줄")]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rows.map((r) => value(r[col("WBS")]))).toEqual([
      "1",
      "1.1",
      "1.2",
      "1.3",
      "2",
      "2.1",
      "2.1.1",
      "2.1.2",
      "3",
    ]);
  });

  it("작업명은 글자 그대로(앞 공백 없음), 들여쓰기는 서식 indent = 깊이", () => {
    expect(byName("드라이버")[col("작업명")]!.indent).toBe(2);
    expect(byName("설계")[col("작업명")]!.indent).toBeUndefined();
  });

  it("선행 = 선행 작업의 WBS 번호, 줄 순서로 쉼표", () => {
    expect(value(byName("통합")[col("선행")])).toBe("1.3, 2.1.1");
    expect(value(byName("출시")[col("선행")])).toBe("2");
    expect(byName("요구사항")[col("선행")]).toBeNull();
  });

  it("SS · lag 는 MS Project 표기", () => {
    const s = buildExcelSheet(
      input([
        { id: "x1", predecessorId: "a1", successorId: "b1x", type: "SS", lag: 2 },
        { id: "x2", predecessorId: "a2", successorId: "c", type: "FS", lag: -1 },
      ]),
      EXPORTED,
    );
    const r = s.data.slice(2);
    const of = (name: string) => r.find((x) => value(x[col("작업명")]) === name)!;
    expect(value(of("드라이버")[col("선행")])).toBe("1.1SS+2");
    expect(value(of("출시")[col("선행")])).toBe("1.2FS-1, 2");
  });

  it("요약 행은 굵게 · 바탕색, 세부 작업은 아니다", () => {
    const summary = byName("개발");
    expect(summary[col("작업명")]!.fontWeight).toBe("bold");
    expect(summary[col("작업명")]!.backgroundColor).toBeTruthy();
    expect(summary[col("비고")]!.backgroundColor).toBe(summary[col("작업명")]!.backgroundColor);
    const leaf = byName("드라이버");
    expect(leaf[col("작업명")]!.fontWeight).toBeUndefined();
    expect(leaf[col("작업명")]!.backgroundColor).toBeUndefined();
  });

  it("날짜는 Date + 날짜 서식, 기간은 근무일 수, 진척은 비율 + % 서식", () => {
    const r = byName("드라이버");
    const start = r[col("시작")]!;
    expect(start.type).toBe(Date);
    expect(start.value).toEqual(d("2026-12-21"));
    expect(start.format).toBe("yyyy-mm-dd");
    // 12-21 ~ 12-28 (12-25 공휴일 · 주말 건너 5 근무일)
    expect(r[col("종료")]!.value).toEqual(d("2026-12-28"));
    expect(value(r[col("기간")])).toBe(5);
    expect(value(r[col("진척")])).toBe(0.5);
    expect(r[col("진척")]!.format).toBe("0%");
    expect(value(byName("상세 설계")[col("진척")])).toBe(0.37);
    expect(value(r[col("담당")])).toBe("HW팀");
    expect(value(r[col("구분")])).toBe("HW");
    expect(value(r[col("비고")])).toBe("산출물: 회로도\n둘째 줄");
  });

  it("마일스톤은 시작만 · 종료 비움 · 기간 0", () => {
    const r = byName("설계 검토");
    expect(r[col("시작")]!.value).toBeInstanceOf(Date);
    expect(r[col("종료")]).toBeNull();
    expect(value(r[col("기간")])).toBe(0);
  });

  it("빈 담당 · 구분 · 비고는 빈 칸", () => {
    const r = byName("요구사항");
    expect(r[col("담당")]).toBeNull();
    expect(r[col("구분")]).toBeNull();
    expect(r[col("비고")]).toBeNull();
  });
});

describe("buildExcelSheet — 주 단위 간트 칸", () => {
  const sheet = buildExcelSheet(input(), EXPORTED);
  const rows = sheet.data.slice(2);
  const byName = (name: string) => rows.find((r) => value(r[col("작업명")]) === name)!;
  const weekCol = (monday: string) => TABLE_HEADERS.length + sheet.weeks.indexOf(monday);

  it("첫 작업 시작 주 월요일부터 마지막 종료 주까지, 머리글 MM/DD", () => {
    expect(sheet.weeks[0]).toBe("2026-11-30");
    const last = sheet.weeks[sheet.weeks.length - 1]!;
    const ends = rows.map((r) => (r[col("종료")] ?? r[col("시작")])!.value as Date);
    const maxEnd = new Date(Math.max(...ends.map((x) => x.getTime())));
    const lastMonday = d(last);
    expect(maxEnd.getTime()).toBeGreaterThanOrEqual(lastMonday.getTime());
    expect(maxEnd.getTime() - lastMonday.getTime()).toBeLessThan(7 * 86_400_000);
    expect(value(sheet.data[1]![TABLE_HEADERS.length])).toBe("11/30");
    // 주는 7일 간격
    for (let i = 1; i < sheet.weeks.length; i++) {
      expect(d(sheet.weeks[i]!).getTime() - d(sheet.weeks[i - 1]!).getTime()).toBe(7 * 86_400_000);
    }
  });

  it("막대 칸은 바탕을 칠하고 기간 밖은 비운다", () => {
    const r = byName("드라이버");
    expect(r[weekCol("2026-12-21")]!.backgroundColor).toBeTruthy();
    expect(r[weekCol("2026-12-28")]!.backgroundColor).toBeTruthy();
    expect(r[weekCol("2026-12-14")]).toBeNull();
  });

  it("요약 막대는 세부 작업과 다른(진한) 색", () => {
    const summary = byName("개발");
    const leaf = byName("드라이버");
    const s = summary[weekCol("2026-12-21")]!.backgroundColor;
    expect(s).toBeTruthy();
    expect(s).not.toBe(leaf[weekCol("2026-12-21")]!.backgroundColor);
  });

  it("마일스톤은 그 주 칸에 ◆", () => {
    const r = byName("설계 검토");
    const date = r[col("시작")]!.value as Date;
    const day = (date.getUTCDay() + 6) % 7;
    const monday = new Date(date.getTime() - day * 86_400_000).toISOString().slice(0, 10);
    expect(value(r[weekCol(monday)])).toBe("◆");
    const filled = r.slice(TABLE_HEADERS.length).filter((c) => c !== null);
    expect(filled).toHaveLength(1);
  });

  it("내보낸 날이 든 주 머리글은 눈에 띄게(글자색)", () => {
    const header = sheet.data[1]!;
    expect(header[weekCol("2026-11-30")]!.textColor).toBeTruthy();
    expect(header[weekCol("2026-12-07")]!.textColor).toBeUndefined();
  });

  it("작업이 없으면 머리글만, 간트 칸 없음", () => {
    const empty = buildExcelSheet(
      { planName: "빈 일정", startDate: START, tasks: [], dependencies: [], holidays: [] },
      EXPORTED,
    );
    expect(empty.weeks).toEqual([]);
    expect(empty.data).toHaveLength(2);
  });
});

describe("excelFileName", () => {
  it("일정이름_YYYYMMDD.xlsx", () => {
    expect(excelFileName("가상 개발 일정", "2026-12-01")).toBe("가상 개발 일정_20261201.xlsx");
  });

  it("파일 이름에 못 쓰는 글자는 _ 로, 비면 '일정'", () => {
    expect(excelFileName('a\\b/c:d*e?f"g<h>i|j', "2026-12-01")).toBe(
      "a_b_c_d_e_f_g_h_i_j_20261201.xlsx",
    );
    expect(excelFileName("   ", "2026-12-01")).toBe("일정_20261201.xlsx");
  });
});
