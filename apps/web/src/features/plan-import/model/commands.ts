/**
 * 엑셀 가져오기 — 해석 결과 → 서버에 보낼 command. 순수 함수 (id 는 받은 makeId 로).
 * 작업은 상위가 먼저 오게 줄 순서대로 CreateTask, 의존성은 따로 만든다
 * (묶음으로 보내다 서버가 거절하는 의존성 — 순환 등 — 만 빼고 나머지를 살리기 위해, send-batches.ts).
 */
import {
  type AddDependencyCommand,
  type CreateTaskCommand,
  type GanttCommand,
  sortKeysBetween,
} from "@plan/gantt";

import { takeBatch } from "@/features/gantt/model/editor-core";

import { CATEGORY_SUPPORTED, type ImportPlan, NOTE_SUPPORTED } from "./interpret";

export interface ImportCommands {
  /** tasks 번호 → 작업 id */
  taskIds: string[];
  createTasks: CreateTaskCommand[];
  addDependencies: AddDependencyCommand[];
}

/**
 * 가져올 일정 → command.
 * @param noteSupported 서버가 note 를 받으면 true (기본 NOTE_SUPPORTED)
 * @param categorySupported 서버가 category 를 받으면 true (기본 CATEGORY_SUPPORTED)
 */
export function buildImportCommands(
  plan: ImportPlan,
  makeId: () => string,
  noteSupported: boolean = NOTE_SUPPORTED,
  categorySupported: boolean = CATEGORY_SUPPORTED,
): ImportCommands {
  const taskIds = plan.tasks.map(() => makeId());

  // 형제끼리 sortKey — 상위별로 줄 순서대로 나눠 준다
  const siblings = new Map<number | null, number[]>();
  plan.tasks.forEach((t, i) => {
    const list = siblings.get(t.parent) ?? [];
    list.push(i);
    siblings.set(t.parent, list);
  });
  const sortKeys: string[] = [];
  for (const list of siblings.values()) {
    const keys = sortKeysBetween(null, null, list.length);
    list.forEach((i, k) => (sortKeys[i] = keys[k]!));
  }

  const createTasks = plan.tasks.map((t, i): CreateTaskCommand => {
    const base: CreateTaskCommand = {
      type: "CreateTask",
      taskId: taskIds[i]!,
      parentId: t.parent === null ? null : taskIds[t.parent]!,
      sortKey: sortKeys[i]!,
      name: t.name,
      ...(t.owner ? { owner: t.owner } : {}),
      ...(noteSupported && t.note ? { note: t.note } : {}),
      // category 는 서버가 받기 시작하면 보낸다 (타입에 아직 없을 수 있어 펼쳐 넣는다)
      ...(categorySupported && t.category ? { category: t.category } : {}),
    };
    if (t.summary) return base;
    return {
      ...base,
      mode: t.mode,
      duration: t.duration,
      progress: t.progress,
      ...(t.mode === "manual" ? { manualStart: t.manualStart } : {}),
    };
  });

  const addDependencies = plan.dependencies.map((d): AddDependencyCommand => ({
    type: "AddDependency",
    dependencyId: makeId(),
    predecessorId: taskIds[d.predecessor]!,
    successorId: taskIds[d.successor]!,
    dependencyType: d.type,
    lag: d.lag,
  }));

  return { taskIds, createTasks, addDependencies };
}

/** command 를 한 요청 상한(500개 · 90KB) 안의 묶음들로 — 편집 화면 저장과 같은 takeBatch */
export function splitBatches<T extends GanttCommand>(commands: readonly T[]): T[][] {
  const batches: T[][] = [];
  let rest: readonly GanttCommand[] = commands;
  while (rest.length > 0) {
    const r = takeBatch(rest);
    batches.push(r.batch as T[]);
    rest = r.rest;
  }
  return batches;
}
