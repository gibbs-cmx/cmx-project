import { describe, expect, it } from "vitest";

import { menuActions } from "./menu-actions";

describe("menuActions — 권한 없는 항목은 숨긴다", () => {
  it("소유자 · 관리자 — 전부", () => {
    expect(menuActions({ canEdit: true, canManage: true })).toEqual([
      "rename",
      "startDate",
      "editors",
      null,
      "copyLink",
      "duplicate",
      null,
      "excel",
      "print",
      null,
      "delete",
    ]);
  });
  it("편집자 — 이름 · 시작일까지, 편집자 관리 · 삭제 없음", () => {
    const a = menuActions({ canEdit: true, canManage: false });
    expect(a).toContain("rename");
    expect(a).not.toContain("editors");
    expect(a).not.toContain("delete");
  });
  it("열람만 — 링크 · 복제 · 내보내기 · 인쇄 (앞 구분선 없음)", () => {
    expect(menuActions({ canEdit: false, canManage: false })).toEqual([
      "copyLink",
      "duplicate",
      null,
      "excel",
      "print",
    ]);
  });
});
