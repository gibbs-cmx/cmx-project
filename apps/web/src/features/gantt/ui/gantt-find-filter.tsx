"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDown, ChevronUp, Filter, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/shared/lib/utils";

import {
  EMPTY_FILTER,
  filterOptions,
  filterVisible,
  isFilterActive,
  type PeriodFilter,
  periodLabel,
  STATUS_KEYS,
  STATUS_LABEL,
  type StatusKey,
  type TaskFilter,
} from "../model/find-filter";
import { findMatches, useGanttEditor } from "../model/store";
import { focusGridCell } from "./gantt-menu";

/**
 * 찾기 · 필터 (UX 개선 P1-2) — 도구 막대의 찾기 칸 · [필터] 단추와 표 위 "필터 중" 띠.
 * 찾기: Ctrl/⌘+F 로 연다(편집 화면 어디서나 — gantt-editor). Enter / Shift+Enter = 다음 · 이전, Esc = 닫고 표로.
 *   찾기 칸은 도구 막대의 돋보기 바로 아래에 뜬다(브라우저 찾기 막대처럼) — 도구 막대에 넣으면 1440px 에서 오른쪽 단추가 밀려 숨었다.
 * 필터: 고르는 즉시 걸린다. 상태는 스토어(브라우저 탭 메모리 — 새로 열면 해제). 순수 로직은 model/find-filter.ts
 */

/** 찾기 칸에 초점 (Ctrl+F) */
export function focusFindInput() {
  requestAnimationFrame(() =>
    document.querySelector<HTMLInputElement>("[data-gantt-find] input")?.select(),
  );
}

/** 찾기 칸 폭 */
const FIND_W = 300;

export function FindBox() {
  const find = useGanttEditor((s) => s.find);
  const count = useGanttEditor((s) => (s.find.open ? findMatches(s).length : 0));
  const ref = useRef<HTMLInputElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // 돋보기 아래 자리 (화면 좌표) — 열려 있는 동안 창 크기가 바뀌면 다시
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const s = () => useGanttEditor.getState();

  // 요약 카드를 접거나 창 크기가 바뀌어 돋보기가 움직이면 따라간다 — 열려 있는 동안만 프레임마다 위치를 비교
  useLayoutEffect(() => {
    if (!find.open) return;
    let frame = 0;
    let last = "";
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) {
        const top = Math.round(r.bottom + 6);
        const left = Math.round(
          Math.max(8, Math.min(r.right - FIND_W + 40, window.innerWidth - FIND_W - 8)),
        );
        const key = `${top},${left}`;
        if (key !== last) {
          last = key;
          setAt({ top, left });
        }
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [find.open]);

  // 열릴 때 찾기 칸에 초점 (자리가 처음 정해진 뒤)
  const placed = at !== null;
  useEffect(() => {
    if (find.open && placed) ref.current?.focus();
  }, [find.open, placed]);

  const button = (
    <button
      ref={btnRef}
      type="button"
      title="찾기 (Ctrl+F)"
      aria-label="찾기 (Ctrl+F)"
      aria-pressed={find.open}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (find.open) {
          s().closeFind();
          focusGridCell();
          return;
        }
        s().openFind();
        focusFindInput();
      }}
      className={cn(
        "inline-flex size-9 flex-none items-center justify-center rounded-lg text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt",
        find.open && "bg-gantt-primary/8 text-gantt-primary",
      )}
    >
      <Search aria-hidden className="size-4" />
    </button>
  );
  if (!find.open || !at) return button;

  const has = find.query.trim() !== "";
  const pos = find.index >= 0 && count > 0 ? Math.min(find.index, count - 1) + 1 : 0;
  return (
    <>
      {button}
      <div
        data-gantt-find
        role="search"
        className="fixed z-40 flex h-9 items-center gap-1 rounded-lg bg-white pr-1 pl-2.5 shadow-[inset_0_0_0_1.5px_var(--color-cobalt),0_0_0_3px_rgba(66,99,235,0.12),0_8px_24px_rgba(16,24,40,0.16)]"
        style={{ top: at.top, left: at.left, width: FIND_W }}
      >
        <Search aria-hidden className="size-3.5 flex-none text-gantt-text-muted" />
        <input
          ref={ref}
          aria-label="작업 찾기 — 이름 · 담당 · 구분 · 비고"
          placeholder="이름 · 담당 · 구분 · 비고"
          value={find.query}
          onChange={(e) => s().setFindQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              s().findStep(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              s().closeFind();
              focusGridCell();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
              // 열린 채로 다시 Ctrl+F = 글자 전체 선택 (브라우저 찾기 대신)
              e.preventDefault();
              e.currentTarget.select();
            }
          }}
          className="h-full min-w-0 flex-1 border-0 bg-transparent text-[13px] text-gantt-text outline-none placeholder:text-gantt-text-muted"
        />
        {has && (
          <span
            aria-live="polite"
            className={cn(
              "num flex-none text-[11px]",
              count === 0 ? "text-bad-fg" : "text-gantt-text-muted",
            )}
          >
            {count === 0 ? "없음" : `${pos}/${count}`}
          </span>
        )}
        <IconBtn label="이전 (Shift+Enter)" disabled={count === 0} onClick={() => s().findStep(-1)}>
          <ChevronUp className="size-3.5" />
        </IconBtn>
        <IconBtn label="다음 (Enter)" disabled={count === 0} onClick={() => s().findStep(1)}>
          <ChevronDown className="size-3.5" />
        </IconBtn>
        <IconBtn
          label="찾기 닫기 (Esc)"
          onClick={() => {
            s().closeFind();
            focusGridCell();
          }}
        >
          <X className="size-3.5" />
        </IconBtn>
      </div>
    </>
  );
}

function IconBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex size-6 flex-none items-center justify-center rounded-md text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt disabled:opacity-35 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** 필터 조건 수 — 단추의 숫자 */
function conditionCount(f: TaskFilter): number {
  return f.owners.length + f.categories.length + f.statuses.length + (f.period ? 1 : 0);
}

const toggle = <T,>(list: readonly T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

function Check({
  checked,
  onChange,
  label,
  count,
  muted,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  count?: number;
  muted?: boolean;
}) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 text-[13px] text-gantt-text hover:bg-track">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="size-3.5 flex-none accent-[var(--color-gantt-primary)]"
      />
      <span className={cn("min-w-0 flex-1 truncate", muted && "text-gantt-text-muted")}>
        {label}
      </span>
      {count !== undefined && (
        <span className="num flex-none text-[11px] text-gantt-text-muted">{count}</span>
      )}
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className="m-0 mb-0.5 px-1.5 text-[11px] font-semibold text-gantt-text-muted">{title}</h3>
      {children}
    </section>
  );
}

export function FilterButton() {
  const filter = useGanttEditor((s) => s.filter);
  const view = useGanttEditor((s) => s.view);
  const n = conditionCount(filter);
  // 고를 값은 열 때 계산하면 충분하지만, 1,000행도 1ms 안쪽이라 문서가 바뀔 때마다
  const options = useMemo(() => (view ? filterOptions(view.computed.state.tasks) : null), [view]);
  const set = (next: Partial<TaskFilter>) =>
    useGanttEditor.getState().setFilter({ ...filter, ...next });
  const period = filter.period;
  const setPeriod = (p: PeriodFilter | null) => set({ period: p });

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (!open) focusGridCell();
      }}
    >
      <Popover.Trigger
        title="필터 — 담당 · 구분 · 상태 · 기간"
        onMouseDown={(e) => e.preventDefault()}
        className={cn(
          "inline-flex h-9 flex-none items-center gap-[5px] rounded-lg px-[9px] text-[13px] font-medium whitespace-nowrap text-gantt-text-sub outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt",
          n > 0 &&
            "bg-gantt-primary/8 text-gantt-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-gantt-primary)_28%,transparent)]",
        )}
      >
        <Filter aria-hidden className="size-4" />
        필터
        {n > 0 && (
          <span className="num rounded-full bg-gantt-primary px-1.5 text-[11px] leading-[16px] text-white">
            {n}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Popover.Popup
            aria-label="필터"
            className="w-[min(560px,calc(100vw-32px))] rounded-xl bg-white p-3 shadow-[0_0_0_1px_var(--color-line-soft),0_10px_28px_rgba(16,24,40,0.14)] outline-none"
          >
            {options && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Section title="담당">
                  <div className="max-h-[220px] overflow-y-auto">
                    {options.owners.map((o) => (
                      <Check
                        key={`o${o.value}`}
                        label={o.value || "담당 없음"}
                        muted={o.value === ""}
                        count={o.count}
                        checked={filter.owners.includes(o.value)}
                        onChange={() => set({ owners: toggle(filter.owners, o.value) })}
                      />
                    ))}
                  </div>
                </Section>
                <Section title="구분">
                  <div className="max-h-[220px] overflow-y-auto">
                    {options.categories.map((o) => (
                      <Check
                        key={`c${o.value}`}
                        label={o.value || "구분 없음"}
                        muted={o.value === ""}
                        count={o.count}
                        checked={filter.categories.some(
                          (c) => c.toLowerCase() === o.value.toLowerCase(),
                        )}
                        onChange={() =>
                          set({
                            categories: filter.categories.some(
                              (c) => c.toLowerCase() === o.value.toLowerCase(),
                            )
                              ? filter.categories.filter(
                                  (c) => c.toLowerCase() !== o.value.toLowerCase(),
                                )
                              : [...filter.categories, o.value],
                          })
                        }
                      />
                    ))}
                  </div>
                </Section>
                <div className="flex flex-col gap-3">
                  <Section title="상태">
                    {STATUS_KEYS.map((k: StatusKey) => (
                      <Check
                        key={k}
                        label={STATUS_LABEL[k]}
                        checked={filter.statuses.includes(k)}
                        onChange={() => set({ statuses: toggle(filter.statuses, k) })}
                      />
                    ))}
                  </Section>
                  <Section title="기간 (걸치는 작업)">
                    {(["week", "month"] as const).map((k) => (
                      <Check
                        key={k}
                        label={k === "week" ? "이번 주" : "이번 달"}
                        checked={period?.kind === k}
                        onChange={() => setPeriod(period?.kind === k ? null : { kind: k })}
                      />
                    ))}
                    <Check
                      label="날짜 범위"
                      checked={period?.kind === "range"}
                      onChange={() =>
                        setPeriod(
                          period?.kind === "range"
                            ? null
                            : { kind: "range", from: todayIso(), to: todayIso() },
                        )
                      }
                    />
                    {period?.kind === "range" && (
                      <div className="mt-1 flex items-center gap-1 px-1.5">
                        <input
                          type="date"
                          aria-label="기간 시작"
                          value={period.from}
                          onChange={(e) =>
                            e.target.value &&
                            setPeriod({ kind: "range", from: e.target.value, to: period.to })
                          }
                          className="h-7 min-w-0 flex-1 rounded-md px-1 text-[12px] shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
                        />
                        <span className="text-[12px] text-gantt-text-muted">~</span>
                        <input
                          type="date"
                          aria-label="기간 끝"
                          value={period.to}
                          onChange={(e) =>
                            e.target.value &&
                            setPeriod({ kind: "range", from: period.from, to: e.target.value })
                          }
                          className="h-7 min-w-0 flex-1 rounded-md px-1 text-[12px] shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
                        />
                      </div>
                    )}
                  </Section>
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-line-soft pt-2 text-[12px] text-gantt-text-muted">
              <span>맞는 작업과 그 위 단계만 보여요 · 이 탭에서만 기억</span>
              <button
                type="button"
                disabled={n === 0}
                onClick={() => useGanttEditor.getState().clearFilter()}
                className="h-7 rounded-md px-2 font-medium text-link outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt disabled:text-faint"
              >
                모두 지우기
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** 날짜 범위의 처음 값 — 오늘 (KST 가 아니어도 된다: 사용자가 곧 바꾼다) */
const todayIso = () => new Date().toISOString().slice(0, 10);

/** 표 위 띠 — "필터 중 · 12/126 행" + 조건 칩(눌러 빼기) + [해제] */
export function FilterBand() {
  const filter = useGanttEditor((s) => s.filter);
  const snap = useGanttEditor((s) => s.filterSnap);
  const view = useGanttEditor((s) => s.view);
  // 보이는 행 수 = 맞는 작업 + 그 상위 (접힘과 무관) / 전체
  const shown = useMemo(
    () => (snap && view ? filterVisible(view.computed.state.tasks, snap).size : 0),
    [snap, view],
  );
  if (!snap || !view || !isFilterActive(filter)) return null;
  const total = view.rows.length;
  const set = (next: Partial<TaskFilter>) =>
    useGanttEditor.getState().setFilter({ ...filter, ...next });
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...filter.owners.map((o) => ({
      key: `o${o}`,
      label: `담당: ${o || "없음"}`,
      remove: () => set({ owners: filter.owners.filter((x) => x !== o) }),
    })),
    ...filter.categories.map((c) => ({
      key: `c${c}`,
      label: `구분: ${c || "없음"}`,
      remove: () => set({ categories: filter.categories.filter((x) => x !== c) }),
    })),
    ...filter.statuses.map((k) => ({
      key: `s${k}`,
      label: STATUS_LABEL[k],
      remove: () => set({ statuses: filter.statuses.filter((x) => x !== k) }),
    })),
    ...(filter.period
      ? [{ key: "p", label: periodLabel(filter.period), remove: () => set({ period: null }) }]
      : []),
  ];
  return (
    <div
      role="status"
      className="flex h-[34px] flex-none items-center gap-2 overflow-x-auto border-b border-line px-3 text-[12px] whitespace-nowrap text-gantt-text-muted"
    >
      <span className="font-semibold text-gantt-primary">필터 중</span>
      <span>
        <b className="num font-semibold text-gantt-text-sub">{shown}</b>/
        <span className="num">{total}</span> 행
      </span>
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex h-6 flex-none items-center gap-1 rounded-full bg-gantt-primary/8 pr-1 pl-2.5 text-gantt-primary"
        >
          {c.label}
          <button
            type="button"
            aria-label={`${c.label} 조건 빼기`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={c.remove}
            className="flex size-[18px] items-center justify-center rounded-full outline-none hover:bg-gantt-primary/15 focus-visible:ring-2 focus-visible:ring-cobalt"
          >
            <X aria-hidden className="size-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => useGanttEditor.getState().setFilter(EMPTY_FILTER)}
        className="h-6 flex-none rounded-md px-1.5 font-medium text-link outline-none hover:bg-track focus-visible:ring-2 focus-visible:ring-cobalt"
      >
        해제
      </button>
    </div>
  );
}
