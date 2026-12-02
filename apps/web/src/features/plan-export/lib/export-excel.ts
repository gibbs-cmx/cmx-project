/**
 * Excel 내보내기 — 일정 문서를 받아 .xlsx 로 저장한다 (브라우저 다운로드).
 * 목록 화면이 무거워지지 않게 쓰기 라이브러리는 누를 때 불러온다. 실패하면 throw (부르는 쪽이 알림으로 보여 준다).
 */
import { api } from "@/shared/api/api";
import { todayKst } from "@/shared/lib/date";

import { buildExcelSheet, excelFileName } from "../model/excel-rows";

export async function exportPlanExcel(planId: number): Promise<void> {
  const [doc, { default: writeXlsxFile }] = await Promise.all([
    api.getGanttPlan(planId),
    import("write-excel-file/browser"),
  ]);
  const today = todayKst();
  const sheet = buildExcelSheet(
    {
      planName: doc.plan.name,
      startDate: doc.plan.startDate,
      tasks: doc.tasks,
      dependencies: doc.dependencies,
      holidays: doc.holidays.map((h) => h.date),
    },
    today,
  );
  await writeXlsxFile(sheet.data, {
    sheet: "일정",
    columns: sheet.columns,
    stickyRowsCount: sheet.stickyRowsCount,
    stickyColumnsCount: sheet.stickyColumnsCount,
  }).toFile(excelFileName(doc.plan.name, today));
}
