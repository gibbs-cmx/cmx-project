"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import { queryKeys } from "./query-keys";
import type { CreateGanttPlanInput, UpdateGanttPlanInput } from "./types";

// ── 일정 ─────────────────────────────────────────────────────────────

export function useGanttPlans() {
  return useQuery({ ...queryKeys.gantt.list, queryFn: api.getGanttPlans, staleTime: 0 });
}

export function useCreateGanttPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGanttPlanInput) => api.createGanttPlan(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.gantt.list.queryKey }),
  });
}

/** 목록 행 메뉴 — 이름 · 시작일 바꾸기, 복제, 삭제, 편집자. 끝나면 목록을 다시 받는다 */
export function usePlanActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.gantt.list.queryKey });
  return {
    update: useMutation({
      mutationFn: ({ planId, input }: { planId: number; input: UpdateGanttPlanInput }) =>
        api.updateGanttPlan(planId, input),
      onSuccess: refresh,
    }),
    duplicate: useMutation({
      mutationFn: ({ planId, name }: { planId: number; name?: string }) =>
        api.duplicateGanttPlan(planId, name),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (planId: number) => api.deleteGanttPlan(planId),
      onSuccess: refresh,
    }),
    setMembers: useMutation({
      mutationFn: ({ planId, userIds }: { planId: number; userIds: number[] }) =>
        api.setGanttMembers(planId, userIds),
      onSuccess: refresh,
    }),
  };
}

/** 편집자 관리 대화상자 — 지금 편집자 목록(문서의 editors). 열 때마다 새로 */
export function usePlanEditors(planId: number | null) {
  return useQuery({
    queryKey: [...queryKeys.gantt.plan(planId ?? 0).queryKey, "editors"],
    queryFn: async () => (await api.getGanttPlan(planId ?? 0)).editors,
    enabled: planId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

/** 편집 화면의 처음 문서 — 이후 상태는 편집 스토어가 들고 있어 자동으로 다시 받지 않는다 */
export function useGanttPlan(planId: number | null) {
  return useQuery({
    ...queryKeys.gantt.plan(planId ?? 0),
    queryFn: () => api.getGanttPlan(planId ?? 0),
    enabled: planId !== null,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

// ── 공휴일 ───────────────────────────────────────────────────────────

/** 공휴일 — null 이면 부르지 않는다. 실패해도 다시 묻지 않는다(화면이 주말만으로 넘어간다) */
export function useHolidays(range: { from: string; to: string } | "all" | null) {
  return useQuery({
    ...queryKeys.holidays.range(range ?? "all"),
    queryFn: () => api.getHolidays(range === "all" || range === null ? undefined : range),
    enabled: range !== null,
    staleTime: Infinity,
    retry: false,
  });
}
