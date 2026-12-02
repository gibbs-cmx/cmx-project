"use client";

import { ArrowLeft, CalendarDays, Check, Redo2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useGanttPlan } from "@/shared/api/queries";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";

import { type SaveStatus, useGanttEditor } from "../model/store";
import { GANTT_FONT_CLASS } from "./gantt-fonts";
import { GridContextMenu } from "./gantt-menu";
import { GanttSplitView, type ZoomMode } from "./gantt-split-view";
import { GanttStatusBar } from "./gantt-status-bar";
import { GanttSummaryCards } from "./gantt-summary-cards";
import { FilterBand, focusFindInput } from "./gantt-find-filter";
import { GanttToolbar } from "./gantt-toolbar";
import { NoteEditor } from "./note-editor";
import { ShortcutPanel } from "./shortcut-panel";

/**
 * Gantt 편집 화면 (간트 재디자인 — docs/design/gantt-redesign-brief.md) —
 * 머리(← 목록 · 이름 · 시작일 칩 · 저장 상태 · 실행 취소/다시 실행) → 요약 카드 4개(접기) → 카드[도구 막대 · 그리드 | 타임라인 · 상태바].
 * 글꼴은 편집 화면만 Inter + Noto Sans KR (gantt-fonts.ts). 화면 높이에 맞춰 그리드 · 타임라인이 남은 높이를 채운다.
 * 처음 열면 [맞춤](일정 전체가 한 화면). 우클릭 메뉴 · 단축키 패널(?) · 아래 토스트.
 */

/** 저장할 것이 남았는가 */
const hasUnsaved = () => {
  const s = useGanttEditor.getState();
  return s.pending.length > 0 || s.inflight !== null || s.editing !== null;
};

const LEAVE_MESSAGE = "아직 저장하지 못한 편집이 있어요. 이 화면을 떠날까요?";

/** "방금 전" · "3분 전" — 30초마다 다시 그린다 */
function useAgo(at: number | null): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (at === null) return "";
  const min = Math.floor((Math.max(now, at) - at) / 60_000);
  return min < 1 ? "방금 전" : min < 60 ? `${min}분 전` : `${Math.floor(min / 60)}시간 전`;
}

function SaveState({ status, savedAt }: { status: SaveStatus; savedAt: number | null }) {
  const ago = useAgo(savedAt);
  const retry = useGanttEditor((s) => s.retry);
  if (status === "saving") return <span className="text-sub">저장 중…</span>;
  if (status === "saved")
    return (
      <span className="flex items-center gap-[5px] text-sub">
        <Check aria-hidden="true" className="size-3.5 text-ok" strokeWidth={2.4} />
        저장됨 · {ago}
      </span>
    );
  if (status === "conflict")
    return <span className="text-warn-fg">저장 멈춤 · 다른 곳에서 수정됨</span>;
  if (status === "failed")
    return (
      <span className="flex items-center gap-1.5 text-bad-fg">
        저장 실패 ·
        <button
          type="button"
          onClick={retry}
          className="font-semibold text-link underline-offset-2 hover:underline"
        >
          다시 시도
        </button>
      </span>
    );
  return null;
}

/** 일정 이름 — 편집 권한이 있으면 눌러서 바로 고친다 (Enter · 칸 밖 = 저장, Esc = 취소) */
function PlanName({ name, canEdit }: { name: string; canEdit: boolean }) {
  const rename = useGanttEditor((s) => s.renamePlan);
  const [draft, setDraft] = useState<string | null>(null);
  const title = "m-0 truncate text-[22px] leading-tight font-bold tracking-[-0.02em]";
  if (!canEdit) return <h1 className={cn(title, "max-w-full flex-none")}>{name}</h1>;
  if (draft === null)
    return (
      <h1 className={cn(title, "max-w-full flex-none")}>
        <button
          type="button"
          onClick={() => setDraft(name)}
          title="이름 바꾸기"
          className="max-w-full truncate rounded-md px-1 text-left hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt outline-none"
        >
          {name}
        </button>
      </h1>
    );
  const done = (save: boolean) => {
    if (save) void rename(draft);
    setDraft(null);
  };
  return (
    <input
      autoFocus
      aria-label="일정 이름"
      value={draft}
      maxLength={100}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") done(true);
        if (e.key === "Escape") done(false);
      }}
      className="h-9 w-[min(480px,100%)] rounded-md border border-cobalt bg-white px-2 text-[20px] font-bold tracking-[-0.02em] outline-none ring-4 ring-cobalt/12"
    />
  );
}

/** 아래 토스트 — 일반 안내는 잠깐, 충돌은 [최신 내용 불러오기]를 누를 때까지 */
function NoticeToast() {
  const notice = useGanttEditor((s) => s.notice);
  const dismiss = useGanttEditor((s) => s.dismissNotice);
  const reload = useGanttEditor((s) => s.reload);
  const undo = useGanttEditor((s) => s.undo);
  useEffect(() => {
    if (!notice || notice.action === "reload") return;
    const t = setTimeout(dismiss, notice.action === "undo" ? 6000 : 4000);
    return () => clearTimeout(t);
  }, [notice, dismiss]);
  if (!notice) return null;
  return (
    <div
      role={notice.action === "reload" ? "alert" : "status"}
      className="pointer-events-none fixed inset-x-0 bottom-12 z-50 flex justify-center px-4 md:left-[var(--shell-side,232px)]"
    >
      <div className="pointer-events-auto flex max-w-[640px] flex-wrap items-center gap-3 rounded-xl bg-ink py-2.5 pr-2.5 pl-4 text-[13px] text-white shadow-[0_8px_24px_rgba(16,24,40,0.24)]">
        <span className="min-w-0 flex-1">{notice.message}</span>
        {notice.action === "reload" ? (
          <button
            type="button"
            onClick={() => {
              dismiss();
              void reload();
            }}
            className="h-8 rounded-lg bg-white/15 px-3 font-semibold transition-colors outline-none hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            최신 내용 불러오기
          </button>
        ) : notice.action === "undo" ? (
          <button
            type="button"
            onClick={() => {
              dismiss();
              undo();
            }}
            className="h-8 rounded-lg bg-white/15 px-3 font-semibold transition-colors outline-none hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            실행 취소
          </button>
        ) : (
          <button
            type="button"
            onClick={dismiss}
            className="h-8 rounded-lg px-2 text-white/70 outline-none hover:text-white"
          >
            닫기
          </button>
        )}
      </div>
    </div>
  );
}

export function GanttEditor({ planId }: { planId: number }) {
  const router = useRouter();
  const doc = useGanttPlan(planId);
  const load = useGanttEditor((s) => s.load);
  const plan = useGanttEditor((s) => (s.planId === planId ? s.plan : null));
  const loadError = useGanttEditor((s) => s.loadError);
  const canEdit = useGanttEditor((s) => s.canEdit);
  const saveStatus = useGanttEditor((s) => s.saveStatus);
  const savedAt = useGanttEditor((s) => s.savedAt);
  const canUndo = useGanttEditor((s) => s.undoStack.length > 0);
  const canRedo = useGanttEditor((s) => s.redoStack.length > 0);
  const undo = useGanttEditor((s) => s.undo);
  const redo = useGanttEditor((s) => s.redo);
  // 처음 열 때는 [맞춤] — 실제 일정에서 "오늘 1주 전"으로 열면 차트가 거의 비어 보였다 (간트 재디자인)
  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [todayRequest, setTodayRequest] = useState(0);
  const [fitRequest, setFitRequest] = useState(1);
  // 마일스톤 가이드선 — 기본 켬 (지시서 2-3)
  const [guides, setGuides] = useState(true);

  useEffect(() => {
    if (doc.data) load(doc.data);
  }, [doc.data, load]);

  // 저장할 것이 남았는데 떠나려 하면 경고
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsaved()) return;
      void useGanttEditor.getState().flush();
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // ? = 단축키 패널 — 그리드 · 타임라인 밖(본문)에 초점이 있을 때. 입력칸에서 친 ? 는 글자다 (그리드는 keymap 이 받는다)
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target;
      // Ctrl/⌘+F = 도구 막대의 찾기 칸 (브라우저 찾기 대신 — 편집 화면에서만, P1-2). 대화상자 안에서는 브라우저 그대로
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "f" &&
        !(t instanceof HTMLElement && t.closest("[role=dialog]"))
      ) {
        e.preventDefault();
        useGanttEditor.getState().openFind();
        focusFindInput();
        return;
      }
      if (e.key !== "?" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        t instanceof HTMLElement &&
        (t.closest("input,textarea,[contenteditable]") || t.closest("[role=dialog],[role=menu]"))
      )
        return;
      e.preventDefault();
      useGanttEditor.getState().setHelpOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("beforeunload", onBeforeUnload);
      // 화면에서 내려갈 때(사이드바로 이동 등) 보낼 것이 남았으면 기다리지 않고 바로 보낸다 — 이동은 막지 않는다
      const s = useGanttEditor.getState();
      if (s.editing) s.commitEdit("none");
      if (s.pending.length > 0) void s.flush();
    };
  }, []);

  const leave = (e: React.MouseEvent) => {
    if (hasUnsaved() && !window.confirm(LEAVE_MESSAGE)) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    router.push("/plans");
  };

  if (doc.error)
    return (
      <div className="flex flex-col items-start gap-3 py-10">
        <p className="m-0 text-bad-fg">{doc.error.message}</p>
        <Link href="/plans" className="text-link">
          목록으로
        </Link>
      </div>
    );
  if (loadError) return <p className="m-0 py-10 text-bad-fg">{loadError}</p>;
  if (!plan) return <p className="m-0 py-10 text-muted-foreground">불러오는 중…</p>;

  return (
    // 화면 높이 − 본문 위아래 여백(18 · 20). 남은 높이는 그리드 · 타임라인이 채운다
    <div
      className={cn(
        GANTT_FONT_CLASS,
        "flex flex-col gap-3 text-gantt-text md:h-[calc(100dvh-38px)] md:min-h-[560px]",
      )}
    >
      <header className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-2">
        <Link
          href="/plans"
          onClick={leave}
          aria-label="목록으로"
          className="flex size-9 flex-none items-center justify-center rounded-lg text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
        >
          <ArrowLeft className="size-[18px]" />
        </Link>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <PlanName name={plan.name} canEdit={canEdit} />
          {/* 시작일 — 바꾸기(P1-11)는 아직 없어 글자로만 */}
          <span className="inline-flex h-[26px] flex-none items-center gap-[5px] rounded-full bg-card px-[9px] text-[12px] whitespace-nowrap text-sub shadow-[inset_0_0_0_1px_var(--color-line)]">
            <CalendarDays aria-hidden="true" className="size-[13px]" />
            시작 <span className="num">{plan.startDate}</span>
          </span>
          {!canEdit && (
            <span className="inline-flex h-[26px] flex-none items-center rounded-full bg-info-bg px-[9px] text-[12px] font-semibold text-info-fg shadow-[inset_0_0_0_1px_var(--color-info-line)]">
              열람 전용
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[13px]">
          <span aria-live="polite">
            <SaveState status={saveStatus} savedAt={savedAt} />
          </span>
          {canEdit && (
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="실행 취소 (Ctrl+Z)"
                title="실행 취소 (Ctrl+Z)"
                disabled={!canUndo}
                onClick={undo}
              >
                <Undo2 />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="다시 실행 (Ctrl+Y)"
                title="다시 실행 (Ctrl+Y)"
                disabled={!canRedo}
                onClick={redo}
              >
                <Redo2 />
              </Button>
            </div>
          )}
        </div>
      </header>

      {!canEdit && (
        <p className="m-0 rounded-lg border border-info-line bg-info-bg px-4 py-2 text-[13px] text-info-fg">
          열람 전용입니다 — 소유자 · 지정 편집자 · 관리자만 고칠 수 있어요.
        </p>
      )}

      <GanttSummaryCards />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-gantt-surface shadow-[0_0_0_1px_var(--color-gantt-border),0_1px_2px_rgba(16,24,40,0.04)] max-md:h-[calc(100dvh-160px)]">
        <GanttToolbar
          zoom={zoom}
          onZoom={setZoom}
          onFit={() => {
            setZoom("fit");
            setFitRequest((n) => n + 1);
          }}
          onToday={() => setTodayRequest((n) => n + 1)}
          guides={guides}
          onGuides={setGuides}
        />
        <FilterBand />
        <GanttSplitView
          zoom={zoom}
          todayRequest={todayRequest}
          fitRequest={fitRequest}
          onZoomChange={setZoom}
          guides={guides}
        />
        <GanttStatusBar />
      </div>
      <GridContextMenu />
      <ShortcutPanel />
      <NoteEditor />
      <NoticeToast />
    </div>
  );
}
