import type { GanttCommand } from "@plan/gantt";

import { get, post } from "./http";
import type {
  CreateGanttPlanInput,
  GanttCommandsResult,
  GanttEditor,
  GanttPlanDocument,
  GanttPlanSummary,
  Holiday,
  LoginResult,
  UpdateGanttPlanInput,
  User,
  UserLookup,
} from "./types";

/** 서버 API — 주소 · 응답 모양은 apps/server/CLAUDE.md 의 API 표 */
export const api = {
  login: (email: string, password: string) => post<LoginResult>("/auth/login", { email, password }),
  getMe: () => get<User>("/users/me"),

  // 일정 (열람 · 편집 권한은 일정마다 서버가 정한다 — canEdit · canManage)
  getGanttPlans: () => get<GanttPlanSummary[]>("/plans"),
  createGanttPlan: (input: CreateGanttPlanInput) =>
    post<{ id: number; version: number }>("/plans", input),
  getGanttPlan: (planId: number) => get<GanttPlanDocument>(`/plans/${planId}`),
  /** 이름 · 시작일 — 문서 전체를 돌려준다 */
  updateGanttPlan: (planId: number, input: UpdateGanttPlanInput) =>
    post<GanttPlanDocument>(`/plans/${planId}/update`, input),
  /** 삭제 (표시만 — 서버 deleted_at) · 소유자 · 관리자 */
  deleteGanttPlan: (planId: number) => post<{ id: number }>(`/plans/${planId}/delete`),
  /** 복제 — 작업 · 의존성 그대로 새 일정 (name 없으면 "원래 이름 (사본)") */
  duplicateGanttPlan: (planId: number, name?: string) =>
    post<{ id: number; version: number }>(`/plans/${planId}/duplicate`, name ? { name } : {}),
  /** 편집자 전체 교체 · 소유자 · 관리자 */
  setGanttMembers: (planId: number, userIds: number[]) =>
    post<{ editors: GanttEditor[] }>(`/plans/${planId}/members`, { userIds }),
  /** 이메일로 사용자 찾기 — COMMAX Project 에 로그인한 적 없으면 404 USER_NOT_FOUND */
  lookupUser: (email: string) => get<UserLookup>("/users/lookup", { email }),
  /** 작업 · 의존성 편집 묶음 — baseVersion 이 다르면 409 */
  sendGanttCommands: (planId: number, baseVersion: number, commands: GanttCommand[]) =>
    post<GanttCommandsResult>(`/plans/${planId}/commands`, { baseVersion, commands }),

  /** 공휴일 — from~to(양 끝 포함, 최대 5년), 생략하면 전체 */
  getHolidays: (range?: { from: string; to: string }) => get<Holiday[]>("/holidays", range),
};
