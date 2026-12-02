/**
 * 화면 머리 (주간보고·PSR 공통)
 * - eyebrow: "2026 · W46 · 11/9 – 11/13" (mono) + 오른쪽에 status(StatusChip)
 * - title: 작업명 ("주간보고 작성" / "PSR 입력") — 날짜가 아니라
 * - meta: "마감 … · 자동 저장됨 · 방금 전"
 * - right: ProgressPill + WeekNavigator 등 (예전 이름 actions 도 받음)
 */
export function PageHeader({
  eyebrow,
  status,
  title,
  meta,
  right,
  actions,
}: {
  eyebrow?: React.ReactNode;
  status?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  right?: React.ReactNode;
  /** right 의 예전 이름 */
  actions?: React.ReactNode;
}) {
  const side = right ?? actions;
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        {(eyebrow || status) && (
          <span className="flex flex-wrap items-center gap-2.5">
            {eyebrow && (
              <span className="num text-xs font-medium tracking-[0.04em] text-muted-foreground">
                {eyebrow}
              </span>
            )}
            {status}
          </span>
        )}
        <h1 className="m-0 text-[28px] leading-tight font-bold tracking-[-0.025em]">{title}</h1>
        {meta && <p className="m-0 text-sm text-sub">{meta}</p>}
      </div>
      {side && <div className="flex flex-wrap items-center gap-2.5 max-md:w-full">{side}</div>}
    </header>
  );
}
