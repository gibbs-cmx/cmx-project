"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { GanttEditor } from "@/features/gantt/ui/gantt-editor";

/** Gantt 편집 — /plans/edit?id= (정적 배포라 동적 세그먼트 없이 쿼리로) */
function EditPage() {
  const id = Number(useSearchParams().get("id"));
  if (!Number.isInteger(id) || id <= 0)
    return <p className="m-0 py-10 text-bad-fg">일정 주소가 올바르지 않아요.</p>;
  return <GanttEditor key={id} planId={id} />;
}

export default function GanttEditPage() {
  return (
    <Suspense fallback={null}>
      <EditPage />
    </Suspense>
  );
}
