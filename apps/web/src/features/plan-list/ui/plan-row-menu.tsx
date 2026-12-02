"use client";

import { Menu } from "@base-ui/react/menu";
import {
  CalendarDays,
  Copy,
  FileSpreadsheet,
  Link2,
  MoreHorizontal,
  Pencil,
  Printer,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { GanttPlanSummary } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";

import { menuActions, type PlanAction } from "../model/menu-actions";

export type { PlanAction };

/** 항목 이름 · 아이콘 */
const ENTRY: Record<PlanAction, { label: string; icon: LucideIcon; danger?: boolean }> = {
  rename: { label: "이름 바꾸기", icon: Pencil },
  startDate: { label: "시작일 바꾸기", icon: CalendarDays },
  editors: { label: "편집자 관리", icon: Users },
  copyLink: { label: "링크 복사", icon: Link2 },
  duplicate: { label: "복제해서 새 일정", icon: Copy },
  excel: { label: "Excel 로 내보내기", icon: FileSpreadsheet },
  print: { label: "인쇄용 보기", icon: Printer },
  delete: { label: "삭제", icon: Trash2, danger: true },
};

/** 행 끝 ⋯ — 키보드로 열고(Enter · Space · ↓) 방향키로 고르고 Esc 로 닫으면 ⋯ 로 초점이 돌아온다 */
export function PlanRowMenu({
  plan,
  onAction,
}: {
  plan: GanttPlanSummary;
  onAction: (action: PlanAction, plan: GanttPlanSummary) => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`「${plan.name}」 메뉴`}
        onClick={(e) => e.stopPropagation()}
        className="flex size-8 items-center justify-center rounded-lg text-[#C3C7CF] outline-none hover:bg-track hover:text-ink focus-visible:ring-4 focus-visible:ring-ring/20 data-popup-open:bg-track data-popup-open:text-ink"
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Menu.Popup
            aria-label={`「${plan.name}」 메뉴`}
            onClick={(e) => e.stopPropagation()}
            className="w-[200px] rounded-xl bg-white p-[5px] shadow-[0_0_0_1px_var(--color-line-soft),0_10px_28px_rgba(16,24,40,0.14)] outline-none"
          >
            {menuActions(plan).map((action, i) => {
              if (action === null) {
                return <Menu.Separator key={`sep${i}`} className="mx-1 my-1 h-px bg-line-soft" />;
              }
              const e = ENTRY[action];
              return (
                <Menu.Item
                  key={action}
                  onClick={() => onAction(action, plan)}
                  className={cn(
                    "flex h-[34px] cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-[13px] outline-none select-none",
                    e.danger
                      ? "text-bad-fg data-highlighted:bg-bad-bg"
                      : "text-ink-soft data-highlighted:bg-track",
                  )}
                >
                  <e.icon
                    aria-hidden="true"
                    className={cn("size-[15px] flex-none", e.danger ? "text-bad-fg" : "text-sub")}
                  />
                  {e.label}
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
