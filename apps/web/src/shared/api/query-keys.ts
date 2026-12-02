import { createQueryKeyStore } from "@lukemorales/query-key-factory";

export const queryKeys = createQueryKeyStore({
  gantt: {
    list: null,
    plan: (planId: number) => ({ queryKey: [planId] }),
  },
  holidays: {
    /** "all" = 전체 */
    range: (range: { from: string; to: string } | "all") => ({
      queryKey: [range === "all" ? "all" : `${range.from}~${range.to}`],
    }),
  },
});
