/**
 * 선행 작업 표기 (DOMAIN.md 6장) — 그리드 "선행 작업" 칸의 글자. 후행 작업의 행에 적는다.
 * 한 항목 = 행번호 + 타입(생략하면 FS) + lag(생략하면 0), 여러 개는 쉼표로. 예: "3", "3FS+2", "5SS-1", "3,5SS+2"
 * 행번호는 화면 행 번호(1부터, 접힌 행도 센다). 저장은 작업 id 로 한다.
 */

import type { DependencyType } from "@plan/scheduler";

import { LAG_LIMIT } from "./limits";
import type { TaskRow } from "./rows";
import type {
  AddDependencyCommand,
  GanttCommand,
  GanttState,
  UpdateDependencyCommand,
} from "./types";

export interface PredecessorEntry {
  row: number;
  type: DependencyType;
  lag: number;
}

/** 표기 오류 — position 은 글자 위치(0부터) */
export interface PredecessorError {
  position: number;
  message: string;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: PredecessorError };

/** 항목 + 그 항목이 시작한 글자 위치 */
interface Located extends PredecessorEntry {
  position: number;
}

function parseLocated(text: string): ParseResult<Located[]> {
  const entries: Located[] = [];
  let i = 0;
  const fail = (position: number, message: string): ParseResult<Located[]> => ({
    ok: false,
    error: { position, message },
  });
  const skipSpaces = (): void => {
    while (i < text.length && /\s/.test(text[i]!)) i++;
  };
  const readDigits = (): string => {
    const from = i;
    while (i < text.length && text[i]! >= "0" && text[i]! <= "9") i++;
    return text.slice(from, i);
  };

  skipSpaces();
  if (i === text.length) return { ok: true, value: [] };

  for (;;) {
    skipSpaces();
    const position = i;
    if (i === text.length || text[i] === ",") return fail(position, "빈 항목이 있습니다.");
    const digits = readDigits();
    if (digits === "") return fail(position, "행 번호가 필요합니다.");
    const row = Number(digits);
    if (row === 0 || !Number.isSafeInteger(row))
      return fail(position, "행 번호는 1 이상이어야 합니다.");

    skipSpaces();
    let type: DependencyType = "FS";
    if (/[A-Za-z]/.test(text[i] ?? "")) {
      const from = i;
      while (i < text.length && /[A-Za-z]/.test(text[i]!)) i++;
      const word = text.slice(from, i).toUpperCase();
      if (word !== "FS" && word !== "SS") return fail(from, "종류는 FS 또는 SS 만 쓸 수 있습니다.");
      type = word;
      skipSpaces();
    }

    let lag = 0;
    if (text[i] === "+" || text[i] === "-") {
      const from = i;
      const sign = text[i] === "-" ? -1 : 1;
      i++;
      skipSpaces();
      const lagDigits = readDigits();
      if (lagDigits === "") return fail(from, "lag 숫자가 필요합니다.");
      if (text[i] === ".") return fail(from, "lag 는 정수만 쓸 수 있습니다.");
      lag = sign * Number(lagDigits);
      if (Math.abs(lag) > LAG_LIMIT) {
        return fail(from, `lag 는 −${LAG_LIMIT}~${LAG_LIMIT} 사이여야 합니다.`);
      }
      if (lag === 0) lag = 0; // -0 을 0 으로
      skipSpaces();
    }

    if (entries.some((e) => e.row === row)) return fail(position, `${row}행을 두 번 적었습니다.`);
    entries.push({ row, type, lag, position });

    if (i === text.length) return { ok: true, value: entries };
    if (text[i] !== ",") return fail(i, `알 수 없는 글자입니다: ${text[i]}`);
    i++;
  }
}

/** 글자 → 항목 목록 (빈 글자 = 선행 작업 없음) */
export function parsePredecessors(
  text: string,
): { ok: true; entries: PredecessorEntry[] } | { ok: false; error: PredecessorError } {
  const r = parseLocated(text);
  if (!r.ok) return r;
  return { ok: true, entries: r.value.map(({ row, type, lag }) => ({ row, type, lag })) };
}

/** 항목 목록 → 글자. FS · lag 0 은 행 번호만, 타입은 lag 가 있거나 SS 일 때만 적는다 */
export function formatPredecessors(entries: readonly PredecessorEntry[]): string {
  return entries
    .map((e) => {
      const lag = e.lag > 0 ? `+${e.lag}` : e.lag < 0 ? String(e.lag) : "";
      const type = e.type === "FS" && lag === "" ? "" : e.type;
      return `${e.row}${type}${lag}`;
    })
    .join(",");
}

/** 그 작업의 선행 작업 칸 글자 — 행 번호 순 */
export function predecessorText(
  state: Pick<GanttState, "dependencies">,
  rows: readonly TaskRow[],
  taskId: string,
): string {
  const rowOf = new Map(rows.map((r) => [r.taskId, r.row]));
  const entries: PredecessorEntry[] = [];
  for (const d of state.dependencies) {
    if (d.successorId !== taskId) continue;
    const row = rowOf.get(d.predecessorId);
    if (row !== undefined) entries.push({ row, type: d.type, lag: d.lag });
  }
  return formatPredecessors(entries.sort((a, b) => a.row - b.row));
}

/**
 * 선행 작업 칸을 text 로 고쳤을 때 필요한 command — 빠진 것 RemoveDependency, 타입 · lag 가 바뀐 것 UpdateDependency,
 * 새것 AddDependency(id 는 makeId). 순환 · 조상 · 자손 · 중복 같은 규칙은 applyCommands 에서 걸린다.
 * 바뀐 것이 없으면 빈 목록.
 */
export function predecessorCommands(
  state: Pick<GanttState, "dependencies">,
  rows: readonly TaskRow[],
  taskId: string,
  text: string,
  makeId: () => string,
): { ok: true; commands: GanttCommand[] } | { ok: false; error: PredecessorError } {
  const parsed = parseLocated(text);
  if (!parsed.ok) return parsed;
  const idOf = new Map(rows.map((r) => [r.row, r.taskId]));

  const wanted = new Map<string, PredecessorEntry>();
  for (const e of parsed.value) {
    const predId = idOf.get(e.row);
    if (predId === undefined) {
      return { ok: false, error: { position: e.position, message: `${e.row}행이 없습니다.` } };
    }
    if (predId === taskId) {
      return {
        ok: false,
        error: { position: e.position, message: "자기 자신을 선행 작업으로 둘 수 없습니다." },
      };
    }
    wanted.set(predId, e);
  }

  const removes: GanttCommand[] = [];
  const updates: GanttCommand[] = [];
  const existing = new Set<string>();
  const incoming = state.dependencies
    .filter((d) => d.successorId === taskId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const d of incoming) {
    existing.add(d.predecessorId);
    const w = wanted.get(d.predecessorId);
    if (!w) {
      removes.push({ type: "RemoveDependency", dependencyId: d.id });
      continue;
    }
    if (w.type !== d.type || w.lag !== d.lag) {
      const u: UpdateDependencyCommand = { type: "UpdateDependency", dependencyId: d.id };
      if (w.type !== d.type) u.dependencyType = w.type;
      if (w.lag !== d.lag) u.lag = w.lag;
      updates.push(u);
    }
  }
  const adds: AddDependencyCommand[] = [];
  for (const [predId, w] of wanted) {
    if (existing.has(predId)) continue;
    adds.push({
      type: "AddDependency",
      dependencyId: makeId(),
      predecessorId: predId,
      successorId: taskId,
      dependencyType: w.type,
      lag: w.lag,
    });
  }
  return { ok: true, commands: [...removes, ...updates, ...adds] };
}
