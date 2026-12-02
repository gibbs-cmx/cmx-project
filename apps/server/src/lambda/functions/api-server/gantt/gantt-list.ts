/**
 * 일정 목록 한 줄 요약 — 순수 함수 (NestJS · Prisma import 금지).
 * 목록 조회가 무거워지지 않게 일정마다 문서를 계산하지 않고, 저장된 계산값(gantt_tasks.start_date · end_date ·
 * calc_duration · calc_progress)을 SQL 한 번으로 모은 값을 응답 모양으로 바꾼다 (gantt.service.ts list).
 * 저장값은 마지막 편집 때 계산한 값이다 — 공휴일이 나중에 바뀌었다면 다음 편집 전까지 문서 화면과 조금 다를 수 있다.
 */

/** SQL 집계 한 줄 (일정 하나) */
export interface PlanAggregate {
  taskCount: number;
  /** 전체 작업 중 가장 이른 시작 · 가장 늦은 종료 (= 최상위 롤업) */
  spanStart: string | null;
  spanEnd: string | null;
  /** 최상위 작업 수 · 기간 합 · 기간×진척 합 · 진척 합 */
  topCount: number;
  topWeight: number;
  topWeighted: number;
  topProgressSum: number;
  /** 지연 작업 — 리프, 종료일 < 오늘(KST), 진척 < 100 */
  lateCount: number;
  /** 다음 마일스톤 — 진척 < 100 인 마일스톤(기간 0 리프) 중 가장 이른 것 (지났어도) */
  nextMilestoneName: string | null;
  nextMilestoneDate: string | null;
}

export interface PlanListSummary {
  taskCount: number;
  spanStart: string | null;
  spanEnd: string | null;
  /** 최상위 작업 기간 가중 평균 (기간 합이 0 이면 단순 평균), 작업이 없으면 null */
  progress: number | null;
  lateCount: number;
  nextMilestone: { name: string; date: string } | null;
}

export function summarizePlan(agg: PlanAggregate | undefined): PlanListSummary {
  if (!agg || agg.taskCount === 0) {
    return {
      taskCount: 0,
      spanStart: null,
      spanEnd: null,
      progress: null,
      lateCount: 0,
      nextMilestone: null,
    };
  }
  const progress =
    agg.topCount === 0
      ? null
      : Math.round(
          agg.topWeight > 0 ? agg.topWeighted / agg.topWeight : agg.topProgressSum / agg.topCount,
        );
  return {
    taskCount: agg.taskCount,
    spanStart: agg.spanStart,
    spanEnd: agg.spanEnd,
    progress,
    lateCount: agg.lateCount,
    nextMilestone:
      agg.nextMilestoneName !== null && agg.nextMilestoneDate !== null
        ? { name: agg.nextMilestoneName, date: agg.nextMilestoneDate }
        : null,
  };
}
