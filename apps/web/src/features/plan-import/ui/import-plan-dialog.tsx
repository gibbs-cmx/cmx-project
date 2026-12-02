"use client";

import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import { useHolidays } from "@/shared/api/queries";
import { queryKeys } from "@/shared/api/query-keys";
import { todayKst } from "@/shared/lib/date";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/shared/ui/dialog";
import { fieldClass, Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Segmented } from "@/shared/ui/segmented";

import { readWorkbook, type WorkbookSheet } from "../lib/read-workbook";
import {
  type ImportOutcome,
  type ImportProgress,
  retryDependencies,
  runImport,
} from "../lib/run-import";
import {
  autoMapColumns,
  autoMapSheet,
  type ColumnMapping,
  FIELD_LABELS,
  findHeaderRow,
  IMPORT_FIELDS,
  type ImportField,
} from "../model/columns";
import { holidayQueryOf, interpretWithHolidays, shiftedCounts } from "../model/holidays";
import {
  CATEGORY_SUPPORTED,
  cellText,
  groupIssues,
  ISSUE_LABELS,
  type MilestoneMode,
  NOTE_SUPPORTED,
} from "../model/interpret";

/**
 * 엑셀에서 가져오기 — 파일 고르기(끌어 놓기) → 시트 · 머리글 자동 → 열 연결 미리보기 → 요약 · 문제 목록 → 만들기.
 * 의존성 실패가 없으면 바로 편집 화면으로, 있으면 결과를 보여 준다.
 */

interface Loaded {
  fileName: string;
  sheets: WorkbookSheet[];
}

/** 열 번호 → 엑셀 열 글자 (0 → A, 26 → AA) */
function columnLetter(col: number): string {
  let s = "";
  let n = col + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** 시트 하나를 고르면 머리글 · 열 연결을 자동으로 — 머리글이 가장 잘 맞는 시트를 처음 고른다 */
function pickSheet(sheets: WorkbookSheet[]): number {
  let best = 0;
  let bestScore = -1;
  sheets.forEach((s, i) => {
    const h = findHeaderRow(s.rows);
    const score = h === null ? 0 : Object.keys(autoMapColumns(s.rows[h]!)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

const MILESTONE_OPTIONS: { value: MilestoneMode; label: string }[] = [
  { value: "auto", label: "이름 · 구분으로" },
  { value: "all", label: "모두" },
  { value: "none", label: "쓰지 않음" },
];

const STRUCTURE_TEXT = {
  level: "수준(Lv) 열과 줄 순서로 구조를 잡았어요.",
  wbs: "WBS ID 의 점 개수로 구조를 잡았어요.",
  flat: "구조 열이 없어 모두 최상위 작업으로 넣어요.",
} as const;

export function ImportPlanDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerIndex, setHeaderIndex] = useState<number | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [milestoneMode, setMilestoneMode] = useState<MilestoneMode>("auto");
  const [autoWithPredecessors, setAutoWithPredecessors] = useState(false);
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(() => todayKst());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);

  const sheet = loaded?.sheets[sheetIndex] ?? null;

  /** 시트 · 머리글을 정하면 열 연결 · 시작일을 다시 자동으로 */
  const applySheet = (s: WorkbookSheet, header: number | null) => {
    setHeaderIndex(header);
    setMapping(header === null ? {} : autoMapSheet(s.rows, header));
  };

  const openFile = async (file: File) => {
    setError(null);
    if (!/\.xlsx$/i.test(file.name)) {
      setError(".xlsx 파일만 읽을 수 있어요. (.xls · .csv 는 Excel 에서 .xlsx 로 저장해 주세요)");
      return;
    }
    setReading(true);
    try {
      const sheets = await readWorkbook(file);
      if (sheets.length === 0) throw new Error("시트가 없어요.");
      const i = pickSheet(sheets);
      setLoaded({ fileName: file.name, sheets });
      setSheetIndex(i);
      applySheet(sheets[i]!, findHeaderRow(sheets[i]!.rows));
      setName(file.name.replace(/\.xlsx$/i, "").slice(0, 100));
      setStartDate("");
    } catch (e) {
      setError(`파일을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReading(false);
    }
  };

  // 공휴일 — 시작 · 종료 열의 날짜 범위로 불러온다 (열 연결이 바뀌어 범위가 같으면 다시 부르지 않는다)
  const holidayRange = useMemo(
    () => (sheet && headerIndex !== null ? holidayQueryOf(sheet.rows, headerIndex, mapping) : null),
    [sheet, headerIndex, mapping],
  );
  const holidays = useHolidays(holidayRange);
  const holidayDates = useMemo(() => (holidays.data ?? []).map((h) => h.date), [holidays.data]);

  // 미리보기 해석 — 만든 뒤 다시 계산과 같은 함수. 공휴일을 못 불러왔으면(불러오는 중 · 실패) 주말만 쉬는 날로 본다
  const preview = useMemo(() => {
    if (!sheet || headerIndex === null || mapping.name === undefined) return null;
    try {
      return interpretWithHolidays(sheet.rows, headerIndex, mapping, holidayDates, {
        milestoneMode,
        autoWithPredecessors,
      });
    } catch {
      return null;
    }
  }, [sheet, headerIndex, mapping, holidayDates, milestoneMode, autoWithPredecessors]);
  const shifted = preview ? shiftedCounts(preview) : { start: 0, end: 0 };

  const effectiveStart = startDate || preview?.earliestStart || todayKst();
  const header = sheet && headerIndex !== null ? sheet.rows[headerIndex]! : [];
  const columnCount = sheet ? Math.max(0, ...sheet.rows.map((r) => r.length)) : 0;
  /** 머리글 아래 첫 값 — 열 고를 때 보조 */
  const sampleOf = (col: number): string => {
    if (!sheet || headerIndex === null) return "";
    for (let i = headerIndex + 1; i < Math.min(sheet.rows.length, headerIndex + 40); i++) {
      const t = cellText(sheet.rows[i]![col]);
      if (t) return t.length > 28 ? `${t.slice(0, 28)}…` : t;
    }
    return "";
  };
  const columnLabel = (col: number) => {
    const h = cellText(header[col]);
    return `${columnLetter(col)}${h ? ` · ${h.length > 24 ? `${h.slice(0, 24)}…` : h}` : ""}`;
  };

  const [retrying, setRetrying] = useState(false);
  const running = (progress !== null && outcome === null) || retrying;

  const submit = async () => {
    if (!sheet || headerIndex === null || !preview) return;
    if (!name.trim()) {
      setError("일정 이름을 적어 주세요.");
      return;
    }
    if (preview.tasks.length === 0) {
      setError("가져올 작업이 없어요.");
      return;
    }
    setError(null);
    try {
      const r = await runImport(
        {
          name: name.trim(),
          startDate: effectiveStart,
          rows: sheet.rows,
          headerIndex,
          mapping,
          milestoneMode,
          autoWithPredecessors,
        },
        setProgress,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.gantt.list.queryKey });
      finish(r);
    } catch (e) {
      setProgress(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 문제가 없으면 바로 편집 화면으로, 있으면 결과를 보여 준다 */
  const finish = (r: ImportOutcome) => {
    if (
      r.failedDependencies.length === 0 &&
      r.taskError === null &&
      r.pendingDependencies === null
    ) {
      router.push(`/plans/edit?id=${r.planId}`);
      return;
    }
    setOutcome(r);
  };

  /** 멈춘 의존성만 다시 보낸다 — 만들어진 일정 · 작업은 그대로 */
  const retry = async () => {
    if (!outcome) return;
    setRetrying(true);
    try {
      finish(await retryDependencies(outcome, setProgress));
    } finally {
      setRetrying(false);
    }
  };

  const leafCount = preview ? preview.tasks.filter((t) => !t.summary).length : 0;
  const summaryCount = preview ? preview.tasks.length - leafCount : 0;
  const noteMapped = mapping.output !== undefined || mapping.detail !== undefined;

  return (
    <Dialog open={open} onOpenChange={(o) => !running && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[880px]">
        <DialogBody className="gap-5">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>엑셀에서 가져오기</DialogTitle>
            <DialogDescription>
              WBS 표(.xlsx)를 읽어 새 일정을 만듭니다. 머리글과 열은 자동으로 맞추고, 아래에서 고칠
              수 있어요.
            </DialogDescription>
          </div>

          {outcome ? (
            <ResultView outcome={outcome} />
          ) : !loaded ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="엑셀 파일 고르기"
              onClick={() => fileInput.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInput.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files[0];
                if (f) void openFile(f);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-[1.5px] border-dashed px-6 py-12 text-center outline-none focus-visible:ring-4 focus-visible:ring-ring/20",
                dragOver ? "border-cobalt bg-info-bg" : "border-line-strong bg-paper-soft",
              )}
            >
              <FileSpreadsheet className="size-8 text-sub" strokeWidth={1.6} />
              <b className="text-ink">
                {reading ? "읽는 중…" : "파일을 끌어 놓거나 눌러서 고르세요"}
              </b>
              <span className="text-[13px] text-muted-foreground">
                .xlsx · 첫 줄들에 제목이 있어도 머리글 줄을 찾아 읽어요
              </span>
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void openFile(f);
                  e.target.value = "";
                }}
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_0.7fr]">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="import-sheet">시트</Label>
                  <select
                    id="import-sheet"
                    className={cn(fieldClass, "h-11")}
                    value={sheetIndex}
                    disabled={running}
                    onChange={(e) => {
                      const i = Number(e.target.value);
                      setSheetIndex(i);
                      applySheet(loaded.sheets[i]!, findHeaderRow(loaded.sheets[i]!.rows));
                    }}
                  >
                    {loaded.sheets.map((s, i) => (
                      <option key={s.name} value={i}>
                        {s.name} ({s.rows.length}줄)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="import-file">파일</Label>
                  <div
                    id="import-file"
                    className="flex h-11 items-center gap-2 truncate text-[13px] text-sub"
                  >
                    <FileSpreadsheet className="size-4 shrink-0" />
                    <span className="truncate">{loaded.fileName}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="import-header">머리글 줄</Label>
                  <Input
                    id="import-header"
                    type="number"
                    min={1}
                    className="num"
                    disabled={running}
                    value={headerIndex === null ? "" : headerIndex + 1}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (sheet && Number.isInteger(n) && n >= 1 && n <= sheet.rows.length) {
                        applySheet(sheet, n - 1);
                      }
                    }}
                  />
                </div>
              </div>

              {headerIndex === null ? (
                <p role="alert" className="m-0 text-[13px] text-bad-fg">
                  이 시트에서 머리글 줄(작업 이름 열)을 찾지 못했어요. 머리글 줄 번호를 적어 주세요.
                </p>
              ) : (
                <section aria-label="열 연결" className="flex flex-col gap-2">
                  <h3 className="m-0 text-xs font-semibold text-sub">열 연결</h3>
                  <div className="overflow-x-auto rounded-xl shadow-[inset_0_0_0_1px_var(--color-line)]">
                    <table className="w-full min-w-[640px] border-collapse text-[13px]">
                      <thead>
                        <tr className="text-left text-xs text-muted-foreground">
                          <th className="px-3 py-2 font-semibold">항목</th>
                          <th className="px-3 py-2 font-semibold">엑셀 열</th>
                          <th className="px-3 py-2 font-semibold">첫 값</th>
                        </tr>
                      </thead>
                      <tbody>
                        {IMPORT_FIELDS.map((field: ImportField) => {
                          const col = mapping[field];
                          return (
                            <tr key={field} className="border-t border-line-soft">
                              <td className="px-3 py-1.5 whitespace-nowrap">
                                <label htmlFor={`import-col-${field}`} className="font-medium">
                                  {FIELD_LABELS[field]}
                                  {field === "name" && <span className="text-bad-fg"> *</span>}
                                </label>
                              </td>
                              <td className="px-3 py-1.5">
                                <select
                                  id={`import-col-${field}`}
                                  className={cn(fieldClass, "h-9 text-[13px]")}
                                  value={col ?? ""}
                                  disabled={running}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    setMapping((m) => {
                                      const next: ColumnMapping = { ...m };
                                      if (v === "") delete next[field];
                                      else {
                                        // 한 열은 한 항목에만
                                        for (const f of IMPORT_FIELDS) {
                                          if (next[f] === Number(v)) delete next[f];
                                        }
                                        next[field] = Number(v);
                                      }
                                      return next;
                                    });
                                  }}
                                >
                                  <option value="">연결 안 함</option>
                                  {Array.from({ length: columnCount }, (_, c) => (
                                    <option key={c} value={c}>
                                      {columnLabel(c)}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="max-w-[260px] truncate px-3 py-1.5 text-muted-foreground">
                                {col === undefined ? "—" : sampleOf(col) || "(빈 칸)"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {preview && (
                <section aria-label="가져올 내용" className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr]">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="import-name">일정 이름</Label>
                      <Input
                        id="import-name"
                        value={name}
                        maxLength={100}
                        disabled={running}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="import-start">일정 시작일</Label>
                      <Input
                        id="import-start"
                        type="date"
                        className="num"
                        disabled={running}
                        value={effectiveStart}
                        onChange={(e) => setStartDate(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-paper-soft px-4 py-3.5 text-[13px] text-sub shadow-[inset_0_0_0_1px_var(--color-line-soft)]">
                    <p className="m-0 text-ink">
                      작업 <b className="num">{preview.tasks.length}</b>개 (요약{" "}
                      <span className="num">{summaryCount}</span> · 세부{" "}
                      <span className="num">{leafCount}</span> · 마일스톤{" "}
                      <span className="num">{preview.milestoneCount}</span>) · 의존성{" "}
                      <b className="num">{preview.dependencies.length}</b>개
                    </p>
                    <ul className="m-0 mt-1.5 flex list-disc flex-col gap-0.5 pl-5">
                      <li>{STRUCTURE_TEXT[preview.structure]}</li>
                      {summaryCount > 0 && (
                        <li>
                          요약 작업은 엑셀의 날짜를 쓰지 않고 하위 작업으로 자동 계산돼요
                          {preview.summaryDatesDropped > 0 &&
                            ` (날짜가 적힌 요약 행 ${preview.summaryDatesDropped}개)`}
                          .
                        </li>
                      )}
                      <li>
                        시작일이 있는 작업은 그 날짜에 고정(수동)하고, 없는 작업은 자동 일정으로
                        넣어요.
                        {holidayRange === null
                          ? ""
                          : holidays.isSuccess
                            ? ` 쉬는 날은 주말과 공휴일(이 기간 ${holidays.data.length}일)로 세요.`
                            : holidays.isError
                              ? ""
                              : " 공휴일을 불러오는 중이에요 — 지금은 주말만 쉬는 날로 셉니다."}
                      </li>
                      {holidayRange !== null && holidays.isError && (
                        <li className="text-warn-fg">
                          공휴일을 불러오지 못해 미리보기는 주말만 쉬는 날로 셉니다 — 공휴일 보정은
                          만들 때 반영돼요.
                        </li>
                      )}
                      {(shifted.start > 0 || shifted.end > 0) && (
                        <li>
                          쉬는 날에 걸린 날짜 보정: 시작{" "}
                          <span className="num">{shifted.start}</span>개 · 종료{" "}
                          <span className="num">{shifted.end}</span>개 (아래 확인할 것)
                        </li>
                      )}
                      {autoWithPredecessors && (
                        <li>
                          선행이 있는 세부 작업{" "}
                          <span className="num">{preview.autoScheduledCount}</span>개는 엑셀
                          시작일을 쓰지 않고 자동 일정(기간 유지)으로 넣어요.
                        </li>
                      )}
                      {preview.dependencies.length > 0 && (
                        <li>
                          선행은 끝-시작(FS)으로 잇고, 서버가 받지 않는 연결은 건너뛰고 결과에 보여
                          드려요.
                        </li>
                      )}
                      {mapping.kind !== undefined && !CATEGORY_SUPPORTED && (
                        <li className="text-warn-fg">
                          구분은 아직 저장되지 않아요 (마일스톤 판정에만 써요).
                        </li>
                      )}
                      {noteMapped && !NOTE_SUPPORTED && (
                        <li className="text-warn-fg">
                          산출물 · 작업 내역(비고)은 아직 저장되지 않아요.
                        </li>
                      )}
                    </ul>
                  </div>

                  {preview.sameDayCount > 0 && (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-[13px] text-sub">
                        시작 = 종료인 작업 <span className="num">{preview.sameDayCount}</span>개를
                        마일스톤으로
                      </span>
                      <Segmented
                        label="시작 = 종료 작업을 마일스톤으로"
                        value={milestoneMode}
                        onChange={setMilestoneMode}
                        options={MILESTONE_OPTIONS}
                      />
                    </div>
                  )}

                  {preview.dependencies.length > 0 && (
                    <label className="flex items-center gap-2 text-[13px] text-sub">
                      <input
                        type="checkbox"
                        className="size-4 accent-cobalt"
                        checked={autoWithPredecessors}
                        disabled={running}
                        onChange={(e) => setAutoWithPredecessors(e.target.checked)}
                      />
                      선행이 있는 작업은 자동 일정으로
                      {autoWithPredecessors && (
                        <span className="text-muted-foreground">
                          (<span className="num">{preview.autoScheduledCount}</span>개 바뀜)
                        </span>
                      )}
                    </label>
                  )}

                  <IssueList issues={preview.issues} />
                </section>
              )}
            </>
          )}

          {progress && (!outcome || retrying) && (
            <p role="status" className="m-0 text-[13px] text-sub">
              {progress.phase === "plan"
                ? "일정을 만드는 중…"
                : progress.phase === "tasks"
                  ? `작업 넣는 중… ${progress.done} / ${progress.total}`
                  : `의존성 잇는 중… ${progress.done} / ${progress.total}`}
            </p>
          )}
          {error && (
            <p role="alert" className="m-0 text-[13px] text-bad-fg">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          {outcome ? (
            <>
              {outcome.pendingDependencies && (
                <Button variant="outline" disabled={retrying} onClick={() => void retry()}>
                  {retrying ? "보내는 중…" : "다시 시도"}
                </Button>
              )}
              <Button
                disabled={retrying}
                onClick={() => router.push(`/plans/edit?id=${outcome.planId}`)}
              >
                편집 화면으로
              </Button>
            </>
          ) : (
            <>
              {loaded && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  disabled={running}
                  onClick={() => {
                    setLoaded(null);
                    setError(null);
                  }}
                >
                  다른 파일
                </Button>
              )}
              <Button variant="outline" disabled={running} onClick={() => onOpenChange(false)}>
                취소
              </Button>
              <Button
                disabled={!preview || preview.tasks.length === 0 || running}
                onClick={() => void submit()}
              >
                {running ? "만드는 중…" : "만들기"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 문제 목록 — 종류별로 접어 두고 엑셀 줄 번호를 보여 준다 */
function IssueList({ issues }: { issues: Parameters<typeof groupIssues>[0] }) {
  const groups = groupIssues(issues);
  if (groups.length === 0) {
    return <p className="m-0 text-[13px] text-muted-foreground">문제 없이 읽었어요.</p>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 flex items-center gap-1.5 text-xs font-semibold text-sub">
        <TriangleAlert className="size-3.5 text-warn" /> 확인할 것
      </h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {groups.map((g) => (
          <li key={g.kind}>
            <details className="rounded-lg px-3 py-2 text-[13px] shadow-[inset_0_0_0_1px_var(--color-line-soft)]">
              <summary className="cursor-pointer text-ink outline-none focus-visible:ring-4 focus-visible:ring-ring/20">
                {ISSUE_LABELS[g.kind]} <b className="num">{g.items.length}</b>
              </summary>
              <p className="m-0 mt-1.5 text-muted-foreground">
                {g.items.map((x) => `${x.row}행${x.detail ? `(${x.detail})` : ""}`).join(", ")}
              </p>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 만든 뒤 — 의존성 실패 · 작업 실패를 보여 준다 */
function ResultView({ outcome }: { outcome: ImportOutcome }) {
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <p className="m-0 text-ink">
        일정을 만들었어요. 작업 <b className="num">{outcome.taskCount}</b>개 · 의존성{" "}
        <b className="num">{outcome.dependencyCount}</b>개를 넣었어요.
      </p>
      {(outcome.shifted.start > 0 || outcome.shifted.end > 0) && (
        <p className="m-0 text-sub">
          쉬는 날에 걸린 날짜 보정: 시작 <span className="num">{outcome.shifted.start}</span>개 ·
          종료 <span className="num">{outcome.shifted.end}</span>개
        </p>
      )}
      {outcome.taskError && (
        <p role="alert" className="m-0 text-bad-fg">
          작업을 넣다 멈췄어요: {outcome.taskError}
        </p>
      )}
      {outcome.pendingDependencies && (
        <p role="alert" className="m-0 text-bad-fg">
          <b className="num">{outcome.pendingDependencies.pairs.length}</b>개 의존성을 보내지
          못했어요 — 다시 시도해 주세요. ({outcome.pendingDependencies.message})
        </p>
      )}
      {outcome.failedDependencies.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-xs font-semibold text-sub">
            넣지 못한 의존성 <span className="num">{outcome.failedDependencies.length}</span>개
          </h3>
          <ul className="m-0 flex max-h-[320px] list-none flex-col overflow-y-auto rounded-xl p-0 shadow-[inset_0_0_0_1px_var(--color-line)]">
            {outcome.failedDependencies.map((f, i) => (
              <li key={i} className="border-t border-line-soft px-3 py-2 first:border-t-0">
                <span className="num">{f.predecessor.row}행</span> {f.predecessor.name} →{" "}
                <span className="num">{f.successor.row}행</span> {f.successor.name}
                <span className="block text-muted-foreground">{f.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
