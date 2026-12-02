/**
 * Gantt 일정 문서 타입 — 클라이언트 · 서버 공용. 규칙은 docs/2.design/gantt/DOMAIN.md.
 * NestJS/Prisma/React import 금지 (순수 타입 · 함수). 날짜는 "YYYY-MM-DD" 문자열.
 */
import type { DependencyType, ScheduleMode, ScheduleOutput } from "@plan/scheduler";

/**
 * 작업 — 자기 값 + 계산값.
 * 요약 작업이 되어도 자기 값(mode · duration · progress · manualStart)은 그대로 둔다 — 다시 리프가 되면 되살아난다 (Q9).
 */
export interface GanttTask {
  /** 클라이언트가 만드는 문자열 ID (adr/0001) — 1~36자 [A-Za-z0-9_-] */
  id: string;
  parentId: string | null;
  /** 형제 간 순서 (fractional index, sort-key.ts) */
  sortKey: string;
  /** 0~200자 */
  name: string;
  mode: ScheduleMode;
  /** 기간(근무일 수, 0~10,000 정수). 0 = 마일스톤 */
  duration: number;
  /** 진척률 0~100 정수 */
  progress: number;
  /** 담당 — 자유 글자 1~40자. 없으면 필드가 없다 (DOMAIN.md 3장). 계산에 쓰지 않는다 */
  owner?: string;
  /** 비고 — 자유 글자 1~2000자(줄바꿈 허용). 없으면 필드가 없다 (DOMAIN.md 3장). 계산에 쓰지 않는다 */
  note?: string;
  /** 구분 — 자유 글자 1~20자(막대 색 · 범례에 쓴다). 없으면 필드가 없다 (DOMAIN.md 3장). 계산에 쓰지 않는다 */
  category?: string;
  /** manual 이면 사용자가 정한 시작일(근무일로 맞춘 값), auto 면 null */
  manualStart: string | null;
  /** 계산값 — 시작일 */
  startDate: string;
  /** 계산값 — 화면 종료일(포함). 마일스톤은 시작일과 같다 */
  endDate: string;
  /** 계산값 — 리프 = duration, 요약 작업 = 롤업 기간 */
  calcDuration: number;
  /** 계산값 — 리프 = progress, 요약 작업 = 롤업 진척률 */
  calcProgress: number;
}

/** 의존성 */
export interface GanttDependency {
  /** 클라이언트가 만드는 문자열 ID — 작업 id 와 같은 형식 */
  id: string;
  predecessorId: string;
  successorId: string;
  type: DependencyType;
  /** 근무일 단위 정수(−10,000~10,000). 음수(lead) 허용 */
  lag: number;
}

/** 일정 하나의 계산 입력 전부. tasks · dependencies 배열 순서는 의미 없다 */
export interface GanttState {
  /** 일정 시작일 "YYYY-MM-DD" */
  startDate: string;
  /** 공휴일 "YYYY-MM-DD" 목록 */
  holidays: readonly string[];
  tasks: readonly GanttTask[];
  dependencies: readonly GanttDependency[];
}

// ── command ──────────────────────────────────────────────

/** 작업 만들기 — 생략하면 auto · 기간 1 · 진척률 0 · 빈 이름 (Q4). manual 이면 manualStart 필수 */
export interface CreateTaskCommand {
  type: "CreateTask";
  taskId: string;
  parentId: string | null;
  sortKey: string;
  name?: string;
  mode?: ScheduleMode;
  duration?: number;
  progress?: number;
  manualStart?: string | null;
  /** 담당 — 1~40자. null · 생략 = 없음 */
  owner?: string | null;
  /** 비고 — 1~2000자. null · 생략 = 없음 */
  note?: string | null;
  /** 구분 — 1~20자. null · 생략 = 없음 */
  category?: string | null;
}

/**
 * 작업 고치기 — 준 필드만. owner · note · category 는 null 이면 지운다 (이름처럼 요약 작업에도 줄 수 있다). startDate 를 주면 manual 로 바뀌고 manualStart = 그 날짜(비근무일이면 그 뒤 첫 근무일) (Q1 · Q5).
 * mode 를 manual 로만 바꾸면 manualStart = 지금 계산된 시작일, auto 로 바꾸면 manualStart = null.
 * 요약 작업은 name 만 고칠 수 있다.
 */
export interface UpdateTaskCommand {
  type: "UpdateTask";
  taskId: string;
  name?: string;
  mode?: ScheduleMode;
  duration?: number;
  progress?: number;
  startDate?: string;
  owner?: string | null;
  note?: string | null;
  /** 구분 — 1~20자. null · 생략 = 없음 */
  category?: string | null;
}

/** 순서 바꾸기 · 다른 상위로 옮기기 */
export interface MoveTaskCommand {
  type: "MoveTask";
  taskId: string;
  parentId: string | null;
  sortKey: string;
}

/** 들여쓰기 — 바로 위 형제의 마지막 하위가 된다 */
export interface IndentTaskCommand {
  type: "IndentTask";
  taskId: string;
}

/** 지우기 — 하위 작업과 거기 걸린 의존성까지 */
export interface DeleteTaskCommand {
  type: "DeleteTask";
  taskId: string;
}

export interface AddDependencyCommand {
  type: "AddDependency";
  dependencyId: string;
  predecessorId: string;
  successorId: string;
  /** command 의 type 과 겹치지 않게 dependencyType */
  dependencyType: DependencyType;
  lag: number;
}

export interface UpdateDependencyCommand {
  type: "UpdateDependency";
  dependencyId: string;
  dependencyType?: DependencyType;
  lag?: number;
}

export interface RemoveDependencyCommand {
  type: "RemoveDependency";
  dependencyId: string;
}

export type GanttCommand =
  | CreateTaskCommand
  | UpdateTaskCommand
  | MoveTaskCommand
  | IndentTaskCommand
  | DeleteTaskCommand
  | AddDependencyCommand
  | UpdateDependencyCommand
  | RemoveDependencyCommand;

export type GanttCommandType = GanttCommand["type"];

// ── 오류 ─────────────────────────────────────────────────

export const GANTT_ERROR_CODES = [
  /** 모양 · 값 범위 · 형식 오류 */
  "INVALID_COMMAND",
  "TASK_NOT_FOUND",
  "PARENT_NOT_FOUND",
  "DEPENDENCY_NOT_FOUND",
  "DUPLICATE_TASK_ID",
  "DUPLICATE_DEPENDENCY_ID",
  /** 같은 상위 아래에 같은 sortKey */
  "DUPLICATE_SORT_KEY",
  /** 요약 작업의 mode · duration · progress · startDate 수정 */
  "SUMMARY_TASK_FIELD",
  /** 자기 자신 · 자기 하위로 옮기기 */
  "INVALID_PARENT",
  /** 들여쓰기할 위 형제가 없음 */
  "NO_PREVIOUS_SIBLING",
  /** 최상위 작업이라 내어쓸 수 없음 (outdentCommands) */
  "NO_PARENT",
  /** 더는 내지 않는다 (2026-12-01 수정안 — 의존성이 걸린 작업도 요약 작업이 될 수 있다). 화면 코드가 참조해 남겨 둔다 */
  "PARENT_HAS_DEPENDENCIES",
  "SELF_DEPENDENCY",
  "DUPLICATE_DEPENDENCY_PAIR",
  /** 더는 내지 않는다 (2026-12-01 수정안 — 요약 작업에도 의존성을 걸 수 있다). 화면 코드가 참조해 남겨 둔다 */
  "SUMMARY_DEPENDENCY",
  /** 자기 조상 · 자손과의 의존성 — 의존성을 더하거나, 옮기기 · 들여쓰기로 그런 관계가 생길 때 */
  "HIERARCHY_DEPENDENCY",
  /** 의존성 순환 (요약 ↔ 하위 내포를 거치는 순환 포함) — 의존성을 더하거나 옮기기 · 들여쓰기로 생길 때 */
  "DEPENDENCY_CYCLE",
  /** 일정 시작일 · 공휴일 날짜 형식 오류 */
  "INVALID_CALENDAR",
  /** 계산 입력 상태 자체가 규칙 위반 (저장된 데이터가 깨졌을 때) */
  "INVALID_STATE",
] as const;
export type GanttErrorCode = (typeof GANTT_ERROR_CODES)[number];

export interface GanttError {
  code: GanttErrorCode;
  /** 사용자에게 보일 한글 문장 */
  message: string;
  /** 묶음(applyCommands · parseCommands)에서 몇 번째(0부터) command 인지 */
  commandIndex?: number;
  taskId?: string;
  dependencyId?: string;
  /** DEPENDENCY_CYCLE — 순환에 든 작업 id */
  taskIds?: string[];
  /** INVALID_COMMAND — 문제가 된 필드 */
  field?: string;
}

// ── 결과 ─────────────────────────────────────────────────

export type ApplyResult =
  | {
      ok: true;
      /** 새 상태. 계산값은 아직 옛 값일 수 있다 — computeState / recomputeState 로 채운다 */
      state: GanttState;
      /** 되돌리기 — 이 순서대로 applyCommands 하면 적용 전 상태로 돌아간다 */
      inverse: GanttCommand[];
      /** recomputeState 에 넘길 "계산 입력이 바뀐 작업" */
      changedTaskIds: string[];
    }
  | { ok: false; error: GanttError };

export interface ComputedState {
  /** 계산값을 채운 상태 (계산값이 그대로인 작업은 같은 객체를 쓴다) */
  state: GanttState;
  /** taskId → 어긴 의존성 id (어긴 작업만 들어 있다) */
  violations: Record<string, string[]>;
  /** 증분 계산용 내부 결과 */
  schedule: ScheduleOutput;
}

export type ComputeResult = ({ ok: true } & ComputedState) | { ok: false; error: GanttError };
