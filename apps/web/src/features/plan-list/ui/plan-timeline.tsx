import { cn } from "@/shared/lib/utils";

import { barOf, type ListAxis, type ListPlan } from "../model/list-view";

/** 시간축 칸 폭(px) — 머리글과 행이 같아야 한다 */
export const TIMELINE_WIDTH = 280;

const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

/** 머리글 — 달 눈금 글자 + "오늘" */
export function TimelineAxis({ axis }: { axis: ListAxis }) {
  return (
    <div className="relative h-10" style={{ width: TIMELINE_WIDTH }} aria-hidden="true">
      {axis.ticks.map(
        (t) =>
          t.label && (
            <span
              key={t.label}
              className="num absolute top-2 text-[10.5px] font-medium text-faint"
              style={{ left: pct(t.x) }}
            >
              {t.label}
            </span>
          ),
      )}
      <span
        className="absolute top-[22px] -translate-x-1/2 text-[10.5px] font-semibold text-bad-fg"
        style={{ left: pct(axis.today) }}
      >
        오늘
      </span>
    </div>
  );
}

/**
 * 행 막대 — 일정 기간(연한 막대) 안에 진척만큼 채움, 다음 마일스톤 ◆, 오늘선.
 * 장식이라 aria-hidden, 같은 내용은 label 로 읽힌다 (행의 다른 칸에도 글자로 있다)
 */
export function TimelineBar({
  plan,
  axis,
  label,
}: {
  plan: ListPlan & { taskCount: number };
  axis: ListAxis;
  label: string;
}) {
  const bar = barOf(plan, axis);
  return (
    <div className="relative h-[52px]" style={{ width: TIMELINE_WIDTH }} title={label}>
      <span
        aria-hidden="true"
        className="absolute inset-y-0 z-[1] w-[1.5px] bg-bad"
        style={{ left: pct(axis.today) }}
      />
      {bar && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-[22px] h-2 overflow-hidden bg-info-line",
            bar.clippedStart ? "rounded-l-none" : "rounded-l",
            bar.clippedEnd ? "rounded-r-none" : "rounded-r",
          )}
          style={{ left: pct(bar.left), width: pct(Math.max(bar.width, 0.006)) }}
        >
          <i className="block h-full bg-cobalt" style={{ width: `${plan.progress ?? 0}%` }} />
        </span>
      )}
      {bar?.milestone != null && (
        <span
          aria-hidden="true"
          className="absolute top-[21px] z-[2] size-2.5 -translate-x-1/2 rotate-45 bg-ink shadow-[0_0_0_2px_#fff]"
          style={{ left: pct(bar.milestone) }}
        />
      )}
      <span className="sr-only">{label}</span>
    </div>
  );
}
