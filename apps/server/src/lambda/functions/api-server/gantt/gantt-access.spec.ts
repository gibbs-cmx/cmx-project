import { describe, expect, it } from "vitest";

import { canEditPlan, canManagePlan, type PlanAccessInput } from "./gantt-access";

const OWNER = 1;
const EDITOR = 2;
const OTHER = 4;
const ADMIN = 5;

const plan = { ownerId: OWNER };
const memberUserIds = [EDITOR];

function input(id: number, over: Partial<PlanAccessInput> = {}): PlanAccessInput {
  const role = id === ADMIN ? "ADMIN" : "USER";
  return { user: { id, role }, plan, memberUserIds, ...over };
}

describe("일정 권한 — 편집 · 관리", () => {
  it("소유자: 편집 · 관리 모두", () => {
    expect(canEditPlan(input(OWNER))).toBe(true);
    expect(canManagePlan(input(OWNER))).toBe(true);
  });

  it("지정 편집자: 편집만 (삭제 · 편집자 지정은 아님)", () => {
    expect(canEditPlan(input(EDITOR))).toBe(true);
    expect(canManagePlan(input(EDITOR))).toBe(false);
  });

  it("관리자: 편집 · 관리 모두", () => {
    expect(canEditPlan(input(ADMIN))).toBe(true);
    expect(canManagePlan(input(ADMIN))).toBe(true);
  });

  it("그 외 사용자: 편집 · 관리 모두 아님", () => {
    expect(canEditPlan(input(OTHER))).toBe(false);
    expect(canManagePlan(input(OTHER))).toBe(false);
  });
});
