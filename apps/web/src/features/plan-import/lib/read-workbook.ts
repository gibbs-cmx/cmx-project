/**
 * .xlsx 읽기 — 브라우저에서 read-excel-file 로 모든 시트를 읽는다.
 * 목록 화면이 무거워지지 않게 라이브러리는 파일을 고를 때 불러온다.
 * 날짜 서식 칸은 Date(UTC 자정), 수식 칸은 저장된 계산값(없으면 null)으로 온다.
 */
import type { Cell } from "../model/columns";

export interface WorkbookSheet {
  name: string;
  rows: Cell[][];
}

/** 라이브러리 타입은 날짜를 `typeof Date` 로 적어 두어 칸 값을 직접 좁힌다 */
function toCell(value: unknown): Cell {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return null;
}

export async function readWorkbook(file: File): Promise<WorkbookSheet[]> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const sheets = await readXlsxFile(file);
  return sheets.map((s) => ({
    name: s.sheet,
    rows: s.data.map((row) => row.map(toCell)),
  }));
}
