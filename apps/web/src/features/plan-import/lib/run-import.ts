/**
 * 가져오기 실행 — 새 일정 만들기 → 문서(공휴일) 받기 → 공휴일로 다시 해석 → 작업 묶음 보내기 → 의존성 묶음 보내기.
 * 의존성 묶음을 서버가 거절하면(400 순환 등) 응답의 commandIndex 로 그것만 빼고 나머지를 다시 보낸다 (send-batches.ts).
 * 연결 실패 · 401 · 409 · 5xx 처럼 묶음 내용과 상관없는 오류면 바로 멈추고, 남은 의존성은 [다시 시도](retryDependencies)로 그것만 보낸다.
 */
import type { AddDependencyCommand } from "@plan/gantt";

import { api } from "@/shared/api/api";
import { ApiError } from "@/shared/api/http";

import type { ColumnMapping, SheetRows } from "../model/columns";
import { buildImportCommands, splitBatches } from "../model/commands";
import { interpretWithHolidays, shiftedCounts } from "../model/holidays";
import type { ImportDependency, ImportTask, MilestoneMode } from "../model/interpret";
import { sendInBatches } from "../model/send-batches";

export interface ImportRequest {
  name: string;
  startDate: string;
  rows: SheetRows;
  headerIndex: number;
  mapping: ColumnMapping;
  milestoneMode: MilestoneMode;
  autoWithPredecessors: boolean;
}

export interface ImportProgress {
  phase: "plan" | "tasks" | "dependencies";
  done: number;
  total: number;
}

export interface FailedDependency {
  predecessor: ImportTask;
  successor: ImportTask;
  message: string;
}

/** 의존성 command 와 해석 결과의 짝 (실패 목록에 행 · 이름을 보이려고) */
interface DependencyPair {
  command: AddDependencyCommand;
  dep: ImportDependency;
}

export interface ImportOutcome {
  planId: number;
  taskCount: number;
  dependencyCount: number;
  failedDependencies: FailedDependency[];
  /** 작업 묶음이 실패해 멈췄으면 그 문장 (일정은 만들어져 있다) */
  taskError: string | null;
  /** 의존성을 보내는 데 쓴 요청 수 */
  dependencyRequests: number;
  /** 연결 실패 · 서버 오류로 멈춰 보내지 못한 의존성 — [다시 시도]가 이것만 보낸다 */
  pendingDependencies: { pairs: DependencyPair[]; message: string } | null;
  /** 쉬는 날(주말 · 공휴일) 보정 수 — 미리보기와 같은 셈 */
  shifted: { start: number; end: number };
  /** 해석한 작업 (다시 시도의 실패 목록용) */
  tasks: ImportTask[];
}

/** 서버 Gantt 400 본문의 commandIndex (없으면 null) */
function commandIndexOf(e: unknown): number | null {
  if (!(e instanceof ApiError)) return null;
  const b = e.body;
  if (typeof b === "object" && b !== null && "commandIndex" in b) {
    const i = (b as { commandIndex: unknown }).commandIndex;
    if (typeof i === "number") return i;
  }
  return null;
}

/** 400 이 아닌 오류(연결 실패 0 · 401 · 409 · 5xx · 알 수 없는 오류)는 나눠 보내도 소용없다 — 바로 멈춘다 */
const shouldStop = (e: unknown): boolean => !(e instanceof ApiError && e.status === 400);

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function runImport(
  req: ImportRequest,
  onProgress: (p: ImportProgress) => void,
): Promise<ImportOutcome> {
  onProgress({ phase: "plan", done: 0, total: 1 });
  const created = await api.createGanttPlan({ name: req.name, startDate: req.startDate });
  const doc = await api.getGanttPlan(created.id);

  // 새 일정의 공휴일로 다시 해석 — 미리보기와 같은 함수 (미리보기가 공휴일을 못 불러왔으면 여기서 처음 반영된다)
  const plan = interpretWithHolidays(
    req.rows,
    req.headerIndex,
    req.mapping,
    doc.holidays.map((h) => h.date),
    { milestoneMode: req.milestoneMode, autoWithPredecessors: req.autoWithPredecessors },
  );
  const cmds = buildImportCommands(plan, () => crypto.randomUUID());

  let version = doc.version;
  const outcome: ImportOutcome = {
    planId: created.id,
    taskCount: 0,
    dependencyCount: 0,
    failedDependencies: [],
    taskError: null,
    dependencyRequests: 0,
    pendingDependencies: null,
    shifted: shiftedCounts(plan),
    tasks: plan.tasks,
  };

  const total = cmds.createTasks.length;
  for (const batch of splitBatches(cmds.createTasks)) {
    onProgress({ phase: "tasks", done: outcome.taskCount, total });
    try {
      version = (await api.sendGanttCommands(created.id, version, batch)).version;
    } catch (e) {
      outcome.taskError = messageOf(e);
      return outcome;
    }
    outcome.taskCount += batch.length;
  }

  const pairs = cmds.addDependencies.map((command, k) => ({
    command,
    dep: plan.dependencies[k]!,
  }));
  return sendDependencies(outcome, version, pairs, onProgress);
}

/**
 * 멈춘 뒤 [다시 시도] — 남은 의존성만 보낸다. 서버에서 실제로 저장됐을 수도 있어 version 은 문서를 다시 받아 쓴다
 * (이미 들어간 것은 서버가 400 + commandIndex 로 거절해 실패 목록에 들어간다)
 */
export async function retryDependencies(
  outcome: ImportOutcome,
  onProgress: (p: ImportProgress) => void,
): Promise<ImportOutcome> {
  const pending = outcome.pendingDependencies;
  if (!pending) return outcome;
  onProgress({ phase: "dependencies", done: 0, total: pending.pairs.length });
  let doc;
  try {
    doc = await api.getGanttPlan(outcome.planId);
  } catch (e) {
    return { ...outcome, pendingDependencies: { ...pending, message: messageOf(e) } };
  }
  return sendDependencies(
    { ...outcome, pendingDependencies: null },
    doc.version,
    pending.pairs,
    onProgress,
  );
}

async function sendDependencies(
  base: ImportOutcome,
  startVersion: number,
  pairs: DependencyPair[],
  onProgress: (p: ImportProgress) => void,
): Promise<ImportOutcome> {
  let version = startVersion;
  const sent = await sendInBatches(
    pairs,
    async (batch) => {
      version = (
        await api.sendGanttCommands(
          base.planId,
          version,
          batch.map((p) => p.command),
        )
      ).version;
    },
    {
      split: (items) => {
        // 한 요청 상한은 command 로 잰다 — 같은 길이로 다시 짝짓는다
        let at = 0;
        return splitBatches(items.map((p) => p.command)).map((b) => {
          const part = items.slice(at, at + b.length);
          at += b.length;
          return part;
        });
      },
      failedIndex: commandIndexOf,
      message: messageOf,
      shouldStop,
      onProgress: (done, total) => onProgress({ phase: "dependencies", done, total }),
    },
  );
  return {
    ...base,
    dependencyCount: base.dependencyCount + sent.sent.length,
    dependencyRequests: base.dependencyRequests + sent.requests,
    failedDependencies: [
      ...base.failedDependencies,
      ...sent.failed.map((f) => toFailed(base.tasks, f.item.dep, f.message)),
    ],
    pendingDependencies: sent.stopped
      ? { pairs: sent.stopped.remaining, message: sent.stopped.message }
      : null,
  };
}

function toFailed(
  tasks: readonly ImportTask[],
  dep: ImportDependency,
  message: string,
): FailedDependency {
  return { predecessor: tasks[dep.predecessor]!, successor: tasks[dep.successor]!, message };
}
