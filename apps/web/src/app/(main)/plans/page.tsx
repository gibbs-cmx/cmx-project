"use client";

import { FileSpreadsheet, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { NewPlanDialog } from "@/features/gantt/ui/new-plan-dialog";
import { exportPlanExcel } from "@/features/plan-export/lib/export-excel";
import { ImportPlanDialog } from "@/features/plan-import/ui/import-plan-dialog";
import {
  ddayOf,
  listAxis,
  nextMilestoneText,
  SORT_LABELS,
  sortPlans,
  type SortKey,
} from "@/features/plan-list/model/list-view";
import { ListToast, useListToast } from "@/features/plan-list/ui/list-toast";
import { PlanDialog, type PlanDialogKind } from "@/features/plan-list/ui/plan-dialogs";
import { PlanRowMenu, type PlanAction } from "@/features/plan-list/ui/plan-row-menu";
import { TIMELINE_WIDTH, TimelineAxis, TimelineBar } from "@/features/plan-list/ui/plan-timeline";
import { useGanttPlans } from "@/shared/api/queries";
import type { GanttPlanSummary } from "@/shared/api/types";
import { useAuth } from "@/shared/auth/auth-context";
import { todayKst } from "@/shared/lib/date";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { LogoMark, PRODUCT_NAME } from "@/shared/ui/logo";
import { SearchInput } from "@/shared/ui/search-input";
import { Segmented } from "@/shared/ui/segmented";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from "@/shared/ui/table";
import { PageHeader } from "@/widgets/layout/ui/page-header";

/**
 * 일정 목록 — 행을 누르면 편집 화면 (편집 권한이 없으면 보기만).
 * 모든 행이 같은 시간축의 작은 막대(진척 채움 · 다음 마일스톤 ◆ · 오늘선) + 다음 마일스톤 · 지연 칩 (P1-13, 목업 plans.reference.html `list`).
 * 행 끝 ⋯ 메뉴 = 이름 · 시작일 · 편집자 · 링크 복사 · 복제 · Excel · 인쇄 · 삭제 (권한 없는 항목은 숨김, features/plan-list).
 * 일정이 하나도 없으면 표 대신 시작 안내(목업 `empty`)
 */

/** 처음 쓰는 사람에게 — 쓰는 순서 3단계 */
function EmptyPlans({ onCreate }: { onCreate: () => void }) {
  const steps = [
    {
      title: "작업을 적는다",
      body: (
        <>
          이름을 적고{" "}
          <kbd className="num inline-flex h-[18px] items-center rounded-[5px] bg-white px-[5px] text-[11px] font-medium text-ink-soft shadow-[inset_0_0_0_1px_var(--color-line-strong),0_1px_0_var(--color-line-strong)]">
            Enter
          </kbd>
          . Excel 표를 복사해 붙여 넣어도 됩니다.
        </>
      ),
    },
    {
      title: "순서를 잇는다",
      body: "선행 칸에 행 번호를 적거나, 차트에서 막대 끝을 끌어 다음 막대에 놓습니다.",
    },
    {
      title: "링크를 보낸다",
      body: "주소를 복사해 보내면 연구소 계정으로 누구나 최신 일정을 봅니다.",
    },
  ];
  return (
    <Card className="px-6 pt-14 pb-[60px] text-center">
      <LogoMark size={52} className="mx-auto rounded-2xl" />
      <h2 className="m-0 mt-4 mb-1.5 text-[20px] font-bold tracking-[-0.02em]">
        첫 일정을 만들어 보세요
      </h2>
      <p className="m-0 mx-auto max-w-[460px] text-sub">
        작업 이름과 기간, 앞뒤 순서만 적으면 주말 · 공휴일을 건너 날짜가 계산되고 Gantt 차트가
        그려집니다. 설치도, 저장 버튼도 없어요.
      </p>
      <div className="mt-[22px] mb-[34px] flex justify-center">
        <Button onClick={onCreate}>
          <Plus strokeWidth={2} /> 새 일정
        </Button>
      </div>
      <ol className="m-0 mx-auto flex max-w-[820px] list-none flex-col gap-3.5 p-0 text-left md:flex-row">
        {steps.map((step, i) => (
          <li
            key={step.title}
            className="flex-1 rounded-xl bg-paper-soft px-4 py-3.5 text-[13px] text-sub shadow-[inset_0_0_0_1px_var(--color-line-soft)]"
          >
            <span className="num text-[11px] font-semibold text-muted-foreground">{i + 1}</span>
            <b className="my-0.5 block text-ink">{step.title}</b>
            {step.body}
          </li>
        ))}
      </ol>
    </Card>
  );
}

type Filter = "all" | "mine" | "editable";

const COLS = 7;

/** "2026-11-16" → "26.11.16" */
const short = (d: string) => `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}`;

/** 시간축 칸 aria · 툴팁 글자 */
function barLabel(p: GanttPlanSummary): string {
  if (!p.spanStart || !p.spanEnd) return "작업 없음";
  const progress = p.progress === null ? "" : ` · 진척 ${p.progress}%`;
  return `${short(p.spanStart)} – ${short(p.spanEnd)} · 작업 ${p.taskCount.toLocaleString()}개${progress}`;
}

/** 최근 수정 — 오늘이면 시각, 아니면 날짜 */
function updatedText(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })
    : d.toLocaleDateString("ko-KR", { year: "2-digit", month: "2-digit", day: "2-digit" });
}

export default function GanttListPage() {
  const router = useRouter();
  const { user } = useAuth() ?? {};
  const plans = useGanttPlans();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dialog, setDialog] = useState<{ kind: PlanDialogKind; plan: GanttPlanSummary } | null>(
    null,
  );
  const { toast, show: notify, close: closeToast } = useListToast();
  const today = todayKst();

  const q = query.trim().toLowerCase();
  const rows = sortPlans(
    (plans.data ?? [])
      .filter((p) => filter === "all" || (filter === "mine" ? p.ownerId === user?.id : p.canEdit))
      .filter((p) => !q || `${p.name} ${p.ownerName}`.toLowerCase().includes(q)),
    sort,
  );
  // 축은 필터와 상관없이 모든 일정 기준 — 탭을 바꿔도 막대 위치가 움직이지 않게
  const axis = useMemo(() => listAxis(plans.data ?? [], today), [plans.data, today]);

  const onAction = (action: PlanAction, p: GanttPlanSummary) => {
    if (action === "copyLink") {
      const url = `${window.location.origin}/plans/edit/?id=${p.id}`;
      navigator.clipboard.writeText(url).then(
        () => notify({ text: "링크를 복사했어요" }),
        () => notify({ text: `복사하지 못했어요 — ${url}`, tone: "error" }),
      );
    } else if (action === "excel") {
      notify({ text: "Excel 파일을 만드는 중…" });
      exportPlanExcel(p.id).then(
        () => notify({ text: "Excel 파일을 내려받았어요" }),
        (err: unknown) =>
          notify({
            text: `내보내지 못했어요 — ${err instanceof Error ? err.message : "알 수 없는 오류"}`,
            tone: "error",
          }),
      );
    } else if (action === "print") {
      window.open(`/plans/print/?id=${p.id}`, "_blank", "noopener");
    } else {
      setDialog({ kind: action, plan: p });
    }
  };
  const open = (p: GanttPlanSummary) => router.push(`/plans/edit?id=${p.id}`);
  const all = plans.data ?? [];
  const count = {
    all: all.length,
    mine: all.filter((p) => p.ownerId === user?.id).length,
    editable: all.filter((p) => p.canEdit).length,
  };
  const empty = plans.isSuccess && all.length === 0;

  return (
    <>
      <PageHeader
        eyebrow={PRODUCT_NAME}
        title="일정"
        actions={
          <>
            <Button variant="outline" onClick={() => setImporting(true)}>
              <FileSpreadsheet strokeWidth={2} /> 엑셀에서 가져오기
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus strokeWidth={2} /> 새 일정
            </Button>
          </>
        }
      />
      {empty ? (
        <EmptyPlans onCreate={() => setCreating(true)} />
      ) : (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-4">
            <Segmented
              label="보기"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: plans.data ? `전체 ${count.all}` : "전체" },
                { value: "mine", label: plans.data ? `내 일정 ${count.mine}` : "내 일정" },
                {
                  value: "editable",
                  label: plans.data ? `편집 가능 ${count.editable}` : "편집 가능",
                },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex h-10 items-center gap-2 rounded-md border border-[#e2e0da] bg-white pr-1 pl-3 text-[13px] text-sub focus-within:border-cobalt focus-within:ring-4 focus-within:ring-cobalt/12">
                정렬
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  className="h-full cursor-pointer border-0 bg-transparent pr-1 font-medium text-ink outline-none"
                >
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      {SORT_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
              <SearchInput value={query} onChange={setQuery} placeholder="일정 · 소유자 검색" />
            </div>
          </div>
          <Table className="min-w-[1000px] table-fixed">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead className="py-0">이름</TableHead>
                <TableHead className="w-[96px] py-0">소유자</TableHead>
                <TableHead className="py-0" style={{ width: TIMELINE_WIDTH + 24 }}>
                  <span className="sr-only">기간</span>
                  <TimelineAxis axis={axis} />
                </TableHead>
                <TableHead className="w-[72px] py-0 text-right">진척</TableHead>
                <TableHead className="w-[200px] py-0">다음 마일스톤</TableHead>
                <TableHead className="w-[96px] py-0">최근 수정</TableHead>
                <TableHead className="w-[60px] py-0">
                  <span className="sr-only">메뉴</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.isLoading ? (
                <TableMessage colSpan={COLS}>불러오는 중…</TableMessage>
              ) : plans.error ? (
                <TableMessage colSpan={COLS} tone="error">
                  {plans.error.message}
                </TableMessage>
              ) : rows.length === 0 ? (
                <TableMessage colSpan={COLS}>조건에 맞는 일정이 없어요.</TableMessage>
              ) : (
                rows.map((p) => {
                  const ms = p.nextMilestone ? ddayOf(p.nextMilestone.date, today) : null;
                  const done = nextMilestoneText(p);
                  return (
                    <TableRow
                      key={p.id}
                      onClick={() => open(p)}
                      className="cursor-pointer hover:bg-paper-soft"
                    >
                      <TableCell className="py-0">
                        <div className="flex min-w-0 items-center gap-2">
                          <a
                            href={`/plans/edit?id=${p.id}`}
                            title={p.name}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              open(p);
                            }}
                            className="min-w-0 truncate text-[14px] font-semibold text-ink no-underline hover:underline"
                          >
                            {p.name}
                          </a>
                          {!p.canEdit && (
                            <span className="flex-none rounded-full bg-track px-2 py-0.5 text-[11px] font-semibold text-sub">
                              열람
                            </span>
                          )}
                          {p.lateCount > 0 && (
                            <span
                              title={`종료일이 지났는데 진척이 100% 가 아닌 작업 ${p.lateCount}개`}
                              className="num flex-none rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn-fg"
                            >
                              지연 {p.lateCount}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="truncate py-0 text-[13px]">
                        {p.ownerName || "—"}
                      </TableCell>
                      <TableCell className="py-0">
                        <TimelineBar plan={p} axis={axis} label={barLabel(p)} />
                      </TableCell>
                      <TableCell className="num py-0 text-right text-[13px] whitespace-nowrap">
                        {p.progress === null ? "—" : `${p.progress}%`}
                      </TableCell>
                      <TableCell className="py-0 text-[13px]">
                        {p.nextMilestone && ms ? (
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="min-w-0 truncate" title={p.nextMilestone.name}>
                              {p.nextMilestone.name}
                            </span>
                            <span
                              title={p.nextMilestone.date}
                              className={`num flex-none font-semibold ${ms.overdue ? "text-warn-fg" : "text-ink-soft"}`}
                            >
                              {ms.text}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">{done ?? "—"}</span>
                        )}
                      </TableCell>
                      <TableCell className="py-0 text-[13px] whitespace-nowrap">
                        <div className="flex flex-col leading-tight">
                          <span className="num text-muted-foreground">
                            {updatedText(p.updatedAt)}
                          </span>
                          {p.updatedByName && (
                            <span className="truncate text-[11px] text-faint">
                              {p.updatedByName}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="py-0">
                        <PlanRowMenu plan={p} onAction={onAction} />
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          {plans.data && rows.length > 0 && (
            <div className="flex justify-between border-t border-line-soft px-5 py-3 text-[12px] text-muted-foreground">
              <span>
                {rows.length === all.length
                  ? `일정 ${all.length}개`
                  : `${all.length}개 가운데 ${rows.length}개`}
              </span>
              <span>정렬: {SORT_LABELS[sort]}</span>
            </div>
          )}
        </Card>
      )}
      {creating && <NewPlanDialog open={creating} onOpenChange={setCreating} />}
      {importing && <ImportPlanDialog open={importing} onOpenChange={setImporting} />}
      {dialog && (
        <PlanDialog
          kind={dialog.kind}
          plan={dialog.plan}
          onClose={() => setDialog(null)}
          notify={notify}
        />
      )}
      <ListToast toast={toast} onClose={closeToast} />
    </>
  );
}
