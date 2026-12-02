"use client";

import {
  ArrowDown,
  ArrowUp,
  Keyboard,
  Link as LinkIcon,
  ListIndentDecrease,
  ListIndentIncrease,
  Plus,
  Trash2,
  Unlink,
} from "lucide-react";

import { cn } from "@/shared/lib/utils";
import { Segmented } from "@/shared/ui/segmented";

import { unlinkRowsCommands } from "../model/row-ops";
import { DRAFT_ROW, selectedTaskIds, useGanttEditor } from "../model/store";
import { type Zoom, ZOOM_LABEL } from "../model/timeline";
import { FilterButton, FindBox } from "./gantt-find-filter";
import { focusGridCell } from "./gantt-menu";
import type { ZoomMode } from "./gantt-split-view";
import { MILESTONE_COLOR } from "./gantt-tokens";

/**
 * 도구 막대 (간트 재디자인, 지시서 5장) —
 * 왼쪽: + 작업 · ◆ 마일스톤(앰버) | 내어쓰기 · 들여쓰기 · 위 · 아래 · 연결 · 연결 끊기 · 삭제 (아이콘 버튼, aria-label)
 * 오른쪽: 찾기(Ctrl+F) · 필터 · 임계 경로 | 마일스톤 가이드 · 마일스톤만 보기(토글, aria-pressed) | 일 · 주 · 월 · 분기 | 오늘 · 맞춤 | 단축키.
 * `기준선` 토글은 지시서 9장(범위 밖)이라 넣지 않았다 — 눌러도 안 되는 버튼을 두지 않는다.
 * 편집 버튼은 편집 권한이 있을 때만. 마우스로 눌러도 그리드 칸의 초점을 빼앗지 않는다
 */

function ToolButton({
  label,
  shortcut,
  icon: Icon,
  text,
  disabled,
  pressed,
  keepFocus = false,
  className,
  onClick,
}: {
  label: string;
  shortcut?: string;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  /** 글자가 있는 버튼 (없으면 아이콘만) */
  text?: string;
  disabled?: boolean;
  pressed?: boolean;
  /** true = 누른 뒤 그리드 칸으로 초점을 돌리지 않는다 (대화상자를 여는 단추) */
  keepFocus?: boolean;
  /** 덧붙일 클래스 (◆ 마일스톤 앰버 단추) */
  className?: string;
  onClick: () => void;
}) {
  const title = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      type="button"
      title={title}
      aria-label={text ? undefined : title}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onClick();
        if (!keepFocus) focusGridCell();
      }}
      className={cn(
        "inline-flex h-9 flex-none items-center justify-center gap-[5px] rounded-lg text-[13px] font-medium whitespace-nowrap text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt disabled:cursor-default disabled:text-faint/60 disabled:hover:bg-transparent",
        text ? "px-[9px]" : "w-9",
        pressed &&
          "bg-gantt-primary/8 text-gantt-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-gantt-primary)_28%,transparent)] hover:bg-gantt-primary/12",
        className,
      )}
    >
      {Icon && <Icon aria-hidden className="size-4" />}
      {text}
    </button>
  );
}

const Sep = () => <span aria-hidden="true" className="mx-[7px] h-5 w-px flex-none bg-line" />;

/** ◆ 아이콘 — 마일스톤 단추 (TS 색). 도구 단추가 주는 크기(size-4) 상자 가운데에 작은 다이아몬드 */
function DiamondIcon({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex items-center justify-center", className)}>
      <span
        className="size-[9px] rotate-45 rounded-[1.5px]"
        style={{
          background: MILESTONE_COLOR.TS.fill,
          boxShadow: `0 0 0 1.5px ${MILESTONE_COLOR.TS.stroke}`,
        }}
      />
    </span>
  );
}

export function GanttToolbar({
  zoom,
  onZoom,
  onFit,
  onToday,
  guides,
  onGuides,
}: {
  zoom: ZoomMode;
  onZoom: (z: Zoom) => void;
  onFit: () => void;
  onToday: () => void;
  /** 마일스톤 가이드선 보이기 */
  guides: boolean;
  onGuides: (on: boolean) => void;
}) {
  const canEdit = useGanttEditor((s) => s.canEdit);
  const milestonesOnly = useGanttEditor((s) => s.milestonesOnly);
  const showCritical = useGanttEditor((s) => s.showCritical);
  // 버튼을 쓸 수 있는가 — 고른 작업 수 · 리프 수 · 끊을 선 (선택이 바뀔 때만 다시 센다)
  const ability = useGanttEditor((s) => {
    if (!s.canEdit || !s.view) return "0|0|0|0";
    // 칸 하나만 골랐으면 화면 줄을 다시 만들지 않는다 (타자마다 도는 선택자라 1,000행에서도 가볍게)
    const picked =
      s.rowSelect || s.rangeAnchor
        ? selectedTaskIds(s)
        : s.selection && s.taskById.has(s.selection.key)
          ? [s.selection.key]
          : [];
    const pickedSet = new Set(picked);
    const leaves = s.view.rows.filter((r) => !r.isSummary && pickedSet.has(r.taskId)).length;
    const unlink = picked.length > 0 ? unlinkRowsCommands(s.view.computed.state, picked).length : 0;
    return `${picked.length}|${leaves}|${unlink}|${s.selection?.key === DRAFT_ROW ? 1 : 0}`;
  });
  const [picked, leaves, unlink, onDraft] = ability.split("|").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const s = () => useGanttEditor.getState();

  return (
    <div
      role="toolbar"
      aria-label="일정 편집 도구"
      className="flex h-12 items-center gap-0.5 overflow-x-auto border-b border-line px-2.5"
    >
      {canEdit && (
        <>
          <ToolButton
            label="작업 추가"
            shortcut="Ctrl+Enter"
            icon={Plus}
            text="작업"
            disabled={onDraft === 1}
            onClick={() => s().insertTask("below")}
          />
          <ToolButton
            label="마일스톤 추가"
            icon={DiamondIcon}
            text="마일스톤"
            disabled={onDraft === 1}
            className="ml-1 bg-gantt-ms-row text-gantt-ms-ts-text shadow-[inset_0_0_0_1px_var(--color-gantt-ms-ts-chip)] hover:bg-[#fff4d6]"
            onClick={() => s().insertTask("below", { milestone: true })}
          />
          <Sep />
          <ToolButton
            label="내어쓰기"
            shortcut="Alt+Shift+←"
            icon={ListIndentDecrease}
            disabled={picked === 0}
            onClick={() => s().outdent()}
          />
          <ToolButton
            label="들여쓰기"
            shortcut="Alt+Shift+→"
            icon={ListIndentIncrease}
            disabled={picked === 0}
            onClick={() => s().indent()}
          />
          <Sep />
          <ToolButton
            label="위로 옮기기"
            shortcut="Alt+Shift+↑"
            icon={ArrowUp}
            disabled={picked === 0}
            onClick={() => s().moveRows(-1)}
          />
          <ToolButton
            label="아래로 옮기기"
            shortcut="Alt+Shift+↓"
            icon={ArrowDown}
            disabled={picked === 0}
            onClick={() => s().moveRows(1)}
          />
          <Sep />
          <ToolButton
            label="고른 작업을 순서대로 연결"
            shortcut="Ctrl+F2"
            icon={LinkIcon}
            disabled={leaves < 2}
            onClick={() => s().linkRows()}
          />
          <ToolButton
            label="연결 끊기"
            icon={Unlink}
            disabled={unlink === 0}
            onClick={() => s().unlinkRows()}
          />
          <Sep />
          <ToolButton
            label="행 삭제"
            shortcut="Ctrl+Delete"
            icon={Trash2}
            disabled={picked === 0}
            onClick={() => s().deleteRows()}
          />
        </>
      )}
      <span className="flex-1" />
      <FindBox />
      <FilterButton />
      <ToolButton
        label="임계 경로 — 늦어지면 끝나는 날이 밀리는 작업을 붉게, 표에 여유 열"
        text="임계 경로"
        pressed={showCritical}
        onClick={() => s().setShowCritical(!showCritical)}
      />
      <Sep />
      <ToolButton
        label="마일스톤 날짜마다 세로 점선"
        text="마일스톤 가이드"
        pressed={guides}
        onClick={() => onGuides(!guides)}
      />
      <ToolButton
        label="요약 작업과 마일스톤만 보기"
        text="마일스톤만 보기"
        pressed={milestonesOnly}
        onClick={() => s().setMilestonesOnly(!milestonesOnly)}
      />
      <Sep />
      {/* 마우스로 단위를 바꿔도 그리드 칸의 초점을 두어 단축키가 이어지게 */}
      <div onMouseDown={(e) => e.preventDefault()}>
        <Segmented
          label="타임라인 단위"
          value={zoom === "fit" ? null : zoom}
          onChange={onZoom}
          className="p-[3px]"
          options={(["day", "week", "month", "quarter"] as const).map((z) => ({
            value: z,
            label: ZOOM_LABEL[z],
          }))}
        />
      </div>
      <span className="ml-1" />
      <ToolButton label="오늘로" text="오늘" onClick={onToday} />
      <ToolButton
        label="일정 전체가 한 화면에 보이게"
        text="맞춤"
        pressed={zoom === "fit"}
        onClick={onFit}
      />
      <Sep />
      <ToolButton
        label="단축키"
        shortcut="?"
        icon={Keyboard}
        keepFocus
        onClick={() => s().setHelpOpen(true)}
      />
    </div>
  );
}
