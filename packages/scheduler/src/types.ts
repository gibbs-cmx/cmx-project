/**
 * 스케줄러 입출력 타입 — 규칙은 docs/2.design/gantt/DOMAIN.md.
 * 이 패키지는 순수 함수만 둔다: 프레임워크 · 날짜 라이브러리 · IO · 다른 패키지 import 금지.
 * 일정 계산은 모두 근무일 인덱스(정수)로 하고, 날짜("YYYY-MM-DD")는 캘린더가 경계에서만 바꾼다.
 */

/** 의존성 타입 — FS(끝나야 시작) / SS(시작해야 시작). FF · SF 는 MVP 제외 */
export const DEPENDENCY_TYPES = ["FS", "SS"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/** 스케줄링 모드 — auto(선행 조건에 따라 계산) / manual(사용자가 정한 시작 유지, 위반은 경고만) */
export const SCHEDULE_MODES = ["auto", "manual"] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

/** 스케줄러에 넣는 작업. 요약 작업(하위가 있는 작업)은 mode · manualStart · duration · progress 를 무시한다 */
export interface SchedulerTask {
  id: string;
  /** 상위 작업. 최상위면 null */
  parentId: string | null;
  mode: ScheduleMode;
  /** 사용자가 정한 시작(근무일 인덱스). manual 리프 작업에서만 쓰며 그때는 정수여야 한다 */
  manualStart: number | null;
  /** 기간(근무일 수, 0 이상 정수). 0 = 마일스톤 */
  duration: number;
  /** 진척률 0~100 정수 */
  progress: number;
}

/**
 * 의존성 — FS: succ.start >= pred.end + lag / SS: succ.start >= pred.start + lag.
 * 요약 작업도 선행 · 후행이 될 수 있다: 선행이면 롤업한 start · end, 후행이면 조건이 하위 리프 전부에 걸린다.
 */
export interface SchedulerDependency {
  id: string;
  predecessorId: string;
  successorId: string;
  type: DependencyType;
  /** 근무일 단위 정수. 음수(lead) 허용 */
  lag: number;
}

/** 스케줄러 입력 — 일정 하나의 작업 · 의존성 전부 */
export interface ScheduleInput {
  tasks: readonly SchedulerTask[];
  dependencies: readonly SchedulerDependency[];
}

/** 계산 결과 — end 는 반열린 구간의 끝(start + duration, 포함하지 않음) */
export interface ScheduledTask {
  id: string;
  start: number;
  end: number;
  /** 요약 작업은 롤업한 값 */
  progress: number;
  /** manual 작업이 선행 조건(조상 요약에 걸린 것 포함)을 어긴 의존성 id 목록 (id 순, 어기지 않으면 빈 배열). 요약 작업은 늘 빈 배열 */
  violations: string[];
}

/** 작업 id → 계산 결과 */
export type ScheduleOutput = ReadonlyMap<string, ScheduledTask>;

/** 입력 검증 오류 — 계산 전에 걸러야 하는 것 */
export type ScheduleError =
  /** 같은 id 의 작업이 둘 이상 */
  | { kind: "DUPLICATE_TASK_ID"; taskId: string }
  /** 같은 id 의 의존성이 둘 이상 */
  | { kind: "DUPLICATE_DEPENDENCY_ID"; dependencyId: string }
  /** 리프 작업의 값이 규칙 밖 — duration(0 이상 정수) · progress(0~100 정수) · manualStart(manual 이면 정수) */
  | { kind: "INVALID_TASK_FIELD"; taskId: string; field: "duration" | "progress" | "manualStart" }
  /** lag 가 정수가 아님 */
  | { kind: "INVALID_LAG"; dependencyId: string }
  /** parentId 가 없는 작업을 가리킴 */
  | { kind: "UNKNOWN_PARENT"; taskId: string; parentId: string }
  /** parentId 를 따라 올라가면 제자리로 돌아옴 — 순환에 든 작업 id (가장 작은 id 부터, parentId 를 따라가는 순서) */
  | { kind: "PARENT_CYCLE"; taskIds: string[] }
  /** 의존성이 없는 작업을 가리킴 */
  | { kind: "UNKNOWN_DEPENDENCY_TASK"; dependencyId: string; taskId: string }
  /** 선행 = 후행 */
  | { kind: "SELF_DEPENDENCY"; dependencyId: string; taskId: string }
  /** 같은 선행 → 후행 쌍이 이미 있음 (타입이 달라도) — dependencyId 가 뒤에 나온 쪽 */
  | {
      kind: "DUPLICATE_DEPENDENCY_PAIR";
      dependencyId: string;
      existingDependencyId: string;
    }
  /** 자기 조상 · 자손과의 의존성 (요약은 하위에서 계산되므로 늘 순환) */
  | { kind: "HIERARCHY_DEPENDENCY"; dependencyId: string; ancestorId: string; descendantId: string }
  /**
   * 의존성 순환 — 의존성만으로 도는 순환이면 taskIds[i] → taskIds[i+1] (마지막 → 첫째)가 dependencyIds[i].
   * 요약 ↔ 하위 내포 관계를 거치는 순환이면 taskIds 에 내포로 이어진 작업도 들어가고(순환 순서),
   * dependencyIds 는 그 순환에 든 의존성만 순서대로 담는다 (DOMAIN.md 4.1).
   */
  | { kind: "DEPENDENCY_CYCLE"; taskIds: string[]; dependencyIds: string[] };

export type ScheduleErrorKind = ScheduleError["kind"];

/** 계산 결과 — 성공이면 작업별 결과, 실패면 검증 오류 목록 (예외를 던지지 않는다) */
export type ScheduleResult =
  { ok: true; tasks: ScheduleOutput } | { ok: false; errors: ScheduleError[] };
