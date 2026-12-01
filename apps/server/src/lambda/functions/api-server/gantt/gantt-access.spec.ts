import { describe, expect, it } from "vitest";

import {
  canEditPlan,
  canManagePlan,
  canViewPlan,
  seesAllPlans,
  type PlanAccessInput,
  type PlanViewer,
} from "./gantt-access";

const OWNER = 1;
const EDITOR = 2;
const OTHER = 4;
const ADMIN = 5;

const plan = { ownerId: OWNER };
const memberUserIds = [EDITOR];

function input(
  id: number,
  provider: PlanViewer["provider"] = "LAB",
  over: Partial<PlanAccessInput> = {},
): PlanAccessInput {
  const role = id === ADMIN ? "ADMIN" : "USER";
  return { user: { id, role, provider }, plan, memberUserIds, ...over };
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

  it("관리자: 편집 · 관리 모두 (LAB · LOCAL 무관)", () => {
    for (const provider of ["LAB", "LOCAL"] as const) {
      expect(canEditPlan(input(ADMIN, provider))).toBe(true);
      expect(canManagePlan(input(ADMIN, provider))).toBe(true);
    }
  });

  it("그 외 사용자: 편집 · 관리 모두 아님", () => {
    expect(canEditPlan(input(OTHER))).toBe(false);
    expect(canManagePlan(input(OTHER))).toBe(false);
  });
});

describe("일정 권한 — 열람 (임시 기본값)", () => {
  it("LAB 사용자는 모든 일정을 본다", () => {
    expect(canViewPlan(input(OTHER, "LAB"))).toBe(true);
    expect(seesAllPlans({ id: OTHER, role: "USER", provider: "LAB" })).toBe(true);
  });

  it("LOCAL 사용자는 소유하거나 편집자인 일정만 본다", () => {
    expect(canViewPlan(input(OTHER, "LOCAL"))).toBe(false);
    expect(canViewPlan(input(OWNER, "LOCAL"))).toBe(true);
    expect(canViewPlan(input(EDITOR, "LOCAL"))).toBe(true);
    expect(seesAllPlans({ id: OTHER, role: "USER", provider: "LOCAL" })).toBe(false);
  });

  it("LOCAL 관리자는 모든 일정을 본다", () => {
    expect(canViewPlan(input(ADMIN, "LOCAL"))).toBe(true);
    expect(seesAllPlans({ id: ADMIN, role: "ADMIN", provider: "LOCAL" })).toBe(true);
  });
});
