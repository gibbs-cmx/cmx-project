import type { GanttDependency, GanttTask } from "@plan/gantt";

// ── 사용자 · 로그인 (서버 user.mapper toUserResponse — 정본은 서버) ─────────────

/** 내 정보 — POST auth/login 의 user, GET users/me */
export interface User {
  id: number;
  email: string;
  name: string;
  role: "USER" | "ADMIN";
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface LoginResult {
  accessToken: string;
  user: User;
}

// ── 일정 (서버 plans — 정본은 GanttService 반환 타입) ─────────────────────────

/** 일정 머리 — 목록 · 문서 공용 */
export interface GanttPlanHeader {
  id: number;
  name: string;
  /** 일정 시작일 "YYYY-MM-DD" */
  startDate: string;
  ownerId: number;
  ownerName: string;
  updatedAt: string;
}

/** 일정 목록 한 줄 — 요약 값은 저장된 계산값을 서버가 SQL 로 모은 것 (gantt-list.ts) */
export interface GanttPlanSummary extends GanttPlanHeader {
  /** 마지막으로 고친 사람 — 기록이 생기기 전 일정은 null (서버는 문서 머리에도 주지만 화면은 목록에서만 쓴다) */
  updatedByName: string | null;
  taskCount: number;
  /** 작업이 없으면 null */
  spanStart: string | null;
  spanEnd: string | null;
  /** 최상위 작업 기간 가중 평균 */
  progress: number | null;
  /** 지연 작업 수 — 리프, 종료일 < 오늘(KST), 진척 < 100 */
  lateCount: number;
  /** 진척 < 100 인 마일스톤 중 가장 이른 것 (지났어도) */
  nextMilestone: { name: string; date: string } | null;
  canEdit: boolean;
  /** 삭제 · 편집자 지정 — 소유자 · 관리자 */
  canManage: boolean;
}

/** 편집자 한 명 */
export interface GanttEditor {
  userId: number;
  name: string;
  email: string;
}

/** 이메일로 찾은 사용자 (GET users/lookup) */
export interface UserLookup {
  id: number;
  email: string;
  name: string;
}

/** 공휴일 (GET /holidays · 일정 문서의 holidays 가 같은 표) */
export interface Holiday {
  date: string;
  name: string;
}

/** 일정 문서 전체 (작업 · 의존성은 계산값 포함) */
export interface GanttPlanDocument {
  plan: GanttPlanHeader;
  version: number;
  tasks: GanttTask[];
  dependencies: GanttDependency[];
  holidays: Holiday[];
  editors: GanttEditor[];
  /** taskId → 어긴 의존성 id */
  violations: Record<string, string[]>;
  canEdit: boolean;
  canManage: boolean;
}

export interface CreateGanttPlanInput {
  name: string;
  startDate: string;
}

export interface UpdateGanttPlanInput {
  name?: string;
  startDate?: string;
}

/** command 저장 결과 — 바뀐 것만 (violations 는 일정 전체) */
export interface GanttCommandsResult {
  version: number;
  tasks: GanttTask[];
  removedTaskIds: string[];
  dependencies: GanttDependency[];
  removedDependencyIds: string[];
  violations: Record<string, string[]>;
}
