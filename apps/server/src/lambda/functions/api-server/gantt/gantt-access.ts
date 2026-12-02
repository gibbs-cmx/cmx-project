/**
 * 일정 권한 — 순수 함수 (NestJS · Prisma import 금지).
 *
 * 임시 기본값 (사용자 미확정 — PLAN.md 3장, adr/0003-auth-lab-only.md):
 * - 열람: 로그인한 사용자는 모든 일정 (사용자는 모두 lab-system 계정이다 — 열람 검사 함수가 없다)
 * - 편집(작업 · 의존성 · 이름 · 시작일): 소유자 · 지정 편집자(gantt_members) · 관리자
 * - 관리(삭제 · 편집자 지정): 소유자 · 관리자
 * - 비활성 사용자는 여기까지 오지 않는다 (JwtStrategy 가 401)
 *
 * lab-system 의 "연결 과제 PM 도 편집" 규칙은 범위 제외로 뺐다 (PLAN.md 2장).
 */

export interface PlanViewer {
  id: number;
  role: "USER" | "ADMIN";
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
