"use client";

import { Menu } from "@base-ui/react/menu";
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Copy,
  Crosshair,
  ArrowDownToLine,
  Diamond,
  ListIndentDecrease,
  ListIndentIncrease,
  type LucideIcon,
  Pin,
  Plus,
  StickyNote,
  Columns3,
  Trash2,
  Unlink,
  Link as LinkIcon,
} from "lucide-react";

import { cn } from "@/shared/lib/utils";

import { autoCommands, milestoneCommands, unlinkRowsCommands } from "../model/row-ops";
import { DRAFT_ROW, selectedTaskIds, useGanttEditor } from "../model/store";

/**
 * 행 메뉴 — 우클릭 메뉴와 고른 행의 ⋯ 메뉴가 같은 항목을 쓴다 (UX 개선 2차 P0-6).
 * 목업(docs/design/editor.reference.html `s-menu`) 항목 가운데 지금 되는 것만. 단축키를 옆에 적어 익히게 한다.
 * 열람 전용은 복사 · 차트에서 막대 보기만
 */

export interface MenuEntry {
  key: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

/**
 * 그리드 선택 칸의 입력칸에 초점 (메뉴 · 도구 막대 · 달력 뒤 키보드 입력이 이어지게).
 * 바로 한 번(다음 키를 놓치지 않게) + 다시 그린 뒤 한 번(선택 칸이 바뀌어 입력칸이 새로 생겼을 때)
 */
export function focusGridCell() {
  const focus = () =>
    document
      .querySelector<HTMLInputElement>("[data-gantt-grid] [role=gridcell] input")
      ?.focus({ preventScroll: true });
  focus();
  requestAnimationFrame(focus);
}

async function copyToClipboard() {
  const s = useGanttEditor.getState();
  const text = s.copyText();
  if (text === null) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    s.showNotice("브라우저가 클립보드 쓰기를 막았어요 — Ctrl+C 로 복사해 주세요.");
  }
}

async function pasteFromClipboard() {
  const s = useGanttEditor.getState();
  try {
    const text = await navigator.clipboard.readText();
    useGanttEditor.getState().paste(text);
  } catch {
    s.showNotice("브라우저가 클립보드 읽기를 막았어요 — Ctrl+V 로 붙여 넣어 주세요.");
  }
}

/** 지금 선택으로 메뉴 항목 — 그룹 사이는 null (구분선) */
export function menuEntries(): (MenuEntry | null)[] {
  const s = useGanttEditor.getState();
  const picked = selectedTaskIds(s);
  const has = picked.length > 0;
  const view = s.view;
  const reveal: MenuEntry = {
    key: "reveal",
    label: "차트에서 막대 보기",
    icon: Crosshair,
    disabled: !s.selection || !s.taskById.has(s.selection.key),
    run: () => s.revealSelected(),
  };
  const copy: MenuEntry = {
    key: "copy",
    label: "복사",
    icon: Copy,
    shortcut: "Ctrl+C",
    disabled: !has,
    run: () => void copyToClipboard(),
  };
  if (!s.canEdit || !view) return [copy, reveal];

  const state = view.computed.state;
  const pickedSet = new Set(picked);
  const leaves = view.rows.filter((r) => !r.isSummary && pickedSet.has(r.taskId)).length;
  const onDraft = s.selection?.key === DRAFT_ROW;
  return [
    {
      key: "above",
      label: "위에 작업 넣기",
      icon: Plus,
      shortcut: "Insert",
      disabled: onDraft,
      run: () => s.insertTask("above"),
    },
    {
      key: "below",
      label: "아래에 작업 넣기",
      icon: Plus,
      shortcut: "Ctrl+Enter",
      disabled: onDraft,
      run: () => s.insertTask("below"),
    },
    null,
    {
      key: "indent",
      label: "들여쓰기",
      icon: ListIndentIncrease,
      shortcut: "Alt+Shift+→",
      disabled: !has,
      run: () => s.indent(),
    },
    {
      key: "outdent",
      label: "내어쓰기",
      icon: ListIndentDecrease,
      shortcut: "Alt+Shift+←",
      disabled: !has,
      run: () => s.outdent(),
    },
    {
      key: "up",
      label: "위로 옮기기",
      icon: ArrowUp,
      shortcut: "Alt+Shift+↑",
      disabled: !has,
      run: () => s.moveRows(-1),
    },
    {
      key: "down",
      label: "아래로 옮기기",
      icon: ArrowDown,
      shortcut: "Alt+Shift+↓",
      disabled: !has,
      run: () => s.moveRows(1),
    },
    null,
    {
      key: "link",
      label: leaves >= 2 ? `순서대로 연결 (${leaves}행)` : "순서대로 연결",
      icon: LinkIcon,
      shortcut: "Ctrl+F2",
      disabled: leaves < 2,
      run: () => s.linkRows(),
    },
    {
      key: "unlink",
      label: "연결 끊기",
      icon: Unlink,
      disabled: unlinkRowsCommands(state, picked).length === 0,
      run: () => s.unlinkRows(),
    },
    copy,
    {
      key: "fill",
      label: "아래로 채우기",
      icon: ArrowDownToLine,
      shortcut: "Ctrl+D",
      disabled: !s.rangeAnchor && !(s.rowSelect && s.rowSelect.rows.size > 1),
      run: () => s.fillDown(),
    },
    {
      key: "paste",
      label: "붙여넣기",
      icon: ClipboardPaste,
      shortcut: "Ctrl+V",
      disabled: !s.selection,
      run: () => void pasteFromClipboard(),
    },
    {
      key: "note",
      label: "비고 편집…",
      icon: StickyNote,
      shortcut: "Shift+F2",
      disabled: !s.selection || !s.taskById.has(picked[0] ?? s.selection.key),
      run: () => s.openNoteEditor(),
    },
    null,
    {
      key: "milestone",
      label: "마일스톤으로 (기간 0)",
      icon: Diamond,
      shortcut: "M",
      disabled: milestoneCommands(state, view.rows, picked).length === 0,
      run: () => s.milestoneRows(),
    },
    {
      key: "auto",
      label: "자동 일정으로 되돌리기",
      icon: Pin,
      disabled: autoCommands(state, view.rows, picked).length === 0,
      run: () => s.resetToAuto(),
    },
    reveal,
    null,
    {
      key: "delete",
      label: picked.length > 1 ? `${picked.length}행 삭제` : "행 삭제",
      icon: Trash2,
      shortcut: "Ctrl+Delete",
      danger: true,
      disabled: !has,
      run: () => s.deleteRows(),
    },
  ];
}

/** Menu.Popup 안의 항목들 */
export function MenuEntries({ entries }: { entries: (MenuEntry | null)[] }) {
  return entries.map((e, i) =>
    e === null ? (
      <Menu.Separator key={`sep${i}`} className="mx-1 my-1 h-px bg-line-soft" />
    ) : (
      <Menu.Item
        key={e.key}
        disabled={e.disabled}
        onClick={() => {
          e.run();
          focusGridCell();
        }}
        className={cn(
          "flex h-8 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-[13px] outline-none select-none data-disabled:cursor-default data-disabled:opacity-40",
          e.danger
            ? "text-bad-fg data-highlighted:bg-bad-bg"
            : "text-ink-soft data-highlighted:bg-track",
        )}
      >
        <e.icon
          aria-hidden="true"
          className={cn("size-[15px] flex-none", e.danger ? "text-bad-fg" : "text-sub")}
        />
        <span className="flex-1">{e.label}</span>
        {e.shortcut && <span className="num text-[11px] text-faint">{e.shortcut}</span>}
      </Menu.Item>
    ),
  );
}

export const MENU_POPUP_CLASS =
  "w-[252px] rounded-xl bg-white p-[5px] shadow-[0_0_0_1px_var(--color-line-soft),0_10px_28px_rgba(16,24,40,0.14)] outline-none";

/**
 * 우클릭 메뉴 — 스토어의 contextMenu(화면 좌표)에 연다. 키보드(Shift+F10 · 메뉴 키)로 열면 지금 칸 아래.
 * 방향키로 고르고 Enter, Esc 로 닫으면 그리드 칸에 초점이 돌아간다
 */
export function GridContextMenu() {
  const at = useGanttEditor((s) => s.contextMenu);
  const close = useGanttEditor((s) => s.closeContextMenu);
  const anchor = at
    ? { getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }) }
    : null;
  return (
    <Menu.Root
      open={at !== null}
      onOpenChange={(open) => {
        if (open) return;
        close();
        focusGridCell();
      }}
    >
      <Menu.Portal>
        <Menu.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          className="z-50"
          positionMethod="fixed"
        >
          <Menu.Popup aria-label="행 메뉴" finalFocus={false} className={MENU_POPUP_CLASS}>
            {at && <MenuEntries entries={menuEntries()} />}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** 머리글 우클릭 메뉴 — 열 너비 기본값으로 (2026-12-01). 열람 전용에서도 */
export function HeaderContextMenu({
  at,
  onClose,
}: {
  at: { x: number; y: number } | null;
  onClose: () => void;
}) {
  const anchor = at
    ? { getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }) }
    : null;
  return (
    <Menu.Root
      open={at !== null}
      onOpenChange={(open) => {
        if (open) return;
        onClose();
        focusGridCell();
      }}
    >
      <Menu.Portal>
        <Menu.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          className="z-50"
          positionMethod="fixed"
        >
          <Menu.Popup aria-label="열 메뉴" finalFocus={false} className={MENU_POPUP_CLASS}>
            <MenuEntries
              entries={[
                {
                  key: "reset-widths",
                  label: "열 너비 기본값으로",
                  icon: Columns3,
                  run: () => useGanttEditor.getState().resetColWidths(),
                },
              ]}
            />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
