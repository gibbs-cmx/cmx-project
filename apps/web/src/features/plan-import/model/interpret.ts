/**
 * 엑셀 가져오기 — 행 해석. 머리글 아래 행 → 가져올 작업 · 의존성 · 문제 목록. 순수 함수.
 *
 * - 구조: 수준(Lv) 열이 있으면 줄 순서 + 수준, 없으면 WBS ID 의 점 개수, 둘 다 없으면 평평하게
 * - 하위가 있는 행 = 요약 작업 (이름 · 담당 · 비고만 — 날짜 · 기간 · 진척은 하위에서 자동으로 계산된다)
 * - 세부 작업: 시작일 → 수동 시작(쉬는 날이면 다음 근무일), 종료일 → 시작~종료 근무일 수(쉬는 날이면 앞 근무일까지),
 *   종료가 없으면 기간 · 공수 열. 날짜가 없으면 자동 · 기간 1(기간 열 값이 있으면 그 값)
 * - 시작 = 종료 행은 마일스톤 판정(milestoneMode)에 맞으면 기간 0
 * - 선행: WBS ID 로 잇는다. 유형 · lag 표기(1.2SS+2 · 1.3FS-1 — Excel 내보내기와 같다)도 읽는다. 요약 작업도 선행 · 후행이 될 수 있고, 조상 · 자손 사이만 잇지 않는다 (DOMAIN.md 4.3)
 * - autoWithPredecessors: 선행이 있는 세부 작업은 엑셀 시작일을 버리고 자동(기간 유지)
 * - 날짜 계산은 근무일 캘린더(@plan/scheduler)로만 한다
 */
import type { DependencyType, WorkCalendar } from "@plan/scheduler";

import type { Cell, ColumnMapping, SheetRows } from "./columns";

export const NAME_MAX = 200;
export const OWNER_MAX = 40;
export const NOTE_MAX = 2000;
export const CATEGORY_MAX = 20;
export const DURATION_MAX = 10_000;
/** lag 상한 — @plan/gantt 의 검증(−10,000~10,000)과 같다 */
const LAG_MAX = 10_000;

/**
 * 비고(note)를 서버가 받는가 — 작업자 C 가 CreateTask 에 note 를 넣는 중이다(2026-12-01).
 * @plan/gantt 의 CreateTaskCommand 에 note 가 들어오면 true 로 바꾼다. false 면 보내지 않고 미리보기에 "아직 저장되지 않음"
 */
export const NOTE_SUPPORTED = true;

/**
 * 구분(category)을 서버가 받는가 — CreateTask 에 category(1~20자)가 들어왔다(2026-12-01, 로컬 서버로 저장 확인).
 * false 면 보내지 않고 미리보기에 "아직 저장되지 않음"
 */
export const CATEGORY_SUPPORTED = true;

/** 시작 = 종료 행을 마일스톤으로 볼지 — auto: 이름 끝말(Ready · 완료 · 승인 …)이나 구분이 마일스톤일 때만 */
export type MilestoneMode = "auto" | "all" | "none";

export type IssueKind =
  | "skippedNoName"
  | "noDates"
  | "noStart"
  | "badDate"
  | "startShifted"
  | "endShifted"
  | "endBeforeStart"
  | "duplicateId"
  | "duplicateIdLinked"
  | "unknownPredecessor"
  | "selfPredecessor"
  | "hierarchyPredecessor"
  | "nameTruncated"
  | "ownerTruncated"
  | "noteTruncated"
  | "categoryTruncated";

/** 문제 하나 — row 는 엑셀 줄 번호(1부터) */
export interface ImportIssue {
  kind: IssueKind;
  row: number;
  detail?: string;
}

export const ISSUE_LABELS: Record<IssueKind, string> = {
  skippedNoName: "이름이 없어 건너뛴 행",
  noDates: "날짜가 없어 자동 일정으로 넣은 세부 작업",
  noStart: "시작일이 없어 자동 일정으로 넣은 세부 작업",
  badDate: "날짜를 읽지 못한 칸",
  startShifted: "시작일이 쉬는 날이라 다음 근무일로 옮긴 작업",
  endShifted: "종료일이 쉬는 날이라 앞 근무일까지로 센 작업",
  endBeforeStart: "종료일이 시작일보다 앞이라 기간 1로 넣은 작업",
  duplicateId: "WBS ID 가 앞 행과 겹치는 행",
  duplicateIdLinked: "겹치는 WBS ID 를 선행으로 가리켜 첫 행에 연결한 곳",
  unknownPredecessor: "찾지 못한 선행 WBS ID",
  selfPredecessor: "자기 자신을 선행으로 적은 곳",
  hierarchyPredecessor: "연결할 수 없음(상위/하위 작업) — 자기 상위 · 하위 작업을 선행으로 적은 곳",
  nameTruncated: "이름이 200자를 넘어 자른 작업",
  ownerTruncated: "담당이 40자를 넘어 자른 작업",
  noteTruncated: "비고가 2,000자를 넘어 자른 작업",
  categoryTruncated: "구분이 20자를 넘어 자른 작업",
};

export interface ImportTask {
  /** 엑셀 줄 번호(1부터) */
  row: number;
  wbsId: string | null;
  name: string;
  /** 0 = 최상위 */
  depth: number;
  /** 상위 작업의 tasks 번호, 최상위면 null */
  parent: number | null;
  summary: boolean;
  /** 세부 작업만 의미 있다 */
  mode: "auto" | "manual";
  duration: number;
  manualStart: string | null;
  progress: number;
  owner: string | null;
  note: string | null;
  /** 구분 (구분 열 값, 20자까지) */
  category: string | null;
  /** 시작 = 종료라 마일스톤 후보였는가 (미리보기 표시용) */
  sameDay: boolean;
}

export interface ImportDependency {
  /** tasks 번호 */
  predecessor: number;
  successor: number;
  type: DependencyType;
  lag: number;
}

export type StructureSource = "level" | "wbs" | "flat";

export interface ImportPlan {
  tasks: ImportTask[];
  dependencies: ImportDependency[];
  issues: ImportIssue[];
  structure: StructureSource;
  /** 세부 작업 시작일 중 가장 이른 날 (없으면 null) — 새 일정 시작일 기본값 */
  earliestStart: string | null;
  /** 엑셀에 날짜가 있었지만 요약 작업이라 버린 행 수 */
  summaryDatesDropped: number;
  /** 시작 = 종료 행 수 / 그중 마일스톤으로 넣은 수 */
  sameDayCount: number;
  milestoneCount: number;
  /** autoWithPredecessors 로 시작일을 버리고 자동으로 바꾼 세부 작업 수 */
  autoScheduledCount: number;
}

export interface InterpretOptions {
  milestoneMode: MilestoneMode;
  /** 선행이 있는 세부 작업은 엑셀 시작일을 버리고 자동(기간만 유지)으로 — 기본 꺼짐 */
  autoWithPredecessors?: boolean;
}

// ── 칸 값 ───────────────────────────────────────────────────────────────

/** 칸 → 글자 (앞뒤 공백 제거, 빈 칸은 ""). 날짜는 YYYY-MM-DD */
export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return dateFromDate(cell);
  return String(cell).trim();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 엑셀 날짜는 UTC 자정으로 온다 — UTC 기준 연 · 월 · 일 */
function dateFromDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 엑셀 날짜 일련번호(1900 체계)로 볼 수 있는 범위 — 1954 ~ 2119년 */
const SERIAL_MIN = 20_000;
const SERIAL_MAX = 80_000;

/**
 * 칸 → "YYYY-MM-DD". 날짜 칸 · 일련번호 · "2026-10-01" · "2026.10.01" · "2026/10/1" 를 읽는다.
 * 빈 칸이면 null, 읽지 못하면 "bad"
 */
export function cellDate(cell: Cell | undefined): string | null | "bad" {
  if (cell === null || cell === undefined || cell === "") return null;
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? "bad" : dateFromDate(cell);
  if (typeof cell === "number") {
    if (cell < SERIAL_MIN || cell > SERIAL_MAX) return "bad";
    // 1899-12-30 = 일련번호 0 (1900 윤년 버그 보정 포함)
    return dateFromDate(new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000));
  }
  if (typeof cell === "boolean") return "bad";
  const s = cell.trim();
  if (!s) return null;
  const m = /^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})\s*일?/.exec(s);
  if (!m) return "bad";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return "bad";
  }
  return dateFromDate(dt);
}

/** 칸 → 수 ("50%" · "12.5" 도). 없거나 못 읽으면 null */
export function cellNumber(cell: Cell | undefined): number | null {
  if (cell === null || cell === undefined || typeof cell === "boolean" || cell instanceof Date) {
    return null;
  }
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  const s = cell.trim().replace(/,/g, "").replace(/%$/, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 진척률 열이 0~1 비율인가 — 열의 수가 모두 1 이하면 비율로 본다 (1 하나만 있어도 100% 로 읽힌다) */
export function isFractionColumn(values: readonly (number | null)[]): boolean {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length > 0 && nums.every((v) => v >= 0 && v <= 1);
}

/** 진척률 → 0~100 정수 */
export function toProgress(value: number | null, fraction: boolean): number {
  if (value === null) return 0;
  const p = Math.round(fraction ? value * 100 : value);
  return Math.min(100, Math.max(0, p));
}

/** 마일스톤으로 보는 이름 끝말 · 구분 */
const MILESTONE_NAME_RE =
  /(ready|완료|승인|릴리스|릴리즈|release|released|approval|approved|done|sign[\s-]?off|kick[\s-]?off|착수|출시|launch|gate|마일스톤|milestone|m\/s)\s*[)\]]?\s*$/i;
const MILESTONE_KIND_RE = /마일스톤|milestone|m\/s/i;

/** auto 판정 — 이름이 Ready · 완료 · 승인 · 릴리스 등으로 끝나거나 구분이 마일스톤 */
export function looksLikeMilestone(name: string, kind: string): boolean {
  return MILESTONE_NAME_RE.test(name) || MILESTONE_KIND_RE.test(kind);
}

/** WBS ID 깊이 — "1" = 0, "1.2" = 1, "1.2.3" = 2 (끝의 점 무시) */
export function wbsDepth(id: string): number {
  const parts = id.replace(/\.+$/, "").split(".").filter(Boolean);
  return Math.max(0, parts.length - 1);
}

/** 선행 칸의 한 항목 — WBS ID + 유형(생략 FS) + lag(생략 0, 근무일) */
export interface PredecessorRef {
  id: string;
  type: DependencyType;
  lag: number;
}

/**
 * 한 항목 — WBS[FS|SS][±N][일|d]. 편집 화면 선행 칸(@plan/gantt predecessors, 행번호[FS|SS][±N])과 같은 유형 · lag 문법이고,
 * 행 번호 대신 WBS ID 를 쓴다. 대소문자 무시, 유형 · 부호 앞뒤 공백 허용
 */
const PREDECESSOR_ITEM = /([^\s,;+-]+?)\s*(FS|SS)?\s*(?:([+-])\s*(\d+)\s*(?:일|d)?)?(?=$|[\s,;])/iy;
const PREDECESSOR_SEP = /[\s,;]/;

/**
 * 선행 칸 → 항목 목록 (쉼표 · 세미콜론 · 공백 · 줄바꿈 구분). 예: "1.1, 1.2SS+2; 1.3FS-1일".
 * 못 읽는 항목(lag 숫자 없음 · lag 범위 밖)은 글자 그대로 FS 0 — 그런 WBS ID 가 없으니 "찾지 못한 선행"으로 알려진다
 */
export function parsePredecessorRefs(text: string): PredecessorRef[] {
  const refs: PredecessorRef[] = [];
  let i = 0;
  while (i < text.length) {
    if (PREDECESSOR_SEP.test(text[i]!)) {
      i++;
      continue;
    }
    PREDECESSOR_ITEM.lastIndex = i;
    const m = PREDECESSOR_ITEM.exec(text);
    const lag = m?.[4] !== undefined ? Number(m[4]) * (m[3] === "-" ? -1 : 1) : 0;
    if (m && Math.abs(lag) <= LAG_MAX) {
      const type: DependencyType = m[2]?.toUpperCase() === "SS" ? "SS" : "FS";
      refs.push({ id: m[1]!, type, lag: lag === 0 ? 0 : lag });
      i = PREDECESSOR_ITEM.lastIndex;
      continue;
    }
    let end = i;
    while (end < text.length && !PREDECESSOR_SEP.test(text[end]!)) end++;
    refs.push({ id: text.slice(i, end), type: "FS", lag: 0 });
    i = end;
  }
  return refs;
}

/** 선행 칸 → WBS ID 목록 (유형 · lag 는 뺀다) */
export function splitPredecessors(text: string): string[] {
  return parsePredecessorRefs(text).map((r) => r.id);
}

function clip(text: string, max: number): { text: string; cut: boolean } {
  return text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false };
}

/** 산출물 · 작업 내역 → 비고 ("산출물: … / 내용") */
export function composeNote(output: string, detail: string): string {
  if (output && detail) return `산출물: ${output} / ${detail}`;
  if (output) return `산출물: ${output}`;
  return detail;
}

// ── 해석 ────────────────────────────────────────────────────────────────

interface RawRow {
  row: number;
  cells: readonly Cell[];
  wbsId: string | null;
  depth: number;
}

/**
 * 머리글 아래 행 → 가져올 일정.
 * @param rows 시트 전체 행 (rows[i] = 엑셀 i+1 번째 줄)
 * @param headerIndex 머리글 줄 번호(0부터)
 * @param calendar 근무일 캘린더 — 시작일 · 공휴일은 상관없고 쉬는 날 판정 · 근무일 수에만 쓴다
 */
export function interpretRows(
  rows: SheetRows,
  headerIndex: number,
  mapping: ColumnMapping,
  calendar: WorkCalendar,
  options: InterpretOptions,
): ImportPlan {
  const issues: ImportIssue[] = [];
  const at = (cells: readonly Cell[], col: number | undefined): Cell | undefined =>
    col === undefined ? undefined : cells[col];

  const structure: StructureSource =
    mapping.level !== undefined ? "level" : mapping.wbs !== undefined ? "wbs" : "flat";

  // 1. 쓸 행 고르기 — 연결한 칸이 모두 비면 조용히 건너뛰고, 이름만 없으면 문제 목록에
  const mappedCols = Object.values(mapping).filter((c): c is number => c !== undefined);
  const raw: RawRow[] = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const cells = rows[i]!;
    if (mappedCols.every((c) => cellText(cells[c]) === "")) continue;
    const row = i + 1;
    if (!cellText(at(cells, mapping.name))) {
      issues.push({ kind: "skippedNoName", row });
      continue;
    }
    const wbsId = cellText(at(cells, mapping.wbs)) || null;
    let depth = 0;
    if (structure === "level") {
      const lv = cellNumber(at(cells, mapping.level) ?? null);
      depth = lv !== null && lv >= 1 ? Math.floor(lv) - 1 : wbsId !== null ? wbsDepth(wbsId) : 0;
    } else if (structure === "wbs" && wbsId !== null) {
      depth = wbsDepth(wbsId);
    }
    raw.push({ row, cells, wbsId, depth });
  }

  // 2. 구조 — 줄 순서 + 깊이. 상위 = 앞쪽에서 깊이가 더 얕은 가장 가까운 행
  const parents: (number | null)[] = [];
  const stack: number[] = [];
  raw.forEach((r, i) => {
    while (stack.length > 0 && raw[stack[stack.length - 1]!]!.depth >= r.depth) stack.pop();
    parents.push(stack.length > 0 ? stack[stack.length - 1]! : null);
    stack.push(i);
  });
  const hasChild = new Set(parents.filter((p): p is number => p !== null));

  const fraction = isFractionColumn(
    raw.map((r) => cellNumber(at(r.cells, mapping.progress) ?? null)),
  );

  // 3. 작업
  let summaryDatesDropped = 0;
  let sameDayCount = 0;
  let milestoneCount = 0;
  const starts: string[] = [];
  const tasks: ImportTask[] = raw.map((r, i) => {
    const name = clip(cellText(at(r.cells, mapping.name)), NAME_MAX);
    if (name.cut) issues.push({ kind: "nameTruncated", row: r.row });
    const ownerText = cellText(at(r.cells, mapping.owner));
    const owner = clip(ownerText, OWNER_MAX);
    if (owner.cut) issues.push({ kind: "ownerTruncated", row: r.row });
    const noteText = composeNote(
      cellText(at(r.cells, mapping.output)),
      cellText(at(r.cells, mapping.detail)),
    );
    const note = clip(noteText, NOTE_MAX);
    if (note.cut) issues.push({ kind: "noteTruncated", row: r.row });
    const kindText = cellText(at(r.cells, mapping.kind));
    const category = clip(kindText, CATEGORY_MAX);
    if (category.cut) issues.push({ kind: "categoryTruncated", row: r.row });

    const base = {
      row: r.row,
      wbsId: r.wbsId,
      name: name.text,
      depth: r.depth,
      parent: parents[i]!,
      owner: owner.text || null,
      note: note.text || null,
      category: category.text || null,
    };

    const startCell = cellDate(at(r.cells, mapping.start));
    const endCell = cellDate(at(r.cells, mapping.end));

    if (hasChild.has(i)) {
      if (startCell !== null || endCell !== null) summaryDatesDropped++;
      return {
        ...base,
        summary: true,
        mode: "auto",
        duration: 1,
        manualStart: null,
        progress: 0,
        sameDay: false,
      };
    }

    if (startCell === "bad") issues.push({ kind: "badDate", row: r.row, detail: "시작일" });
    if (endCell === "bad") issues.push({ kind: "badDate", row: r.row, detail: "종료일" });
    const start = startCell === "bad" ? null : startCell;
    const end = endCell === "bad" ? null : endCell;
    const durCell = cellNumber(at(r.cells, mapping.duration) ?? null);
    const durationFromColumn =
      durCell !== null && durCell >= 0 ? Math.min(DURATION_MAX, Math.round(durCell)) : null;
    const progress = toProgress(cellNumber(at(r.cells, mapping.progress) ?? null), fraction);

    if (start === null) {
      issues.push({ kind: end === null ? "noDates" : "noStart", row: r.row });
      return {
        ...base,
        summary: false,
        mode: "auto",
        duration: durationFromColumn ?? 1,
        manualStart: null,
        progress,
        sameDay: false,
      };
    }

    const startIndex = calendar.toIndex(start);
    const manualStart = calendar.toDate(startIndex);
    if (manualStart !== start) issues.push({ kind: "startShifted", row: r.row });
    starts.push(manualStart);

    let duration: number;
    let sameDay = false;
    if (end !== null) {
      sameDay = end === start;
      const endWorking = calendar.isWorkingDay(end);
      const endIndex = endWorking ? calendar.toIndex(end) : calendar.toIndex(end) - 1;
      if (!endWorking && end >= start) issues.push({ kind: "endShifted", row: r.row });
      if (end < start) {
        issues.push({ kind: "endBeforeStart", row: r.row });
        duration = 1;
      } else {
        duration = Math.min(DURATION_MAX, Math.max(1, endIndex - startIndex + 1));
      }
    } else {
      duration = durationFromColumn ?? 1;
    }

    if (sameDay) {
      sameDayCount++;
      const milestone =
        options.milestoneMode === "all" ||
        (options.milestoneMode === "auto" && looksLikeMilestone(name.text, kindText));
      if (milestone) {
        duration = 0;
        milestoneCount++;
      }
    }

    return {
      ...base,
      summary: false,
      mode: "manual",
      duration,
      manualStart,
      progress,
      sameDay,
    };
  });

  // 4. 선행 — WBS ID 로 찾는다. 겹치는 ID 는 첫 행
  const firstById = new Map<string, number>();
  const duplicated = new Set<string>();
  tasks.forEach((t, i) => {
    if (t.wbsId === null) return;
    if (firstById.has(t.wbsId)) {
      duplicated.add(t.wbsId);
      issues.push({ kind: "duplicateId", row: t.row, detail: t.wbsId });
    } else {
      firstById.set(t.wbsId, i);
    }
  });

  const dependencies: ImportDependency[] = [];
  if (mapping.predecessors !== undefined) {
    const seen = new Set<string>();
    raw.forEach((r, successor) => {
      for (const { id, type, lag } of parsePredecessorRefs(
        cellText(r.cells[mapping.predecessors!]),
      )) {
        const predecessor = firstById.get(id);
        if (predecessor === undefined) {
          issues.push({ kind: "unknownPredecessor", row: r.row, detail: id });
          continue;
        }
        if (predecessor === successor) {
          issues.push({ kind: "selfPredecessor", row: r.row, detail: id });
          continue;
        }
        if (
          isAncestor(parents, predecessor, successor) ||
          isAncestor(parents, successor, predecessor)
        ) {
          issues.push({ kind: "hierarchyPredecessor", row: r.row, detail: id });
          continue;
        }
        if (duplicated.has(id)) issues.push({ kind: "duplicateIdLinked", row: r.row, detail: id });
        const key = `${predecessor}>${successor}`;
        if (seen.has(key)) continue;
        seen.add(key);
        dependencies.push({ predecessor, successor, type, lag });
      }
    });
  }

  // 5. 선행이 있는 세부 작업 → 자동 (옵션)
  let autoScheduledCount = 0;
  if (options.autoWithPredecessors) {
    const successors = new Set(dependencies.map((x) => x.successor));
    tasks.forEach((t, i) => {
      if (t.summary || t.mode !== "manual" || !successors.has(i)) return;
      tasks[i] = { ...t, mode: "auto", manualStart: null };
      autoScheduledCount++;
    });
  }

  issues.sort((a, b) => a.row - b.row);
  return {
    tasks,
    dependencies,
    issues,
    structure,
    earliestStart: starts.length > 0 ? starts.reduce((a, b) => (a < b ? a : b)) : null,
    summaryDatesDropped,
    sameDayCount,
    milestoneCount,
    autoScheduledCount,
  };
}

/** a 가 b 의 조상인가 — parents[i] = i 의 상위 번호 */
function isAncestor(parents: readonly (number | null)[], a: number, b: number): boolean {
  for (let p = parents[b] ?? null; p !== null; p = parents[p] ?? null) {
    if (p === a) return true;
  }
  return false;
}

/** 문제 목록을 종류별로 — 표시 순서는 ISSUE_LABELS 순서 */
export function groupIssues(
  issues: readonly ImportIssue[],
): { kind: IssueKind; items: ImportIssue[] }[] {
  const order = Object.keys(ISSUE_LABELS) as IssueKind[];
  return order
    .map((kind) => ({ kind, items: issues.filter((x) => x.kind === kind) }))
    .filter((g) => g.items.length > 0);
}
