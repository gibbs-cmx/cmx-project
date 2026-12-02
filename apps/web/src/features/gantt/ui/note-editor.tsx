"use client";

import { NOTE_MAX_LENGTH } from "@plan/gantt";
import { useState } from "react";

import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";

import { useGanttEditor } from "../model/store";
import { focusGridCell } from "./gantt-menu";

/**
 * 비고 편집 상자 (2026-12-01) — 우클릭 "비고 편집…" · Shift+F2 로 연다. 여러 줄, Ctrl+Enter 저장, Esc 취소.
 * 비우고 저장하면 비고를 지운다. 저장은 다른 칸처럼 command 하나(실행 취소 한 번에 되돌아간다)
 */
export function NoteEditor() {
  const at = useGanttEditor((s) => s.noteEditor);
  const task = useGanttEditor((s) => (s.noteEditor ? s.taskById.get(s.noteEditor.taskId) : null));
  const row = useGanttEditor((s) =>
    s.noteEditor ? s.view?.rows.find((r) => r.taskId === s.noteEditor!.taskId) : undefined,
  );
  const close = useGanttEditor((s) => s.closeNoteEditor);
  const open = at !== null && !!task;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gap-2 px-4 pt-3.5 pb-3.5 sm:max-w-[460px]"
        finalFocus={() =>
          document.querySelector<HTMLElement>("[data-gantt-grid] [role=gridcell] input") ?? true
        }
      >
        {open && (
          // 열 때마다 새로 — 지금 비고에서 시작한다
          <NoteForm
            key={task.id}
            taskId={task.id}
            title={`${row ? `${row.row}행 ` : ""}「${task.name || "이름 없음"}」 비고`}
            initial={task.note ?? ""}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NoteForm({ taskId, title, initial }: { taskId: string; title: string; initial: string }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const message = useGanttEditor.getState().saveNote(taskId, text);
    if (message) setError(message);
    else focusGridCell();
  };
  const over = text.length > NOTE_MAX_LENGTH;
  return (
    <>
      <DialogTitle className="truncate text-[13.5px]">{title}</DialogTitle>
      <textarea
        autoFocus
        aria-label="비고"
        value={text}
        rows={7}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
        placeholder="산출물 · 작업 내역 등 (줄바꿈 가능)"
        className="w-full resize-y rounded-lg px-2.5 py-2 text-[13px] leading-[1.5] text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none focus:shadow-[inset_0_0_0_2px_var(--color-cobalt)]"
      />
      {error && (
        <p role="alert" className="m-0 text-[12px] font-medium text-bad-fg">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className={over ? "num text-[11.5px] text-bad-fg" : "num text-[11.5px] text-faint"}>
          {text.length} / {NOTE_MAX_LENGTH} · Ctrl+Enter 저장 · Esc 취소
        </span>
        <span className="flex gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => useGanttEditor.getState().closeNoteEditor()}
          >
            취소
          </Button>
          <Button size="sm" onClick={save}>
            저장
          </Button>
        </span>
      </div>
    </>
  );
}
