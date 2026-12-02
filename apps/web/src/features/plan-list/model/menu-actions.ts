/** 목록 행 ⋯ 메뉴 — 권한별 항목. 순수 함수 */

export type PlanAction =
  "rename" | "startDate" | "editors" | "copyLink" | "duplicate" | "excel" | "print" | "delete";

/**
 * 권한에 맞는 항목만, null = 구분선. 이름 · 시작일 = 편집 권한(canEdit), 편집자 · 삭제 = 관리 권한(canManage, 소유자 · 관리자).
 * 화면에서 숨길 뿐 실제로는 서버가 403 으로 막는다. 링크 복사 · 복제 · 내보내기 · 인쇄는 열람만 돼도
 */
export function menuActions(plan: { canEdit: boolean; canManage: boolean }): (PlanAction | null)[] {
  const head: PlanAction[] = [
    ...(plan.canEdit ? (["rename", "startDate"] as const) : []),
    ...(plan.canManage ? (["editors"] as const) : []),
  ];
  return [
    ...head,
    ...(head.length > 0 ? [null] : []),
    "copyLink",
    "duplicate",
    null,
    "excel",
    "print",
    ...(plan.canManage ? [null, "delete" as const] : []),
  ];
}
