/**
 * 일정 권한 — 순수 함수 (NestJS · Prisma import 금지).
 *
 * 임시 기본값 (사용자 미확정 — PLAN.md 3장, adr/0002-auth.md):
 * - 열람: LAB(코맥스 구성원) 사용자 · 관리자 = 모든 일정, LOCAL(외부) 사용자 = 자기가 소유자이거나 편집자인 일정만
 * - 편집(작업 · 의존성 · 이름 · 시작일): 소유자 · 지정 편집자(gantt_members) · 관리자
 * - 관리(삭제 · 편집자 지정): 소유자 · 관리자
 * - 비활성 사용자는 여기까지 오지 않는다 (JwtStrategy 가 401)
 *
 * lab-system 의 "연결 과제 PM 도 편집" 규칙은 범위 제외로 뺐다 (PLAN.md 2장).
 */

export interface PlanViewer {
  id: number;
  role: "USER" | "ADMIN";
  provider: "LAB" | "LOCAL";
}

export interface PlanAccessInput {
  user: PlanViewer;
  plan: { ownerId: number };
  /** 이 일정의 지정 편집자 user id */
  memberUserIds: readonly number[];
}

/** 삭제 · 편집자 지정 — 소유자 · 관리자 */
export function canManagePlan(input: PlanAccessInput): boolean {
  return input.plan.ownerId === input.user.id || input.user.role === "ADMIN";
}

/** 편집 — 소유자 · 지정 편집자 · 관리자 */
export function canEditPlan(input: PlanAccessInput): boolean {
  return canManagePlan(input) || input.memberUserIds.includes(input.user.id);
}

/** 열람 — LAB · 관리자는 모든 일정, LOCAL 은 편집할 수 있는 일정(소유 · 편집자)만 */
export function canViewPlan(input: PlanAccessInput): boolean {
  return input.user.provider === "LAB" || canEditPlan(input);
}

/** 목록에서 모든 일정을 보는 사용자인가 (아니면 소유 · 편집자 일정만) */
export function seesAllPlans(user: PlanViewer): boolean {
  return user.provider === "LAB" || user.role === "ADMIN";
}
