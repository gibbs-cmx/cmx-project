"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { PrintView } from "@/features/plan-export/ui/print-view";

/** 인쇄용 보기 — /plans/print?id= (정적 배포라 동적 세그먼트 없이 쿼리로) */
function PrintPage() {
  const id = Number(useSearchParams().get("id"));
  if (!Number.isInteger(id) || id <= 0)
    return <p className="m-0 px-5 py-10 text-bad-fg">일정 주소가 올바르지 않아요.</p>;
  return <PrintView key={id} planId={id} />;
}

export default function PlanPrintPage() {
  return (
    <Suspense fallback={null}>
      <PrintPage />
    </Suspense>
  );
}
