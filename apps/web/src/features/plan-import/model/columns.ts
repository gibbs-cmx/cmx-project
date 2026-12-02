/**
 * 엑셀 가져오기 — 머리글 줄 찾기 · 열 자동 연결. 순수 함수 (React · DOM · 엑셀 라이브러리 없음).
 * 머리글은 한글 · 영문을 모두 본다 (WBS ID · Lv · 작업 항목(Task) · 시작일 · Start …).
 */

/** 엑셀 칸 값 — 읽기 라이브러리가 주는 모양 (수식 칸은 계산된 값, 값이 없으면 null) */
export type Cell = string | number | boolean | Date | null;
export type SheetRows = readonly (readonly Cell[])[];

/** 가져올 수 있는 항목 */
export const IMPORT_FIELDS = [
  "wbs",
  "level",
  "name",
  "start",
  "end",
  "duration",
  "predecessors",
  "owner",
  "progress",
  "output",
  "detail",
  "kind",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const FIELD_LABELS: Record<ImportField, string> = {
  wbs: "WBS ID",
  level: "수준(Lv)",
  name: "작업 이름",
  start: "시작일",
  end: "종료일",
  duration: "기간 · 공수",
  predecessors: "선행 작업",
  owner: "담당",
  progress: "진척률",
  output: "산출물",
  detail: "작업 내역",
  kind: "구분",
};

/** 항목 → 열 번호(0부터). 연결하지 않은 항목은 없다 */
export type ColumnMapping = Partial<Record<ImportField, number>>;

/**
 * 항목별 머리글 규칙 — 앞쪽 규칙일수록 우선. "=" 로 시작하면 글자 전체가 같아야 하고, 아니면 들어 있으면 된다.
 * 비교는 normalizeHeader 를 거친 글자(소문자, 공백 · 기호 없음)로 한다.
 */
const RULES: Record<ImportField, readonly string[]> = {
  wbs: ["wbs", "=id", "=no", "=번호"],
  level: ["=lv", "=lvl", "=level", "레벨", "=수준", "outlinelevel"],
  predecessors: ["선행", "predecessor", "depend"],
  progress: ["진척", "진행률", "progress", "complete", "완료율", "=%"],
  owner: ["담당", "owner", "assignee", "resource", "책임", "r&r"],
  start: ["시작", "start", "착수"],
  end: ["종료", "finish", "=end", "enddate", "완료일", "마감"],
  output: ["산출물", "output", "deliverable"],
  detail: ["작업내역", "내역", "detail", "설명", "description", "내용", "비고", "note", "remark"],
  kind: ["구분", "=type", "category", "분류"],
  duration: ["기간", "duration", "영업일", "근무일", "=days", "공수", "=md", "md)", "manday"],
  name: ["작업항목", "작업명", "taskname", "task", "=name", "=작업", "=업무", "업무명", "항목"],
};

/** 규칙을 맞춰 보는 순서 — "작업 내역" · "선행 작업" · "작업 구분" 이 이름 열로 잡히지 않게 이름은 맨 끝 */
const MATCH_ORDER: readonly ImportField[] = [
  "wbs",
  "level",
  "predecessors",
  "progress",
  "owner",
  "start",
  "end",
  "output",
  "detail",
  "kind",
  "duration",
  "name",
];

/** 머리글 비교용 — 소문자, 공백 · 괄호 · 밑줄 · 점 · 하이픈 제거 */
export function normalizeHeader(cell: Cell): string {
  if (cell === null || cell instanceof Date || typeof cell === "boolean") return "";
  return String(cell)
    .toLowerCase()
    .replace(/[\s()[\]_.\-/:]+/g, "");
}

/** 규칙 하나가 머리글에 맞으면 그 규칙 번호(작을수록 우선), 아니면 -1 */
function ruleRank(field: ImportField, header: string): number {
  if (!header) return -1;
  const rules = RULES[field];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]!;
    if (r.startsWith("=") ? header === r.slice(1) : header.includes(r)) return i;
  }
  return -1;
}

/** 머리글 줄 → 열 자동 연결. 한 열은 한 항목에만, 한 항목은 가장 잘 맞는 열(같으면 왼쪽) 하나에 */
export function autoMapColumns(header: readonly Cell[]): ColumnMapping {
  const normalized = header.map(normalizeHeader);
  const taken = new Set<number>();
  const mapping: ColumnMapping = {};
  for (const field of MATCH_ORDER) {
    let best = -1;
    let bestRank = Infinity;
    normalized.forEach((h, col) => {
      if (taken.has(col)) return;
      const rank = ruleRank(field, h);
      if (rank >= 0 && rank < bestRank) {
        best = col;
        bestRank = rank;
      }
    });
    if (best >= 0) {
      mapping[field] = best;
      taken.add(best);
    }
  }
  return mapping;
}

/** 머리글 줄을 찾아볼 범위 — 앞쪽 몇 줄은 제목 · 범례일 수 있다 */
const HEADER_SCAN_ROWS = 30;

/**
 * 머리글 줄 찾기 — 앞쪽 30줄 중 작업 이름 열이 있고 연결되는 항목이 가장 많은 줄(같으면 위쪽).
 * 항목이 둘 미만이면 머리글로 보지 않는다. 못 찾으면 null
 */
export function findHeaderRow(rows: SheetRows): number | null {
  let best: number | null = null;
  let bestScore = 1;
  const n = Math.min(rows.length, HEADER_SCAN_ROWS);
  for (let i = 0; i < n; i++) {
    const mapping = autoMapColumns(rows[i]!);
    if (mapping.name === undefined) continue;
    const score = Object.keys(mapping).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

/** "작업 구분" 처럼 구조(대분류 · 중분류 · 세부작업)만 적은 열의 값 — 구분으로 쓰면 의미가 없다 */
const STRUCTURE_ONLY_VALUES = new Set(["대분류", "중분류", "세부작업"]);

/**
 * 시트 기준 자동 연결 — 머리글로 잇고, 구분 열의 값이 대분류 · 중분류 · 세부작업뿐이면 구분은 잇지 않는다
 * (구분은 작업에 저장되고 마일스톤 판정에도 쓰이는데 그런 값은 둘 다 쓸모가 없다)
 */
export function autoMapSheet(rows: SheetRows, headerIndex: number): ColumnMapping {
  const mapping = autoMapColumns(rows[headerIndex] ?? []);
  const col = mapping.kind;
  if (col !== undefined) {
    const values = rows
      .slice(headerIndex + 1)
      .map((r) => normalizeHeader(r[col] ?? null))
      .filter(Boolean);
    if (values.length > 0 && values.every((v) => STRUCTURE_ONLY_VALUES.has(v))) {
      delete mapping.kind;
    }
  }
  return mapping;
}
